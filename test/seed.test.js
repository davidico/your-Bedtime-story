// Siembra (/semilla): runner secuencial con createAI real y un fetch falso por concepto.
import { runSeed, trackedFetch, STOP_STATUSES, pauseMessage } from '@/lib/seed-runner';
import { SEED_WORDS } from '@/lib/seed-words';
import { createAI } from '@/lib/ai';
import { lookupNoun, norm } from '@/lib/vocab';
import { isValidConcept, normalizeConcept } from '@/lib/figure-format';
import { memStorage } from './helpers.js';

const fig = canonical => ({ status: 'ok', canonical, band: 'ground', size: 120, layer: 2, main: 'grey',
  prims: [{ t: 'blob', n: [20, 60, 20, 30, 50, 30, 80, 30, 80, 60, 80, 90, 50, 90, 20, 90, 20, 60], color: 'grey' }, { t: 'dot', n: [40, 50, 2], color: 'ink' }] });
// Worker falso: answers[concepto] = 'ok' | 'not_drawable' | código HTTP (número); lo demás → ok
function setup(answers = {}, storage = memStorage({ 'ys:code': 'abc' }), now) {
  const asked = [];
  const raw = async (url, init) => {
    const { concept } = JSON.parse(init.body); asked.push(concept);
    const a = answers[concept] ?? 'ok';
    if (typeof a === 'number') return new Response(null, { status: a, headers: { 'Retry-After': '60' } });
    return new Response(JSON.stringify(a === 'ok' ? { status: 'ok', key: concept, figure: fig(concept) } : { status: a, key: concept }), { status: 200 });
  };
  const fetch = trackedFetch(raw);
  const ai = createAI({ fetchImpl: fetch, storage, timeoutMs: 60000, ...(now ? { now } : {}) });
  return { asked, fetch, ai, storage };
}
const run = (s, words, extra = {}) => runSeed({ words, ai: s.ai, fetch: s.fetch, gapMs: 0, sleep: async () => {}, ...extra });

test('lista de siembra: 204 palabras válidas y distintas', () => {
  expect(SEED_WORDS).toHaveLength(204);
  expect(SEED_WORDS.every(isValidConcept)).toBe(true);
  expect(new Set(SEED_WORDS.map(normalizeConcept)).size).toBe(204);
});
test('pide de una en una, en orden; lo ya aprendido no se vuelve a pedir (reanudable)', async () => {
  const storage = memStorage({ 'ys:code': 'abc' });
  const s = setup({ cebra: 500, idea: 'not_drawable' }, storage), steps = [];
  const r = await run(s, ['vaca', 'cebra', 'idea', 'leon'], { onStep: st => steps.push(st.state) });
  expect(s.asked).toEqual(['vaca', 'cebra', 'idea', 'leon']);
  expect(r).toMatchObject({ total: 4, done: 4, stopped: null, failed: ['cebra'], counts: { ok: 2, error: 1, not_drawable: 1 } });
  expect(steps).toEqual(['ok', 'error', 'not_drawable', 'ok']);
  // otra visita: solo se reintenta lo que falló
  const s2 = setup({}, storage);
  const r2 = await run(s2, ['vaca', 'cebra', 'idea', 'leon']);
  expect(s2.asked).toEqual(['cebra']); expect(r2.counts).toEqual({ cached: 3, ok: 1 });
});
test('se para en 429 (sin seguir pidiendo) y la siguiente vez sigue donde lo dejó', async () => {
  const storage = memStorage({ 'ys:code': 'abc' });
  const s = setup({ cebra: 429 }, storage);
  const r = await run(s, ['vaca', 'cebra', 'leon', 'tigre']);
  expect(r).toMatchObject({ stopped: 429, done: 1 }); expect(s.asked).toEqual(['vaca', 'cebra']);
  const s2 = setup({}, storage);
  expect((await run(s2, ['vaca', 'cebra', 'leon', 'tigre'])).stopped).toBeNull(); expect(s2.asked).toEqual(['cebra', 'leon', 'tigre']);
});
test('también se para en 401 y 503', async () => {
  for (const code of [401, 503]) {
    const s = setup({ vaca: code }); const r = await run(s, ['vaca', 'leon']);
    expect(r.stopped).toBe(code); expect(s.asked).toEqual(['vaca']);
  }
  expect(STOP_STATUSES).toEqual([401, 429, 503]);
});
test('palabras del vocabulario local: se saltan sin red', async () => {
  const s = setup(); const isLocal = w => !!lookupNoun(norm(w));
  const r = await run(s, ['pollito', 'volcan', 'vaca'], { isLocal });
  expect(s.asked).toEqual(['vaca']); expect(r.counts).toEqual({ local: 2, ok: 1 });
  expect(SEED_WORDS.filter(isLocal).length).toBeLessThan(10);
});
test('pausa mínima entre peticiones de red y botón de parar', async () => {
  let t = 0; const waits = [];
  const s = setup();
  await runSeed({ words: ['vaca', 'leon', 'tigre'], ai: s.ai, fetch: s.fetch, gapMs: 3500, now: () => t, sleep: async ms => { waits.push(ms); t += ms; } });
  expect(waits).toEqual([3500, 3500]);
  let n = 0; const s2 = setup();
  const r = await run(s2, ['vaca', 'leon', 'tigre'], { shouldStop: () => n++ >= 1 });
  expect(r).toMatchObject({ stopped: 'user', done: 1 }); expect(s2.asked).toEqual(['vaca']);
});
test('trackedFetch recuerda el último código (0 si no hubo respuesta)', async () => {
  const f = trackedFetch(async () => new Response(null, { status: 418 }));
  await f('x'); expect(f.last).toBe(418);
  const g = trackedFetch(async () => { throw new Error('sin red'); });
  await expect(g('x')).rejects.toThrow(); expect(g.last).toBe(0);
});

test('segunda vuelta en la misma página tras un 429: se para otra vez con 429 sin pedir nada (no lo marca como fallado)', async () => {
  let t = 1e12; const now = () => t;
  const ans = { cebra: 429 }, s = setup(ans, undefined, now);
  const r = await run(s, ['vaca', 'cebra', 'leon'], { now });
  expect(r).toMatchObject({ stopped: 429, done: 1, retryAt: t + 60000 }); expect(s.asked).toEqual(['vaca', 'cebra']);
  const r2 = await run(s, ['vaca', 'cebra', 'leon'], { now });
  expect(r2).toMatchObject({ stopped: 429, failed: [], retryAt: t + 60000 }); expect(r2.counts.error).toBeUndefined();
  expect(s.asked).toEqual(['vaca', 'cebra']); // cero peticiones nuevas
  delete ans.cebra; t += 61000; const r3 = await run(s, ['vaca', 'cebra', 'leon'], { now }); // pasada la pausa, sigue
  expect(r3.stopped).toBeNull(); expect(s.asked).toEqual(['vaca', 'cebra', 'cebra', 'leon']);
});
test('código rechazado (401) en una vuelta anterior: la siguiente se para sin pedir nada', async () => {
  const s = setup({ vaca: 401 }); await run(s, ['vaca', 'leon']);
  const r = await run(s, ['vaca', 'leon']); expect(r.stopped).toBe(401); expect(s.asked).toEqual(['vaca']);
});
test('mensaje de pausa: tope del día ("vuelve mañana") o límite por minuto ("espera un minuto")', () => {
  const now = Date.UTC(2026, 11, 12, 20, 0);
  expect(pauseMessage(now + 4 * 3600e3, now)).toMatch(/^Hoy ya no se pueden pedir más dibujos nuevos; vuelve mañana/);
  expect(pauseMessage(now + 60e3, now)).toMatch(/espera un minuto/);
});
