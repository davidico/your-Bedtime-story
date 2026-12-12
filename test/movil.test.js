// Móvil: con el lienzo estrecho la cámara se acerca (MOBILE_ZOOM) y lo nuevo se coloca dentro de lo que se ve.
import { Scene, viewWidthFor, MOBILE_ZOOM } from '@/lib/scene';
import { W } from '@/lib/figures';

test('viewWidthFor: por debajo de 700 px de CSS se ve W/1,75 de mundo; en escritorio, todo', () => {
  expect(viewWidthFor(412)).toBe(Math.round(W / MOBILE_ZOOM)); expect(viewWidthFor(360)).toBe(571);
  expect(viewWidthFor(699)).toBe(571); expect(viewWidthFor(700)).toBe(W); expect(viewWidthFor(1000)).toBe(W); expect(viewWidthFor(0)).toBe(W);
});

test('en móvil todo lo nuevo cae dentro del trozo visible (también con la cámara movida); en escritorio, en todo W', () => {
  const sc = new Scene(); sc.setView(412);
  for (let i = 0; i < 12; i++) { const [id] = sc.spawn(i % 2 ? 'perro' : 'casa', i % 2 ? 'perro' : 'casa', false, 0); const it = sc.byId(id);
    // v1.5: si ya no cabe, la cámara avanza; lo nuevo cae dentro de lo que se verá
    expect(it.x).toBeGreaterThanOrEqual(sc.camTarget); expect(it.x).toBeLessThanOrEqual(sc.camTarget + sc.viewW); }
  sc.camX = sc.camTarget = 2000;
  for (let i = 0; i < 6; i++) { const x = sc.freeX(55, 'ground', sc.camX); expect(x).toBeGreaterThanOrEqual(2000); expect(x).toBeLessThanOrEqual(2000 + sc.viewW); }
  const big = new Scene(); big.setView(1000); let maxX = 0;
  for (let i = 0; i < 60; i++) maxX = Math.max(maxX, big.freeX(30, 'ground', 0));
  expect(maxX).toBeGreaterThan(sc.viewW); expect(maxX).toBeLessThanOrEqual(W);
});

test('en móvil "hacia" y traer un personaje usan el centro de lo visible', () => {
  const sc = new Scene(); sc.setView(360);
  const [id] = sc.spawn('perro', 'perro', false, 0); const dog = sc.byId(id);
  sc.camTarget = 3000; sc.bringIntoView(dog);
  expect(dog.x - dog.half).toBeGreaterThanOrEqual(3000); expect(dog.x + dog.half).toBeLessThanOrEqual(3000 + sc.viewW);
  sc.pendingGoto = true; sc.refer(dog); expect(sc.camTarget).toBe(dog.x - sc.viewW / 2);
  sc.cmd('right'); expect(sc.camTarget).toBe(dog.x - sc.viewW / 2 + sc.viewW / 2);
});

test('frame dibuja con la cámara acercada: escala = ancho del lienzo / mundo visible, fondo del mar abajo', () => {
  const sc = new Scene(); sc.setView(400); sc.spawn('perro', 'perro', false, 0);
  const calls = []; const noop = () => {};
  const ctx = new Proxy({ canvas: { width: 800, height: Math.round(800 * 700 / sc.viewW) } }, {
    get: (t, k) => (k in t ? t[k] : k === 'setTransform' ? (...a) => calls.push(a) : noop), set: (t, k, v) => { t[k] = v; return true; } });
  sc.frame(ctx, 1e6);
  const world = calls.at(-1); const k = 800 / sc.viewW;
  expect(world[0]).toBeCloseTo(k); expect(world[3]).toBeCloseTo(k); expect(Math.abs(world[5])).toBeLessThan(2);
});
