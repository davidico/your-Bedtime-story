// Contrato de la comprensión de frase (spec §5.5). Módulo puro y compartido: el Worker valida la entrada y sanea
// las ops del modelo; el navegador vuelve a sanearlas antes de aplicarlas (no se fía ni de su servidor).
import { PALETTE_KEYS } from './figures.js';
import { normalizeConcept, isValidConcept, isValidDetail, cleanDetail } from './figure-format.js';

export const OPS = ['name', 'color', 'detail', 'add'];
export const RELS = ['none', 'sobre', 'debajo', 'junto', 'dentro'];
export const TINTS = PALETTE_KEYS.filter(k => k !== 'ink');
export const MAX_SENTENCE = 300, MAX_ENTITIES = 20, MAX_OPS = 6, MAX_COUNT = 4;

// Esquema para output_config.format: todo obligatorio y sin minimum/maximum (los rangos se aplican al sanear).
export const UNDERSTAND_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['ops'],
  properties: {
    ops: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['op', 'target', 'noun', 'name', 'color', 'detail', 'count', 'rel', 'relTo'],
      properties: {
        op: { enum: OPS }, target: { type: 'string' }, noun: { type: 'string' }, name: { type: 'string' },
        color: { enum: ['none', ...TINTS] }, detail: { type: 'string' }, count: { type: 'integer' },
        rel: { enum: RELS }, relTo: { type: 'string' },
      } } },
  },
};

// Frases: letras, cifras, espacios y puntuación de cuento; nada de etiquetas (< >) que se confundan con los delimitadores.
const SENTENCE_RE = /^[\p{L}\p{N}\s.,;:!?¡¿'"()«»\-]*$/u;
const ID_RE = /^e\d{1,7}$/;
// Nombre propio: una sola palabra de letras (lo que la vía rápida puede reconocer después).
const NAME_RE = /^\p{L}{2,20}$/u;
export const isValidName = n => typeof n === 'string' && NAME_RE.test(n.trim());
/** Clave de un nombre en el registro: minúsculas y sin tildes ("Bubú" → "bubu"). */
export const nameKey = n => String(n).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-zñ]/g, '');

const okSentence = (s, min) => typeof s === 'string' && s.trim().length >= min && s.length <= MAX_SENTENCE && SENTENCE_RE.test(s);

/** Valida la petición del navegador. Devuelve {sentence, previous, entities} normalizada, o null (400). */
export function validateUnderstandInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { sentence, previous = '', entities = [] } = body;
  if (!okSentence(sentence, 1) || !okSentence(previous, 0)) return null;
  if (!Array.isArray(entities) || entities.length > MAX_ENTITIES) return null;
  const out = [];
  for (const e of entities) {
    if (!e || typeof e !== 'object' || !ID_RE.test(e.id)) return null;
    const noun = e.noun ?? '', name = e.name ?? '', color = e.color || 'none', detail = e.detail ?? '';
    if (noun !== '' && !(isValidConcept(noun) && normalizeConcept(noun) === noun)) return null;
    if (name !== '' && !isValidName(name)) return null;
    if (color !== 'none' && !TINTS.includes(color)) return null;
    if (detail !== '' && !isValidDetail(detail)) return null;
    if (e.new !== undefined && typeof e.new !== 'boolean') return null;
    out.push({ id: e.id, noun, name: name.trim(), color, detail: detail ? cleanDetail(detail) : '', new: !!e.new });
  }
  return { sentence: sentence.trim(), previous: previous.trim(), entities: out };
}

/** Sanea las ops del modelo contra las entidades enviadas: como mucho 6, campos válidos, destinos existentes.
 *  Las ops que no se pueden aplicar se descartan (nunca se "arreglan" a otro destino). */
export function sanitizeOps(raw, entities = []) {
  const ids = new Set((entities || []).map(e => e && e.id));
  const ops = Array.isArray(raw) ? raw : Array.isArray(raw?.ops) ? raw.ops : [];
  const out = [];
  for (const o of ops) {
    if (out.length >= MAX_OPS) break;
    if (!o || typeof o !== 'object' || !OPS.includes(o.op)) continue;
    const str = v => (typeof v === 'string' ? v.trim() : '');
    const name = isValidName(o.name) ? o.name.trim() : '';
    const color = TINTS.includes(o.color) ? o.color : 'none';
    const detail = isValidDetail(o.detail) ? cleanDetail(o.detail) : '';
    const relTo = ids.has(str(o.relTo)) ? str(o.relTo) : '';
    const rel = relTo && RELS.includes(o.rel) && o.rel !== 'none' ? o.rel : 'none';
    const base = { op: o.op, target: '', noun: '', name: '', color: 'none', detail: '', count: 1, rel: 'none', relTo: '' };
    if (o.op === 'add') {
      const noun = normalizeConcept(str(o.noun));
      if (!isValidConcept(noun)) continue;
      const count = Number.isInteger(o.count) ? Math.min(MAX_COUNT, Math.max(1, o.count)) : 1;
      out.push({ ...base, noun, name: count === 1 ? name : '', color, detail, count, rel, relTo: rel === 'none' ? '' : relTo });
      continue;
    }
    const target = str(o.target);
    if (!ids.has(target)) continue;
    if (o.op === 'name' && name) out.push({ ...base, target, name });
    else if (o.op === 'color' && color !== 'none') out.push({ ...base, target, color });
    else if (o.op === 'detail' && detail) out.push({ ...base, target, detail });
  }
  return out;
}
