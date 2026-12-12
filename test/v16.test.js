// v1.6: animaciones. Vida en reposo (transformación por fotograma, sin tocar x/base) y acciones dichas en el cuento.
import { Scene } from '@/lib/scene';
import { createDirector } from '@/lib/director';
import { tokens } from '@/lib/vocab';
import { poseOf, idleKind, verbOf, ACT_MS, ZZZ_MS } from '@/lib/motion';
import { sanitizeOps, UNDERSTAND_SCHEMA, OPS } from '@/lib/understand-format';
import { mockUnderstand } from '@/worker/understand-ai';
import { UNDERSTAND_SYSTEM_PROMPT } from '@/worker/prompts/understand';
import { APP_VERSION } from '@/lib/version';
import { fakeAI } from './helpers.js';

let T = 1000;
beforeEach(() => { T = 1000; vi.spyOn(performance, 'now').mockImplementation(() => T); });
afterEach(() => vi.restoreAllMocks());

function phone({ ai = fakeAI({}, { enabled: false }) } = {}) {
  const scene = new Scene(); scene.setView(412);
  const d = createDirector({ scene, ai });
  const say = text => { d.onEvents(tokens(text, { names: d.names() }).filter(t => t.kind !== 'none' || t.gap)); d.sentence(text, { understand: false }); };
  return { scene, d, say, live: k => scene.items.filter(i => !i.fadeAt && i.layer >= 0 && (!k || i.key === k)) };
}
const inView = (sc, it) => { const sp = sc.span(it); return sp.l >= sc.camTarget - 0.5 && sp.r <= sc.camTarget + sc.viewW + 0.5; };
const pose = (sc, it, now) => { const out = {}; poseOf(it, now, out, sc, it.born + 1100); return out; };
// posición visible (ancla + desplazamiento) a lo largo de una acción
const track = (sc, it, a, steps = 40) => Array.from({ length: steps + 1 }, (_, i) => { const p = pose(sc, it, a.t0 + a.dur * i / steps); return { x: it.x + p.dx, y: it.base + p.dy }; });

describe('verbos (vía rápida)', () => {
  test('formas: presente, pretérito, imperfecto, plural', () => {
    for (const [w, key, num] of [['salta', 'jump', 's'], ['saltó', 'jump', 's'], ['saltaba', 'jump', 's'], ['saltaron', 'jump', 'p'], ['corrió', 'run', 's'],
      ['corrían', 'run', 'p'], ['voló', 'fly', 's'], ['volaban', 'fly', 'p'], ['caminó', 'walk', 's'], ['paseaba', 'walk', 's'], ['durmió', 'sleep', 's'],
      ['dormía', 'sleep', 's'], ['bailaba', 'dance', 's'], ['bailaron', 'dance', 'p'], ['nadaba', 'swim', 's'], ['giró', 'spin', 's'], ['vueltas', 'spin', '?'],
      ['escondió', 'hide', 's'], ['lloraba', 'cry', 's'], ['saltar', 'jump', '?'], ['corriendo', 'run', '?']]) {
      const t = tokens('Toby ' + w)[1]; expect(t).toMatchObject({ kind: 'act', key, num });
    }
    expect(tokens('se rió')[1]).toMatchObject({ kind: 'act', key: 'wiggle' });
    expect(tokens('un río')[1]).toMatchObject({ kind: 'noun', key: 'mar' }); // el río sigue siendo agua
    expect(tokens('no había nada')[2].kind).toBe('none'); // "nada" no es nadar
    expect(tokens('dio un salto')[2].kind).not.toBe('act'); // tras determinante es sustantivo
    expect(verbOf('rio')).toBeNull();
  });
  test('"un perro que se llamaba Toby. Toby saltó": salta el perro; vuelve a su sitio', () => {
    const w = phone(); w.say('un perro'); const dog = w.scene.last; const x = dog.x, base = dog.base;
    w.say('saltó');
    expect(dog.acts).toHaveLength(1); const [a] = dog.acts; expect(a.type).toBe('jump');
    expect(a.t0).toBeGreaterThanOrEqual(dog.born + 1100); // empieza cuando ya está dibujado
    const path = track(w.scene, dog, a);
    expect(Math.min(...path.map(p => p.y))).toBeLessThan(base - 25); // sube
    expect(path.at(-1).y).toBeCloseTo(base, 0); expect(path.at(-1).x).toBeCloseTo(x, 5); // y vuelve
    expect(dog.x).toBe(x); expect(dog.base).toBe(base);
  });
  test('sin sujeto reciente: nada se anima y la palabra hace lo de siempre (corrió = cámara, dormía = noche)', () => {
    const w = phone(); w.say('un perro'); const dog = w.scene.last;
    T += 5000; w.say('saltó'); expect(dog.acts || []).toHaveLength(0);
    w.say('dormía'); expect(w.scene.night).toBe(true);
    const v = phone(); v.say('corrió hacia la casa'); expect(v.live('casa')).toHaveLength(1); expect(v.scene.camTarget).toBeGreaterThan(0);
  });
  test('una cosa (la casa) no es sujeto: "el perro estaba en la casa y saltó" salta el perro', () => {
    const w = phone(); w.say('un perro'); const dog = w.scene.last; w.say('una casa');
    w.say('el perro estaba en la casa y saltó');
    expect(dog.acts?.map(a => a.type)).toEqual(['jump']);
    expect(w.live('casa')[0].acts || []).toHaveLength(0);
  });
  test('sujetos en plural: "Toby y el gato saltaron" saltan los dos; "dos perros saltando" los dos', () => {
    const w = phone(); w.say('un perro'); const dog = w.scene.last; w.say('un gato'); const cat = w.scene.last;
    T += 4500; w.say('el perro y el gato saltaron');
    expect(dog.acts?.[0]?.type).toBe('jump'); expect(cat.acts?.[0]?.type).toBe('jump');
    const v = phone(); v.say('dos perros saltando'); for (const d of v.live('perro')) expect(d.acts?.[0]?.type).toBe('jump');
    const u = phone(); u.say('un perro y un gato'); u.say('saltó'); // singular: el último
    expect(u.live('gato')[0].acts?.[0]?.type).toBe('jump'); expect(u.live('perro')[0].acts || []).toHaveLength(0);
  });
  test('nombres: el verbo tras un nombre anima a ese personaje (aunque haya otros más nuevos)', () => {
    const w = phone(); w.say('un perro'); const dog = w.scene.last; w.scene.setName(dog, 'Toby', 'toby');
    w.say('un gato'); T += 5000;
    w.say('Toby se durmió');
    expect(dog.acts?.[0]?.type).toBe('sleep'); expect(dog.asleep).toBe(true); expect(w.scene.night).toBe(false);
  });
});

test('"un perro que se llamaba Toby. Toby saltó. … Toby se durmió" de una vez (con comprensión): es Toby, no el último', () => {
  const scene = new Scene(); scene.setView(412); const d = createDirector({ scene, ai: fakeAI({}) });
  const text = 'un perro que se llamaba Toby. Toby saltó. Un pájaro voló. El conejo corrió hacia la casa. Toby se durmió.';
  d.onEvents(tokens(text, { names: d.names(), soon: true }).filter(t => t.kind !== 'none' || t.gap));
  const [dog] = scene.items.filter(i => i.key === 'perro'), [bird] = scene.items.filter(i => i.key === 'pajaro'), [rabbit] = scene.items.filter(i => i.key === 'conejo');
  expect(dog.acts.map(a => a.type)).toEqual(['jump', 'sleep']); expect(bird.acts.map(a => a.type)).toEqual(['fly']);
  expect(rabbit.acts.map(a => a.type)).toEqual(['run']);
  expect(scene.names.size).toBe(0); expect(dog.name).toBeUndefined(); // no se registra: eso lo hace la comprensión
  // sin código (soon: false) los tokens son los de siempre
  expect(tokens(text, { names: new Set() })).toEqual(tokens(text));
});

describe('acciones: posiciones a lo largo del tiempo', () => {
  test('volar sin destino no acaba tapado por otra cosa del cielo si hay sitio', () => {
    for (let run = 0; run < 30; run++) {
      const w = phone(); w.say('un sol'); w.say('un pájaro'); const bird = w.scene.last; w.say('voló');
      const sun = w.live('sol')[0], p = w.scene.span(bird), q = w.scene.span(sun);
      const ov = Math.max(0, Math.min(p.r, q.r) - Math.max(p.l, q.l)) * (Math.min(p.b, q.b) - Math.max(p.t, q.t) > 4 ? 1 : 0);
      expect(ov).toBeLessThan(10); expect(inView(w.scene, bird)).toBe(true);
    }
  });
  test('correr: ~150 hacia donde hay sitio, acaba entero a la vista; x guardada = destino; se suelta de su relación', () => {
    for (let run = 0; run < 20; run++) {
      const w = phone(); w.say('un perro'); const dog = w.scene.last; const x0 = dog.x;
      w.say('un coche'); w.say('el perro sobre el coche'); expect(dog.rel).toBeTruthy();
      w.say('el perro corrió'); const a = dog.acts.at(-1);
      expect(a.type).toBe('run'); expect(dog.rel).toBeUndefined();
      expect(inView(w.scene, dog)).toBe(true);
      const path = track(w.scene, dog, a);
      expect(path.at(-1).x).toBeCloseTo(dog.x, 5); expect(path.at(-1).y).toBeCloseTo(dog.base, 5);
      expect(Math.abs(path[0].x - (dog.x + a.ox))).toBeLessThan(1e-6);
      expect(Math.abs(a.ox)).toBeLessThanOrEqual(150.001);
      void x0;
    }
  });
  test('caminar: ~100 y acaba a la vista; volar (suelo): sube al cielo, cruza ~40 % y aterriza; pájaro: se queda arriba', () => {
    for (let run = 0; run < 20; run++) {
      const w = phone(); w.say('un perro'); const dog = w.scene.last;
      w.say('caminó'); const a = dog.acts.at(-1); expect(Math.abs(a.ox)).toBeLessThanOrEqual(100.001); expect(inView(w.scene, dog)).toBe(true);
      T += 5000; w.say('el perro voló'); const f = dog.acts.at(-1); expect(f.type).toBe('fly');
      const path = track(w.scene, dog, f); expect(Math.min(...path.map(p => p.y)) - 100 * dog.s).toBeLessThan(260); // en el cielo
      expect(path.at(-1).y).toBeCloseTo(dog.base, 5); expect(inView(w.scene, dog)).toBe(true);
      const v = phone(); v.say('un pájaro'); const bird = v.scene.last; const base = bird.base; v.say('voló');
      expect(bird.base).toBe(base); expect(inView(v.scene, bird)).toBe(true); expect(Math.abs(bird.acts[0].ox)).toBeGreaterThan(40);
    }
  });
  test('"el conejo corrió hacia la casa": acaba junto a la casa (no la cámara a lo loco); la cámara lo sigue si hace falta', () => {
    const w = phone(); w.say('un conejo'); const rabbit = w.scene.last;
    w.say('el conejo corrió hacia la casa');
    const [casa] = w.live('casa'); expect(casa).toBeTruthy();
    expect(rabbit.acts.filter(a => a.type === 'run')).toHaveLength(1);
    const rs = w.scene.span(rabbit), cs = w.scene.span(casa);
    expect(Math.min(Math.abs(rs.r - cs.l), Math.abs(cs.r - rs.l))).toBeLessThan(12);
    expect(inView(w.scene, rabbit)).toBe(true);
    // casa lejos (la cámara se fue): el conejo va hasta ella y la cámara le sigue
    const v = phone(); v.say('una casa'); const far = v.scene.last; v.scene.camTarget = v.scene.camX = 2500; v.say('un conejo'); const r2 = v.scene.last;
    v.say('el conejo corrió hacia la casa'); expect(v.live('casa')).toHaveLength(1);
    expect(Math.abs(r2.x - far.x)).toBeLessThan(200); expect(inView(v.scene, r2)).toBe(true);
  });
  test('dormir: las z viven lo que dura; esconderse vuelve a su tamaño y opacidad; girar da una vuelta entera', () => {
    const w = phone(); w.say('un gato'); const cat = w.scene.last;
    w.say('se durmió'); const z = cat.acts[0]; expect(z.dur).toBe(ZZZ_MS);
    expect(pose(w.scene, cat, z.t0 + 100).act).toBe(z); expect(pose(w.scene, cat, z.t0 + ZZZ_MS + 1).act).toBeNull();
    T += 5000; w.say('el gato se escondió'); const h = cat.acts.at(-1);
    const mid = pose(w.scene, cat, h.t0 + h.dur / 2); expect(mid.alpha).toBeCloseTo(0.3, 5); expect(mid.sx).toBeLessThan(0.7);
    const end = pose(w.scene, cat, h.t0 + h.dur + 1); expect(end.alpha).toBe(1);
    T += 9000; w.say('el gato giró'); const s = cat.acts.at(-1);
    expect(pose(w.scene, cat, s.t0 + s.dur - 0.01).rot).toBeCloseTo(Math.PI * 2, 1);
  });
  test('las acciones nunca borran ni cambian la identidad: el personaje con nombre sigue siendo él', () => {
    const w = phone(); w.say('un perro'); const dog = w.scene.last; w.scene.setName(dog, 'Toby', 'toby');
    const n = w.scene.items.length;
    for (const v of ['saltó', 'corrió', 'voló', 'bailaba', 'lloraba', 'se escondió']) { T += 5000; w.say('Toby ' + v); }
    expect(w.scene.items).toHaveLength(n); expect(w.scene.names.get('toby')).toBe(dog.id); expect(dog.name).toBe('Toby');
    expect(inView(w.scene, dog)).toBe(true);
  });
  test('el gato sobre el perro se va con él', () => {
    const w = phone(); w.say('un perro'); const dog = w.scene.last; w.say('un gato sobre el perro'); const [cat] = w.live('gato');
    expect(cat.rel?.to).toBe(dog.id);
    T += 5000; w.say('el perro corrió'); expect(cat.x).toBe(dog.x); expect(cat.acts?.[0]?.type).toBe('run');
  });
});

describe('vida en reposo', () => {
  test('clasificación por banda y nombre (también figuras de la IA)', () => {
    expect(idleKind('perro', 'ground')).toBe('breathe'); expect(idleKind('pajaro', 'sky')).toBe('flap');
    expect(idleKind('nube', 'sky')).toBe('cloud'); expect(idleKind('sol', 'sky')).toBe('sun'); expect(idleKind('estrella', 'sky')).toBe('twinkle');
    expect(idleKind('pez', 'water')).toBe('swim'); expect(idleKind('casa', 'ground')).toBeNull(); expect(idleKind('castillo', 'ground')).toBeNull();
    expect(idleKind('g:ballena', 'water')).toBe('swim'); expect(idleKind('g:murcielago|alas grandes', 'sky')).toBe('flap');
    expect(idleKind('g:elefante', 'ground')).toBe('breathe'); expect(idleKind('g:mesa', 'ground')).toBeNull();
    expect(idleKind('g:mesa', 'ground', true)).toBe('breathe'); // con nombre es un personaje
    expect(idleKind('__pending', 'ground')).toBeNull();
  });
  test('respirar: pequeño (≤2 %), empieza tras dibujarse y no cambia x/base guardados', () => {
    const w = phone(); w.say('un perro'); const dog = w.scene.last; const { x, base } = dog;
    expect(pose(w.scene, dog, dog.born + 500).sy).toBe(1); // aún se dibuja
    let maxd = 0; for (let t = 0; t < 6000; t += 50) maxd = Math.max(maxd, Math.abs(pose(w.scene, dog, dog.born + 3000 + t).sy - 1));
    expect(maxd).toBeGreaterThan(0.01); expect(maxd).toBeLessThanOrEqual(0.02);
    expect(dog.x).toBe(x); expect(dog.base).toBe(base);
  });
  test('nube: se mueve despacio y nunca sale de lo visible', () => {
    const w = phone(); w.say('una nube'); const n = w.scene.last; w.scene.camX = w.scene.camTarget;
    let prev = null;
    for (let t = 0; t < 60000; t += 100) {
      const p = pose(w.scene, n, n.born + 2000 + t), sp = w.scene.span(n);
      expect(sp.l + p.dx).toBeGreaterThanOrEqual(w.scene.camX - 0.5); expect(sp.r + p.dx).toBeLessThanOrEqual(w.scene.camX + w.scene.viewW + 0.5);
      if (prev !== null) expect(Math.abs(p.dx - prev)).toBeLessThan(1); // < 10 unidades/s
      prev = p.dx;
    }
  });
  test('prefers-reduced-motion: sin vida en reposo', () => {
    const w = phone(); w.scene.reduced = true; w.say('un perro, un pájaro, una nube, una estrella');
    for (const it of w.live()) for (let t = 0; t < 4000; t += 250) expect(poseOf(it, it.born + 2000 + t, {}, w.scene, it.born + 1100)).toBe(false);
  });
  test('dibujar un fotograma con vida y acciones no reserva figuras nuevas ni cambia nada guardado', () => {
    const w = phone(); w.say('un perro que se llamaba Toby. Toby saltó. Un pájaro voló. El conejo corrió hacia la casa. Toby se durmió.');
    const snap = w.scene.items.map(i => [i.x, i.base, i.prims]);
    const noop = () => {}; const ctx = new Proxy({ canvas: { width: 412, height: 700 } }, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => { t[k] = v; return true; } });
    for (let t = 0; t < 8000; t += 16) w.scene.frame(ctx, T + t);
    expect(w.scene.items.map(i => [i.x, i.base, i.prims])).toEqual(snap);
  });
});

describe('comprensión: op action', () => {
  const ents = [{ id: 'e1', noun: 'perro' }, { id: 'e2', noun: 'gato' }];
  test('esquema y saneado: lista cerrada, destino existente, sin repetir', () => {
    expect(OPS).toContain('action'); expect(UNDERSTAND_SCHEMA.properties.ops.items.required).toContain('action');
    expect(UNDERSTAND_SCHEMA.properties.ops.items.properties.action.enum).toEqual(['none', 'jump', 'run', 'fly', 'walk', 'sleep', 'dance', 'swim', 'spin', 'hide', 'wiggle', 'cry']);
    const out = sanitizeOps([{ op: 'action', target: 'e1', action: 'jump' }, { op: 'action', target: 'e1', action: 'jump' }, { op: 'action', target: 'e9', action: 'jump' },
      { op: 'action', target: 'e2', action: 'explode' }, { op: 'action', target: 'e2', action: 'dance' }], ents);
    expect(out).toEqual([{ op: 'action', target: 'e1', noun: '', name: '', color: 'none', detail: '', count: 1, rel: 'none', relTo: '', action: 'jump' },
      { op: 'action', target: 'e2', noun: '', name: '', color: 'none', detail: '', count: 1, rel: 'none', relTo: '', action: 'dance' }]);
    expect(sanitizeOps([{ op: 'name', target: 'e1', name: 'Toby', action: 'jump' }], ents)[0].action).toBe('none');
    expect(UNDERSTAND_SYSTEM_PROMPT).toContain('"action"'); expect(UNDERSTAND_SYSTEM_PROMPT).toContain('se puso a saltar');
  });
  test('"y entonces el perro, muy contento, se puso a saltar": la comprensión lo anima si la vía rápida no pudo', async () => {
    const ai = { ...fakeAI({}), understand: async p => ({ ops: sanitizeOps((await mockUnderstand(p)).ops, p.entities, p) }) };
    const scene = new Scene(); scene.setView(412); const d = createDirector({ scene, ai });
    d.onEvents(tokens('un perro')); d.sentence('un perro');
    const dog = scene.last; T += 6000; // la vía rápida ya no lo tiene como sujeto (voz lenta)
    d.onEvents(tokens('y entonces se puso a saltar')); expect(dog.acts || []).toHaveLength(0);
    d.sentence('y entonces el perro, muy contento, se puso a saltar');
    await vi.waitFor(() => expect(dog.acts?.map(a => a.type)).toEqual(['jump']));
  });
  test('no repite lo que la vía rápida ya hizo en la misma frase', async () => {
    let answer = null;
    const ai = { ...fakeAI({}), understand: async p => { answer = p; return { ops: [{ op: 'action', target: p.entities[0].id, action: 'jump' }] }; } };
    const scene = new Scene(); scene.setView(412); const d = createDirector({ scene, ai });
    const text = 'el perrito estaba feliz y saltaba'; d.onEvents(tokens('un perro')); const dog = scene.last;
    d.onEvents(tokens(text)); d.sentence(text);
    await vi.waitFor(() => expect(answer).not.toBeNull()); await new Promise(r => setTimeout(r, 0));
    expect(dog.acts.map(a => a.type)).toEqual(['jump']);
    // en otra frase sí vale
    d.onEvents(tokens('y otra vez')); d.sentence('y otra vez más'); answer = null;
    await vi.waitFor(() => expect(answer).not.toBeNull()); await new Promise(r => setTimeout(r, 0));
    expect(dog.acts.map(a => a.type)).toEqual(['jump', 'jump']);
  });
});

test('modo local: las palabras conocidas se dibujan al instante como siempre; versión 1.6', () => {
  const w = phone(); w.say('un perro saltó y un gato bailaba');
  expect(w.live('perro')).toHaveLength(1); expect(w.live('gato')).toHaveLength(1);
  for (const it of w.live()) expect(it.born).toBeLessThan(T + 400 * 3);
  expect(APP_VERSION).toBe('1.6'); expect(ACT_MS.jump).toBeLessThanOrEqual(1600);
});
