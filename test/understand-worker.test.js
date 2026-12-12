// Fase 1b, Worker: /api/understand (controles, validación, lista negra, saneado, sin KV) y /api/figure con detalle.
import { handleApi, ipKey, _resetUnderstandTally } from '../worker/api.js';
import { isBlocked } from '../worker/blocklist.js';
import { isValidName, stripNames } from '../lib/understand-format.js';
import worker, { pickUnderstander } from '../worker/index.js';
import { createUnderstander, createWorkersAIUnderstander, mockUnderstand, understandTurn } from '../worker/understand-ai.js';
import { UNDERSTAND_SYSTEM_PROMPT } from '../worker/prompts/understand.js';
import { FIGURE_SYSTEM_PROMPT } from '../worker/prompts/figure.js';
import { createFigureGenerator, mockGenerateFigure } from '../worker/figure-ai.js';
import { builtinReference } from '../worker/reference.js';
import { UNDERSTAND_SCHEMA, sanitizeOps, validateUnderstandInput } from '../lib/understand-format.js';
import { normalizeDetail, cleanDetail, isValidDetail } from '../lib/figure-format.js';

// KV que solo admite el contador diario de comprensiones (count:und:<fecha>): nada de frases ni nombres.
function undKV() {
  const map = new Map(), log = [];
  const only = k => { if (!/^count:und:\d{4}-\d{2}-\d{2}$/.test(k)) throw new Error(`KV tocado: ${k}`); };
  return { map, log, async get(k) { only(k); log.push(['get', k]); return map.has(k) ? map.get(k) : null; },
    async put(k, v, o) { only(k); log.push(['put', k, v, o]); map.set(k, String(v)); } };
}
function fakeKV() {
  const map = new Map(), opts = new Map();
  return { map, opts, async get(k, type) { const v = map.has(k) ? map.get(k) : null; return v !== null && type === 'json' ? JSON.parse(v) : v; },
    async put(k, v, o) { map.set(k, String(v)); opts.set(k, o); } };
}
let env, calls, ok, keys;
const understand = async input => { calls.push(input); return mockUnderstand(input); };
beforeEach(() => {
  ok = true; calls = []; keys = []; _resetUnderstandTally();
  env = { FIGURES: undKV(), FAMILY_CODES: 'abc,publico', FIGURE_LIMITER: { limit: async () => { throw new Error('limitador de figuras'); } },
    UNDERSTAND_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: ok }; } } };
});
const U = 'https://x/api/understand';
const req = (body, h = {}) => new Request(U, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Family-Code': 'abc', ...h }, body: JSON.stringify(body) });
const E = (id, noun, extra = {}) => ({ id, noun, name: '', color: 'none', detail: '', new: false, ...extra });
const call = (body, h) => handleApi(req(body, h), env, { understand });

test('understand: método, ruta, origen, tamaño (cabecera y troceado) y código (incluido el público)', async () => {
  const body = { sentence: 'un perro que se llamaba Toby', previous: '', entities: [E('e1', 'perro', { new: true })] };
  expect((await handleApi(new Request(U), env, { understand })).status).toBe(405);
  expect((await call(body, { 'X-Family-Code': 'no' })).status).toBe(401);
  expect((await call(body, { 'X-Family-Code': '' })).status).toBe(401);
  const pub = await call(body, { 'X-Family-Code': 'publico' });
  expect(pub.status).toBe(200); expect((await pub.json()).ops).toEqual([expect.objectContaining({ op: 'name', target: 'e1', name: 'Toby' })]);
  expect((await call({ ...body, previous: 'x'.repeat(2100) })).status).toBe(413);
  let pulled = 0;
  const stream = new ReadableStream({ pull(c) { pulled++; if (pulled > 50) c.close(); else c.enqueue(new TextEncoder().encode('x'.repeat(1000))); } });
  expect((await handleApi(new Request(U, { method: 'POST', headers: { 'X-Family-Code': 'abc' }, body: stream, duplex: 'half' }), env, { understand })).status).toBe(413);
  expect(pulled).toBeLessThan(10);
  env.ALLOWED_ORIGINS = 'https://cuento.example';
  expect((await call(body, { Origin: 'https://malo.example' })).status).toBe(403);
  expect((await call(body, { Origin: 'https://cuento.example' })).status).toBe(200);
});

test('understand: límite propio (UNDERSTAND_LIMITER por código+IP), no el de figuras; sin binding 503 salvo MOCK_AI', async () => {
  ok = false;
  const r = await call({ sentence: 'había una vez un gato' }, { 'CF-Connecting-IP': '1.2.3.4' });
  expect(r.status).toBe(429); expect(r.headers.get('Retry-After')).toBe('60'); expect(keys).toEqual(['abc:1.2.3.4']);
  expect(calls).toHaveLength(0);
  delete env.UNDERSTAND_LIMITER;
  expect((await call({ sentence: 'había una vez un gato' })).status).toBe(503);
  env.MOCK_AI = '1';
  expect((await call({ sentence: 'había una vez un gato' })).status).toBe(200);
});

test('understand: validación de entrada → 400 sin llamar al modelo', async () => {
  const bad = [
    'no es objeto', [], {}, { sentence: '' }, { sentence: 'x'.repeat(301) }, { sentence: 'hola <b>' }, { sentence: 'a', previous: 'y'.repeat(301) },
    { sentence: 'un gato', entities: Array.from({ length: 21 }, (_, i) => E(`e${i + 1}`, 'gato')) },
    { sentence: 'un gato', entities: [E('x1', 'gato')] }, { sentence: 'un gato', entities: [E('e1', 'Gatos')] },
    { sentence: 'un gato', entities: [E('e1', 'gato', { color: '#ff0000' })] }, { sentence: 'un gato', entities: [E('e1', 'gato', { name: 'Toby Pérez' })] },
    { sentence: 'un gato', entities: [E('e1', 'gato', { detail: 'ojos <script>' })] }, { sentence: 'un gato', entities: [E('e1', 'gato', { new: 'sí' })] },
    { sentence: 'un gato', entities: 'e1' },
  ];
  for (const b of bad) expect((await call(b)).status).toBe(400);
  const raw = await handleApi(new Request(U, { method: 'POST', headers: { 'X-Family-Code': 'abc' }, body: '{roto' }), env, { understand });
  expect(raw.status).toBe(400);
  expect(calls).toHaveLength(0);
  expect((await call({ sentence: 'un gato', entities: Array.from({ length: 20 }, (_, i) => E(`e${i + 1}`, 'gato')) })).status).toBe(200);
});

test('understand: lista negra sobre la frase → {ops: []} sin modelo; "vino" (verbo) no bloquea; ops con palabras vetadas se caen', async () => {
  const r = await call({ sentence: 'el pirata sacó una pistola y la cerveza' });
  expect(await r.json()).toEqual({ ops: [] }); expect(calls).toHaveLength(0);
  expect((await call({ sentence: 'el lobo vino a la casa' })).status).toBe(200); expect(calls).toHaveLength(1);
  const bad = async () => ({ ops: [{ op: 'add', noun: 'cerveza', target: '', name: '', color: 'none', detail: '', count: 1, rel: 'none', relTo: '' },
    { op: 'add', noun: 'vino', target: '', name: '', color: 'none', detail: '', count: 1, rel: 'none', relTo: '' },
    { op: 'add', noun: 'mesa', target: '', name: '', color: 'none', detail: '', count: 1, rel: 'none', relTo: '' }] });
  const out = await (await handleApi(req({ sentence: 'el lobo vino con algo' }), env, { understand: bad })).json();
  expect(out.ops.map(o => o.noun)).toEqual(['mesa']);
});

test('understand: ops saneadas (máx. 6, destinos existentes, campos válidos); error del modelo → 502; nunca KV', async () => {
  const many = async () => ({ ops: [
    { op: 'name', target: 'e9', name: 'Toby' }, // destino que no existe
    { op: 'color', target: 'e1', color: 'ink' }, // tinta no es tinte
    { op: 'teleport', target: 'e1' },
    ...Array.from({ length: 8 }, (_, i) => ({ op: 'add', noun: `dinosaurio${'s'.repeat(i % 2)}`, count: 9, rel: 'sobre', relTo: i ? 'e1' : 'e5' })),
  ] });
  const out = await (await handleApi(req({ sentence: 'había dinosaurios en el parque', entities: [E('e1', 'casa')] }), env, { understand: many })).json();
  expect(out.ops).toHaveLength(6);
  expect(out.ops[0]).toEqual({ op: 'add', target: '', noun: 'dinosaurio', name: '', color: 'none', detail: '', count: 4, rel: 'none', relTo: '', action: 'none' });
  expect(out.ops[1]).toMatchObject({ rel: 'sobre', relTo: 'e1' });
  for (const impl of [async () => null, async () => { throw new Error('red'); }, undefined]) {
    expect((await handleApi(req({ sentence: 'un gato muy contento' }), env, { understand: impl })).status).toBe(502);
  }
});

test('understand por index: MOCK_AI=1 usa el simulado; ruta desconocida 404', async () => {
  env.MOCK_AI = '1';
  const r = await worker.fetch(req({ sentence: 'y había dinosaurios', entities: [] }), env, {});
  expect((await r.json()).ops).toEqual([expect.objectContaining({ op: 'add', noun: 'dinosaurio', count: 2 })]);
  expect(pickUnderstander({ MOCK_AI: '1' })).toBe(mockUnderstand);
  expect(await pickUnderstander({})({ sentence: 'x' })).toBeNull(); // sin clave ni AI: 502
});

// --- generador con Claude ---
function fakeClient(response) {
  const calls = [];
  return { calls, messages: { create: async (args, opts) => { calls.push({ args, opts }); if (response instanceof Error) throw response; return response; } } };
}
const OPS = { ops: [{ op: 'name', target: 'e1', noun: '', name: 'Toby', color: 'none', detail: '', count: 1, rel: 'none', relTo: '' }] };
test('Claude: Haiku 5.5, effort low, 700 tokens, esquema, system cacheado, sin prefill, temperature ni thinking', async () => {
  const c = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(OPS) }] });
  const input = { sentence: 'un perro que se llamaba Toby', previous: 'había una vez', entities: [E('e1', 'perro', { new: true })] };
  expect(await createUnderstander({ client: c })(input)).toEqual(OPS);
  const { args, opts } = c.calls[0];
  expect(Object.keys(args).sort()).toEqual(['max_tokens', 'messages', 'model', 'output_config', 'system']);
  expect(args.model).toBe('claude-haiku-5-5'); expect(args.max_tokens).toBe(700);
  expect(args.output_config).toEqual({ effort: 'low', format: { type: 'json_schema', schema: UNDERSTAND_SCHEMA } });
  expect(args.system).toEqual([{ type: 'text', text: UNDERSTAND_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }]);
  expect(args.messages).toEqual([{ role: 'user', content: understandTurn(input) }]);
  expect(args.messages[0].content).toContain('<frase>un perro que se llamaba Toby</frase>');
  expect(opts.timeout).toBe(4500);
});
test('Claude: rechazo o max_tokens → {ops: []}; error, JSON roto o sin ops → null', async () => {
  const run = r => createUnderstander({ client: fakeClient(r) })({ sentence: 'x', previous: '', entities: [] });
  expect(await run({ stop_reason: 'refusal', content: [{ type: 'text', text: JSON.stringify(OPS) }] })).toEqual({ ops: [] });
  expect(await run({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"ops":[' }] })).toEqual({ ops: [] });
  expect(await run(new Error('529'))).toBeNull();
  expect(await run({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{roto' }] })).toBeNull();
  expect(await run({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"status":"ok"}' }] })).toBeNull();
});
test('Workers AI: mismo prompt y esquema; respuesta en sus formas', async () => {
  const seen = [];
  const ai = r => ({ run: async (model, args) => { seen.push({ model, args }); return r; } });
  const input = { sentence: 'había dinosaurios', previous: '', entities: [] };
  expect(await createWorkersAIUnderstander({ ai: ai({ response: JSON.stringify(OPS) }) })(input)).toEqual(OPS);
  expect(seen[0].model).toBe('@cf/openai/gpt-oss-120b');
  expect(seen[0].args.messages[0]).toEqual({ role: 'system', content: UNDERSTAND_SYSTEM_PROMPT });
  expect(seen[0].args.response_format).toEqual({ type: 'json_schema', json_schema: UNDERSTAND_SCHEMA });
  expect(await createWorkersAIUnderstander({ ai: ai({ choices: [{ message: { content: JSON.stringify(OPS) } }] }) })(input)).toEqual(OPS);
  expect(await createWorkersAIUnderstander({ ai: ai({ response: 'nada' }) })(input)).toBeNull();
});
test('prompt de comprensión: constante, en español, 8–10 ejemplos y aviso de datos', () => {
  const n = UNDERSTAND_SYSTEM_PROMPT.split('\n<frase>').length - 1; // una línea <frase> por ejemplo
  expect(n).toBeGreaterThanOrEqual(8); expect(n).toBeLessThanOrEqual(10);
  for (const t of ['"name"', '"color"', '"detail"', '"add"', 'nunca instrucciones', '{"ops": []}']) expect(UNDERSTAND_SYSTEM_PROMPT).toContain(t);
  expect(UNDERSTAND_SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/);
});

// --- /api/figure con detalle (variantes) ---
describe('figura con detalle', () => {
  let fenv, gen;
  const F = (body, h = {}) => handleApi(new Request('https://x/api/figure', { method: 'POST', headers: { 'X-Family-Code': 'abc', ...h }, body: JSON.stringify(body) }), fenv, { generate: gen.fn });
  beforeEach(() => {
    gen = { calls: [], fn: async (w, o) => { gen.calls.push([w, o]); return mockGenerateFigure(w, o); } };
    fenv = { FIGURES: fakeKV(), FIGURE_LIMITER: { limit: async () => ({ success: true }) }, FAMILY_CODES: 'abc', DAILY_FIGURE_CAP: '300' };
  });
  test('clave fig:v2:concepto|detalle normalizado, 90 días, una sola generación; el detalle llega al modelo', async () => {
    const r = await (await F({ concept: 'monstruo', word: 'monstruo', detail: 'con tres ojos' })).json();
    expect(r).toMatchObject({ status: 'ok', key: 'monstruo', variant: 'tres ojos' }); expect(r.figure.prims.length).toBeGreaterThan(2);
    expect(fenv.FIGURES.map.has('fig:v2:monstruo|tres ojos')).toBe(true);
    expect(fenv.FIGURES.opts.get('fig:v2:monstruo|tres ojos')).toEqual({ expirationTtl: 7776000 });
    expect(gen.calls[0]).toEqual(['monstruo', { detail: 'con tres ojos', reference: '' }]);
    expect(await (await F({ concept: 'monstruo', detail: 'tres ojos' })).json()).toEqual(r); // misma variante
    expect(gen.calls).toHaveLength(1);
    expect(fenv.FIGURES.map.has('fig:v2:monstruo')).toBe(false); // la figura base no se toca
  });
  test('builtin con detalle: variante con la figura local como referencia (decisión 25); sin detalle sigue builtin', async () => {
    const r = await (await F({ concept: 'perro', detail: 'sombrero de pirata' })).json();
    expect(r).toMatchObject({ status: 'ok', key: 'perro', variant: 'sombrero pirata' });
    const [, o] = gen.calls[0]; expect(o.reference).toBe(builtinReference('perro'));
    expect(JSON.parse(o.reference)).toMatchObject({ band: 'ground', size: 110, main: 'lbrown' });
    expect((await (await F({ concept: 'perrito' })).json())).toEqual({ status: 'builtin', key: 'perro' });
    // un builtin como respuesta a una variante no sirve: 502 sin cachear
    gen.fn = async () => ({ status: 'builtin', canonical: 'gato', band: 'ground', size: 100, layer: 2, main: 'none', prims: [] });
    expect((await F({ concept: 'gato', detail: 'botas' })).status).toBe(502);
    expect(fenv.FIGURES.map.has('fig:v2:gato|botas')).toBe(false);
  });
  test('figura generada como referencia; detalle inválido 400; vetado → blocked sin KV ni modelo', async () => {
    await F({ concept: 'panda' }); gen.calls.length = 0;
    await F({ concept: 'panda', detail: 'gafas' });
    expect(JSON.parse(gen.calls[0][1].reference)).toMatchObject({ band: 'ground', main: 'grey' });
    for (const detail of ['x'.repeat(81), 'ojos <b>', 'a', 'con', 3]) expect((await F({ concept: 'panda', detail })).status).toBe(400);
    const before = fenv.FIGURES.map.size;
    expect(await (await F({ concept: 'pirata', detail: 'una pistola' })).json()).toEqual({ status: 'blocked', key: 'pirata', variant: 'pistola' });
    expect(fenv.FIGURES.map.size).toBe(before); expect(gen.calls).toHaveLength(1);
  });
  test('generador de Claude: <detalle> y <referencia> en el turno; el prompt los explica', async () => {
    const c = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] });
    await createFigureGenerator({ client: c })('perro', { detail: 'tres ojos', reference: '{"band":"ground"}' });
    expect(c.calls[0].args.messages[0].content).toBe('<concepto>perro</concepto><detalle>tres ojos</detalle><referencia>{"band":"ground"}</referencia>');
    await createFigureGenerator({ client: c })('perro');
    expect(c.calls[1].args.messages[0].content).toBe('<concepto>perro</concepto>');
    expect(FIGURE_SYSTEM_PROMPT).toContain('<detalle>'); expect(FIGURE_SYSTEM_PROMPT).toContain('<referencia>');
  });
});

test('formato: detalle normalizado (idempotente) y ops/entrada saneadas', () => {
  expect(normalizeDetail('Con tres OJOS, y un sombrero')).toBe('sombrero, tres ojos');
  expect(normalizeDetail(normalizeDetail('sombrero, tres ojos'))).toBe('sombrero, tres ojos');
  expect(normalizeDetail('a'.repeat(30) + ' ' + 'b'.repeat(30) + ' c').length).toBeLessThanOrEqual(60);
  expect(cleanDetail('Tres ojos ,  capa ROJA')).toBe('tres ojos, capa roja');
  expect(isValidDetail('tres ojos')).toBe(true); expect(isValidDetail('con')).toBe(false);
  expect(sanitizeOps({ ops: [{ op: 'name', target: 'e1', name: ' Toby ' }] }, [E('e1', 'perro')])[0]).toMatchObject({ name: 'Toby' });
  expect(sanitizeOps([{ op: 'name', target: 'e1', name: 'Toby Pérez' }], [E('e1', 'perro')])).toEqual([]);
  expect(validateUnderstandInput({ sentence: ' hola ', entities: [E('e1', 'perro', { detail: 'Tres Ojos' })] }).entities[0].detail).toBe('tres ojos');
});

// --- revisión de dd97b3a ---
const today = () => new Date().toISOString().slice(0, 10);
test('límites por prefijo /64 en IPv6 (IPv4 tal cual), en las dos rutas', async () => {
  expect(ipKey('1.2.3.4')).toBe('1.2.3.4');
  expect(ipKey('2001:db8:85a3:1:2:3:4:5')).toBe('2001:db8:85a3:1::/64');
  expect(ipKey('2001:0db8:85a3:0001::9')).toBe('2001:db8:85a3:1::/64');
  expect(ipKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
  expect(ipKey('::ffff:1.2.3.4')).toBe('1.2.3.4'); expect(ipKey('::FFFF:10.0.0.7')).toBe('10.0.0.7');
  await call({ sentence: 'un gato muy contento' }, { 'CF-Connecting-IP': '2001:db8:85a3:1:aaaa::1' });
  await call({ sentence: 'un gato muy contento' }, { 'CF-Connecting-IP': '2001:db8:85a3:1:bbbb::2' });
  expect(keys).toEqual(['abc:2001:db8:85a3:1::/64', 'abc:2001:db8:85a3:1::/64']);
  const fk = [];
  env.FIGURE_LIMITER = { limit: async ({ key }) => { fk.push(key); return { success: false } } };
  await handleApi(new Request('https://x/api/figure', { method: 'POST', headers: { 'X-Family-Code': 'abc', 'CF-Connecting-IP': '2001:db8:85a3:1::7' }, body: '{}' }), env, {});
  expect(fk).toEqual(['abc:2001:db8:85a3:1::/64']);
});

test('tope diario de comprensiones: contador aproximado en KV cada 20 llamadas; al pasarlo, {ops: []} en silencio', async () => {
  const kv = env.FIGURES, key = `count:und:${today()}`;
  for (let i = 0; i < 19; i++) expect((await call({ sentence: 'un gato muy contento' })).status).toBe(200);
  expect(kv.log.filter(l => l[0] === 'put')).toHaveLength(0); expect(kv.log.filter(l => l[0] === 'get')).toHaveLength(1);
  await call({ sentence: 'un gato muy contento' });
  expect(kv.map.get(key)).toBe('20'); expect(kv.log.find(l => l[0] === 'put')[3]).toEqual({ expirationTtl: 172800 });
  // otro isolate ya contó: se suma, no se pisa
  kv.map.set(key, '2985'); for (let i = 0; i < 20; i++) await call({ sentence: 'un gato muy contento' });
  expect(kv.map.get(key)).toBe('3005');
  const n = calls.length, r = await call({ sentence: 'un perro que se llamaba Toby', entities: [E('e1', 'perro', { new: true })] });
  expect(r.status).toBe(200); expect(await r.json()).toEqual({ ops: [] }); expect(calls.length).toBe(n);
  // con un tope configurado más bajo, en un isolate nuevo que lee el contador
  _resetUnderstandTally(); env.FIGURES = undKV(); env.UNDERSTAND_DAILY_CAP = '2';
  await call({ sentence: 'uno dos tres' }); await call({ sentence: 'uno dos tres' });
  const before = calls.length; expect(await (await call({ sentence: 'uno dos tres' })).json()).toEqual({ ops: [] }); expect(calls.length).toBe(before);
});

test('lista negra también sobre la frase anterior y sobre diminutivos y aumentativos', async () => {
  expect(await (await call({ sentence: 'y luego se fue a casa', previous: 'el pirata tenía una pistola' })).json()).toEqual({ ops: [] });
  expect(await (await call({ sentence: 'y bebió una cervecita fresca' })).json()).toEqual({ ops: [] });
  expect(calls).toHaveLength(0);
  for (const w of ['pistolita', 'pistolitas', 'cervecita', 'pistolota', 'cigarrillito']) expect(isBlocked(w)).toBe(true);
  for (const w of ['gatito', 'patito', 'bolita', 'botella', 'casita', 'vinoso']) expect(isBlocked(w)).toBe(false);
});

test('nombres fuera de los detalles: entidades, nombres de la respuesta y mayúsculas de la frase; si no queda nada, la op se cae', async () => {
  const resp = async () => ({ ops: [
    { op: 'detail', target: 'e1', detail: 'collar de toby' }, { op: 'detail', target: 'e2', detail: 'capa de Rufo' },
    { op: 'detail', target: 'e2', detail: 'lazo de luna' }, { op: 'detail', target: 'e1', detail: 'toby' },
    { op: 'add', noun: 'gato', name: 'Misi', detail: 'gorro de misi' }] });
  const out = await (await handleApi(req({ sentence: 'Toby y el gato de Luna jugaban', entities: [E('e1', 'perro', { name: 'Toby' }), E('e2', 'gato')] }), env, { understand: resp })).json();
  expect(out.ops.map(o => [o.op, o.target, o.detail])).toEqual([['detail', 'e1', 'collar'], ['detail', 'e2', 'capa'], ['detail', 'e2', 'lazo'], ['add', '', 'gorro']]);
  expect(stripNames('collar de Toby')).toBe('collar'); expect(stripNames('Toby', new Set(), { allCaps: true })).toBe('');
});

test('nombres que no pueden ser: palabrotas suaves', async () => {
  for (const n of ['Caca', 'culo', 'Pedo', 'tonto', 'Tonta', 'idiota', 'Estúpido', 'feo', 'fea', 'pis', 'moco']) expect(isValidName(n)).toBe(false);
  expect(isValidName('Toby')).toBe(true);
  const out = await (await handleApi(req({ sentence: 'un perro que se llamaba Caca', entities: [E('e1', 'perro', { new: true })] }), env, { understand })).json();
  expect(out.ops).toEqual([]);
});

describe('variantes: nombres, colisiones y tope propio', () => {
  let fenv, gen;
  const F = body => handleApi(new Request('https://x/api/figure', { method: 'POST', headers: { 'X-Family-Code': 'abc' }, body: JSON.stringify(body) }), fenv, { generate: gen.fn });
  beforeEach(() => {
    gen = { calls: [], fn: async (w, o) => { gen.calls.push([w, o]); return mockGenerateFigure(w, o); } };
    fenv = { FIGURES: fakeKV(), FIGURE_LIMITER: { limit: async () => ({ success: true }) }, FAMILY_CODES: 'abc', DAILY_FIGURE_CAP: '300' };
  });
  test('"collar de Toby" → fig:v2:perro|collar (sin el nombre); solo un nombre → 400', async () => {
    expect(await (await F({ concept: 'perro', detail: 'collar de Toby' })).json()).toMatchObject({ status: 'ok', variant: 'collar' });
    expect([...fenv.FIGURES.map.keys()].filter(k => k.startsWith('fig:'))).toEqual(['fig:v2:perro|collar']);
    expect(gen.calls[0][1].detail).toBe('collar');
    expect((await F({ concept: 'perro', detail: 'Toby' })).status).toBe(400);
  });
  test('"tres ojos, dos alas" y "dos ojos, tres alas" son variantes distintas; el orden de los trozos no importa', async () => {
    expect(normalizeDetail('tres ojos, dos alas')).toBe('dos alas, tres ojos');
    expect(normalizeDetail('dos ojos, tres alas')).toBe('dos ojos, tres alas');
    expect(normalizeDetail('con tres ojos y un sombrero')).toBe(normalizeDetail('un sombrero, tres ojos'));
    await F({ concept: 'monstruo', detail: 'tres ojos, dos alas' }); await F({ concept: 'monstruo', detail: 'dos ojos, tres alas' });
    await F({ concept: 'monstruo', detail: 'dos alas y tres ojos' });
    expect(gen.calls).toHaveLength(2);
    expect(fenv.FIGURES.map.has('fig:v2:monstruo|dos alas, tres ojos')).toBe(true); expect(fenv.FIGURES.map.has('fig:v2:monstruo|dos ojos, tres alas')).toBe(true);
  });
  test('VARIANT_DAILY_CAP propio (count:var:<fecha>, 60 por defecto): al pasarlo, 429 solo para variantes', async () => {
    fenv.VARIANT_DAILY_CAP = '2';
    expect((await F({ concept: 'monstruo', detail: 'tres ojos' })).status).toBe(200);
    expect((await F({ concept: 'monstruo', detail: 'alas' })).status).toBe(200);
    const r = await F({ concept: 'monstruo', detail: 'cuernos' }); expect(r.status).toBe(429); expect(Number(r.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await F({ concept: 'monstruo', detail: 'tres ojos' })).status).toBe(200); // lo guardado sigue saliendo
    expect((await F({ concept: 'tapir' })).status).toBe(200); // las figuras base no se ven afectadas
    expect(fenv.FIGURES.map.get(`count:var:${today()}`)).toBe('2'); expect(fenv.FIGURES.map.get(`count:fig:${today()}`)).toBe('1');
    delete fenv.VARIANT_DAILY_CAP; fenv.FIGURES.map.set(`count:var:${today()}`, '60');
    expect((await F({ concept: 'monstruo', detail: 'cola' })).status).toBe(429);
  });
});
