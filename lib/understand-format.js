// Contrato de la comprensión de frase (spec §5.5). Módulo puro y compartido: el Worker valida la entrada y sanea
// las ops del modelo; el navegador vuelve a sanearlas antes de aplicarlas (no se fía ni de su servidor).
import { PALETTE_KEYS } from './figures.js';
import { normalizeConcept, isValidConcept, isValidDetail, cleanDetail, DETAIL_STOP } from './figure-format.js';
import { ACTIONS } from './motion.js';
export { ACTIONS };

export const OPS = ['name', 'color', 'detail', 'add', 'action'];
export const RELS = ['none', 'sobre', 'debajo', 'junto', 'dentro'];
export const TINTS = PALETTE_KEYS.filter(k => k !== 'ink');
export const MAX_SENTENCE = 300, MAX_ENTITIES = 20, MAX_OPS = 6, MAX_COUNT = 4;

// Esquema para output_config.format: todo obligatorio y sin minimum/maximum (los rangos se aplican al sanear).
export const UNDERSTAND_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['ops'],
  properties: {
    ops: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['op', 'target', 'noun', 'name', 'color', 'detail', 'count', 'rel', 'relTo', 'action'],
      properties: {
        op: { enum: OPS }, target: { type: 'string' }, noun: { type: 'string' }, name: { type: 'string' },
        color: { enum: ['none', ...TINTS] }, detail: { type: 'string' }, count: { type: 'integer' },
        rel: { enum: RELS }, relTo: { type: 'string' }, action: { enum: ['none', ...ACTIONS] },
      } } },
  },
};

// Frases: letras, cifras, espacios y puntuación de cuento; nada de etiquetas (< >) que se confundan con los delimitadores.
const SENTENCE_RE = /^[\p{L}\p{N}\s.,;:!?¡¿'"()«»\-]*$/u;
const ID_RE = /^e\d{1,7}$/;
// Nombre propio: una sola palabra de letras (lo que la vía rápida puede reconocer después).
const NAME_RE = /^\p{L}{2,20}$/u;
/** Clave de un nombre en el registro: minúsculas y sin tildes ("Bubú" → "bubu"). */
export const nameKey = n => String(n).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-zñ]/g, '');
// Palabrotas suaves y de "caca": nunca pueden ser el nombre de un personaje (el niño lo oiría cada vez).
export const NAME_BLOCK = new Set(['caca', 'culo', 'pedo', 'pis', 'pipi', 'moco', 'mocos', 'tonto', 'tonta', 'idiota', 'estupido', 'estupida',
  'feo', 'fea', 'bobo', 'boba', 'tontito', 'tontita', 'imbecil', 'gordo', 'gorda', 'burro', 'burra', 'cerdo', 'cerda', 'mierda',
  'puta', 'puto', 'cabron', 'gilipollas', 'pene', 'teta', 'popo', 'pedorro', 'pedorra', 'cacota', 'culito', 'mocoso', 'mocosa']);
export const isValidName = n => typeof n === 'string' && NAME_RE.test(n.trim()) && !NAME_BLOCK.has(nameKey(n));

// Privacidad: un detalle nunca lleva nombres propios a la caché global ("collar de Toby" → "collar").
const START = /[.!?¡¿:;"«»]$/;
/** Claves de las palabras con mayúscula inicial que no empiezan frase ("y la Lucía vino" → lucia). */
export function capitalisedWords(text) {
  const out = new Set(); let start = true;
  for (const raw of String(text || '').split(/\s+/).filter(Boolean)) {
    const w = raw.replace(/^[^\p{L}]+/u, '');
    if (!start && /^\p{Lu}/u.test(w)) out.add(nameKey(w));
    start = START.test(raw) || /^[¡¿"«]+$/.test(raw);
  }
  return out;
}
/** Quita de un detalle las palabras de `names` (claves) y las que llevan mayúscula dentro de un trozo (con `allCaps`,
 *  también al principio del trozo); también las palabras vacías que quedan sueltas al final. '' si no queda nada. */
export function stripNames(detail, names = new Set(), { allCaps = false } = {}) {
  if (typeof detail !== 'string') return '';
  const segs = detail.split(',').map(seg => {
    const words = seg.trim().split(/\s+/).filter(Boolean).filter((w, i) => !names.has(nameKey(w)) && !((allCaps || i > 0) && /^\p{Lu}/u.test(w)));
    while (words.length && DETAIL_STOP.has(nameKey(words[words.length - 1]))) words.pop();
    return words.join(' ');
  }).filter(Boolean);
  const out = segs.join(', ');
  return isValidDetail(out) ? out : '';
}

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
 *  Las ops que no se pueden aplicar se descartan (nunca se "arreglan" a otro destino). Los detalles pierden los nombres:
 *  los de las entidades, los que da la propia respuesta, `names` y las palabras con mayúscula a mitad de `sentence`;
 *  un detalle que se queda vacío tira la op (o, en un add, el detalle). */
export function sanitizeOps(raw, entities = [], { sentence = '', names = [] } = {}) {
  const ids = new Set((entities || []).map(e => e && e.id));
  const ops = Array.isArray(raw) ? raw : Array.isArray(raw?.ops) ? raw.ops : [];
  const banned = new Set([...names, ...capitalisedWords(sentence)]);
  for (const e of entities || []) if (e?.name) banned.add(nameKey(e.name));
  for (const o of ops) if (o && typeof o.name === 'string' && o.name.trim()) banned.add(nameKey(o.name));
  banned.delete('');
  const out = [];
  for (const o of ops) {
    if (out.length >= MAX_OPS) break;
    if (!o || typeof o !== 'object' || !OPS.includes(o.op)) continue;
    const str = v => (typeof v === 'string' ? v.trim() : '');
    const name = isValidName(o.name) ? o.name.trim() : '';
    const color = TINTS.includes(o.color) ? o.color : 'none';
    const stripped = stripNames(o.detail, banned), detail = stripped ? cleanDetail(stripped) : '';
    const relTo = ids.has(str(o.relTo)) ? str(o.relTo) : '';
    const rel = relTo && RELS.includes(o.rel) && o.rel !== 'none' ? o.rel : 'none';
    const base = { op: o.op, target: '', noun: '', name: '', color: 'none', detail: '', count: 1, rel: 'none', relTo: '', action: 'none' };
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
    // v1.6: una acción de la lista, una vez por destino (la vía rápida no se repite: ver director)
    else if (o.op === 'action' && ACTIONS.includes(o.action) && !out.some(p => p.op === 'action' && p.target === target && p.action === o.action))
      out.push({ ...base, target, action: o.action });
  }
  return out;
}
