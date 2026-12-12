// Siembra de la página /semilla: pide las palabras de una en una por la misma vía que la app (createAI → POST
// /api/figure, con el código de familia), así cada figura queda en L1 de este dispositivo y en la caché global (KV).
// Módulo puro (sin React ni DOM) para poder probarlo con un fetch falso.
import { normalizeConcept } from './figure-format.js';

// 401 código malo, 429 límite (por minuto o diario), 503 servicio caído: se para y se avisa.
export const STOP_STATUSES = [401, 429, 503];

/** Envuelve fetch y recuerda el código HTTP de la última respuesta (0 = sin respuesta: red caída o tiempo agotado). */
export function trackedFetch(fetchImpl) {
  const f = async (...args) => { f.last = 0; const res = await fetchImpl(...args); f.last = res.status; return res; };
  f.last = 0;
  return f;
}

/**
 * Recorre `words` en orden, una petición cada vez. Reanudable: lo que ya está en L1 (o lo dibuja el vocabulario local)
 * se salta sin red. `ai` es un createAI cuyo fetch es `fetch` (un trackedFetch). Entre peticiones de red deja al
 * menos `gapMs` (el Worker admite 20 por minuto por código e IP; los aciertos de KV son muy rápidos).
 * onStep({ i, total, word, concept, state, key }) con state 'local' | 'cached' | 'ok' | 'builtin' | 'not_drawable' |
 * 'blocked' | 'error'. Devuelve { total, done, counts, failed, stopped }; stopped: null, 401, 429, 503 o 'user'.
 */
export async function runSeed({ words, ai, fetch, isLocal = () => false, onStep = () => {}, shouldStop = () => false,
  gapMs = 3500, sleep = ms => new Promise(r => setTimeout(r, ms)), now = Date.now }) {
  const total = words.length, counts = {}, failed = [];
  let done = 0, stopped = null, lastNet = -Infinity;
  for (let i = 0; i < total; i++) {
    if (shouldStop()) { stopped = 'user'; break; }
    const word = words[i], concept = normalizeConcept(word);
    let state, key = null;
    if (isLocal(word)) state = 'local';
    else {
      const hit = ai.cached(concept);
      if (hit) { state = 'cached'; key = hit.key || null; }
      else {
        const wait = lastNet + gapMs - now(); if (wait > 0) await sleep(wait);
        fetch.last = 0;
        const r = await ai.figure(concept, word);
        lastNet = now();
        if (STOP_STATUSES.includes(fetch.last)) { stopped = fetch.last; break; }
        state = r.status; key = r.key || null;
        if (state === 'error') failed.push(word);
      }
    }
    counts[state] = (counts[state] || 0) + 1; done++;
    onStep({ i, total, word, concept, state, key });
  }
  return { total, done, counts, failed, stopped };
}
