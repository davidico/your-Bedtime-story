// Formato de figura generada (contrato IA ↔ motor, spec §5.4). Módulo puro: lo usan el navegador,
// el Worker y los scripts de Node, así que nada de APIs del navegador y el import lleva extensión.
import { P, PALETTE_KEYS, circ, ell, rect, S, L } from './palette.js';

// v2: curvas (blob/curve), 30 primitivas y puntos de color sin contorno. Subir la versión cambia las claves de KV
// (fig:v2:…) y todas las palabras se vuelven a dibujar en el estilo nuevo, poco a poco.
export const FORMAT_VERSION = 'v2';
const STATUSES = ['ok', 'builtin', 'not_drawable', 'blocked'], BANDS = ['sky', 'ground', 'water'];
const TYPES = ['poly', 'line', 'circle', 'ellipse', 'rect', 'dot', 'blob', 'curve'];

// Esquema para output_config.format: todo obligatorio, sin minimum/maximum (los rangos se aplican al sanear).
export const FIGURE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['status', 'canonical', 'band', 'size', 'layer', 'main', 'prims'],
  properties: {
    status: { enum: STATUSES },
    canonical: { type: 'string' },
    band: { enum: BANDS },
    size: { type: 'integer' },
    layer: { enum: [0, 1, 2] },
    main: { enum: ['none', ...PALETTE_KEYS] },
    prims: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['t', 'n', 'color'],
      properties: {
        t: { enum: TYPES },
        n: { type: 'array', items: { type: 'number' } },
        color: { enum: ['ink', ...PALETTE_KEYS.filter(k => k !== 'ink')] }, // sin duplicados: P ya trae 'ink'
      } } },
  },
};

const MAX_PRIMS = 30, MAX_PTS = 24, MAX_SEGS = 16, SEG_PTS = 6; // 6 puntos por tramo: suave y barato por fotograma
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r2 = v => Math.round(v * 100) / 100;
// Papel de cada número de n: 'x', 'y' o 'r' (radio). poly/line/rect/blob/curve son pares x,y
// (en blob/curve los puntos de control también: la curva queda siempre dentro de su caja).
const ROLES = { circle: ['x', 'y', 'r'], dot: ['x', 'y', 'r'], ellipse: ['x', 'y', 'rx', 'ry'] };
const roles = p => ROLES[p.t] || p.n.map((_, i) => (i % 2 ? 'y' : 'x'));
// blob/curve: [x0,y0, cx1,cy1,x1,y1, …] = punto inicial + 1 a 16 tramos cuadráticos (control + fin).
const okLen = (t, len) => ROLES[t] ? len === ROLES[t].length
  : t === 'rect' ? len === 4
    : t === 'blob' || t === 'curve' ? (len - 2) % 4 === 0 && len >= 6 && len <= 2 + 4 * MAX_SEGS
      : len % 2 === 0 && len >= 4 && len <= MAX_PTS * 2;
// Primitivas sin relleno de cuerpo: no bastan para formar una figura.
const THIN = new Set(['line', 'curve', 'dot']);

// Limpia una primitiva y la deja en la rejilla de 2 decimales. Radios en [0.5,50] y centros recortados
// para que la forma entera (con su radio) quepa en la caja 0..100: así sanear dos veces no cambia nada.
function cleanPrim(p) {
  if (!p || typeof p !== 'object' || !TYPES.includes(p.t) || !Array.isArray(p.n)) return null;
  if (!(p.color === 'ink' || PALETTE_KEYS.includes(p.color))) return null;
  if (!okLen(p.t, p.n.length) || !p.n.every(v => typeof v === 'number' && Number.isFinite(v))) return null;
  let n;
  if (ROLES[p.t]) {
    const rx = r2(clamp(p.n[2], 0.5, 50)), ry = p.t === 'ellipse' ? r2(clamp(p.n[3], 0.5, 50)) : rx;
    n = [r2(clamp(p.n[0], rx, 100 - rx)), r2(clamp(p.n[1], ry, 100 - ry)), ...p.n.slice(2).map(v => r2(clamp(v, 0.5, 50)))];
  } else n = p.n.map(v => r2(clamp(v, 0, 100)));
  return { t: p.t, n, color: p.color };
}

// Caja ocupada por las formas de alto nivel (los círculos y elipses cuentan con su radio), en la rejilla de 2 decimales.
function bbox(prims) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, r2(x)); x1 = Math.max(x1, r2(x)); y0 = Math.min(y0, r2(y)); y1 = Math.max(y1, r2(y)); };
  for (const { t, n } of prims) {
    if (t === 'circle' || t === 'dot') { add(n[0] - n[2], n[1] - n[2]); add(n[0] + n[2], n[1] + n[2]); }
    else if (t === 'ellipse') { add(n[0] - n[2], n[1] - n[3]); add(n[0] + n[2], n[1] + n[3]); }
    else for (let i = 0; i < n.length; i += 2) add(n[i], n[i + 1]);
  }
  return { x0, y0, x1, y1 };
}
// Aplica f a cada número según su papel ('x', 'y' o 'r') y vuelve a la rejilla de 2 decimales.
const mapPrims = (prims, f) => prims.map(p => { const rs = roles(p); return { ...p, n: p.n.map((v, i) => r2(f(v, rs[i][0]))) }; });

// Autoajuste en banda ground. Entra con todas las formas dentro de la caja 0..100 (lo garantiza cleanPrim).
// Si la caja ocupada mide < 40 de alto se escala alrededor de su centro hasta ~80 (sin pasar de 99 de ancho,
// margen para el redondeo) y se mete en x dentro de 0..100; después se baja para que el punto más bajo toque
// y=100. Nunca se recorta al final: los desplazamientos ya dejan todo dentro, y el resultado es un punto fijo.
function fitGround(prims) {
  let b = bbox(prims);
  const h = b.y1 - b.y0, w = b.x1 - b.x0;
  if (h < 40) {
    // Sin suelo para h: el resultado mide ~80 de alto o ~99 de ancho, y la segunda pasada ya no reescala.
    const k = Math.min(h > 0 ? 80 / h : Infinity, w > 0 ? 99 / w : Infinity);
    if (Number.isFinite(k) && k > 1.05) {
      const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      prims = mapPrims(prims, (v, r) => (r === 'x' ? cx + (v - cx) * k : r === 'y' ? cy + (v - cy) * k : v * k));
      b = bbox(prims);
      const dx = b.x0 < 0 ? -b.x0 : b.x1 > 100 ? 100 - b.x1 : 0;
      if (dx) prims = mapPrims(prims, (v, r) => (r === 'x' ? v + dx : v));
    }
  }
  const dy = r2(100 - bbox(prims).y1);
  return dy ? mapPrims(prims, (v, r) => (r === 'y' ? v + dy : v)) : prims;
}

/** Sanea la salida del modelo. Devuelve la figura limpia, o null si no sirve (no se cachea). */
export function sanitizeFigure(raw) {
  if (!raw || typeof raw !== 'object' || !STATUSES.includes(raw.status)) return null;
  const canonical = typeof raw.canonical === 'string' ? raw.canonical.trim().toLowerCase().slice(0, 40) : '';
  if (!canonical) return null;
  const band = BANDS.includes(raw.band) ? raw.band : 'ground';
  const size = Math.round(clamp(Number.isFinite(raw.size) ? raw.size : 120, 40, 400));
  let layer = [0, 1, 2].includes(raw.layer) ? raw.layer : 1;
  if (layer === 0 && size < 250) layer = 1;
  const main = PALETTE_KEYS.includes(raw.main) ? raw.main : 'none';
  const base = { status: raw.status, canonical, band, size, layer, main, prims: [] };
  if (raw.status !== 'ok') return base;
  let prims = (Array.isArray(raw.prims) ? raw.prims : []).map(cleanPrim).filter(Boolean).slice(0, MAX_PRIMS);
  if (prims.length < 2 || !prims.some(p => !THIN.has(p.t))) return null;
  if (band === 'ground') prims = fitGround(prims);
  return { ...base, prims };
}

const pairs = n => Array.from({ length: n.length / 2 }, (_, i) => [n[2 * i], n[2 * i + 1]]);
// Cadena de Bézier cuadráticas → puntos (SEG_PTS por tramo): así el bamboleo, el trazo animado y el relleno no cambian.
export function quadPts(n) {
  const out = [[n[0], n[1]]];
  for (let i = 2; i + 3 < n.length; i += 4) {
    const [x0, y0] = [n[i - 2], n[i - 1]], [cx, cy, x1, y1] = n.slice(i, i + 4);
    for (let k = 1; k <= SEG_PTS; k++) {
      const t = k / SEG_PTS, u = 1 - t;
      out.push([u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1]);
    }
  }
  return out;
}
function expandPrim({ t, n, color }) {
  const fill = P[color];
  if (t === 'blob') { const pts = quadPts(n), [a, z] = [pts[0], pts[pts.length - 1]]; if (a[0] === z[0] && a[1] === z[1]) pts.pop(); return S(pts, fill); }
  if (t === 'curve') return L(quadPts(n), color === 'ink' ? undefined : fill);
  if (t === 'poly') return S(pairs(n), fill);
  if (t === 'circle') return S(circ(n[0], n[1], n[2]), fill);
  if (t === 'ellipse') return S(ell(n[0], n[1], n[2], n[3]), fill);
  if (t === 'rect') return S(rect(n[0], n[1], n[2], n[3]), fill);
  if (t === 'line') return L(pairs(n), color === 'ink' ? undefined : fill);
  // dot: punto relleno sin contorno del color pedido (ojos de tinta, brillos blancos, mejillas rosas)
  return { pts: circ(n[0], n[1], n[2], 14), fill, closed: true, nostroke: true };
}

/** Convierte una figura saneada en una definición como las de FIG. */
export function expandFigure(fig) {
  return { band: fig.band, size: fig.size, layer: fig.layer, main: fig.main, draw: () => fig.prims.map(expandPrim) };
}

// Conceptos: minúsculas y sin tildes como norm() de vocab.js, y singular ingenuo palabra a palabra.
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const VOWEL = /[aeiou]/;
// Singulares que acaban en -s y no se tocan (ya normalizados: sin tildes, ñ → n).
const KEEP = new Set(['autobus', 'microbus', 'trolebus', 'paraguas', 'tres', 'pais', 'dios', 'cactus', 'virus', 'ciempies',
  'ananas', 'cumpleanos', 'arcoiris', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'crisis', 'oasis', 'iris',
  'tenis', 'atlas', 'cosmos', 'caries', 'lejos', 'abrelatas', 'sacapuntas', 'saltamontes']);
// Una pasada de las reglas ingenuas; ninguna deja una raíz de menos de 3 letras.
function strip(w) {
  if (w.endsWith('ces') && w.length >= 5) return w.slice(0, -3) + 'z';
  if (w.endsWith('es') && w.length >= 5 && !VOWEL.test(w[w.length - 3])) return w.slice(0, -2);
  if (w.endsWith('s') && w.length >= 4 && VOWEL.test(w[w.length - 2])) return w.slice(0, -1);
  return w;
}
// Se aplica hasta que no cambie (o llegue a una excepción): así normalizar dos veces da lo mismo.
function singular(w) {
  for (let next; !KEEP.has(w) && (next = strip(w)) !== w;) w = next;
  return w;
}
export const normalizeConcept = text => norm(String(text)).replace(/[^a-zñ ]+/g, ' ').split(/\s+/).filter(Boolean).map(singular).join(' ');

/** Concepto aceptable: 2–40 caracteres de letras, ñ y espacios; máximo 3 palabras tras normalizar. */
export function isValidConcept(text) {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (t.length < 2 || t.length > 40 || !/^[a-zñáéíóúü ]+$/i.test(t)) return false;
  const c = normalizeConcept(t);
  return c.length >= 2 && c.split(' ').length <= 3;
}

export const figureKey = concept => `fig:${FORMAT_VERSION}:${concept}`;
export const aliasKey = concept => `alias:${FORMAT_VERSION}:${concept}`;

// Detalle de forma (spec §5.5, §5.8, §5.9): "con tres ojos", "sombrero, capa". Entra con ≤80 caracteres de letras,
// cifras, espacios y comas. La clave de caché va por trozos (separados por comas o por "y"): cada trozo con sus palabras
// normalizadas EN ORDEN y sin palabras vacías (el número sigue con su sustantivo), y los trozos ordenados; máx. 60.
// Así "tres ojos y un sombrero" = "sombrero, tres ojos", pero "tres ojos, dos alas" ≠ "dos ojos, tres alas".
export const DETAIL_STOP = new Set(['con', 'de', 'del', 'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'y', 'e', 'o', 'en', 'su', 'sus',
  'que', 'muy', 'al', 'a', 'lleva', 'llevaba', 'tenia', 'tiene', 'tienen', 'tenian', 'era', 'es']);
export const MAX_DETAIL = 80;
export function isValidDetail(text) {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  return t.length >= 2 && t.length <= MAX_DETAIL && /^[a-zñáéíóúü0-9 ,]+$/i.test(t) && normalizeDetail(t).length > 0;
}
const segWords = seg => seg.split(/\s+/).filter(w => w && !DETAIL_STOP.has(w));
const segments = d => norm(String(d)).replace(/[^a-zñ0-9 ,]+/g, ' ').split(/,|\s(?:y|e)\s/).map(seg => segWords(seg).join(' ')).filter(Boolean);
/** Texto limpio para el modelo: minúsculas, sin tildes, en su orden (lo que se dibuja). */
export const cleanDetail = d => norm(String(d)).replace(/[^a-zñ0-9 ,]+/g, ' ').replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ').replace(/^[ ,]+|[ ,]+$/g, '');
/** Parte de la clave: trozos normalizados, sin repetir, ordenados, unidos por ", "; se quitan trozos del final hasta caber
 *  en 60 (y si un solo trozo no cabe, se recorta por palabras). Idempotente. */
export function normalizeDetail(d) {
  const segs = [...new Set(segments(d))].sort();
  while (segs.length > 1 && segs.join(', ').length > 60) segs.pop();
  if (segs.length === 1) { const w = segs[0].split(' '); while (w.join(' ').length > 60) w.pop(); segs[0] = w.join(' '); }
  return segs.filter(Boolean).join(', ');
}
/** Clave de una variante: `concepto|detalle` (en KV va como fig:v2:concepto|detalle; en el navegador, g:concepto|detalle). */
export const variantOf = (concept, detail) => `${concept}|${normalizeDetail(detail)}`;
