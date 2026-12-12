// Fase 1b de punta a punta, sin red: voz (tokens → createHolds) → director → cliente IA → handleApi (simulados de figura
// y comprensión) → escena; personajes guardados en un storage en memoria.
import { createDirector } from '@/lib/director';
import { Scene } from '@/lib/scene';
import { tokens } from '@/lib/vocab';
import { FIG } from '@/lib/figures';
import { createAI } from '@/lib/ai';
import { createCharacters, CHARACTERS_KEY } from '@/lib/characters';
import { createHolds } from '@/lib/partials';
import { handleApi } from '../worker/api.js';
import { mockGenerateFigure } from '../worker/figure-ai.js';
import { mockUnderstand } from '../worker/understand-ai.js';
import { memStorage, flush } from './helpers.js';

function fakeKV() {
  const map = new Map();
  return { map, async get(k, type) { const v = map.has(k) ? map.get(k) : null; return v !== null && type === 'json' ? JSON.parse(v) : v; }, async put(k, v) { map.set(k, String(v)); } };
}
// Un "dispositivo": storage propio; `reload()` simula cerrar y abrir la app (escena, IA y director nuevos, mismo storage).
function device({ code = 'abc', defaultCode = '', storage = memStorage(code ? { 'ys:code': code } : {}), env, understandImpl = mockUnderstand } = {}) {
  env ??= { FIGURES: fakeKV(), FIGURE_LIMITER: { limit: async () => ({ success: true }) }, UNDERSTAND_LIMITER: { limit: async () => ({ success: true }) },
    FAMILY_CODES: 'abc,publico', DAILY_FIGURE_CAP: '300' };
  const log = [];
  const generate = async (w, o) => mockGenerateFigure(w, o);
  const understand = async input => understandImpl(input);
  const fetchImpl = (url, init) => { log.push({ url, body: JSON.parse(init.body), code: init.headers['X-Family-Code'] }); return handleApi(new Request('https://w.example' + url, init), env, { generate, understand }); };
  const ai = createAI({ fetchImpl, storage, defaultCode });
  const scene = new Scene(), d = createDirector({ scene, ai, characters: createCharacters(storage) });
  const sent = [];
  // como useSpeech: cada frase es un resultado final; primero los eventos y luego la señal de frase (onFinal)
  const holds = createHolds(evs => { sent.push(...evs); d.onEvents(evs); });
  let i = 0;
  const say = text => { holds.feed(i++, tokens(text, { names: d.names() }), true); d.sentence(text); };
  const live = k => scene.items.filter(it => it.key === k && !it.fadeAt);
  const reqs = path => log.filter(l => l.url === path);
  return { env, ai, scene, d, say, live, log, reqs, sent, storage, newSheet: () => { d.reset(); scene.clear(); }, reload: () => device({ storage, env, code, understandImpl }) };
}
const settle = () => vi.waitFor(async () => { await flush(); });
// geometría de un elemento relativa a su sitio (x, base): igual = mismo dibujo
const shape = it => it.prims.map(p => p.a.map(([x, y]) => [x - it.x, y - it.base]));

test('"un perro que se llamaba Toby … Toby saltó sobre el coche": el mismo perro, sobre el coche', async () => {
  const w = device();
  w.say('había una vez un perro que se llamaba Toby');
  await vi.waitFor(() => expect(w.scene.names.get('toby')).toBeTruthy());
  const [toby] = w.live('perro'); expect(toby).toMatchObject({ name: 'Toby' });
  expect(w.reqs('/api/understand')[0].body).toMatchObject({ sentence: 'había una vez un perro que se llamaba Toby', previous: '',
    entities: [{ id: toby.id, noun: 'perro', name: '', color: 'none', detail: '', new: true }] });
  w.say('Toby saltó sobre el coche');
  expect(w.sent.filter(e => e.kind === 'name').map(e => e.name)).toEqual(['toby']);
  const [coche] = w.live('coche');
  expect(w.live('perro')).toHaveLength(1); expect(w.scene.last).toBe(coche);
  expect(toby.rel).toEqual({ to: coche.id, rel: 'sobre' }); expect(toby.x).toBe(coche.x);
  // la segunda frase viaja con la anterior y Toby ya con nombre (y sin new)
  await vi.waitFor(() => expect(w.reqs('/api/understand')).toHaveLength(2));
  expect(w.reqs('/api/understand')[1].body.previous).toBe('había una vez un perro que se llamaba Toby');
  expect(w.reqs('/api/understand')[1].body.entities).toContainEqual({ id: toby.id, noun: 'perro', name: 'Toby', color: 'none', detail: '', new: false });
  // "caminamos hacia Toby": la cámara va hacia él, no se dibuja otro
  w.say('caminamos hacia Toby'); expect(w.live('perro')).toHaveLength(1); expect(w.scene.camTarget).toBe(toby.x - 500);
});

test('"un monstruo con tres ojos": pide la variante y la sustituye en su sitio (mismo id y x); los ojos no se dibujan sueltos', async () => {
  const w = device();
  w.say('había una vez un monstruo con tres ojos');
  const [pend] = w.scene.items; const { id, x } = pend;
  expect(w.scene.items).toHaveLength(1); expect(pend.pending).toBe(true);
  await vi.waitFor(() => expect(w.live('g:monstruo|tres ojos')).toHaveLength(1));
  const [m] = w.live('g:monstruo|tres ojos');
  expect(m).toBe(pend); expect(m.id).toBe(id); expect(m.x).toBe(x); expect(m.noun).toBe('monstruo'); expect(m.detail).toBe('tres ojos');
  expect(w.reqs('/api/figure').map(r => r.body)).toEqual([{ concept: 'monstruo', word: 'monstruo' }, { concept: 'monstruo', word: 'monstruo', detail: 'tres ojos' }]);
  expect(w.env.FIGURES.map.has('fig:v2:monstruo|tres ojos')).toBe(true);
  expect(w.scene.items.filter(i => !i.fadeAt)).toHaveLength(1);
  // la variante queda en L1: otro monstruo con tres ojos sale sin red
  const n = w.log.length; expect(w.ai.cachedVariant('monstruo', 'con tres ojos')).toEqual({ status: 'ok', key: 'g:monstruo|tres ojos' });
  await settle(); expect(w.log.length).toBe(n);
});

test('detalle sobre una figura hecha a mano ("un perro con un sombrero"): variante con IA, en su sitio', async () => {
  const w = device();
  w.say('un perro con un sombrero');
  const [perro] = w.live('perro'); const x = perro.x;
  await vi.waitFor(() => expect(perro.key).toBe('g:perro|sombrero'));
  expect(perro.x).toBe(x); expect(perro.noun).toBe('perro');
  expect(w.reqs('/api/figure').map(r => r.body)).toEqual([{ concept: 'perro', word: 'perro', detail: 'un sombrero' }]);
  w.say('el perro ladró'); expect(w.scene.items.filter(i => !i.fadeAt)).toHaveLength(1); // "el perro" sigue siendo él
});

test('"y había dinosaurios": la comprensión añade los dinosaurios que la vía rápida no vio', async () => {
  const w = device();
  w.say('y había dinosaurios');
  expect(w.scene.items).toHaveLength(0);
  await vi.waitFor(() => expect(w.live('g:dinosaurio')).toHaveLength(2));
  expect(w.live('g:dinosaurio').every(i => i.byAI && i.noun === 'dinosaurio')).toBe(true);
  // la frase siguiente no los cuenta como nuevos
  w.say('los dinosaurios jugaban mucho');
  await vi.waitFor(() => expect(w.reqs('/api/understand')).toHaveLength(2));
  expect(w.reqs('/api/understand')[1].body.entities.every(e => !e.new)).toBe(true);
});

test('color que la tabla local no sabe ("de color aguacate") llega por la comprensión', async () => {
  const w = device();
  w.say('una vaca de color aguacate');
  await vi.waitFor(() => expect(w.scene.items.find(i => i.noun === 'vaca')?.tint).toBe('green'));
});

test('personajes: tras "Hoja nueva" el nombre vuelve a dibujar el mismo personaje, idéntico; también al abrir otra vez la app', async () => {
  const w = device();
  w.say('había una vez un perro que se llamaba Toby');
  await vi.waitFor(() => expect(w.scene.names.has('toby')).toBe(true));
  w.say('Toby era de color aguacate y muy grande');
  await vi.waitFor(() => expect(w.live('perro')[0].tint).toBe('green'));
  const [a] = w.live('perro'); const ficha = JSON.parse(w.storage.getItem(CHARACTERS_KEY)).toby;
  expect(ficha).toEqual({ name: 'Toby', noun: 'perro', figKey: 'perro', tint: 'green', detail: '', seed: a.seed, scale: a.s });
  const before = { key: a.key, tint: a.tint, seed: a.seed, s: a.s, shape: shape(a) };

  w.newSheet(); expect(w.scene.items).toHaveLength(0);
  w.say('Toby se despertó');
  const [b] = w.live('perro');
  expect({ key: b.key, tint: b.tint, seed: b.seed, s: b.s }).toEqual({ key: before.key, tint: before.tint, seed: before.seed, s: before.s });
  shape(b).forEach((p, i) => p.forEach(([x, y], j) => { expect(x).toBeCloseTo(before.shape[i][j][0], 6); expect(y).toBeCloseTo(before.shape[i][j][1], 6); }));
  expect(b.name).toBe('Toby'); expect(w.scene.names.get('toby')).toBe(b.id); expect(w.scene.last).toBe(b);

  const w2 = w.reload(); w2.say('Toby jugaba en el jardin');
  const [c] = w2.live('perro'); expect({ seed: c.seed, s: c.s, tint: c.tint }).toEqual({ seed: before.seed, s: before.s, tint: 'green' });
});

test('personaje con variante generada: vuelve idéntico aunque la figura ya no esté registrada (sale de L1)', async () => {
  const w = device();
  w.say('un monstruo con tres ojos que se llamaba Bubu');
  await vi.waitFor(() => expect(w.live('g:monstruo|tres ojos')[0]?.name).toBe('Bubu'));
  await vi.waitFor(() => expect(JSON.parse(w.storage.getItem(CHARACTERS_KEY) || '{}').bubu?.figKey).toBe('g:monstruo|tres ojos'));
  const [m] = w.live('g:monstruo|tres ojos'); const { seed, s } = m;
  delete FIG['g:monstruo|tres ojos']; // como al abrir la app: el registro está vacío, L1 no
  const w2 = w.reload(), n = w2.log.length;
  w2.say('Bubu sonrió');
  const [b] = w2.live('g:monstruo|tres ojos');
  expect(b).toMatchObject({ seed, s, detail: 'tres ojos', name: 'Bubu', noun: 'monstruo' }); expect(w2.log.length).toBe(n);
});

test('"Olvidar personajes": borra las fichas; el nombre deja de ser nombre y no se redibuja', async () => {
  const w = device();
  w.say('había una vez un perro que se llamaba Toby');
  await vi.waitFor(() => expect(w.storage.getItem(CHARACTERS_KEY)).toContain('Toby'));
  w.d.forget();
  expect(w.storage.getItem(CHARACTERS_KEY)).toBeNull(); expect([...w.d.names()]).toEqual([]);
  expect(w.live('perro')[0].name).toBeUndefined();
  w.newSheet(); w.say('Toby se despertó');
  expect(w.scene.items).toHaveLength(0); expect(w.sent.some(e => e.kind === 'name' && e.raw === 'Toby')).toBe(false);
  expect(w.reload().d.names().size).toBe(0);
});

test('nombres fijados: el tope de 18 no expulsa a Toby; nombrarlo fuera de la vista lo trae a la vista', async () => {
  const w = device();
  w.say('un perro que se llamaba Toby');
  await vi.waitFor(() => expect(w.scene.names.has('toby')).toBe(true));
  const [toby] = w.live('perro');
  for (let k = 0; k < 20; k++) w.say('un gato');
  expect(w.scene.items.includes(toby)).toBe(true); expect(w.live('gato').length).toBeLessThanOrEqual(18);
  w.scene.camTarget = 5000; w.say('Toby ladró');
  expect(toby.x - toby.half).toBeGreaterThanOrEqual(5000); expect(toby.x + toby.half).toBeLessThanOrEqual(6000);
  expect(w.live('perro')).toHaveLength(1);
});

test('"la Lola" es Lola; "la luna" sigue siendo la luna aunque haya una perra Luna', async () => {
  const w = device();
  w.say('una perra que se llamaba Luna'); w.say('una vaca que se llamaba Lola');
  await vi.waitFor(() => expect(w.scene.names.has('lola')).toBe(true));
  const names = w.d.names();
  expect(tokens('la Lola corría', { names })[1]).toMatchObject({ kind: 'name', name: 'lola' });
  expect(tokens('la luna salió', { names })[1]).toMatchObject({ kind: 'noun', key: 'luna' });
  expect(tokens('Luna ladró', { names })[0]).toMatchObject({ kind: 'name', name: 'luna' });
});

test('modo local (sin código): ni comprensión ni red; los eventos son los de siempre', async () => {
  const w = device({ code: '' });
  w.say('había una vez un perro que se llamaba Toby'); w.say('y había dinosaurios en el bosque'); await settle();
  expect(w.log).toHaveLength(0); expect(w.scene.names.size).toBe(0);
  expect(w.sent.filter(e => e.kind === 'noun').map(e => e.key)).toEqual(['perro', '@bosque']); expect(w.sent.some(e => e.kind === 'name')).toBe(false);
  for (const t of ['había una vez un gato sobre la casa', 'Toby saltó', 'un monstruo con tres ojos verdes'])
    expect(tokens(t, { names: new Set() })).toEqual(tokens(t));
});

test('código público ("publico"): la comprensión funciona sin código propio', async () => {
  const w = device({ code: '', defaultCode: 'publico' });
  w.say('un perro que se llamaba Toby');
  await vi.waitFor(() => expect(w.scene.names.has('toby')).toBe(true));
  expect(w.reqs('/api/understand')[0].code).toBe('publico');
});

// --- cola de la comprensión en el cliente ---
describe('cola: una en vuelo, en orden, 4 s, silencio ante errores', () => {
  function rig({ respond, understandMs } = {}) {
    const inflight = [], seen = [];
    let open = 0, maxOpen = 0;
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init.body); seen.push(body.sentence); open++; maxOpen = Math.max(maxOpen, open);
      try { return await respond(body, init); } finally { open--; }
    };
    const ai = createAI({ fetchImpl, storage: memStorage({ 'ys:code': 'abc' }), understandMs });
    const scene = new Scene(), d = createDirector({ scene, ai });
    return { ai, scene, d, seen, inflight, max: () => maxOpen };
  }
  const json = b => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
  test('tres frases seguidas: de una en una y en orden; las cortas no se envían', async () => {
    const r = rig({ respond: async () => { await new Promise(res => setTimeout(res, 5)); return json({ ops: [] }); } });
    r.d.sentence('uno dos tres'); r.d.sentence('hola'); r.d.sentence('cuatro cinco seis'); r.d.sentence('siete ocho nueve');
    await vi.waitFor(() => expect(r.seen).toEqual(['uno dos tres', 'cuatro cinco seis', 'siete ocho nueve']));
    expect(r.max()).toBe(1);
  });
  test('timeout (4 s por defecto, aquí 20 ms), 500, JSON roto y 429: silencio y la cola sigue; el 429 no para las figuras', async () => {
    const hang = (b, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('abort'))));
    const answers = [hang, async () => new Response('x', { status: 500 }), async () => new Response('{roto', { status: 200 }),
      async () => new Response(null, { status: 429, headers: { 'Retry-After': '30' } })];
    const r = rig({ understandMs: 20, respond: (b, init) => answers.shift()(b, init) });
    for (const t of ['frase uno larga', 'frase dos larga', 'frase tres larga', 'frase cuatro larga']) r.d.sentence(t);
    await vi.waitFor(() => expect(r.seen).toHaveLength(4));
    await settle(); expect(r.scene.items).toHaveLength(0);
    expect(r.ai.enabled()).toBe(true); // las figuras siguen
    r.d.sentence('frase cinco larga'); await settle(); expect(r.seen).toHaveLength(4); // comprensión en pausa
    expect(createAI({ storage: memStorage() }).understand).toBeTypeOf('function');
  });
  test('ops con destino inexistente se ignoran y nunca se borra nada; "add" repetido en la misma frase se ignora', async () => {
    let ops = [];
    const r = rig({ respond: async () => json({ ops }) });
    r.d.onEvents(tokens('un gato y un perro'));
    const [gato] = r.scene.items;
    ops = [{ op: 'name', target: 'e999', name: 'Fantasma' }, { op: 'color', target: 'e999', color: 'red' },
      { op: 'add', noun: 'gato', count: 1 }, { op: 'add', noun: 'casa', count: 1, rel: 'junto', relTo: gato.id }, { op: 'color', target: gato.id, color: 'lpurple' }];
    r.d.sentence('un gato y un perro');
    await vi.waitFor(() => expect(r.scene.items.filter(i => i.key === 'casa')).toHaveLength(1));
    expect(r.scene.items.filter(i => i.key === 'gato')).toHaveLength(1); expect(r.scene.names.size).toBe(0);
    expect(gato.tint).toBe('lpurple');
    const [casa] = r.scene.items.filter(i => i.key === 'casa'); expect(casa.rel).toEqual({ to: gato.id, rel: 'junto' });
    expect(r.scene.items).toHaveLength(3);
  });
  test('"Hoja nueva" a mitad: la respuesta vieja ya no se aplica', async () => {
    let release; const r = rig({ respond: () => new Promise(res => { release = () => res(json({ ops: [{ op: 'add', noun: 'casa', count: 2 }] })); }) });
    r.d.sentence('había unas casas bonitas'); await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    r.d.reset(); r.scene.clear(); release(); await settle();
    expect(r.scene.items).toHaveLength(0);
  });
});

// --- revisión de dd97b3a ---
const OP = o => ({ op: o.op, target: o.target || '', noun: o.noun || '', name: o.name || '', color: o.color || 'none', detail: o.detail || '',
  count: o.count || 1, rel: 'none', relTo: '' });
// comprensión de prueba: el simulado y, además, las ops que devuelva `extra(input)`
const plus = extra => async input => ({ ops: [...(await mockUnderstand(input)).ops, ...extra(input)] });

describe('nombres fuera de la caché global', () => {
  test('un detalle con el nombre de un personaje ("collar de Toby") pide la variante sin el nombre; solo el nombre → nada', async () => {
    let next = () => [];
    const w = device({ understandImpl: plus(i => next(i)) });
    w.say('había una vez un perro que se llamaba Toby');
    await vi.waitFor(() => expect(w.scene.names.has('toby')).toBe(true));
    const [toby] = w.live('perro');
    next = () => [OP({ op: 'detail', target: toby.id, detail: 'collar de toby' })];
    w.say('Toby llevaba siempre su collar');
    await vi.waitFor(() => expect(toby.key).toBe('g:perro|collar'));
    expect(w.reqs('/api/figure').map(r => r.body.detail)).toEqual(['collar']);
    expect([...w.env.FIGURES.map.keys()].some(k => /toby/.test(k))).toBe(false);
    next = () => [OP({ op: 'detail', target: toby.id, detail: 'toby' })];
    w.say('y Toby era Toby de verdad'); await vi.waitFor(() => expect(w.reqs('/api/understand')).toHaveLength(3)); await settle();
    expect(w.reqs('/api/figure')).toHaveLength(1);
  });
  test('mayúscula a mitad de la frase en la frase de origen ("el collar de Rufo") también se quita', async () => {
    const w = device({ understandImpl: async ({ entities }) => ({ ops: [OP({ op: 'detail', target: entities[0].id, detail: 'collar de rufo' })] }) });
    w.say('un perro llevaba el collar de Rufo');
    const [perro] = w.live('perro');
    await vi.waitFor(() => expect(perro.key).toBe('g:perro|collar'));
  });
  test('"la Lucía corría": no se pide como figura; si la comprensión la nombra, no se dibuja como cosa', async () => {
    const w = device({ understandImpl: async () => ({ ops: [OP({ op: 'add', noun: 'nina', name: 'Lucía' }), OP({ op: 'add', noun: 'lucia' })] }) });
    w.say('y entonces la Lucía corría');
    expect(w.scene.items).toHaveLength(0); expect(w.reqs('/api/figure')).toHaveLength(0);
    await vi.waitFor(() => expect(w.scene.names.has('lucia')).toBe(true));
    await settle();
    expect(w.live('nina')[0].name).toBe('Lucía'); expect(w.reqs('/api/figure')).toHaveLength(0);
    expect([...w.env.FIGURES.map.keys()].some(k => /lucia/.test(k))).toBe(false);
  });
  test('palabra con mayúscula que la comprensión trae como "add" (y no como nombre): se dibuja entonces', async () => {
    const w = device({ understandImpl: async () => ({ ops: [OP({ op: 'add', noun: 'dragon verde' })] }) });
    w.say('apareció un Dragonazo enorme'); // tipo escrito: mayúscula = posible nombre, se retiene
    expect(w.reqs('/api/figure')).toHaveLength(0);
    const v = device({ understandImpl: async () => ({ ops: [OP({ op: 'add', noun: 'tapir' })] }) });
    v.say('y vino un Tapir enorme');
    expect(v.reqs('/api/figure')).toHaveLength(0);
    await vi.waitFor(() => expect(v.live('g:tapir')).toHaveLength(1));
    expect(v.reqs('/api/figure').map(r => r.body.concept)).toEqual(['tapir']);
  });
  test('en minúscula (como suele dar la voz) o al principio de frase, todo sigue como antes', () => {
    const w = device();
    w.say('y entonces la lucía corría'); expect(w.reqs('/api/figure').map(r => r.body.concept)).toEqual(['lucia']);
    expect(tokens('Una jirafa. Un Tapir')[1]).not.toHaveProperty('cap');
    expect(tokens('Una jirafa. Un Tapir')[3]).toMatchObject({ kind: 'unk', cap: true });
    expect(tokens('Había un tapir')[2].cap).toBeUndefined();
  });
});

test('"Olvidar personajes" con una comprensión en vuelo: la respuesta tardía no vuelve a registrar el nombre', async () => {
  let release;
  const w = device({ understandImpl: input => (release ? mockUnderstand(input) : new Promise(r => { release = () => r(mockUnderstand(input)); })) });
  w.say('había una vez un perro que se llamaba Toby');
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  w.d.forget(); release(); await settle();
  expect(w.scene.names.size).toBe(0); expect(w.storage.getItem(CHARACTERS_KEY)).toBeNull();
  w.say('un gato que se llamaba Misi'); // la cola sigue viva
  await vi.waitFor(() => expect(w.scene.names.has('misi')).toBe(true));
});

test('palabrotas suaves nunca son nombre', async () => {
  const w = device({ understandImpl: async ({ entities }) => ({ ops: [OP({ op: 'name', target: entities[0].id, name: 'Caca' })] }) });
  w.say('había un perro muy simpático'); await vi.waitFor(() => expect(w.reqs('/api/understand')).toHaveLength(1)); await settle();
  expect(w.scene.names.size).toBe(0); expect(w.live('perro')[0].name).toBeUndefined();
});

test('variante en pausa por 429 (tope de variantes): las figuras base siguen', async () => {
  const w = device(); w.env.VARIANT_DAILY_CAP = '1';
  w.say('un monstruo con tres ojos');
  await vi.waitFor(() => expect(w.live('g:monstruo|tres ojos')).toHaveLength(1));
  w.say('un perro con un sombrero');
  await vi.waitFor(() => expect(w.reqs('/api/figure').filter(r => r.body.detail)).toHaveLength(2));
  await settle(); expect(w.live('perro')[0].key).toBe('perro'); // sin variante: 429
  expect(w.ai.enabled()).toBe(true);
  w.say('un tapir'); await vi.waitFor(() => expect(w.live('g:tapir')).toHaveLength(1));
  w.say('un gato con una bota'); await vi.waitFor(() => expect(w.reqs('/api/understand')).toHaveLength(3)); await settle();
  expect(w.reqs('/api/figure').filter(r => r.body.detail)).toHaveLength(2); // variantes en pausa, sin red
});
