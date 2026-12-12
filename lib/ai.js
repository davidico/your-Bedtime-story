// Cliente IA del navegador (spec §5.3, §5.8–§5.10): pide figuras al Worker con el código de familia,
// guarda una caché L1 (memoria + storage) y pasa a modo local ante 401 (código malo) o 429 (pausa).
// Lo ya aprendido (L1) se sigue sirviendo sin red aunque la IA esté en pausa o el código no valga.
import { sanitizeFigure, expandFigure, normalizeConcept, isValidConcept, isValidDetail, normalizeDetail, cleanDetail } from './figure-format.js';
import { FIG, registerFigure, isBuiltinKey as isBuiltin } from './figures.js';
import { sanitizeOps } from './understand-format.js';

// L1 lleva su propia versión. v3 = figuras en estilo v2 (curvas): de las L1 viejas solo se pasan los builtin
// (apuntan a figuras hechas a mano, sin estilo de IA); las figuras y negativos viejos se tiran para no mezclar estilos.
// Al subir FORMAT_VERSION hay que subir también esta clave (y añadir la vieja a L1_OLD).
// Espera: 20 s (Sonnet tarda más); si el navegador se cansa, el Worker termina y guarda la figura igualmente.
const CODE_KEY = 'ys:code', L1_KEY = 'ys:fig:v3', L1_OLD = ['ys:fig:v1', 'ys:fig:v2'], L1_MAX = 300, TIMEOUT_MS = 20000;
const UNDERSTAND_MS = 4000; // la comprensión llega tarde o no llega: a los 4 s se abandona en silencio
const NEG_TTL = 24 * 3600 * 1000; // un negativo en L1 caduca a las 24 h (los positivos no caducan)
const NEGATIVE = new Set(['not_drawable', 'blocked']);
const ERROR = Object.freeze({ status: 'error' });
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Clave de FIG hecha a mano para un canónico ('Árbol', 'perros' → 'arbol', 'perro'), o null.
const builtinOf = c => [plain(c), normalizeConcept(c)].find(isBuiltin) || null;

export function createAI({ fetchImpl = (...a) => fetch(...a), storage = null, apiBase = '', now = Date.now, timeoutMs = TIMEOUT_MS, defaultCode = '',
  understandMs = UNDERSTAND_MS } = {}) {
  // storage opcional: nulo o que lanza (modo privado) → solo memoria
  const get = k => { try { return storage ? storage.getItem(k) : null; } catch { return null; } };
  const set = (k, v) => { try { storage && storage.setItem(k, v); } catch { /* solo memoria */ } };
  const del = k => { try { storage && storage.removeItem(k); } catch { /* solo memoria */ } };

  // rejected: el Worker dijo 401. Solo en memoria: el código guardado no se borra (lo cambia o quita la persona adulta).
  // defaultCode: código público para cuando la app está abierta a todos (sin código guardado)
  const fallback = String(defaultCode || '').trim();
  // pausa propia de la comprensión: un 429 por frases muy seguidas no para las figuras
  // y otra de las variantes: su tope diario (60) no para las figuras base
  let own = (get(CODE_KEY) || '').trim() !== ''; // un código propio (no el público)
  let code = (get(CODE_KEY) || fallback).trim(), pausedUntil = 0, rejected = false, understandPaused = 0, variantPaused = 0;
  const listeners = new Set();
  const notify = () => { const st = ai.codeStatus(); listeners.forEach(fn => { try { fn(st); } catch { /* nada */ } }); };
  // L1: concepto → { status, key?, figure?, at? (fecha de un negativo) }, en orden de inserción (los conceptos son letras: nunca claves numéricas)
  const l1 = new Map();
  try { for (const [c, e] of Object.entries(JSON.parse(get(L1_KEY) || '{}'))) if (e && e.status) l1.set(c, e); } catch { /* L1 corrupta: vacía */ }
  // L1 vieja: solo se quedan los builtin que no estén ya; figuras del estilo anterior y negativos se tiran
  for (const k of L1_OLD) {
    const raw = get(k); if (raw === null) continue;
    try { for (const [c, e] of Object.entries(JSON.parse(raw))) if (e && e.status === 'builtin' && !l1.has(c)) l1.set(c, e); } catch { /* corrupta */ }
    while (l1.size > L1_MAX) l1.delete(l1.keys().next().value);
    del(k); set(L1_KEY, JSON.stringify(Object.fromEntries(l1)));
  }
  // negativo caducado (o sin fecha): cuenta como fallo de caché y se vuelve a pedir
  const stale = e => NEGATIVE.has(e.status) && !(Number.isFinite(e.at) && now() - e.at < NEG_TTL);
  const inflight = new Map();

  const remember = (concept, entry) => {
    l1.delete(concept); l1.set(concept, entry);
    while (l1.size > L1_MAX) l1.delete(l1.keys().next().value); // sale lo más antiguo
    set(L1_KEY, JSON.stringify(Object.fromEntries(l1)));
  };
  const forget = concept => { l1.delete(concept); set(L1_KEY, JSON.stringify(Object.fromEntries(l1))); };

  // Convierte una entrada (de red o de L1) en el resultado; registra la figura generada si hace falta.
  function settle(entry) {
    // variante con detalle: se registra como g:<concepto>|<detalle> (nunca builtin: es un dibujo nuevo)
    if (entry.detail) {
      if (entry.status !== 'ok') return NEGATIVE.has(entry.status) ? { status: entry.status } : null;
      const fig = sanitizeFigure(entry.figure);
      if (!fig || fig.status !== 'ok' || !isValidConcept(entry.key)) return null;
      const key = `g:${entry.key}|${entry.detail}`;
      if (!Object.hasOwn(FIG, key)) registerFigure(key, expandFigure(fig));
      return { status: 'ok', key };
    }
    if (entry.status === 'ok') {
      const fig = sanitizeFigure(entry.figure);
      if (!fig || fig.status !== 'ok') return null;
      // un ok cuyo canónico es una figura hecha a mano se dibuja con la de mano (nunca una segunda versión, A4)
      const own = builtinOf(fig.canonical); if (own) return { status: 'builtin', key: own };
      const key = 'g:' + fig.canonical; // la clave sale del canónico saneado, no del key de la respuesta
      if (!Object.hasOwn(FIG, key)) registerFigure(key, expandFigure(fig));
      return { status: 'ok', key };
    }
    if (entry.status === 'builtin') { const own = builtinOf(entry.key); return own ? { status: 'builtin', key: own } : null; }
    if (entry.status === 'not_drawable' || entry.status === 'blocked') return { status: entry.status };
    return null;
  }

  const retryAfter = res => { const s = Number(res.headers.get('Retry-After')); return now() + (Number.isFinite(s) && s > 0 ? s : 60) * 1000; };
  const reject = sentCode => { if (sentCode === code && !rejected) { rejected = true; notify(); } };

  // detail (opcional): variante; `l1key` es entonces concepto|detalle normalizado
  async function request(concept, word, detail = '', l1key = concept) {
    const sentCode = code; // un 401 tardío de un código ya cambiado no rechaza el nuevo
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${apiBase}/api/figure`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'X-Family-Code': sentCode },
        body: JSON.stringify(detail ? { concept, word: word ?? concept, detail } : { concept, word: word ?? concept }),
      });
      if (res.status === 401) { reject(sentCode); return ERROR; }
      if (res.status === 429) { if (detail) variantPaused = retryAfter(res); else pausedUntil = retryAfter(res); return ERROR; }
      if (!res.ok) return ERROR;
      const data = await res.json();
      if (!data || typeof data.key !== 'string' || !data.key) return ERROR;
      // variante: la clave es lo pedido (concepto + detalle normalizado), no lo que diga la respuesta
      const variant = detail ? { key: concept, detail: normalizeDetail(detail) } : null;
      if (variant && data.variant !== variant.detail) return ERROR;
      const entry = data.status === 'ok' ? { status: 'ok', key: data.key, figure: sanitizeFigure(data.figure), ...variant }
        : NEGATIVE.has(data.status) ? { status: data.status, key: data.key, at: now(), ...variant } : { status: data.status, key: data.key, ...variant };
      const out = settle(entry);
      if (!out) return ERROR; // figura inválida o builtin desconocido: no se cachea
      remember(l1key, entry);
      return out;
    } catch { return ERROR; } finally { clearTimeout(timer); }
  }

  const ai = {
    enabled: () => !!code && !rejected && now() >= pausedUntil,
    // hasta cuándo dura la pausa de un 429 (0 si no hay): la página /semilla lo usa para parar y decir hasta cuándo
    pausedUntil: () => (now() < pausedUntil ? pausedUntil : 0),
    getCode: () => code,
    // 'none' sin código, 'rejected' si el Worker no lo acepta, 'ok' si no
    codeStatus: () => (!code ? 'none' : rejected ? 'rejected' : 'ok'),
    // true si este dispositivo guardó un código propio; false con el público o sin código (el código nunca se enseña)
    hasOwnCode: () => own,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    setCode(c) {
      const mine = String(c ?? '').trim(); pausedUntil = 0; rejected = false;
      mine ? set(CODE_KEY, mine) : del(CODE_KEY);
      code = mine || fallback; own = !!mine;
      notify();
    },
    // Síncrono: el resultado si el concepto ya está en L1 (sin red), o null.
    cached(concept) {
      const hit = l1.get(concept); if (!hit) return null;
      const out = stale(hit) ? null : settle(hit); if (!out) forget(concept);
      return out;
    },
    // concept: clave de caché (ya normalizada); word: palabra original, viaja para que el Worker la vea tal cual
    figure(concept, word) {
      const out = ai.cached(concept); if (out) return Promise.resolve(out);
      if (!ai.enabled()) return Promise.resolve(ERROR);
      if (!inflight.has(concept)) inflight.set(concept, request(concept, word).finally(() => inflight.delete(concept)));
      return inflight.get(concept);
    },
    // Variante con detalle (§5.5 op detail): misma caché L1 bajo 'concepto|detalle normalizado'. Síncrona: o null.
    cachedVariant(concept, detail) {
      const det = normalizeDetail(detail); if (!det) return null;
      return ai.cached(`${concept}|${det}`);
    },
    variant(concept, detail, word) {
      if (!isValidConcept(concept) || !isValidDetail(detail)) return Promise.resolve(ERROR);
      const l1key = `${concept}|${normalizeDetail(detail)}`;
      const out = ai.cached(l1key); if (out) return Promise.resolve(out);
      if (!ai.enabled() || now() < variantPaused) return Promise.resolve(ERROR);
      if (!inflight.has(l1key)) inflight.set(l1key, request(concept, word, cleanDetail(detail), l1key).finally(() => inflight.delete(l1key)));
      return inflight.get(l1key);
    },
    // Comprensión de la frase (§5.5): {ops} ya saneadas contra las entidades enviadas, o null ante cualquier fallo (silencio).
    // 4 s como mucho. Un 401 marca el código como rechazado (es el mismo código); un 429 pausa solo la comprensión.
    async understand(payload) {
      if (!ai.enabled() || now() < understandPaused) return null;
      const sentCode = code, ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), understandMs);
      try {
        const res = await fetchImpl(`${apiBase}/api/understand`, {
          method: 'POST', signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json', 'X-Family-Code': sentCode },
          body: JSON.stringify(payload),
        });
        if (res.status === 401) { reject(sentCode); return null; }
        if (res.status === 429) { understandPaused = retryAfter(res); return null; }
        if (!res.ok) return null;
        const data = await res.json();
        return data && Array.isArray(data.ops) ? { ops: sanitizeOps(data.ops, payload.entities, { sentence: payload.sentence }) } : null;
      } catch { return null; } finally { clearTimeout(timer); }
    },
  };
  return ai;
}
