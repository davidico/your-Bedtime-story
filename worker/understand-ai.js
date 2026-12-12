// Comprensión de frase en el Worker (spec §5.5, §5.6): Claude Haiku 5.5 con salida estructurada, Workers AI de respaldo
// y un simulado para MOCK_AI=1. Todos devuelven la salida cruda ({ops} o null); handleApi la sanea con sanitizeOps.
// Privacidad (§5.9): aquí no se registra nada (ni frase, ni nombres, ni uso).
import { UNDERSTAND_SCHEMA } from '../lib/understand-format.js';
import { UNDERSTAND_SYSTEM_PROMPT } from './prompts/understand.js';
import { parseAIResult } from './figure-ai.js';
import { normalizeConcept } from '../lib/figure-format.js';

export const UNDERSTAND_MODEL = 'claude-haiku-5-5';
const NONE = Object.freeze({ ops: [] });

/** Turno de usuario: solo datos, delimitados. La frase ya viene validada (sin < ni >) y las entidades, saneadas. */
export const understandTurn = ({ sentence, previous, entities }) =>
  `<anterior>${previous}</anterior>\n<frase>${sentence}</frase>\n<entidades>${JSON.stringify(entities)}</entidades>`;

/**
 * Con Claude: Haiku 5.5, effort low, 700 tokens, sin prefill, sin temperature y sin campo thinking (Haiku 5.5 piensa
 * de forma adaptativa; effort low lo mantiene corto). Prompt de sistema constante con cache_control. `timeoutMs` por
 * petición: el navegador solo espera 4 s, así que pasado un poco más no seguimos pagando.
 * Rechazo o max_tokens → {ops: []}; error del SDK o JSON roto → null (502, el navegador lo ignora).
 */
export function createUnderstander({ client, model = UNDERSTAND_MODEL, timeoutMs = 4500, onUsage } = {}) {
  return async function understand(input) {
    let res;
    try {
      res = await client.messages.create({
        model, max_tokens: 700,
        system: [{ type: 'text', text: UNDERSTAND_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: UNDERSTAND_SCHEMA } },
        messages: [{ role: 'user', content: understandTurn(input) }],
      }, { timeout: timeoutMs });
    } catch { return null; }
    if (res?.usage && onUsage) { try { onUsage(res.usage); } catch { /* nada */ } }
    if (res?.stop_reason === 'refusal' || res?.stop_reason === 'max_tokens') return NONE;
    const text = (res?.content || []).find(b => b.type === 'text')?.text;
    try { const out = text ? JSON.parse(text) : null; return out && Array.isArray(out.ops) ? out : null; } catch { return null; }
  };
}

/** Workers AI (sin clave): mismo prompt, mismo turno y mismo esquema. */
export function createWorkersAIUnderstander({ ai, model = '@cf/openai/gpt-oss-120b' } = {}) {
  return async function understand(input) {
    try {
      const res = await ai.run(model, {
        messages: [{ role: 'system', content: UNDERSTAND_SYSTEM_PROMPT }, { role: 'user', content: understandTurn(input) }],
        response_format: { type: 'json_schema', json_schema: UNDERSTAND_SCHEMA },
        max_tokens: 2000, // gpt-oss razona antes de responder; es gratis (el tope de 700 es para Claude)
      });
      return parseAIResult(res, 0, r => Array.isArray(r.ops));
    } catch { return null; }
  };
}

// Simulado (MOCK_AI=1 y pruebas): reglas mínimas con expresiones regulares, sin red.
const plain = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const op = o => ({ op: o.op, target: o.target || '', noun: o.noun || '', name: o.name || '', color: o.color || 'none', detail: o.detail || '',
  count: o.count || 1, rel: 'none', relTo: '', action: o.action || 'none' });
const MOCK_COLORS = { aguacate: 'green', mostaza: 'yellow', lavanda: 'lpurple' };
export async function mockUnderstand({ sentence, entities = [] }) {
  const s = plain(sentence), ops = [];
  const target = (entities.filter(e => e.new).at(-1) || entities.at(-1))?.id;
  const name = sentence.match(/(?:se llamaba|se llama|llamad[oa])\s+(\p{L}+)/iu)?.[1];
  if (name && target) ops.push(op({ op: 'name', target, name: name[0].toUpperCase() + name.slice(1) }));
  const det = s.match(/\bcon ((?:un|una|dos|tres|cuatro) [a-zñ]+)/)?.[1];
  if (det && target) {
    const had = entities.find(e => e.id === target)?.detail;
    ops.push(op({ op: 'detail', target, detail: had ? `${had}, ${det}` : det }));
  }
  const color = s.match(/\bcolor ([a-zñ]+)/)?.[1];
  if (MOCK_COLORS[color] && target) ops.push(op({ op: 'color', target, color: MOCK_COLORS[color] }));
  const add = s.match(/\bhabia ([a-zñ]+)/)?.[1];
  if (add && !/^(una?|unos|unas|el|la|los|las|vez|dos|tres|muchos|muchas)$/.test(add)) {
    const noun = normalizeConcept(add);
    if (!entities.some(e => e.new && e.noun === noun)) ops.push(op({ op: 'add', noun, count: noun !== add ? 2 : 1 }));
  }
  // v1.6: "se puso a saltar" / "echó a correr" / "se puso a bailar"
  const act = s.match(/\b(?:se puso a|echo a|empezo a) (saltar|correr|volar|caminar|bailar|nadar|llorar|dormir)\b/)?.[1];
  const ACT = { saltar: 'jump', correr: 'run', volar: 'fly', caminar: 'walk', bailar: 'dance', nadar: 'swim', llorar: 'cry', dormir: 'sleep' };
  if (act && target) ops.push(op({ op: 'action', target, action: ACT[act] }));
  return { ops };
}
