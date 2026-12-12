// Motor de escena: coloca figuras en bandas (cielo / suelo / mar), las dibuja con trazo
// de lápiz animado y relleno plano, y entiende relaciones ("sobre", "junto a"),
// tamaños ("grande"), colores ("rojo") y cámara por voz ("miro a la izquierda", "camino hacia la casa").
// Cada elemento lleva id estable ('e1', 'e2'…), noun (concepto), tint y pending: un sustantivo desconocido
// se coloca ya como marcador '__pending' y luego se sustituye en su sitio por la figura real o se desvanece.
// Fase 1b: registro de nombres (names: nombre normalizado → id), elementos con nombre fijados (no los expulsa el tope
// de 18) y traídos a la vista al nombrarlos; sn = número de frase en la que nació cada elemento (para "new").
import { FIG, P, W, H, GROUND, tintPrims } from './figures';

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 10000) / 10000; }; }

function wobble(pts, closed, r, amt) {
  const out = []; const n = pts.length; const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = pts[i], b = pts[(i + 1) % n]; const len = Math.hypot(b[0] - a[0], b[1] - a[1]); const k = Math.max(1, Math.round(len / 12));
    for (let j = 0; j < k; j++) { const t = j / k; out.push([a[0] + (b[0] - a[0]) * t + (r() - .5) * amt, a[1] + (b[1] - a[1]) * t + (r() - .5) * amt]); }
  }
  if (closed) out.push(out[0]); else { const z = pts[n - 1]; out.push([z[0] + (r() - .5) * amt, z[1] + (r() - .5) * amt]); }
  return out;
}

// Caja de los rellenos (con el desplazamiento +3,+2 del relleno) y sentido de cada forma, para la textura de cera.
function fillBox(prims) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const pr of prims) {
    if (!pr.fill) continue;
    let area = 0; const n = pr.pts.length;
    for (let i = 0; i < n; i++) {
      const [x, y] = pr.pts[i], [u, v] = pr.pts[(i + 1) % n]; area += x * v - u * y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    pr.rev = area < 0; // todas en el mismo sentido: la unión (nonzero) no deja huecos donde se solapan
  }
  return x1 > x0 ? [x0 + 1, y0, x1 + 5, y1 + 4] : null;
}

// Grano de cera: una losa de ruido de 128×128 (determinista) hecha una sola vez y usada como patrón.
// De día, motas claras (el papel asoma entre la cera); de noche, motas del color del papel nocturno.
const GRAIN = 128, GRAIN_ALPHA = 0.55;
let grainTiles; const grainPatterns = new WeakMap();
function grainTile(rgb) {
  const c = typeof document !== 'undefined' ? document.createElement('canvas') : typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(GRAIN, GRAIN) : null;
  if (!c) return null;
  c.width = c.height = GRAIN; const g = c.getContext('2d'); if (!g) return null;
  const img = g.createImageData(GRAIN, GRAIN), r = rng(20261212), n = Float32Array.from({ length: GRAIN * GRAIN }, r);
  const at = (x, y) => n[((y + GRAIN) % GRAIN) * GRAIN + ((x + GRAIN) % GRAIN)];
  for (let y = 0; y < GRAIN; y++) for (let x = 0; x < GRAIN; x++) {
    const streak = (at(x, y) + at(x - 1, y + 1) + at(x + 1, y - 1)) / 3; // vetas en diagonal, como al colorear
    const a = Math.min(1, Math.max(0, (streak - 0.5) * 3.4)) * 0.8 + (at(x, y) > 0.94 ? 0.35 : 0);
    const i = (y * GRAIN + x) * 4; img.data[i] = rgb[0]; img.data[i + 1] = rgb[1]; img.data[i + 2] = rgb[2]; img.data[i + 3] = Math.round(Math.min(1, a) * 255);
  }
  g.putImageData(img, 0, 0); return c;
}
function grainFor(ctx) {
  if (typeof ctx.createPattern !== 'function' || typeof ctx.clip !== 'function') return null;
  if (grainPatterns.has(ctx)) return grainPatterns.get(ctx);
  let out = null;
  try {
    grainTiles ??= [grainTile([255, 253, 246]), grainTile([38, 48, 74])];
    if (grainTiles[0] && grainTiles[1]) out = { day: ctx.createPattern(grainTiles[0], 'repeat'), night: ctx.createPattern(grainTiles[1], 'repeat') };
  } catch { out = null; }
  grainPatterns.set(ctx, out); return out;
}

const mixHex = (a, b, t) => {
  const pa = [1, 3, 5].map(i => parseInt(a.substr(i, 2), 16)), pb = [1, 3, 5].map(i => parseInt(b.substr(i, 2), 16));
  return 'rgb(' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(',') + ')';
};

const DRAW_MS = 1100;   // duración de la animación de trazo
const GAP_MS = 380;     // separación entre figuras encoladas
const SCRIBBLE_MS = 250; // el garabato de espera sólo aparece si la figura tarda más que esto
const FADE_MS = 400;    // desvanecido de un pendiente descartado
const WINDOW_MS = 3000; // ventana para que tamaño/color se apliquen al último elemento
const FOLLOW_MS = 3000; // la cámara llega en ~1 s (0,08 por fotograma): pasado esto, nada se compensa

// Móvil: en una pantalla estrecha el mundo de 1000×700 entero deja las figuras diminutas y lejos. Por debajo de 700 px
// de ancho (CSS) la cámara se acerca 1,75× hacia el suelo: se ve un trozo de mundo más estrecho (y la hoja es más alta
// que ancha en proporción) y lo nuevo se coloca dentro de ese trozo. En escritorio no cambia nada.
// Colocación: margen con el borde de lo visible, paso de los candidatos, aire que basta entre figuras, cuánto se deja
// pisar (fracción de la anchura) antes de avanzar la cámara y de cuánto en cuánto avanza.
const EDGE = 8, STEP = 6, AIR = 24, TOLERATE = 0.12, PAN_STEP = 20, ROOM = 80;
// lo que "cuesta" dejar un hueco de g junto a un vecino (o al borde): poco aire, o un hueco donde ya no cabe nada
const waste = (g, neighbour) => (neighbour
  ? (g < AIR ? (AIR - g) * 3 : g - AIR < ROOM ? (g - AIR) * 0.6 : 0)
  : (g < ROOM ? g * 0.3 : 0));
// Sol, luna y arcoíris: si ya hay uno a la vista, "un sol" es ese (no se dibuja otro).
export const UNIQUE_SKY = new Set(['sol', 'luna', 'arcoiris']);
// Caja real de cada figura en su caja local de 100×100 (los puntos de su dibujo). El pendiente reserva algo más que su
// caja: la figura que llegue suele ser más ancha que el garabato.
const boundsCache = new WeakMap();
function boundsOf(key) {
  if (key === '__pending') return { x0: -15, x1: 115, y0: 0, y1: 100 }; // ~140 de ancho: lo que suele medir lo que llega
  const fig = FIG[key]; if (!fig) return { x0: 0, x1: 100, y0: 0, y1: 100 };
  let b = boundsCache.get(fig);
  if (!b) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const pr of fig.draw()) for (const [x, y] of pr.pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    b = x1 > x0 ? { x0, x1, y0, y1 } : { x0: 0, x1: 100, y0: 0, y1: 100 }; boundsCache.set(fig, b);
  }
  return b;
}

export const MOBILE_BELOW = 700, MOBILE_ZOOM = 1.75;
/** Anchura de mundo visible para un lienzo de `cssWidth` px de ancho. */
export const viewWidthFor = cssWidth => (cssWidth > 0 && cssWidth < MOBILE_BELOW ? Math.round(W / MOBILE_ZOOM) : W);

export class Scene {
  constructor() {
    this.items = []; this.night = false; this.nightMix = 0;
    this.camX = 0; this.camTarget = 0; this.queueT = 0; this.seedN = 1;
    this.pendingRel = null; this.relSubject = null; this.pendingAdj = null; this.pendingGoto = false;
    this.last = null; this.lastAt = 0; this.definite = false; this.lastGroup = []; this.pendingTint = null;
    this.mute = false; // tras un sustantivo que no se dibuja, el color siguiente es suyo y se descarta
    this.spawnN = 0;   // cuenta sustantivos colocados: dice si alguien consumió el estado tras un pendiente
    this.idN = 1; // nunca se reinicia (ni con clear): una respuesta tardía no puede resucitar un id
    this.names = new Map(); // nombre normalizado → id (solo esta hoja; los personajes del dispositivo van aparte)
    this.viewW = W; // anchura de mundo visible (menos en móvil: ver viewWidthFor)
    this.sentenceN = 0; this.relAt = 0;
    this.ground = wobble([[-20, GROUND], [W + 20, GROUND]], false, rng(7), 2.5);
    this.onEvent = null; // callback opcional para subtítulos/depuración
  }

  /* ---------- construcción ---------- */
  build(item) {
    const fig = FIG[item.key]; const r = rng(item.seed);
    const { x, s } = item; const y = item.base - 100 * s;
    const tf = fig.band === 'fixed' ? (p => p) : (p => [x + (p[0] - 50) * s, y + p[1] * s]);
    const prims = tintPrims(fig.draw(), fig.main, item.tint).map(pr => { const pts = pr.pts.map(tf); return { ...pr, pts, a: wobble(pts, pr.closed, r, 2.2), b: wobble(pts, pr.closed, r, 3) }; });
    prims.box = fillBox(prims); // viaja con el array: cada reconstrucción trae su caja
    return prims;
  }
  rebuild(item, now) { item.prims = this.build(item); item.half = 50 * item.s; item.born = now; }

  queueTime() { const now = performance.now(); this.queueT = Math.max(this.queueT, now); const t = this.queueT; this.queueT += GAP_MS; return t; }

  // base (parte inferior de la caja) según la banda; en el cielo depende de la escala
  baseFor(key, fig, s) {
    if (fig.band === 'sky') return 60 + Math.random() * 190 + 50 * s;
    if (fig.band === 'water') return key === 'pez' ? 665 : 648;
    return fig.layer === 0 ? GROUND : GROUND + (fig.layer === 1 ? Math.random() * 12 : 6 + Math.random() * 30);
  }

  place(key, born, opts = {}) {
    const fig = FIG[key]; if (!fig) return null;
    if (fig.band === 'water' && !this.items.some(i => i.key === 'mar')) this.place('mar', born - 200);
    const meta = { id: 'e' + this.idN++, noun: opts.noun || key, tint: opts.tint || null, pending: key === '__pending', sn: this.sentenceN };
    if (fig.band === 'fixed') {
      if (this.items.some(i => i.key === key)) return null;
      const it = { key, ...meta, band: 'fixed', layer: -1, base: H, born, seed: this.seedN++ * 9973, x: 0, s: 1 };
      it.prims = this.build(it); this.items.push(it); return it;
    }
    // opts.s / opts.seed: un personaje guardado se redibuja idéntico (misma escala exacta y misma semilla)
    const s = opts.s || fig.size / 100 * (0.9 + Math.random() * 0.2) * (opts.scale || 1);
    const half = opts.s ? 50 * opts.s : fig.size / 2 * (opts.scale || 1);
    const seed = Number.isFinite(opts.seed) ? opts.seed : this.seedN++ * 9973;
    const item = { key, ...meta, x: 0, half, band: fig.band, layer: fig.layer ?? 2, base: this.baseFor(key, fig, s), born, s, seed };
    this.settle(item, fig);
    item.prims = this.build(item);
    this.items.push(item);
    // tope de 18 elementos móviles: sale el más antiguo sin nombre (los personajes con nombre quedan fijados)
    const movable = this.items.filter(i => i.layer >= 0 && !i.name);
    if (movable.length > 18) this.items.splice(this.items.indexOf(movable[0]), 1);
    return item;
  }

  /** Anchura de CSS del lienzo: ajusta cuánto mundo se ve (y dónde se coloca lo nuevo). */
  setView(cssWidth) { this.viewW = viewWidthFor(cssWidth); }

  // x para algo de media anchura `half` (sin figura concreta) dentro de lo visible desde `cam`: ver spot()
  freeX(half, band, cam, skip = null) {
    return this.spot({ l: -half, r: half, t: -Infinity, b: Infinity }, band, 2, cam, skip).x;
  }

  /* ---------- colocación (v1.5) ----------
     Cada figura ocupa su caja real (los puntos de su dibujo, no la caja de 100×100). Lo nuevo se coloca entero dentro
     de lo visible; entre los huecos se elige uno con aire (un poco al azar, para que no quede en fila). Si no cabe sin
     pisar a otro de su banda más de un poco, la cámara avanza a la derecha (suave, como al caminar) hasta que quepa. */
  // caja horizontal y vertical, en mundo, de `it` si estuviera en x (o en it.x)
  span(it, x = it.x, base = it.base) {
    const b = boundsOf(it.key), s = it.s, top = base - 100 * s;
    return { l: x + (b.x0 - 50) * s, r: x + (b.x1 - 50) * s, t: top + b.y0 * s, b: top + b.y1 * s };
  }
  // cuánto cuenta pisar a `o` para algo de banda `band` y capa `layer` (0 = nada)
  static weight(o, band, layer) {
    if (o.layer < 0 || o.fadeAt) return 0;
    if (band === 'sky') return o.band === 'sky' ? 1 : o.band === 'ground' ? 0.5 : 0; // cielo: también lo alto del suelo
    if (o.band !== band) return 0;
    if (o.layer === 0 || layer === 0) return 0.15; // la montaña es fondo: casi todo puede ir delante
    return Math.floor(o.layer) === Math.floor(layer) ? 1 : 0.6; // un perro delante de la casa tapa menos que otra casa
  }
  // la mejor x visible desde `cam` para la caja `ext` (relativa a x: l, r; absoluta en vertical: t, b) → {x, over}
  // over: cuánto pisa (unidades de mundo, ponderadas) a lo que ya hay
  spot(ext, band, layer, cam, skip = null, pack = false) {
    const vw = this.viewW, lo = cam + EDGE - ext.l, hi = cam + vw - EDGE - ext.r;
    if (hi < lo) return { x: cam + vw / 2 - (ext.l + ext.r) / 2, over: 0 }; // más ancho que la vista: centrado
    const others = this.crowd(ext, band, layer, cam, skip);
    const n = Math.max(1, Math.ceil((hi - lo) / STEP)), off = Math.random() * ((hi - lo) / n);
    let best = null;
    for (let i = 0; i <= n; i++) {
      const x = Math.min(hi, lo + i * (hi - lo) / n + (i < n ? off : 0)), l = x + ext.l, r = x + ext.r;
      // huecos a cada lado: hasta el vecino más cercano de peso (o hasta el borde de lo visible)
      let over = 0, gl = l - (cam + EDGE), gr = cam + vw - EDGE - r, nl = false, nr = false;
      for (const o of others) {
        const ov = Math.min(r, o.r) - Math.max(l, o.l);
        if (ov > 0) { over += ov * o.w; continue; }
        if (o.w < 0.6) continue;
        if (o.r <= l && l - o.r < gl + (nl ? 0 : EDGE)) { gl = l - o.r; nl = true; }
        if (o.l >= r && o.l - r < gr + (nr ? 0 : EDGE)) { gr = o.l - r; nr = true; }
      }
      // sin pisar: con aire (AIR) junto a un vecino, o dejando sitio de sobra para otra figura; un hueco que se queda
      // pequeño no sirve para nada luego (y obliga a mover la cámara antes de tiempo). Pisando: cuanto menos, mejor.
      // pack: tras avanzar la cámara, lo nuevo va pegado (con aire) a lo de su izquierda, como quien sigue dibujando
      const score = over > 0 ? -over * 10 : -waste(gl, nl) - waste(gr, nr) + (pack ? -gl * 0.2 : Math.random() * 12);
      if (!best || score > best.score) best = { x, over, score };
    }
    return best;
  }
  // lo que ya ocupa sitio cerca de la vista desde `cam`, para algo de banda/capa dadas (ext: su caja, por la altura)
  crowd(ext, band, layer, cam, skip = null) {
    const out = [];
    for (const o of this.items) {
      if (o === skip || (skip && o.rel?.to === skip.id)) continue;
      const w = Scene.weight(o, band, layer); if (!w) continue;
      const sp = this.span(o);
      if (band === 'sky' && (sp.b < ext.t - 4 || sp.t > ext.b + 4)) continue; // en el cielo, a otra altura no se pisan
      if (sp.r < cam - 400 || sp.l > cam + this.viewW + 400) continue;
      out.push({ l: sp.l, r: sp.r, w });
    }
    return out;
  }
  // cuánto pisa `it` en su sitio actual
  overlapOf(it) {
    const sp = this.span(it);
    return this.crowd(sp, it.band, it.layer, this.camTarget, it).reduce((a, o) => a + Math.max(0, Math.min(sp.r, o.r) - Math.max(sp.l, o.l)) * o.w, 0);
  }
  // avances posibles de la cámara (de menos a más) con los que su borde izquierdo no parte ninguna figura:
  // la rejilla de PAN_STEP y justo antes o justo después de cada figura
  panSteps(cam) {
    // solo lo del suelo y el mar: una nube o el sol a medias por el borde del cielo no estorban
    const spans = this.items.filter(o => o.layer > 0 && !o.fadeAt && (o.band === 'ground' || o.band === 'water')).map(o => this.span(o));
    const ds = new Set();
    for (let d = PAN_STEP; d <= this.viewW; d += PAN_STEP) ds.add(d);
    for (const sp of spans) for (const d of [Math.floor(sp.l - EDGE - cam), Math.ceil(sp.r + EDGE - cam)]) if (d > 0 && d <= this.viewW) ds.add(d);
    return [...ds].sort((a, b) => a - b).filter(d => !spans.some(sp => sp.l < cam + d && sp.r > cam + d));
  }
  // coloca `it` (aún sin x): en lo visible; si está lleno, avanza la cámara lo justo para que quepa
  settle(it, fig) {
    if (fig.band === 'sky') { // en el cielo también se prueba la altura
      let best = null;
      for (let k = 0; k < 4; k++) {
        const base = k ? this.baseFor(it.key, fig, it.s) : it.base, sp = this.span(it, 0, base);
        const r = this.spot(sp, 'sky', it.layer, this.camTarget);
        if (!best || r.over < best.over) best = { ...r, base };
        if (!r.over) break;
      }
      it.base = best.base;
    }
    it.x = this.findX(it);
  }
  // x para `it` (con su key, s y base), moviendo camTarget a la derecha si en lo visible no cabe
  findX(it, skip = it) {
    const ext = this.span(it, 0), width = ext.r - ext.l, tol = TOLERATE * width, cam = this.camTarget;
    const here = this.spot(ext, it.band, it.layer, cam, skip);
    if (here.over <= tol || it.band === 'sky') return here.x; // el cielo no mueve la cámara: allí se pisa un poco
    const steps = this.panSteps(cam);
    for (const d of steps) {
      const there = this.spot(ext, it.band, it.layer, cam + d, skip, true);
      if (there.over > tol) continue;
      // la cámara avanza lo justo para verla entera (sin partir a nadie por el borde)
      const need = there.x + ext.r + EDGE - this.viewW - cam;
      this.follow(cam, (steps.find(e => e >= need && e <= d) ?? d));
      return there.x;
    }
    return here.x; // no hay sitio ni avanzando: lo que menos pise
  }
  // la cámara avanza `d` desde `cam`; el sol, la luna y el arcoíris que se veían la acompañan (están lejos: al caminar
  // parece que te siguen), así "un sol" sigue siendo ese sol y el cielo no se queda vacío
  follow(cam, d) {
    for (const o of this.items) {
      if (!UNIQUE_SKY.has(o.key) || o.fadeAt || o.rel) continue;
      const sp = this.span(o); if (sp.l < cam || sp.r > cam + this.viewW) continue;
      o.x += d; o.prims = this.build(o); o.followAt = performance.now(); // mismo trazo, sin volver a dibujarse
      for (const q of this.items) if (q !== o && q.rel?.to === o.id) this.relate(q, o, q.rel.rel, performance.now(), true);
    }
    this.camTarget = cam + d;
  }
  // que se vea entera (tras crecer o cambiar de figura en su sitio); lo apoyado en otro no se mueve solo
  keepInView(it) {
    if (!it || it.band === 'fixed' || it.rel) return;
    const sp = this.span(it), cam = this.camTarget, vw = this.viewW;
    if (sp.r - sp.l > vw - 2 * EDGE) { it.x += cam + vw / 2 - (sp.l + sp.r) / 2; return; }
    if (sp.l < cam + EDGE) it.x += cam + EDGE - sp.l; else if (sp.r > cam + vw - EDGE) it.x -= sp.r - (cam + vw - EDGE);
  }

  /* ---------- relaciones ---------- */
  // again = re-anclaje tras sustituir un pendiente: no vuelve a encoger "dentro" ni reinicia el trazo
  relate(A, B, rel, now, again = false) {
    if (!A || !B || A === B || A.band === 'fixed' || B.band === 'fixed') return;
    // destino pendiente: se guarda dónde estaba A por si el pendiente se descarta
    if (!again && B.pending) A.preRel = { x: A.x, base: A.base, layer: A.layer, s: A.s, rel: A.rel, to: B.id };
    A.rel = { to: B.id, rel }; // se recuerda para re-anclar si A o B era un pendiente
    const topB = B.base - 100 * B.s;
    if (rel === 'sobre') { A.x = B.x; A.base = topB + 6 * B.s; A.layer = B.layer + 0.5; }
    else if (rel === 'debajo') { A.x = B.x; A.base = B.band === 'sky' ? GROUND + 12 : B.base + 8; A.layer = B.layer + 0.5; }
    else if (rel === 'dentro') { A.x = B.x; if (!again) A.s *= 0.55; A.base = B.base - 4; A.layer = B.layer + 0.5; }
    else { // junto
      let side = (A.x < B.x) ? -1 : 1;
      const at = sd => B.x + sd * (A.half + B.half) * 0.95, cam = this.camTarget, vw = this.viewW;
      const seen = sd => at(sd) - 50 * A.s >= cam && at(sd) + 50 * A.s <= cam + vw;
      if (!again && !seen(side) && seen(-side)) side = -side; // al lado que se ve
      A.x = at(side);
      if (A.band === B.band && A.band === 'ground') A.base = B.base + 4;
    }
    if (A.base - 100 * A.s < 12) A.base = 12 + 100 * A.s; // que no se salga por arriba
    if (again) { A.prims = this.build(A); A.half = 50 * A.s; } else this.rebuild(A, now);
  }

  /* ---------- entrada de eventos ---------- */
  handle(ev) {
    const now = performance.now();
    if (ev.kind === 'noun') return this.noun(ev, now); // ids dibujados (para "oso panda")
    if (ev.kind === 'art') { this.definite = true; return; }
    if (ev.kind === 'prep') { if (this.last && now - this.lastAt < 6000) { this.pendingRel = ev.key; this.relSubject = this.last; this.relAt = now; } return; }
    if (ev.kind === 'adj') {
      if (this.last && now - this.lastAt < WINDOW_MS && this.last.band !== 'fixed') { this.last.s *= ev.scale; this.keepInView(this.last); this.rebuild(this.last, now); }
      else this.pendingAdj = ev.scale;
      return;
    }
    if (ev.kind === 'color') { // tiñe el último grupo ("dos gatos rojos") o espera al siguiente sustantivo
      if (this.mute) return; // "el cielo azul": el azul es del cielo, no del gato de antes
      if (this.last && now - this.lastAt < WINDOW_MS && this.last.band !== 'fixed') {
        for (const it of this.lastGroup) if (it.band !== 'fixed') { it.tint = ev.key; it.prims = this.build(it); }
      } else this.pendingTint = ev.key;
      return;
    }
    if (ev.kind === 'cmd') return this.cmd(ev.key);
  }

  noun(ev, now) {
    const k = ev.key;
    if (k === '@noche') { this.night = true; return; }
    if (k === '@dia') { this.night = false; return; }
    if (k === '@bosque') { for (let i = 0; i < 3; i++) this.place('arbol', this.queueTime()); return; }
    if (k === '@jardin') { for (let i = 0; i < 3; i++) this.place('flor', this.queueTime()); return; }
    return this.spawn(k, k, ev.plural, now);
  }

  // un sustantivo que no se dibuja (ignorado, negativo conocido, "el cielo"): el color que venga después es suyo.
  // dropRel: era un atributo ("con tres ojos"): la relación que lo esperaba tampoco se aplica a lo siguiente.
  touch(dropRel = false) { this.mute = true; if (dropRel) { this.pendingRel = null; this.relSubject = null; } }

  /* ---------- nombres (fase 1b) ---------- */
  // Un nombre ("Toby") es "el <sustantivo>" apuntando a ese elemento: fija last, es destino de relaciones y de "hacia".
  refer(it) {
    if (!it || !this.items.includes(it) || it.fadeAt) return;
    const now = performance.now();
    this.definite = false; this.mute = false; this.spawnN++;
    if (this.pendingGoto) { this.pendingGoto = false; this.camTarget = it.x - this.viewW / 2; }
    else this.bringIntoView(it, now);
    // "el gato saltó sobre Toby": solo una relación reciente (una "con" de hace frases no mueve a nadie)
    if (this.pendingRel && this.relSubject && this.relSubject !== it && this.items.includes(this.relSubject) && now - this.relAt < 6000) this.relate(this.relSubject, it, this.pendingRel, now);
    this.pendingRel = null; this.relSubject = null; this.pendingAdj = null; this.pendingTint = null;
    this.last = it; this.lastGroup = [it]; this.lastAt = now;
  }
  // Fuera de la vista (hacia donde va la cámara): se recoloca cerca y se redibuja con la misma figura, tinte, escala y semilla.
  bringIntoView(it, now = performance.now()) {
    if (!it || it.band === 'fixed') return;
    const cam = this.camTarget;
    it.half = 50 * it.s; // la de place() es aproximada (sin el azar de la escala): con ella asomaba hasta un 10 %
    if (it.x - it.half >= cam && it.x + it.half <= cam + this.viewW) return;
    // un hueco libre a la vista (si no hay, la cámara avanza un poco); el personaje tiene que verse entero
    delete it.rel; delete it.preRel;
    const x = this.findX(it), c = this.camTarget;
    it.x = Math.min(c + this.viewW - it.half, Math.max(c + it.half, x));
    if (it.band === 'ground') { const fig = FIG[it.key]; it.base = this.baseFor(it.key, fig, it.s); }
    this.rebuild(it, now);
  }
  // registra el nombre para el elemento (fijado desde ya) y lo trae a la vista
  setName(it, name, key) {
    if (!it || !this.items.includes(it)) return;
    for (const [k, id] of this.names) if (id === it.id && k !== key) this.names.delete(k);
    const prev = this.names.get(key) && this.byId(this.names.get(key)); if (prev && prev !== it) delete prev.name; // el nombre cambia de dueño
    it.name = name; this.names.set(key, it.id); this.bringIntoView(it);
  }
  // un elemento ya dibujado se desvanece y frame lo quita (la copia de un personaje que pasó a otro)
  fade(it) { if (it && !it.fadeAt && this.items.includes(it)) { it.fadeAt = performance.now(); if (this.last === it) this.last = null; this.lastGroup = this.lastGroup.filter(i => i !== it); } }
  byId(id) { return this.items.find(i => i.id === id && !i.fadeAt) || null; }

  /* ---------- operaciones de la comprensión (fase 1b): solo añaden o enriquecen ---------- */
  retint(it, key) { if (!it || it.band === 'fixed') return; it.tint = key; it.prims = this.build(it); }
  // dibuja n figuras `key` (o pendientes) sin tocar el estado de la vía rápida (last, relaciones, determinante…)
  addFromAI(key, { noun, n = 1, tint = null } = {}) {
    const out = [];
    if (n === 1 && this.visibleTwin(key)) return out; // ya hay un sol a la vista
    for (let i = 0; i < n; i++) { const it = this.place(key, this.queueTime(), { noun, tint }); if (it) { it.byAI = true; out.push(it); } }
    return out;
  }
  // un personaje guardado vuelve a la hoja idéntico: misma figura, tinte, detalle, escala y semilla
  placeCharacter(key, { noun, tint = null, detail = '', s, seed, name }) {
    const it = this.place(key, this.queueTime(), { noun, tint, s, seed }); if (!it) return null;
    it.byAI = true; if (detail) it.detail = detail; if (name) it.name = name;
    return it;
  }
  // sustituye la figura de un elemento vivo (pendiente o ya dibujado) en su sitio; s = escala exacta opcional
  replaceFigure(id, key, { s } = {}) {
    const it = this.byId(id), fig = FIG[key]; if (!it || !fig || fig.band === 'fixed') return null;
    if (it.key !== key) this.swap(it, key, fig, performance.now());
    if (s) { it.s = s; this.rebuild(it, performance.now()); }
    return it;
  }

  // sustantivo desconocido: marcador '__pending' con la misma lógica que un sustantivo local.
  // Se guarda el estado de modificadores que consume, para devolverlo si el pendiente se descarta.
  addPending(concept, { plural = false } = {}) {
    const snap = { definite: this.definite, pendingRel: this.pendingRel, relSubject: this.relSubject, pendingAdj: this.pendingAdj,
      pendingTint: this.pendingTint, pendingGoto: this.pendingGoto };
    const ids = this.spawn('__pending', concept, plural, performance.now());
    if (ids.length) { const it = this.items.find(i => i.id === ids[ids.length - 1]); it.snap = { ...snap, spawnN: this.spawnN }; }
    return ids;
  }

  // sol, luna o arcoíris ya a la vista (donde va la cámara), o null
  visibleTwin(key) {
    if (!UNIQUE_SKY.has(key)) return null;
    const cam = this.camTarget, vw = this.viewW;
    return [...this.items].reverse().find(i => i.key === key && !i.fadeAt && i.x > cam && i.x < cam + vw) || null;
  }

  // coloca n figuras `k` para el concepto `noun`; devuelve los ids creados ([] si sólo se referencia uno existente)
  spawn(k, noun, plural, now) {
    const definite = this.definite; this.definite = false; this.mute = false; this.spawnN++;
    // un elemento resuelto se reconoce por su canónico (noun) y por lo que se pidió (alias): "dos elefantes … el elefante"
    const existing = [...this.items].reverse().find(i => (i.noun === noun || i.alias === noun) && i.band !== 'fixed' && !i.fadeAt);
    // "camino hacia la casa": si ya existe, la cámara va hacia ella en vez de dibujar otra
    if (this.pendingGoto) {
      this.pendingGoto = false;
      if (existing) { this.camTarget = existing.x - this.viewW / 2; this.last = existing; this.lastGroup = [existing]; this.lastAt = now; this.pendingRel = null; return []; }
      // no existe: la dibujamos un poco más allá y viajamos hasta ella
      this.camTarget = this.camX + this.viewW * 0.8;
    }
    // "un sol" con otro sol ya a la vista: es ese (no se dibujan dos); se tiñe si se pidió color
    const twin = !plural && this.visibleTwin(k);
    if (twin && this.pendingTint) this.retint(twin, this.pendingTint);
    const ref = (definite && existing) || twin;
    // "el gato", "junto al dragón": nos referimos al que ya está dibujado
    if (ref) {
      if (this.pendingRel && this.relSubject && this.relSubject !== ref && this.items.includes(this.relSubject)) this.relate(this.relSubject, ref, this.pendingRel, now);
      this.pendingRel = null; this.relSubject = null; this.pendingAdj = null; this.pendingTint = null;
      this.last = ref; this.lastGroup = [ref]; this.lastAt = now; return [];
    }
    const n = plural ? (k === 'estrella' || k === 'flor' ? 4 : 2) : 1;
    const group = [];
    for (let i = 0; i < n; i++) { const it = this.place(k, this.queueTime(), { scale: this.pendingAdj || 1, noun, tint: this.pendingTint }); if (it) group.push(it); }
    this.pendingAdj = null; this.pendingTint = null;
    const item = group[group.length - 1];
    if (item) {
      if (this.pendingRel && this.relSubject && this.items.includes(this.relSubject)) this.relate(this.relSubject, item, this.pendingRel, now);
      this.pendingRel = null; this.relSubject = null;
      this.last = item; this.lastGroup = group; this.lastAt = now;
    }
    return group.map(i => i.id);
  }

  // llega la figura: se sustituye en el mismo x, con la escala y el tinte pedidos, y se vuelve a trazar
  resolvePending(ids, figKey) {
    const fig = FIG[figKey]; if (!fig || fig.band === 'fixed') return this.dropPending(ids); // nunca se queda colgado
    const now = performance.now();
    for (const it of this.items.filter(i => i.pending && !i.fadeAt && ids.includes(i.id))) this.swap(it, figKey, fig, now);
  }

  // nombre de dos palabras ("oso panda"): el sustantivo ya dibujado pasa a la figura del concepto entero, en su sitio
  upgrade(ids, figKey) {
    const fig = FIG[figKey]; if (!fig || fig.band === 'fixed') return;
    const now = performance.now();
    for (const it of this.items.filter(i => !i.pending && !i.fadeAt && ids.includes(i.id) && i.key !== figKey)) this.swap(it, figKey, fig, now);
  }

  // cambia la figura de `it` por figKey: mismo x, misma escala relativa (azar, "grande", "dentro"…) y mismo tinte
  swap(it, figKey, fig, now) {
    const byId = id => this.items.find(i => i.id === id);
    const ratio = it.s / (FIG[it.key].size / 100);
    const keepBase = !it.pending && it.band === fig.band; // un dibujo ya visto no salta de altura si no cambia de banda
    if (fig.band === 'water' && !this.items.some(i => i.key === 'mar')) this.place('mar', now - 200);
    it.key = figKey; it.pending = false; it.s = fig.size / 100 * ratio; delete it.snap;
    // la escena recuerda el canónico ('g:elefante' → 'elefante'); lo pedido ('elefant', 'oso') queda como alias
    // una variante ('g:monstruo|ojos tres') sigue siendo un monstruo
    const canon = (figKey.startsWith('g:') ? figKey.slice(2) : figKey).split('|')[0]; if (canon !== it.noun) { it.alias = it.noun; it.noun = canon; }
    it.band = fig.band; it.layer = fig.layer ?? 2; if (!keepBase) it.base = this.baseFor(figKey, fig, it.s);
    if (it.band === 'sky' && it.base - 100 * it.s < 12) it.base = 12 + 100 * it.s; // que no se salga por arriba
    // la figura real puede ser más ancha que el garabato: que no quede cortada y, si pisa a otro más de un poco (y no
    // está apoyada en nadie), que busque otro hueco a la vista. Si la cámara ya la dejó atrás, se queda donde estaba.
    const inView = it.x > this.camTarget && it.x < this.camTarget + this.viewW;
    if (inView) this.keepInView(it);
    if (inView && !it.rel && it.band !== 'fixed' && this.overlapOf(it) > 4) {
      const sp = this.span(it), free = this.spot(this.span(it, 0), it.band, it.layer, this.camTarget, it);
      if (free.over <= 4) it.x = free.x; else if (this.overlapOf(it) > TOLERATE * (sp.r - sp.l)) it.x = this.findX(it);
    }
    this.rebuild(it, now);
    // relaciones: si era sujeto se vuelve a colocar junto a su destino; si era destino, se re-anclan sus sujetos
    const to = it.rel && byId(it.rel.to); if (to) this.relate(it, to, it.rel.rel, now, true);
    for (const o of this.items) {
      if (o.preRel && o.preRel.to === it.id) delete o.preRel; // ya no hay vuelta atrás
      if (o !== it && o.rel && o.rel.to === it.id) this.relate(o, it, o.rel.rel, now, true);
    }
  }

  // no hay figura (no dibujable, bloqueada, error, 20 s): el garabato se desvanece y frame lo quita
  // Si nadie consumió el estado después ("la vio" sin otro sustantivo detrás), se devuelven determinante, relación,
  // tamaño y "hacia" como si la palabra no hubiera llegado (igual que con la IA apagada), y quien se apoyaba
  // en el pendiente vuelve a donde estaba. El color no: el tinte del pendiente se va con él.
  dropPending(ids) {
    const now = performance.now();
    const gone = this.items.filter(it => it.pending && !it.fadeAt && ids.includes(it.id));
    for (const it of gone) {
      it.fadeAt = now;
      for (const o of this.items) if (o.preRel && o.preRel.to === it.id && o.rel && o.rel.to === it.id) {
        const { x, base, layer, s, rel } = o.preRel; Object.assign(o, { x, base, layer, s }); o.prims = this.build(o); o.half = 50 * o.s;
        if (rel) o.rel = rel; else delete o.rel; delete o.preRel;
      }
      const snap = it.snap; delete it.snap;
      if (!snap || snap.spawnN !== this.spawnN) continue;
      // como touch(): el color que venga detrás ("un dinosaurio azul oso") era suyo y muere con él, no pasa al siguiente.
      // Por lo mismo su tinte (dicho antes: "un rojo dinosaurio") no vuelve a pendingTint.
      this.mute = true;
      if (snap.definite) this.definite = true;
      if (snap.pendingGoto) this.pendingGoto = true;
      if (this.pendingAdj == null) this.pendingAdj = snap.pendingAdj;
      if (!this.pendingRel && snap.pendingRel && this.items.includes(snap.relSubject) && !snap.relSubject.fadeAt) {
        this.pendingRel = snap.pendingRel; this.relSubject = snap.relSubject;
      }
    }
  }

  sweep(now) {
    const gone = this.items.filter(i => i.fadeAt && now - i.fadeAt >= FADE_MS); if (!gone.length) return;
    this.items = this.items.filter(i => !gone.includes(i));
    this.lastGroup = this.lastGroup.filter(i => !gone.includes(i));
    if (gone.includes(this.last)) this.last = null;
    if (gone.includes(this.relSubject)) { this.relSubject = null; this.pendingRel = null; }
  }

  cmd(c) {
    if (c === 'left') this.camTarget -= this.viewW * 0.5;
    else if (c === 'right') this.camTarget += this.viewW * 0.5;
    else if (c === 'goto') this.pendingGoto = true;
    else if (c === 'far') this.pendingAdj = 0.55;
    else if (c === 'back') this.camTarget = 0;
  }

  clear() { this.names = new Map(); this.items = []; this.night = false; this.camX = 0; this.camTarget = 0; this.queueT = 0; this.pendingRel = null; this.relSubject = null; this.pendingAdj = null; this.pendingGoto = false; this.last = null; this.lastGroup = []; this.pendingTint = null; this.definite = false; this.mute = false; }

  /* ---------- dibujo ---------- */
  strokePart(ctx, pts, frac, color, width) {
    if (frac <= 0) return;
    let total = 0; for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    let lim = total * Math.min(1, frac);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length && lim > 0; i++) {
      const a = pts[i - 1], b = pts[i]; const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d <= lim) { ctx.lineTo(b[0], b[1]); lim -= d; } else { const t = lim / d; ctx.lineTo(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t); lim = 0; }
    }
    ctx.stroke();
  }

  // Textura de cera sobre todos los rellenos del elemento: un solo recorte (unión de sus formas) y un rectángulo
  // con el patrón de grano, desplazado según la semilla para que cada dibujo tenga su propio grano.
  grainOver(ctx, it, alpha) {
    const box = it.prims.box, g = box && grainFor(ctx); if (!g) return;
    ctx.save(); ctx.beginPath();
    for (const pr of it.prims) {
      if (!pr.fill) continue;
      const n = pr.pts.length;
      for (let j = 0; j < n; j++) { const q = pr.pts[pr.rev ? n - 1 - j : j]; j ? ctx.lineTo(q[0] + 3, q[1] + 2) : ctx.moveTo(q[0] + 3, q[1] + 2); }
      ctx.closePath();
    }
    ctx.clip();
    const ox = it.seed % GRAIN, oy = (it.seed * 7) % GRAIN; ctx.translate(ox, oy);
    const night = this.nightMix, [x0, y0, x1, y1] = box;
    for (const [pat, w] of [[g.day, 1 - night], [g.night, night]]) {
      if (w < 0.02) continue;
      ctx.globalAlpha = alpha * GRAIN_ALPHA * w; ctx.fillStyle = pat; ctx.fillRect(x0 - ox, y0 - oy, x1 - x0, y1 - y0);
    }
    ctx.restore();
  }

  drawItem(ctx, it, now, ink) {
    const p = (now - it.born - (it.pending ? SCRIBBLE_MS : 0)) / DRAW_MS; if (p <= 0) return;
    const k = it.fadeAt ? Math.max(0, 1 - (now - it.fadeAt) / FADE_MS) : 1; if (k <= 0) return;
    for (const pr of it.prims) {
      if (pr.fill) {
        ctx.globalAlpha = k * Math.max(0, Math.min(1, (p - 0.35) / 0.4));
        ctx.fillStyle = pr.fill; ctx.beginPath();
        pr.pts.forEach((q, i) => i ? ctx.lineTo(q[0] + 3, q[1] + 2) : ctx.moveTo(q[0] + 3, q[1] + 2));
        ctx.closePath(); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (pr.nostroke) continue;
      const c = pr.color && !pr.fill ? pr.color : ink;
      ctx.globalAlpha = .85 * k; this.strokePart(ctx, pr.a, p / 0.6, c, 2.4);
      ctx.globalAlpha = .35 * k; this.strokePart(ctx, pr.b, (p - 0.1) / 0.6, c, 1.4);
      ctx.globalAlpha = 1;
    }
    const fa = k * Math.max(0, Math.min(1, (p - 0.35) / 0.4));
    if (fa > 0) { this.grainOver(ctx, it, fa); ctx.globalAlpha = 1; }
  }

  frame(ctx, now) {
    this.sweep(now);
    this.nightMix += ((this.night ? 1 : 0) - this.nightMix) * 0.06;
    this.camX += (this.camTarget - this.camX) * 0.08;
    const paper = mixHex('#fbfaf6', '#26304a', this.nightMix), ink = mixHex('#2b2a33', '#ece8dc', this.nightMix);
    // el lienzo mide lo que pida la página (en escritorio 1000×700): k = píxeles por unidad de mundo; abajo siempre está
    // el fondo del mar (y = H) y arriba se ve lo que quepa
    const cw = ctx.canvas?.width || W, ch = ctx.canvas?.height || H, k = cw / this.viewW, top = H - ch / k;
    const tf = typeof ctx.setTransform === 'function';
    ctx.save();
    if (tf) ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = paper; ctx.fillRect(0, 0, cw, ch);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const sorted = [...this.items].sort((a, b) => a.layer - b.layer || a.base - b.base);
    // fondo fijo (mar) y línea del suelo en coordenadas de pantalla: de lado a lado del lienzo
    if (tf) ctx.setTransform(cw / W, 0, 0, k, 0, -top * k);
    for (const it of sorted) if (it.layer < 0) this.drawItem(ctx, it, now, ink);
    ctx.globalAlpha = .45; this.strokePart(ctx, this.ground, 1, ink, 2); ctx.globalAlpha = 1;
    // escena en coordenadas de mundo (cámara)
    if (tf) ctx.setTransform(k, 0, 0, k, -this.camX * k, -top * k); else ctx.translate(-this.camX, 0);
    for (const it of sorted) if (it.layer >= 0) {
      // lo que acompaña a la cámara (follow) se queda quieto en la pantalla mientras ella llega
      const fx = it.followAt && now - it.followAt < FOLLOW_MS ? this.camX - this.camTarget : 0;
      if (fx && typeof ctx.translate === 'function') { ctx.save(); ctx.translate(fx, 0); this.drawItem(ctx, it, now, ink); ctx.restore(); }
      else this.drawItem(ctx, it, now, ink);
    }
    ctx.restore();
  }
}

/** Miniatura de una figura (local o generada) con el mismo dibujo de la escena, ya terminada: para la página /semilla. */
export function drawThumbnail(ctx, key, { w = 160, h = 160, tint = null, paper = '#fbfaf6' } = {}) {
  const fig = FIG[key]; if (!fig || fig.band === 'fixed') return false;
  const sc = new Scene(), s = Math.min(w, h) * 0.84 / 100;
  const it = { key, tint, seed: 9973, x: w / 2, s, base: h / 2 + 50 * s, born: -1e9 };
  it.prims = sc.build(it);
  ctx.save(); ctx.globalAlpha = 1; ctx.fillStyle = paper; ctx.fillRect(0, 0, w, h);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  sc.drawItem(ctx, it, 0, P.ink); ctx.restore();
  return true;
}
