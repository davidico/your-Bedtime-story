// v1.5: colocación sin montones en el móvil (todo entero a la vista, sin pisarse si hay sitio, la cámara avanza si está
// lleno, un solo sol), guarda de finales repetidos en Android y código propio frente al público.
import { Scene, UNIQUE_SKY } from '@/lib/scene';
import { createDirector } from '@/lib/director';
import { tokens } from '@/lib/vocab';
import { createAI } from '@/lib/ai';
import { createFinalGuard, createHolds } from '@/lib/partials';
import { memStorage, fakeAI } from './helpers.js';

const OPENING_MOBILE = 'Había una vez una niña que vivía en una casa. El sol brillaba y una nube pasaba.';
function phone({ ai = fakeAI({}, { enabled: false }) } = {}) {
  const scene = new Scene(); scene.setView(412);
  const d = createDirector({ scene, ai });
  const say = text => { d.onEvents(tokens(text).filter(t => t.kind !== 'none' || t.gap)); d.sentence(text, { understand: false }); };
  return { scene, d, say, live: () => scene.items.filter(i => !i.fadeAt && i.layer >= 0) };
}
const visible = (sc, it) => { const sp = sc.span(it); return sp.l >= sc.camTarget - 0.01 && sp.r <= sc.camTarget + sc.viewW + 0.01; };
const overlap = (sc, a, b) => { const p = sc.span(a), q = sc.span(b); return Math.max(0, Math.min(p.r, q.r) - Math.max(p.l, q.l)); };
const sameLayer = (a, b) => a.band === 'ground' && b.band === 'ground' && Math.floor(a.layer) === Math.floor(b.layer) && a.layer > 0;

describe('colocación en un móvil (571 de mundo visible)', () => {
  test('cada figura nueva cabe entera en lo visible (caja real del dibujo)', () => {
    for (let run = 0; run < 25; run++) {
      const w = phone(); expect(w.scene.viewW).toBe(571);
      w.say(OPENING_MOBILE);
      for (const word of ['un perro', 'una casa', 'un árbol', 'un gato', 'un castillo', 'un coche', 'un oso', 'una flor']) {
        w.say(word); expect(visible(w.scene, w.scene.last)).toBe(true);
      }
    }
  });
  test('con sitio, nada de la misma capa se pisa más que un poco', () => {
    for (let run = 0; run < 25; run++) {
      const w = phone(); w.say(OPENING_MOBILE); w.say('un perro, un gato');
      const items = w.live();
      for (const a of items) for (const b of items) if (a !== b && sameLayer(a, b)) {
        const lim = 0.12 * Math.min(w.scene.span(a).r - w.scene.span(a).l, w.scene.span(b).r - w.scene.span(b).l) + 1;
        expect(overlap(w.scene, a, b)).toBeLessThanOrEqual(lim);
      }
    }
  });
  test('la apertura del móvil deja sitio: lo primero que se cuenta cabe sin mover la cámara', () => {
    for (let run = 0; run < 25; run++) {
      const w = phone(); w.say(OPENING_MOBILE); w.say('un perro');
      expect(w.scene.camTarget).toBe(0);
    }
  });
  test('lleno: la cámara avanza a la derecha (suave, por camTarget) en vez de amontonar', () => {
    const w = phone(); w.say(OPENING_MOBILE);
    w.say('un perro, una casa, un árbol, una casa, un árbol, un castillo');
    expect(w.scene.camTarget).toBeGreaterThan(0); expect(w.scene.camX).toBe(0); // la cámara llega poco a poco (frame)
    const casas = w.live().filter(i => i.key === 'casa');
    expect(casas).toHaveLength(3); // la de la apertura y las dos nuevas, sin montarse
    for (const a of casas) for (const b of casas) if (a !== b) expect(overlap(w.scene, a, b)).toBeLessThanOrEqual(0.12 * (w.scene.span(a).r - w.scene.span(a).l) + 1);
    expect(visible(w.scene, w.scene.last)).toBe(true);
  });
  test('cielo: dos cosas del cielo no se pisan si hay sitio', () => {
    for (let run = 0; run < 25; run++) {
      const sc = new Scene(); sc.setView(412);
      for (const k of ['nube', 'luna', 'pajaro']) sc.spawn(k, k, false, 0);
      const sky = sc.items.filter(i => i.band === 'sky');
      for (const a of sky) for (const b of sky) if (a !== b) {
        const p = sc.span(a), q = sc.span(b), ov = Math.max(0, Math.min(p.r, q.r) - Math.max(p.l, q.l)), vy = Math.min(p.b, q.b) - Math.max(p.t, q.t);
        expect(vy > 4 ? ov : 0).toBeLessThanOrEqual(0.12 * Math.min(p.r - p.l, q.r - q.l) + 1);
      }
    }
  });
});

describe('sol, luna y arcoíris: uno solo a la vista', () => {
  test('"un sol" con un sol a la vista es ese sol (last), no otro', () => {
    const w = phone(); w.say('el sol brillaba'); const sol = w.scene.last;
    w.say('un perro'); w.say('un sol amarillo y rojo');
    expect(w.live().filter(i => i.key === 'sol')).toHaveLength(1);
    w.say('una luna'); w.say('una luna'); w.say('un arcoíris'); w.say('un arcoíris');
    for (const k of UNIQUE_SKY) expect(w.live().filter(i => i.key === k)).toHaveLength(1);
    w.say('un sol'); expect(w.scene.last).toBe(sol);
    w.say('rojo'); expect(sol.tint).toBe('red'); // el color siguiente es suyo
  });
  test('si el sol quedó atrás (la cámara caminó), sí se dibuja otro; y "dos soles" dibuja dos', () => {
    const w = phone(); w.say('un sol'); w.scene.camTarget = 3000; w.say('un sol');
    expect(w.live().filter(i => i.key === 'sol')).toHaveLength(2);
    const v = phone(); v.say('un sol'); v.say('dos soles'); expect(v.live().filter(i => i.key === 'sol')).toHaveLength(3);
  });
  test('al avanzar la cámara por falta de sitio, el sol la acompaña (sigue a la vista y sigue siendo uno)', () => {
    const w = phone(); w.say(OPENING_MOBILE); const sol = w.live().find(i => i.key === 'sol');
    w.say('un perro, una casa, un árbol, una casa, un árbol, un castillo');
    expect(w.scene.camTarget).toBeGreaterThan(0); expect(visible(w.scene, sol)).toBe(true);
    w.say('un sol'); expect(w.live().filter(i => i.key === 'sol')).toEqual([sol]); expect(w.scene.last).toBe(sol);
  });
  test('la comprensión (add) tampoco duplica el sol a la vista', () => {
    const sc = new Scene(); sc.spawn('sol', 'sol', false, 0);
    expect(sc.addFromAI('sol', { noun: 'sol' })).toEqual([]); expect(sc.items.filter(i => i.key === 'sol')).toHaveLength(1);
  });
  test('"un pájaro sobre un sol" con el sol ya a la vista se apoya en ese sol', () => {
    const w = phone(); w.say('un sol'); const sol = w.scene.last; w.say('un pájaro sobre un sol');
    const p = w.live().find(i => i.key === 'pajaro'); expect(p.rel).toEqual({ to: sol.id, rel: 'sobre' }); expect(p.x).toBe(sol.x);
  });
});

describe('relaciones y personajes con nombre siguen igual', () => {
  test('"sobre" y "junto a" en un móvil lleno: apoyado en su destino y a la vista', () => {
    for (let run = 0; run < 15; run++) {
      const w = phone(); w.say(OPENING_MOBILE); w.say('un perro, una casa, un árbol');
      w.say('un gato sobre la casa'); const gato = w.scene.last.key === 'gato' ? w.scene.last : w.live().filter(i => i.key === 'gato').at(-1);
      const casa = w.live().find(i => i.id === gato.rel.to); expect(casa.key).toBe('casa'); expect(gato.x).toBe(casa.x);
      w.say('una niña junto a un coche'); const nina = w.live().filter(i => i.key === 'nina').at(-1), coche = w.live().find(i => i.key === 'coche');
      expect(nina.rel).toEqual({ to: coche.id, rel: 'junto' });
      expect(Math.abs(Math.abs(nina.x - coche.x) - (nina.half + coche.half) * 0.95)).toBeLessThan(15); // al lado (half de place es aproximado)
      expect(nina.x - nina.half).toBeGreaterThanOrEqual(w.scene.camTarget - 1);
    }
  });
  test('un personaje con nombre traído a la vista se ve entero aunque esté lleno, y no se expulsa', () => {
    const sc = new Scene(); sc.setView(412);
    const [id] = sc.spawn('perro', 'perro', false, 0); const dog = sc.byId(id); sc.setName(dog, 'Toby', 'toby');
    for (const k of ['casa', 'arbol', 'casa', 'arbol', 'castillo', 'casa', 'gato', 'oso', 'flor', 'coche', 'casa', 'arbol', 'gato', 'conejo', 'pato', 'lobo', 'zorro', 'oso', 'casa'])
      sc.spawn(k, k, false, 0);
    expect(sc.items.includes(dog)).toBe(true);
    sc.refer(dog);
    expect(dog.x - dog.half).toBeGreaterThanOrEqual(sc.camTarget); expect(dog.x + dog.half).toBeLessThanOrEqual(sc.camTarget + sc.viewW);
  });
});

describe('Android: un final repetido al reanudar no se dibuja dos veces', () => {
  test('guarda: mismo final normalizado en < 3 s se ignora; pasado el tiempo, o distinto, no', () => {
    let t = 0; const g = createFinalGuard({ now: () => t });
    expect(g.skip('Un perro y una casa', true)).toBe(false);
    t = 1500; g.restart(); expect(g.skip('un perro', false)).toBe(true); expect(g.skip('un perro y una casa', true)).toBe(true);
    expect(g.skip(' un Perro, y una  casa. ', true)).toBe(true); // normalizado
    t = 2000; expect(g.skip('un gato', true)).toBe(false);
    t = 6000; expect(g.skip('un gato', true)).toBe(false); // repetido de verdad, más tarde: se dibuja
    expect(g.skip('un perro', false)).toBe(false); // sin reanudar, los parciales pasan siempre
  });
  test('cadena real (holds + director): reanudar y recibir el mismo final no dibuja otro perro', () => {
    let t = 0; const g = createFinalGuard({ now: () => t });
    const w = phone(); const holds = createHolds(evs => w.d.onEvents(evs));
    const result = (i, text, fin) => { if (!g.skip(text, fin)) holds.feed(i, tokens(text), fin); };
    result(0, 'un perro', false); result(0, 'un perro y una casa', true);
    // Chrome en Android se reinicia (onstart: holds.reset + guard.restart) y vuelve a mandar lo mismo
    t = 1200; holds.reset(); g.restart(); result(0, 'un perro', false); result(0, 'un perro y una casa', true);
    expect(w.live().filter(i => i.key === 'perro')).toHaveLength(1); expect(w.live().filter(i => i.key === 'casa')).toHaveLength(1);
    // lo nuevo tras reanudar sí se dibuja
    t = 2000; result(1, 'un perro grande', false); result(1, 'un perro grande', true);
    expect(w.live().filter(i => i.key === 'perro')).toHaveLength(2);
    holds.clear();
  });
});

describe('código: el público no cuenta como propio; el local sigue igual', () => {
  test('hasOwnCode: false con el público, true con uno guardado, false al quitarlo', () => {
    const storage = memStorage(), ai = createAI({ storage, defaultCode: 'publico', fetchImpl: async () => new Response('{}') });
    expect(ai.codeStatus()).toBe('ok'); expect(ai.hasOwnCode()).toBe(false);
    ai.setCode('abc'); expect(ai.hasOwnCode()).toBe(true); expect(ai.getCode()).toBe('abc');
    ai.setCode(''); expect(ai.hasOwnCode()).toBe(false); expect(ai.getCode()).toBe('publico');
    expect(createAI({ storage: memStorage({ 'ys:code': 'xyz' }), defaultCode: 'publico' }).hasOwnCode()).toBe(true);
  });
  test('sin código (modo local): conocidas al instante, desconocidas sin rastro, igual que antes', () => {
    const ai = createAI({ storage: memStorage(), fetchImpl: () => { throw new Error('sin red'); } });
    expect(ai.codeStatus()).toBe('none'); expect(ai.hasOwnCode()).toBe(false);
    const w = phone({ ai }); w.say('un elefante sobre la casa'); w.say('un gato');
    expect(w.scene.items.map(i => i.key)).toEqual(['casa', 'gato']); expect(w.scene.items.every(i => !i.pending)).toBe(true);
  });
});
