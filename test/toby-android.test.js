// Lo que vio la dueña en Android (Chrome): "había una vez un perro que se llamaba Toby Toby tenía un sombrero rojo" con un
// Toby ya guardado de otro cuento → dos perros, sin sombrero y sin rojo. Cadena real: tokens → createHolds → director →
// createAI → handleApi, con las respuestas de producción y sus tiempos (comprensión 2,3 s, variante nueva 6 s).
import { createDirector } from '@/lib/director';
import { Scene } from '@/lib/scene';
import { tokens } from '@/lib/vocab';
import { createAI } from '@/lib/ai';
import { createCharacters, CHARACTERS_KEY } from '@/lib/characters';
import { createHolds } from '@/lib/partials';
import { handleApi } from '../worker/api.js';
import { mockGenerateFigure } from '../worker/figure-ai.js';
import { memStorage } from './helpers.js';

const plain = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const op = o => ({ target: '', noun: '', name: '', color: 'none', detail: '', count: 1, rel: 'none', relTo: '', ...o });
function fakeKV() { const map = new Map(); return { map, async get(k, t) { const v = map.has(k) ? map.get(k) : null; return v !== null && t === 'json' ? JSON.parse(v) : v; }, async put(k, v) { map.set(k, String(v)); } }; }
// Como el modelo de producción: "se llamaba Toby" → name sobre el perro nuevo; "tenía un sombrero rojo" → detail sobre el
// que ya se llama Toby (si lo hay) o sobre el que se acaba de nombrar. Opcional: además un color rojo (el modelo a veces lo da).
const prodUnderstand = ({ alsoColor = false } = {}) => async ({ sentence, entities }) => {
  await sleep(2300);
  const s = plain(sentence), ops = [];
  const named = entities.find(e => plain(e.name) === 'toby'), fresh = entities.filter(e => e.new && e.noun === 'perro').at(-1);
  let t = named?.id;
  if (/se llamaba toby/.test(s)) { const tg = (fresh || entities.filter(e => !e.name).at(-1) || entities.at(-1)).id; ops.push(op({ op: 'name', target: tg, name: 'Toby' })); t ??= tg; }
  if (/sombrero rojo/.test(s) && t) {
    ops.push(op({ op: 'detail', target: t, detail: 'sombrero rojo' }));
    if (alsoColor) ops.push(op({ op: 'color', target: t, color: 'red' }));
  }
  return { ops };
};
const TOBY = { name: 'Toby', noun: 'perro', figKey: 'perro', tint: null, detail: '', seed: 9973, scale: 0.9 };
function device({ stored = null, understand = prodUnderstand() } = {}) {
  const storage = memStorage({ 'ys:code': 'abc', ...(stored ? { [CHARACTERS_KEY]: JSON.stringify({ toby: stored }) } : {}) });
  const env = { FIGURES: fakeKV(), FIGURE_LIMITER: { limit: async () => ({ success: true }) }, UNDERSTAND_LIMITER: { limit: async () => ({ success: true }) },
    FAMILY_CODES: 'abc', DAILY_FIGURE_CAP: '300' };
  const generate = async (w, o) => { await sleep(6000); return mockGenerateFigure(w, o); };
  const fetchImpl = (url, init) => handleApi(new Request('https://w.example' + url, init), env, { generate, understand });
  const ai = createAI({ fetchImpl, storage });
  const scene = new Scene(), d = createDirector({ scene, ai, characters: createCharacters(storage) });
  const holds = createHolds(evs => d.onEvents(evs));
  let i = 0;
  // un resultado de voz: parciales crecientes (como Chrome) y el final; luego la señal de frase
  const say = (text, { partials = true } = {}) => {
    const words = text.split(' ');
    if (partials) for (let k = 1; k < words.length; k++) holds.feed(i, tokens(words.slice(0, k).join(' '), { names: d.names() }), false);
    holds.feed(i++, tokens(text, { names: d.names() }), true); d.sentence(text);
  };
  const dogs = () => scene.items.filter(it => !it.fadeAt && it.noun === 'perro');
  const saved = () => JSON.parse(storage.getItem(CHARACTERS_KEY) || '{}').toby;
  return { scene, d, say, dogs, saved, env, newSheet: () => { d.reset(); scene.clear(); } };
}
const wait = ms => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// el detalle llega con la variante, el perro no cambia de sitio ni de color, y la ficha guarda la figura con sombrero
async function expectHatOnOneToby(w) {
  expect(w.dogs()).toHaveLength(1);
  const [toby] = w.dogs(), { id, x } = toby;
  expect(toby.name).toBe('Toby'); expect(w.scene.names.get('toby')).toBe(id);
  await wait(2400); // comprensión
  expect(w.dogs()).toHaveLength(1);
  await wait(6100); // variante nueva
  const [after] = w.dogs();
  expect(w.dogs()).toHaveLength(1);
  expect(after).toMatchObject({ id, x, key: 'g:perro|sombrero rojo', name: 'Toby', tint: null });
  expect(w.saved()).toMatchObject({ figKey: 'g:perro|sombrero rojo', detail: 'sombrero rojo', tint: null });
}

test('Toby guardado + "…se llamaba Toby Toby tenía un sombrero rojo" en un solo resultado final: un perro, con sombrero', async () => {
  const w = device({ stored: TOBY });
  w.say('había una vez un perro que se llamaba Toby Toby tenía un sombrero rojo');
  await expectHatOnOneToby(w);
});

test('igual, en varios finales y con "toby" en minúscula', async () => {
  const w = device({ stored: TOBY });
  w.say('había una vez un perro que se llamaba toby'); await wait(100);
  w.say('toby tenía un sombrero rojo');
  await wait(2300); // la segunda comprensión espera a la primera
  await expectHatOnOneToby(w);
});

test('sin parciales (Android da a veces solo el resultado final)', async () => {
  const w = device({ stored: TOBY });
  w.say('había una vez un perro que se llamaba Toby Toby tenía un sombrero rojo', { partials: false });
  await expectHatOnOneToby(w);
});

test('ficha vieja "con sombrero rojo" pero con la figura sin él (la variante no llegó): se vuelve a pedir y aparece', async () => {
  const w = device({ stored: { ...TOBY, detail: 'sombrero rojo' } });
  w.say('había una vez un perro que se llamaba Toby Toby tenía un sombrero rojo');
  await expectHatOnOneToby(w);
});

test('Toby guardado traído sin "se llamaba" ("Toby tenía un sombrero rojo" en hoja nueva): el guardado, con sombrero', async () => {
  const w = device({ stored: TOBY });
  w.say('Toby tenía un sombrero rojo');
  await expectHatOnOneToby(w);
});

test('al adoptar el nombre, el perro nuevo toma el aspecto guardado (figura con sombrero ya en L1, tinte, escala)', async () => {
  const w = device();
  w.say('había una vez un perro que se llamaba Toby Toby tenía un sombrero rojo');
  await wait(9000);
  expect(w.saved()).toMatchObject({ figKey: 'g:perro|sombrero rojo' });
  w.newSheet();
  w.say('había una vez un perro que se llamaba Toby');
  expect(w.dogs()).toHaveLength(1);
  expect(w.dogs()[0]).toMatchObject({ key: 'g:perro|sombrero rojo', name: 'Toby', s: w.saved().scale, seed: w.saved().seed });
});

test('"Hoja nueva" antes de que llegue la variante: la ficha no queda "con sombrero" sin sombrero', async () => {
  const w = device();
  w.say('había una vez un perro que se llamaba Toby Toby tenía un sombrero rojo');
  await wait(2400); // ya hay detalle, la variante aún no
  expect(w.dogs()[0].detail).toBe('sombrero rojo');
  expect(w.saved()).toMatchObject({ figKey: 'perro', detail: '' });
  w.newSheet(); await wait(7000);
  expect(w.saved()).toMatchObject({ figKey: 'perro', detail: '' });
});

test('si la comprensión nombra Toby a otro perro, la copia traída de la ficha se va (no quedan dos)', async () => {
  const w = device({ stored: TOBY });
  w.say('había un perro'); w.say('Toby saltaba'); // traído de la ficha: hay dos
  expect(w.dogs()).toHaveLength(2);
  const [fresh, restored] = w.dogs();
  w.say('el perro se llamaba Toby');
  await wait(3 * 2400);
  expect(w.dogs()).toEqual([fresh]); expect(fresh.name).toBe('Toby'); expect(restored.fadeAt).toBeTruthy();
});

test('"rojo" del sombrero no tiñe al perro: ni por la vía rápida sin determinante ni con un color del modelo', async () => {
  const w = device({ understand: prodUnderstand({ alsoColor: true }) });
  w.say('había una vez un perro que se llamaba Toby');
  await wait(2400);
  w.say('Toby tenía sombrero rojo');
  expect(w.dogs()[0].tint).toBe(null);
  await wait(2400 + 6100);
  expect(w.dogs()[0]).toMatchObject({ key: 'g:perro|sombrero rojo', tint: null });
  // un color suelto sí tiñe: "Toby era rojo"
  w.say('Toby era rojo'); expect(w.dogs()[0].tint).toBe('red');
});

test('tokens: "se llamaba Toby" marca naming; "Toby" solo no; "sombrero" sin determinante es atributo (cierra el color)', () => {
  const t = tokens('un perro que se llamaba Toby Toby tenía sombrero rojo', { names: new Set(['toby']) });
  expect(t.filter(x => x.kind === 'name').map(x => !!x.naming)).toEqual([true, false]);
  expect(t.find(x => x.raw === 'sombrero')).toMatchObject({ kind: 'none', gap: true, attr: true });
});
