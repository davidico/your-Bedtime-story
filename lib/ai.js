// Cliente IA del navegador (spec §5.3, §5.8–§5.10): pide figuras al Worker con el código de familia,
// guarda una caché L1 (memoria + storage) y pasa a modo local ante 401 (código malo) o 429 (pausa).
// Lo ya aprendido (L1) se sigue sirviendo sin red aunque la IA esté en pausa o el código no valga.
import { sanitizeFigure, expandFigure, normalizeConcept } from './figure-format.js';
import { FIG, registerFigure, isBuiltinKey as isBuiltin } from './figures.js';

// L1 lleva su propia versión. v3 = figuras en estilo v2 (curvas): de las L1 viejas solo se pasan los builtin
// (apuntan a figuras hechas a mano, sin estilo de IA); las figuras y negativos viejos se tiran para no mezclar estilos.
// Al subir FORMAT_VERSION hay que subir también esta clave (y añadir la vieja a L1_OLD).
// Espera: 20 s (Sonnet tarda más); si el navegador se cansa, el Worker termina y guarda la figura igualmente.
const CODE_KEY = 'ys:code', L1_KEY = 'ys:fig:v3', L1_OLD = ['ys:fig:v1', 'ys:fig:v2'], L1_MAX = 300, TIMEOUT_MS = 20000;
const NEG_TTL = 24 * 3600 * 1000; // un negativo en L1 caduca a las 24 h (los positivos no caducan)
const NEGATIVE = new Set(['not_drawable', 'blocked']);
const ERROR = Object.freeze({ status: 'error' });
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Clave de FIG hecha a mano para un canónico ('Árbol', 'perros' → 'arbol', 'perro'), o null.
const builtinOf = c => [plain(c), normalizeConcept(c)].find(isBuiltin) || null;

export function createAI({ fetchImpl = (...a) => fetch(...a), storage = null, apiBase = '', now = Date.now, timeoutMs = TIMEOUT_MS, defaultCode = '' } = {}) {
  // storage opcional: nulo o que lanza (modo privado) → solo memoria
  const get = k => { try { return storage ? storage.getItem(k) : null; } catch { return null; } };
  const set = (k, v) => { try { storage && storage.setItem(k, v); } catch { /* solo memoria */ } };
  const del = k => { try { storage && storage.removeItem(k); } catch { /* solo memoria */ } };

  // rejected: el Worker dijo 401. Solo en memoria: el código guardado no se borra (lo cambia o quita la persona adulta).
  // defaultCode: código público para cuando la app está abierta a todos (sin código guardado)
  const fallback = String(defaultCode || '').trim();
  let code = (get(CODE_KEY) || fallback).trim(), pausedUntil = 0, rejected = false;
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

  async function request(concept, word) {
    const sentCode = code; // un 401 tardío de un código ya cambiado no rechaza el nuevo
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${apiBase}/api/figure`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'X-Family-Code': sentCode },
        body: JSON.stringify({ concept, word: word ?? concept }),
      });
      if (res.status === 401) { if (sentCode === code && !rejected) { rejected = true; notify(); } return ERROR; }
      if (res.status === 429) {
        const s = Number(res.headers.get('Retry-After'));
        pausedUntil = now() + (Number.isFinite(s) && s > 0 ? s : 60) * 1000;
        return ERROR;
      }
      if (!res.ok) return ERROR;
      const data = await res.json();
      if (!data || typeof data.key !== 'string' || !data.key) return ERROR;
      const entry = data.status === 'ok' ? { status: 'ok', key: data.key, figure: sanitizeFigure(data.figure) }
        : NEGATIVE.has(data.status) ? { status: data.status, key: data.key, at: now() } : { status: data.status, key: data.key };
      const out = settle(entry);
      if (!out) return ERROR; // figura inválida o builtin desconocido: no se cachea
      remember(concept, entry);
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
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    setCode(c) {
      const own = String(c ?? '').trim(); pausedUntil = 0; rejected = false;
      own ? set(CODE_KEY, own) : del(CODE_KEY);
      code = own || fallback;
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
  };
  return ai;
}
