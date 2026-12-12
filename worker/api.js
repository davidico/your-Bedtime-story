// POST /api/figure y /api/understand (spec §5.2, §5.5, §5.8, §5.9): los mismos controles en orden fijo (método, origen,
// tamaño, código, límite por minuto, validación); luego figura (lista negra, caché en KV, tope diario) o comprensión.
// Privacidad: nunca se registra el cuerpo (ni concepto, ni frase, ni nombres). En KV solo figuras, variantes, alias,
// negativos y el contador; /api/understand no toca KV.
import { sanitizeFigure, normalizeConcept, isValidConcept, figureKey, aliasKey, isValidDetail, normalizeDetail, cleanDetail } from '../lib/figure-format.js';
import { isBuiltinKey } from '../lib/figures.js';
import { validateUnderstandInput, sanitizeOps, stripNames } from '../lib/understand-format.js';
import { isBlocked, isBlockedSentence } from './blocklist.js';
import { builtinReference, figureReference } from './reference.js';

const MAX_BODY = 2048, NEG_TTL = 2592000, VARIANT_TTL = 7776000, COUNT_TTL = 172800, DEFAULT_CAP = 300;
const DEFAULT_VARIANT_CAP = 60, DEFAULT_UNDERSTAND_CAP = 3000, UND_FLUSH = 20;
const ROUTES = { '/api/figure': 'figure', '/api/understand': 'understand' };
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
});
const list = s => (typeof s === 'string' ? s.split(',').map(x => x.trim()).filter(Boolean) : null);
// Minúsculas y sin tildes, sin singularizar (la palabra que ve el modelo).
const plain = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
// Respuesta pública: la figura solo viaja si se dibuja.
const reply = f => json(f.status === 'ok' ? { status: 'ok', key: f.canonical, figure: f } : { status: f.status, key: f.canonical });
const negative = concept => ({ status: 'blocked', canonical: concept, band: 'ground', size: 120, layer: 1, main: 'none', prims: [] });
// Escritura de caché que no tumba la respuesta: si KV falla, se devuelve el resultado igualmente.
const safePut = async (kv, ...args) => { try { await kv.put(...args); } catch { /* caché opcional */ } };

// Lee el cuerpo por trozos y corta en cuanto pasa de MAX_BODY (sirve también sin Content-Length). null = demasiado grande.
async function readBody(request) {
  if (!request.body) return '';
  const reader = request.body.getReader(), dec = new TextDecoder();
  let total = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY) { try { await reader.cancel(); } catch { /* nada */ } return null; }
    text += dec.decode(value, { stream: true });
  }
  return text + dec.decode();
}

async function readFig(kv, key) {
  try { const v = await kv.get(key, 'json'); return v ? sanitizeFigure(v) : null; } catch { return null; }
}
// Guarda la figura bajo su canónico; los negativos caducan a los 30 días, los positivos no.
const putFig = (kv, f) => safePut(kv, figureKey(f.canonical), JSON.stringify(f), f.status === 'ok' || f.status === 'builtin' ? undefined : { expirationTtl: NEG_TTL });

// Clave de FIG hecha a mano para un canónico del modelo ('Árbol', 'perros' → 'arbol', 'perro'), o null.
const builtinOf = c => [plain(c), normalizeConcept(c)].find(isBuiltinKey) || null;

/** Atiende /api/*. `deps.generate(word, opts?)` devuelve la salida cruda del modelo de figuras (o null);
 *  `deps.understand(input)` la de la comprensión ({ops} o null). `ctx.waitUntil` (opcional) deja terminar generación y
 *  guardado de una figura aunque el navegador ya se haya ido (aborta a los 20 s). */
export async function handleApi(request, env, { generate, understand } = {}, ctx) {
  if (request.method !== 'POST') return json({ status: 'error' }, 405, { Allow: 'POST' });
  const route = ROUTES[new URL(request.url).pathname];
  if (!route) return json({ status: 'error' }, 404);
  // 2. Origen permitido (si hay lista).
  const origins = list(env.ALLOWED_ORIGINS); // vacía = sin comprobar
  if (origins?.length && !origins.includes(request.headers.get('Origin'))) return json({ status: 'error' }, 403);
  // 3. Tamaño: primero la cabecera, luego los bytes reales.
  if (Number(request.headers.get('Content-Length')) > MAX_BODY) return json({ status: 'error' }, 413);
  const text = await readBody(request);
  if (text === null) return json({ status: 'error' }, 413);
  // 4. Código de familia (también el público, si está en FAMILY_CODES).
  const code = request.headers.get('X-Family-Code') || '';
  if (!code || !(list(env.FAMILY_CODES) || []).includes(code)) return json({ status: 'error' }, 401);
  // 5. Límite por minuto (código + IP), uno por ruta. Sin binding solo se sigue con MOCK_AI=1 (desarrollo local); si no, 503.
  const limiter = route === 'figure' ? env.FIGURE_LIMITER : env.UNDERSTAND_LIMITER;
  if (!limiter) { if (env.MOCK_AI !== '1') return json({ status: 'error' }, 503, { 'Retry-After': '60' }); }
  else {
    const { success } = await limiter.limit({ key: `${code}:${ipKey(request.headers.get('CF-Connecting-IP') || '')}` });
    if (!success) return json({ status: 'error' }, 429, { 'Retry-After': '60' });
  }
  // 6. Validación: JSON.
  let body;
  try { body = JSON.parse(text); } catch { return json({ status: 'error' }, 400); }
  if (route === 'understand') return understandRoute(body, env, understand, ctx);
  return figureRoute(body, env, generate, ctx);
}

// IPv6: una casa suele tener un /64 entero, así que el límite va por prefijo (las 4 primeras partes); IPv4, tal cual.
export function ipKey(ip) {
  if (!ip.includes(':')) return ip;
  const v4 = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i); if (v4) return v4[1]; // IPv4 mapeada: es esa IPv4
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return full.slice(0, 4).map(h => h.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

// Tope diario de comprensiones (aproximado): cada isolate lleva su cuenta en memoria y la suma a KV
// (`count:und:<fecha UTC>`) cada 20 llamadas, así no cuesta una escritura por frase. Se lee KV una vez por isolate y día.
// Si KV falla, se sigue (la comprensión es barata y ya tiene el límite por minuto).
let und = { date: '', seen: null, pending: 0 };
export const _resetUnderstandTally = () => { und = { date: '', seen: null, pending: 0 }; }; // solo pruebas
async function understandBudget(kv, env, ctx) {
  const date = new Date().toISOString().slice(0, 10), key = `count:und:${date}`;
  if (und.date !== date) und = { date, seen: null, pending: 0 };
  if (und.seen === null) { try { und.seen = Number(await kv.get(key)) || 0; } catch { und.seen = 0; } }
  const cap = Number(env.UNDERSTAND_DAILY_CAP) > 0 ? Number(env.UNDERSTAND_DAILY_CAP) : DEFAULT_UNDERSTAND_CAP;
  if (und.seen + und.pending >= cap) return false;
  if (++und.pending >= UND_FLUSH) {
    const n = und.pending; und.pending = 0;
    const flush = (async () => {
      try { const cur = Number(await kv.get(key)) || 0; und.seen = cur + n; await kv.put(key, String(cur + n), { expirationTtl: COUNT_TTL }); }
      catch { und.seen += n; }
    })();
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(flush); else await flush;
  }
  return true;
}

// Comprensión: entrada validada, lista negra sobre la frase y la anterior, tope diario, modelo, ops saneadas.
// En KV solo el contador del día; nunca se guarda ni se registra la frase ni un nombre.
async function understandRoute(body, env, understand, ctx) {
  const input = validateUnderstandInput(body);
  if (!input) return json({ status: 'error' }, 400);
  if (isBlockedSentence(input.sentence) || isBlockedSentence(input.previous)) return json({ ops: [] });
  if (!(await understandBudget(env.FIGURES, env, ctx))) return json({ ops: [] }); // tope del día: silencio
  let raw = null;
  try { raw = typeof understand === 'function' ? await understand(input) : null; } catch { raw = null; }
  if (!raw) return json({ status: 'error' }, 502);
  // las ops que traen palabras de la lista negra (sustantivo, detalle o nombre) se caen
  const ops = sanitizeOps(raw, input.entities, { sentence: input.sentence }).filter(o => !isBlocked(`${o.noun} ${o.detail} ${o.name}`));
  return json({ ops });
}

async function figureRoute(body, env, generate, ctx) {
  // Concepto válido. La palabra original solo se acepta si se normaliza al mismo concepto
  // (si no, una familia podría escribir alias o negativos bajo conceptos ajenos); si no, se usa el concepto.
  if (!body || typeof body !== 'object' || !isValidConcept(body.concept)) return json({ status: 'error' }, 400);
  const concept = normalizeConcept(body.concept);
  const w = typeof body.word === 'string' ? plain(body.word) : '';
  const word = isValidConcept(w) && normalizeConcept(w) === concept ? w : concept;
  // Detalle opcional (variante, fase 1b): ≤80 caracteres de letras, cifras, espacios y comas.
  let det = '', detail = '';
  if (body.detail !== undefined && body.detail !== '') {
    // sin nombres propios en la caché global: fuera toda palabra con mayúscula ("collar de Toby" → "collar")
    const d = isValidDetail(body.detail) ? stripNames(body.detail, new Set(), { allCaps: true }) : '';
    if (!d) return json({ status: 'error' }, 400);
    det = normalizeDetail(d); detail = cleanDetail(d);
  }
  const kv = env.FIGURES;
  // 7. Lista negra: blocked sin llamar al modelo y sin escribir en KV (mirarla es gratis; así no se gasta cuota de escrituras).
  if (isBlocked(concept) || (det && isBlocked(det))) return json(det ? { status: 'blocked', key: concept, variant: det } : { status: 'blocked', key: concept });
  if (det) return variantRoute(kv, env, concept, word, det, detail, generate, ctx);
  // 8. Caché: alias → figura.
  const canon = (await kv.get(aliasKey(concept)).catch(() => null)) || concept;
  const cached = await readFig(kv, figureKey(canon));
  if (cached) return reply(cached);
  // 9. Tope diario global de generaciones.
  const full = await reserve(kv, env.DAILY_FIGURE_CAP, DEFAULT_CAP, 'fig'); if (full) return full;
  // 10–12. Generar, sanear y guardar; bajo waitUntil, para que una figura lenta ya pagada quede en caché.
  const work = generateAndStore(kv, concept, word, generate);
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work.catch(() => {}));
  const fig = await work;
  if (!fig) return json({ status: 'error' }, 502);
  // 13. Respuesta.
  return reply(fig);
}

// Reserva un hueco del tope diario ANTES de generar: si KV no deja escribir, no se genera (el tope nunca falla abierto).
// Contador aproximado: leer y escribir no es atómico (spec §5.9); dos peticiones a la vez pueden contar una. null = adelante.
// `kind`: 'fig' (figuras base) o 'var' (variantes con detalle, con su propio tope).
async function reserve(kv, capVar, def, kind) {
  const now = new Date(), countKey = `count:${kind}:${now.toISOString().slice(0, 10)}`;
  const cap = Number(capVar) > 0 ? Number(capVar) : def;
  let count;
  try { count = Number(await kv.get(countKey)) || 0; } catch { return json({ status: 'error' }, 503, { 'Retry-After': '60' }); }
  if (count >= cap) {
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return json({ status: 'error' }, 429, { 'Retry-After': String(Math.max(1, Math.ceil((midnight - now) / 1000))) });
  }
  try { await kv.put(countKey, String(count + 1), { expirationTtl: COUNT_TTL }); }
  catch { return json({ status: 'error' }, 503, { 'Retry-After': '60' }); }
  return null;
}

// Variante con detalle (§5.5, §5.8, decisión 25): clave fig:v2:<concepto>|<detalle normalizado>, 90 días. La figura base
// (hecha a mano o ya generada) viaja como referencia. Nunca es builtin: con detalle siempre se dibuja una variante.
const replyVariant = (f, concept, det) => json(f.status === 'ok' ? { status: 'ok', key: concept, variant: det, figure: f } : { status: f.status, key: concept, variant: det });
async function variantRoute(kv, env, concept, word, det, detail, generate, ctx) {
  const key = figureKey(`${concept}|${det}`);
  const cached = await readFig(kv, key);
  if (cached) return replyVariant(cached, concept, det);
  const full = await reserve(kv, env.VARIANT_DAILY_CAP, DEFAULT_VARIANT_CAP, 'var'); if (full) return full; // tope propio
  const own = builtinOf(concept);
  let reference = own ? builtinReference(own) : '';
  if (!own) {
    const canon = (await kv.get(aliasKey(concept)).catch(() => null)) || concept;
    reference = figureReference(await readFig(kv, figureKey(canon)));
  }
  const work = (async () => {
    let fig = null;
    try { fig = sanitizeFigure(await generate(word, { detail, reference })); } catch { fig = null; }
    if (!fig || fig.status === 'builtin') return null; // con detalle, builtin no sirve: no se cachea
    fig = { ...fig, canonical: concept };
    await safePut(kv, key, JSON.stringify(fig), { expirationTtl: fig.status === 'ok' ? VARIANT_TTL : NEG_TTL });
    return fig;
  })();
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work.catch(() => {}));
  const fig = await work;
  return fig ? replyVariant(fig, concept, det) : json({ status: 'error' }, 502);
}

async function generateAndStore(kv, concept, word, generate) {
  // 10. Generar y sanear. La llamada ya cuenta para el tope aunque falle (ya ha costado).
  let fig = null;
  try { fig = sanitizeFigure(await generate(word)); } catch { fig = null; }
  if (!fig) return null;
  const own = fig.status === 'ok' || fig.status === 'builtin' ? builtinOf(fig.canonical) : null;
  if (own) fig = { ...fig, status: 'builtin', canonical: own, main: 'none', prims: [] }; // nunca una 2.ª versión de una figura de mano (A4)
  else if (fig.status === 'builtin') return null; // builtin con una clave que no es de FIG
  else if (fig.status === 'ok') {
    // El canónico del modelo se normaliza como un concepto; si no vale, se usa el pedido.
    const c = normalizeConcept(fig.canonical);
    fig = { ...fig, canonical: isValidConcept(c) ? c : concept };
    if (isBlocked(fig.canonical)) fig = negative(concept);
  } else fig = { ...fig, canonical: concept }; // negativos: solo bajo lo pedido, nunca tapan otra palabra
  // 11. Positivo con otro canónico: se guarda bajo el canónico (si ya había figura, manda la guardada: no se regeneran)
  // y 12. alias del pedido al canónico. Un negativo ajeno bajo el canónico no se sirve: la figura queda solo bajo lo pedido.
  if (fig.canonical !== concept && own) { // builtin: siempre bajo su clave de FIG (pisa un negativo viejo sin sentido)
    await putFig(kv, fig); await safePut(kv, aliasKey(concept), fig.canonical); return fig;
  }
  if (fig.canonical !== concept) {
    const existing = await readFig(kv, figureKey(fig.canonical));
    if (existing && existing.status !== 'ok' && existing.status !== 'builtin') fig = { ...fig, canonical: concept };
    else {
      if (existing) fig = existing; else await putFig(kv, fig);
      await safePut(kv, aliasKey(concept), fig.canonical);
      return fig;
    }
  }
  await putFig(kv, fig);
  return fig;
}
