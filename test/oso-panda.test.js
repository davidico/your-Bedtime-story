// Informe de la dueña: "un dinosaurio azul oso panda mejor un oso panda no no un oso panda" por voz.
// Cadenas reales: tokens → (createHolds) → director → Scene, con createAI y un fetch falso por concepto.
import { createDirector } from '@/lib/director';
import { Scene } from '@/lib/scene';
import { tokens, isEvent } from '@/lib/vocab';
import { createAI } from '@/lib/ai';
import { createHolds } from '@/lib/partials';
import { memStorage, flush } from './helpers.js';

const OWNER = 'un dinosaurio azul oso panda mejor un oso panda no no un oso panda';
const fig = (canonical, main) => ({ status: 'ok', canonical, band: 'ground', size: 150, layer: 2, main,
  prims: [{ t: 'circle', n: [50, 60, 30], color: main }, { t: 'circle', n: [50, 30, 15], color: main }] });
const OK = { dinosaurio: fig('dinosaurio', 'green'), 'oso panda': fig('oso panda', 'white'), 'estrella de mar': fig('estrella de mar', 'orange') };

// fetch del Worker por concepto: `answers[concepto]` = 'ok' | 'not_drawable' | 'blocked' (lo demás → 500)
function worker(answers) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    const { concept, word } = JSON.parse(init.body); asked.push({ concept, word });
    const a = answers[concept];
    if (a === 'ok') return new Response(JSON.stringify({ status: 'ok', key: concept, figure: OK[concept] }), { status: 200 });
    if (a) return new Response(JSON.stringify({ status: a, key: concept }), { status: 200 });
    return new Response(null, { status: 500 });
  };
  return { fetchImpl, asked, concepts: () => asked.map(a => a.concept) };
}
function world(answers, { code = 'abc', store = {}, now } = {}) {
  const w = worker(answers), storage = memStorage(code ? { 'ys:code': code, ...store } : { ...store });
  const ai = createAI({ fetchImpl: w.fetchImpl, storage, ...(now ? { now } : {}) });
  const scene = new Scene(), d = createDirector({ scene, ai }), sent = [];
  const holds = createHolds(evs => { sent.push(...evs); d.onEvents(evs); });
  return {
    ...w, ai, scene, storage, sent,
    say: text => d.onEvents(tokens(text).filter(isEvent)),
    feed: (i, text, final) => holds.feed(i, tokens(text), final),
    live: () => scene.items.filter(i => !i.fadeAt),
    keys: k => scene.items.filter(i => i.key === k && !i.fadeAt),
  };
}
const settle = async () => { for (let i = 0; i < 5; i++) await flush(); };
afterEach(() => vi.useRealTimers());

describe('frase de la dueña, escrita', () => {
  test('dinosaurio ok: dinosaurio azul y tres osos sin color', async () => {
    const w = world({ dinosaurio: 'ok', 'oso panda': 'not_drawable' });
    w.say(OWNER); await settle();
    const [dino] = w.keys('g:dinosaurio');
    expect(dino.tint).toBe('blue');
    expect(w.keys('oso')).toHaveLength(3); expect(w.keys('oso').every(i => i.tint === null)).toBe(true);
    expect(w.live()).toHaveLength(4);
  });
  test('dinosaurio not_drawable: tres osos, ninguno azul; el azul muere con el pendiente', async () => {
    const w = world({ dinosaurio: 'not_drawable', 'oso panda': 'not_drawable' });
    w.say(OWNER); await settle();
    expect(w.live().map(i => i.key)).toEqual(['oso', 'oso', 'oso']);
    expect(w.live().some(i => i.tint)).toBe(false); expect(w.scene.pendingTint).toBeNull();
  });
  test('con "oso panda" ok: dinosaurio azul y tres osos panda', async () => {
    const w = world({ dinosaurio: 'ok', 'oso panda': 'ok' });
    w.say(OWNER); await settle();
    expect(w.keys('g:dinosaurio')[0].tint).toBe('blue');
    expect(w.keys('g:oso panda')).toHaveLength(3); expect(w.keys('oso')).toHaveLength(0);
    expect(w.concepts().filter(c => c === 'oso panda')).toHaveLength(1); // en vuelo y luego L1
  });
});

describe('frase de la dueña, por voz (parciales)', () => {
  // "un dinosaurio" retenido 600 ms, la respuesta llega antes que "azul" y un fotograma barre el garabato
  async function spoken(answers, { wait = 700, sweep = true } = {}) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const w = world(answers);
    w.feed(0, 'un dinosaurio', false);
    await vi.advanceTimersByTimeAsync(wait);
    if (sweep) w.scene.sweep(performance.now() + 10000);
    w.feed(0, 'un dinosaurio azul oso', false);
    w.feed(0, OWNER, true);
    await vi.advanceTimersByTimeAsync(1000); vi.useRealTimers(); await settle();
    return w;
  }
  for (const opts of [{ wait: 700, sweep: true }, { wait: 700, sweep: false }, { wait: 0, sweep: false }]) {
    test(`not_drawable (${JSON.stringify(opts)}): tres osos sin color, ninguno azul`, async () => {
      const w = await spoken({ dinosaurio: 'not_drawable', 'oso panda': 'not_drawable' }, opts);
      expect(w.live().map(i => i.key)).toEqual(['oso', 'oso', 'oso']);
      expect(w.live().some(i => i.tint)).toBe(false);
    });
    test(`ok (${JSON.stringify(opts)}): dinosaurio azul y tres osos`, async () => {
      const w = await spoken({ dinosaurio: 'ok', 'oso panda': 'not_drawable' }, opts);
      expect(w.keys('g:dinosaurio')).toHaveLength(1); expect(w.keys('g:dinosaurio')[0].tint).toBe('blue');
      expect(w.keys('oso')).toHaveLength(3); expect(w.keys('oso').some(i => i.tint)).toBe(false);
    });
  }
  test('los parciales no piden compound: solo el resultado final, una vez', async () => {
    const w = world({ 'oso panda': 'ok', 'oso pan': 'not_drawable' });
    w.feed(0, 'un oso pan está', false); w.feed(0, 'un oso panda está', false); await settle();
    expect(w.concepts()).toEqual([]); expect(w.keys('oso')).toHaveLength(1); // el oso ya está
    w.feed(0, 'un oso panda está', true); w.feed(0, 'un oso panda está', true); await settle();
    expect(w.concepts()).toEqual(['oso panda']); expect(w.keys('g:oso panda')).toHaveLength(1);
    expect(w.sent.filter(e => e.kind !== 'none').map(e => e.key)).toEqual(['oso']);
  });
  test('"una estrella de mar" por voz: estrella y mar ya en el parcial, el nombre entero con el final', async () => {
    const w = world({ 'estrella de mar': 'ok' });
    w.feed(0, 'una estrella de mar', false); await settle();
    expect(w.concepts()).toEqual([]); expect(w.keys('estrella')).toHaveLength(1);
    w.feed(0, 'una estrella de mar', true); await settle();
    expect(w.concepts()).toEqual(['estrella de mar']); expect(w.keys('g:estrella de mar')).toHaveLength(1);
  });
});

describe('L1: los negativos caducan a las 24 h', () => {
  test('negativo servido 24 h sin red; después se vuelve a pedir', async () => {
    let t = 1e12; const answers = { dinosaurio: 'not_drawable' };
    const w = world(answers, { now: () => t });
    expect(await w.ai.figure('dinosaurio')).toEqual({ status: 'not_drawable' });
    expect(JSON.parse(w.storage.data['ys:fig:v3']).dinosaurio.at).toBe(t);
    t += 23 * 3600e3; expect(w.ai.cached('dinosaurio')).toEqual({ status: 'not_drawable' }); expect(w.asked).toHaveLength(1);
    answers.dinosaurio = 'ok'; t += 3600e3;
    expect(w.ai.cached('dinosaurio')).toBeNull();
    w.say('un dinosaurio azul'); await settle();
    expect(w.asked).toHaveLength(2); expect(w.keys('g:dinosaurio')[0].tint).toBe('blue');
  });
  test('los positivos no caducan', async () => {
    let t = 0; const w = world({ dinosaurio: 'ok' }, { now: () => t });
    await w.ai.figure('dinosaurio'); t = 365 * 24 * 3600e3;
    expect(w.ai.cached('dinosaurio')).toEqual({ status: 'ok', key: 'g:dinosaurio' }); expect(w.asked).toHaveLength(1);
  });
  test('v1/v2 → v3: la L1 vieja se borra al cargar; el dinosaurio (negativo viejo) se pide', async () => {
    const old = JSON.stringify({ dinosaurio: { status: 'not_drawable', key: 'dinosaurio' } });
    const w = world({ dinosaurio: 'ok' }, { store: { 'ys:fig:v1': old, 'ys:fig:v2': old } });
    expect(w.storage.data['ys:fig:v1']).toBeUndefined(); expect(w.storage.data['ys:fig:v2']).toBeUndefined();
    w.say(OWNER); await settle();
    expect(w.concepts()).toContain('dinosaurio'); expect(w.keys('g:dinosaurio')[0].tint).toBe('blue');
    expect(JSON.parse(w.storage.data['ys:fig:v3']).dinosaurio.status).toBe('ok');
  });
  test('v2 → v3: las figuras del estilo viejo no pasan (se vuelven a pedir); los builtin sí', async () => {
    const old = JSON.stringify({ tigre: { status: 'ok', key: 'tigre', figure: fig('tigre', 'orange') }, can: { status: 'builtin', key: 'perro' },
      humo: { status: 'not_drawable', key: 'humo', at: Date.now() } });
    const w = world({ tigre: 'ok' }, { store: { 'ys:fig:v2': old } });
    expect(w.storage.data['ys:fig:v2']).toBeUndefined();
    expect(Object.keys(JSON.parse(w.storage.data['ys:fig:v3']))).toEqual(['can']);
    OK.tigre = fig('tigre', 'orange');
    w.say('un tigre y un can'); await settle();
    expect(w.concepts()).toEqual(['tigre']); expect(w.keys('g:tigre')).toHaveLength(1); expect(w.keys('perro')).toHaveLength(1);
  });
  test('negativo sin fecha en v3 cuenta como caducado', async () => {
    const w = world({ dinosaurio: 'ok' }, { store: { 'ys:fig:v3': JSON.stringify({ dinosaurio: { status: 'blocked', key: 'dinosaurio' } }) } });
    expect(w.ai.cached('dinosaurio')).toBeNull();
    w.say('un dinosaurio'); await settle(); expect(w.keys('g:dinosaurio')).toHaveLength(1);
  });
  test('negativo reciente: no se pide y el color de detrás muere con él (como antes)', async () => {
    const w = world({}, { store: { 'ys:fig:v3': JSON.stringify({ dinosaurio: { status: 'not_drawable', key: 'dinosaurio', at: Date.now() } }) } });
    w.say(OWNER); await settle();
    expect(w.concepts()).not.toContain('dinosaurio'); expect(w.live().some(i => i.tint)).toBe(false);
  });
});

describe('nombres de dos palabras', () => {
  test('"un oso panda": el oso sale al instante y luego se cambia en su sitio por g:oso panda', async () => {
    const w = world({ 'oso panda': 'ok' });
    w.say('un oso panda azul');
    const [oso] = w.keys('oso'); expect(oso).toBeTruthy(); expect(oso.tint).toBe('blue');
    const { id, x } = oso, ratio = oso.s / 1.4; // FIG.oso.size = 140
    await settle();
    expect(w.keys('oso')).toHaveLength(0);
    const [panda] = w.keys('g:oso panda');
    expect(panda).toMatchObject({ id, x, tint: 'blue', noun: 'oso panda', alias: 'oso' });
    expect(panda.s).toBeCloseTo(1.5 * ratio); expect(w.live()).toHaveLength(1);
    expect(w.asked).toEqual([{ concept: 'oso panda', word: 'oso panda' }]);
    w.say('el oso'); expect(w.live()).toHaveLength(1); // sigue siendo "el oso"
  });
  test('"dos osos pandas": los dos cambian', async () => {
    const w = world({ 'oso panda': 'ok' }); w.say('dos osos pandas'); await settle();
    expect(w.keys('g:oso panda')).toHaveLength(2); expect(w.concepts()).toEqual(['oso panda']);
  });
  for (const a of ['not_drawable', 'blocked', 'error']) {
    test(`${a}: se queda el oso, sin pendiente ni garabato`, async () => {
      const w = world({ 'oso panda': a === 'error' ? undefined : a }); w.say('un oso panda'); await settle();
      expect(w.live().map(i => i.key)).toEqual(['oso']); expect(w.scene.items.some(i => i.pending || i.fadeAt)).toBe(false);
    });
  }
  test('"estrella de mar" y "pez de colores"', async () => {
    const w = world({ 'estrella de mar': 'ok' }); w.say('una estrella de mar'); w.say('un pez de colores'); await settle();
    expect(w.concepts()).toEqual(['estrella de mar', 'pez de color']);
    expect(w.keys('g:estrella de mar')).toHaveLength(1); expect(w.keys('pez')).toHaveLength(1);
  });
  for (const text of ['un oso grande', 'un oso azul', 'un oso que dormía', 'un oso miraba el cielo', 'un oso, panda', 'un oso muy feliz', 'una vaca de color tomate', 'un gato de la casa']) {
    test(`"${text}" no forma nombre compuesto`, async () => {
      const w = world({}); w.say(text); await settle();
      expect(w.concepts().filter(c => c.includes(' '))).toEqual([]);
    });
  }
  for (const text of ['el perro corre', 'un gato duerme', 'un oso come', 'un gato gordo', 'un perro de Maria', 'una casa de campo',
    'un oso feliz', 'un gato tambien', 'un gato también', 'un perro jugaba', 'un oso marron', 'un gato blanquito', 'un pez nadando']) {
    test(`"${text}": cero peticiones (verbo, adjetivo o "de" no conocido)`, async () => {
      const w = world({}); w.say(text); await settle(); expect(w.asked).toHaveLength(0);
    });
  }
  for (const [text, concept] of [['un oso panda', 'oso panda'], ['un oso polar', 'oso polar'], ['una estrella de mar', 'estrella de mar'], ['un pez payaso', 'pez payaso']]) {
    test(`"${text}": una petición`, async () => {
      const w = world({}); w.say(text); await settle(); expect(w.concepts()).toEqual([concept]);
    });
  }
  test('cola no conocida ("un gato también"): solo se usa si el concepto entero ya está en L1', async () => {
    const store = { 'ys:fig:v3': JSON.stringify({ 'gato tambien': { status: 'ok', key: 'gato tambien', figure: fig('gato tambien', 'orange') } }) };
    const w = world({}, { store }); w.say('un gato también'); await settle();
    expect(w.keys('g:gato tambien')).toHaveLength(1); expect(w.asked).toHaveLength(0);
  });
  test('cola no conocida ya en L1 ("gato gordo"): se usa sin red', async () => {
    const store = { 'ys:fig:v3': JSON.stringify({ 'gato gordo': { status: 'ok', key: 'gato gordo', figure: fig('gato gordo', 'orange') } }) };
    const w = world({}, { store }); w.say('un gato gordo'); await settle();
    expect(w.keys('g:gato gordo')).toHaveLength(1); expect(w.asked).toHaveLength(0);
  });
  test('"un oso grande/azul" igual que antes', async () => {
    const w = world({}); w.say('un oso grande'); w.say('un oso azul'); await settle();
    const [a, b] = w.keys('oso'); expect(a.s).toBeGreaterThan(b.s); expect(b.tint).toBe('blue'); expect(w.asked).toHaveLength(0);
  });
  test('L1 sin red (pausa): el concepto aprendido se sigue usando', async () => {
    const w = world({ 'oso panda': 'ok' }); w.say('un oso panda'); await settle();
    w.ai.setCode(''); w.say('otro oso panda'); await settle();
    expect(w.keys('g:oso panda')).toHaveLength(2); expect(w.asked).toHaveLength(1);
  });
});

describe('modo local (sin código): como antes de la IA', () => {
  test('frase de la dueña: ni red ni pendientes; el azul (dicho tras una palabra desconocida) no tiñe a nadie', async () => {
    const w = world({ dinosaurio: 'ok', 'oso panda': 'ok' }, { code: '' });
    w.say(OWNER); await settle();
    expect(w.asked).toHaveLength(0); expect(w.scene.items.some(i => i.pending || i.fadeAt)).toBe(false);
    expect(w.live().map(i => [i.key, i.tint])).toEqual([['oso', null], ['oso', null], ['oso', null]]);
  });
  test('por voz: llegan los mismos sustantivos y colores que antes', () => {
    const w = world({}, { code: '' });
    w.feed(0, 'un dinosaurio', false); w.feed(0, 'un dinosaurio azul oso', false); w.feed(0, OWNER, true);
    expect(w.sent.filter(e => e.kind !== 'none').map(e => e.kind + ':' + (e.key || e.word))).toEqual(
      ['unk:dinosaurio', 'color:blue', 'noun:oso', 'noun:oso', 'noun:oso']);
    expect(w.asked).toHaveLength(0); expect(w.keys('oso')).toHaveLength(3);
  });
});
