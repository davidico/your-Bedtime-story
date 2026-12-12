// Director: reparte los tokens de voz. Los conocidos van a la escena; un desconocido (unk) deja un
// pendiente en su sitio y la IA lo resuelve o lo hace desaparecer en silencio. Un nombre de dos palabras ("oso panda")
// dibuja ya el conocido y la IA puede cambiarlo luego por el concepto entero. Sin IA ni caché, como hoy.
// Fase 1b: al cerrarse cada frase pide la comprensión (/api/understand, una en vuelo, en orden) y aplica sus ops
// (name, color, detail, add), que solo añaden o enriquecen. Los nombres registrados vuelven por la vía rápida como
// tokens 'name'; los personajes con nombre se guardan en el dispositivo (characters) y vuelven idénticos tras "Hoja nueva".
import { normalizeConcept, isValidConcept, isValidDetail, normalizeDetail } from './figure-format.js';
import { isValidName, nameKey, stripNames, capitalisedWords, MAX_OPS, MAX_ENTITIES } from './understand-format.js';
import { lookupNoun, tokens as tokenize, DETS, STOP, COLORS } from './vocab.js';
import { FIG } from './figures.js';

const MAX_QUEUE = 4;
// La frase viaja tal cual pero solo con caracteres que el Worker acepta (sin etiquetas ni emojis) y 300 como mucho.
const clean = t => String(t || '').replace(/[^\p{L}\p{N}\s.,;:!?¡¿'"()«»\-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);

export function createDirector({ scene, ai, characters = null }) {
  const drawable = r => r && (r.status === 'ok' || r.status === 'builtin') && r.key;
  // Palabras con mayúscula a mitad de frase ("la Lucía"): casi seguro un nombre. No se piden a /api/figure (quedarían en
  // la caché global); se espera a la comprensión: si es un nombre, nada; si devuelve un "add" con esa palabra, se dibuja.
  const held = new Map(); // concepto → número de frase
  function unknown(ev) {
    const concept = normalizeConcept(ev.word);
    if (ev.cap && concept) { held.set(concept, scene.sentenceN); if (held.size > 20) held.delete(held.keys().next().value); return scene.touch(); }
    // Sin código ni caché (modo local, pausa, código rechazado) o negativo ya conocido: ni pendiente ni red.
    // touch(): el color que venga detrás es de esta palabra, no del dibujo anterior.
    const hit = concept ? ai.cached?.(concept) : null;
    if (!concept || (hit ? !drawable(hit) : !ai.enabled())) return scene.touch();
    const ids = scene.addPending(concept, { plural: ev.plural });
    if (!ids.length) return; // "el panda": referencia a uno que ya está
    ai.figure(concept, ev.word).then(
      r => { drawable(r) ? scene.resolvePending(ids, r.key) : scene.dropPending(ids); sync(); },
      () => scene.dropPending(ids));
  }
  // "oso panda": el oso ya está dibujado (A1); si la IA (o L1) tiene el concepto entero, se cambia en su sitio.
  // Cola no conocida ("perro corre"): solo si ya está en L1, sin red. Negativo, error o sin IA: se queda el oso.
  const heads = []; // últimos sustantivos conocidos: {pos, key, ids} (por voz el compound llega con el resultado final)
  function compound(c) {
    const i = heads.findLastIndex(h => h.pos === c.headPos && h.key === c.head); if (i < 0) return;
    const [head] = heads.splice(i, 1); if (!head.ids?.length) return;
    const hit = ai.cached?.(c.concept);
    if (hit ? !drawable(hit) : !(c.known && ai.enabled())) return;
    ai.figure(c.concept, c.word).then(r => drawable(r) && scene.upgrade(head.ids, r.key), () => {});
  }

  /* ---------- personajes con nombre ---------- */
  // detalle que la figura dibuja de verdad ('g:perro|sombrero rojo' → 'sombrero rojo'), o ''
  const drawnDetail = it => (it.key.includes('|') ? it.key.split('|')[1] : '');
  const liveNamed = k => { const it = scene.byId(scene.names.get(k)); return it && it.name && nameKey(it.name) === k ? it : null; };
  // Guarda en el dispositivo la ficha de cada personaje con nombre que ya tiene figura (solo escribe si cambió).
  function sync() {
    if (!characters) return;
    for (const it of scene.items) {
      if (!it.name || it.pending || it.fadeAt || it.band === 'fixed' || scene.names.get(nameKey(it.name)) !== it.id) continue;
      // el detalle solo se guarda con la figura que lo dibuja: una ficha "con sombrero" y figura sin él se quedaría sin
      // sombrero para siempre (el detalle "ya lo tiene" y no se vuelve a pedir)
      characters.set({ name: it.name, noun: it.noun, figKey: it.key, tint: it.tint, detail: drawnDetail(it) ? it.detail || '' : '', seed: it.seed, scale: it.s });
    }
  }
  // Figura de una ficha disponible sin red (hecha a mano, o en L1), o null.
  function figureOf(f) {
    if (!f.figKey.startsWith('g:')) return Object.hasOwn(FIG, f.figKey) ? f.figKey : null;
    if (Object.hasOwn(FIG, f.figKey)) return f.figKey;
    const [concept, det] = f.figKey.slice(2).split('|');
    const r = det ? ai.cachedVariant?.(concept, det) : ai.cached?.(concept);
    return drawable(r) ? r.key : null;
  }
  // Un personaje guardado que no está en la hoja (otro cuento, "Hoja nueva"): vuelve idéntico. Si su figura no está
  // a mano (L1 vacía), se espera a la IA con un pendiente y se coloca con la misma escala; sin IA, no se dibuja.
  function restore(k) {
    const f = characters?.get(k); if (!f) return null;
    const opts = { noun: f.noun, tint: f.tint, detail: f.detail, s: f.scale, seed: f.seed, name: f.name };
    const key = figureOf(f);
    let it;
    if (key) it = scene.placeCharacter(key, opts);
    else if (f.figKey.startsWith('g:') && ai.enabled()) {
      it = scene.placeCharacter('__pending', opts); if (!it) return null;
      const id = it.id, [concept, det] = f.figKey.slice(2).split('|');
      (det ? ai.variant(concept, det, concept) : ai.figure(concept, concept)).then(
        r => { if (drawable(r)) scene.replaceFigure(id, r.key, { s: f.scale }); else scene.dropPending([id]); sync(); },
        () => scene.dropPending([id]));
    }
    if (it) { it.restored = true; scene.setName(it, f.name, k); if (key && f.detail) dress(it, f.detail); } // ficha vieja: detalle sin figura
    return it || null;
  }
  // "un perro que se llamaba Toby" en otro cuento: el perro que se acaba de dibujar ES Toby (no se trae otro). Si es del
  // mismo sustantivo, toma el aspecto guardado (figura, tinte, escala, semilla, detalle) en su sitio.
  function adopt(k, f) {
    const it = scene.last;
    if (!it || it.fadeAt || it.name || it.band === 'fixed' || !scene.items.includes(it) || performance.now() - scene.lastAt > 10000) return null;
    scene.setName(it, f.name, k);
    if (it.pending || it.noun !== f.noun) return it;
    const key = figureOf(f);
    it.tint = f.tint; it.seed = f.seed;
    if (key && key !== it.key) scene.replaceFigure(it.id, key, { s: f.scale }); else { it.s = f.scale; scene.rebuild(it, performance.now()); }
    if (f.detail) { it.detail = f.detail; dress(it, f.detail); }
    return it;
  }

  /** Nombres que la vía rápida reconoce: los de esta hoja y los personajes guardados. */
  const names = () => new Set([...scene.names.keys(), ...(characters?.keys() || [])]);

  /* ---------- comprensión de frase ---------- */
  const queue = []; let busy = false, epoch = 0, prevText = '';
  const entities = sn => scene.items
    .filter(i => i.band !== 'fixed' && !i.fadeAt && isValidConcept(i.noun) && normalizeConcept(i.noun) === i.noun)
    .slice(-MAX_ENTITIES)
    .map(i => ({ id: i.id, noun: i.noun, name: isValidName(i.name) ? i.name : '', color: i.tint || 'none',
      detail: isValidDetail(i.detail) ? i.detail : '', new: i.sn === sn && !i.byAI }));
  function pump() {
    if (busy || !queue.length) return;
    const job = queue.shift(), ep = epoch; busy = true;
    // las entidades se leen al enviar (ya con lo que hayan cambiado las ops de la frase anterior)
    Promise.resolve().then(() => ai.understand({ sentence: job.text, previous: job.prev, entities: entities(job.sn) }))
      .then(r => { if (ep === epoch && r) apply(r.ops, job.sn, job.text); }, () => {})
      .finally(() => { if (ep === epoch) { busy = false; pump(); } });
  }
  // Un nombre que la vía rápida no podría reconocer como tal (artículo, preposición, orden…) no se registra.
  function nameable(k) {
    if (k.length < 2 || DETS.has(k) || STOP.has(k)) return false;
    const t = tokenize(k)[0]; return !!t && ['none', 'noun', 'unk'].includes(t.kind) && !t.gap;
  }
  function name(it, n) {
    if (!isValidName(n)) return;
    const k = nameKey(n); if (!nameable(k)) return;
    const prev = liveNamed(k);
    scene.setName(it, n, k);
    // el nombre pasa a otro (el perro nuevo "se llamaba Toby"): la copia traída de la ficha sobra y se va
    if (prev && prev !== it && prev.restored) scene.fade(prev);
  }
  // detalle completo y acumulado: variante de la figura (L1, o /api/figure con detail) que la sustituye en su sitio.
  // Antes, fuera los nombres (registrados, guardados y con mayúscula en la frase): "collar de Toby" → "collar".
  function detail(it, d, text = '') {
    d = stripNames(d, new Set([...names(), ...capitalisedWords(text)])); if (!d) return;
    if (!normalizeDetail(d)) return;
    it.detail = d; dress(it, d);
  }
  // Pone la variante con detalle (L1 o red). Se compara con lo que la figura DIBUJA, no con lo dicho: si la variante
  // no llegó (tardó, se cerró la hoja), la próxima vez se vuelve a pedir. Solo vale la última petición.
  function dress(it, d) {
    const det = normalizeDetail(d); if (!det || drawnDetail(it) === det || it.wantDetail === det) return;
    const id = it.id, noun = it.noun; it.wantDetail = det;
    const done = () => { const cur = scene.byId(id); if (cur && cur.wantDetail === det) { delete cur.wantDetail; return cur; } return null; };
    const go = r => { if (done() && drawable(r) && scene.replaceFigure(id, r.key)) sync(); };
    const hit = ai.cachedVariant?.(noun, d); if (hit) return go(hit);
    if (ai.enabled() && ai.variant) ai.variant(noun, d, noun).then(go, done); else done();
  }
  // sustantivo que la vía rápida no vio ("había dinosaurios"); se ignora si ya se dibujó en esta frase
  function add(op, sn, text, named) {
    const noun = op.noun;
    // una palabra retenida por mayúscula que la comprensión registra como nombre no se dibuja como cosa
    if (held.has(noun) && (named.has(noun) || names().has(noun))) return;
    held.delete(noun);
    if (scene.items.some(i => !i.fadeAt && i.sn === sn && !i.byAI && (i.noun === noun || i.alias === noun))) return;
    const local = !noun.includes(' ') && lookupNoun(noun), n = op.count, tint = op.color !== 'none' ? op.color : null;
    let items = [];
    if (local && !local.key.startsWith('@')) items = scene.addFromAI(local.key, { noun: local.key, n, tint });
    else {
      const hit = ai.cached?.(noun);
      if (hit && !drawable(hit)) return;
      if (hit) items = scene.addFromAI(hit.key, { noun: (hit.key.startsWith('g:') ? hit.key.slice(2) : hit.key), n, tint });
      else if (ai.enabled()) {
        items = scene.addFromAI('__pending', { noun, n, tint });
        const ids = items.map(i => i.id);
        ai.figure(noun, noun).then(r => { drawable(r) ? scene.resolvePending(ids, r.key) : scene.dropPending(ids); sync(); },
          () => scene.dropPending(ids));
      }
    }
    if (!items.length) return;
    const to = op.rel !== 'none' && scene.byId(op.relTo);
    if (to) scene.relate(items[items.length - 1], to, op.rel, performance.now());
    if (op.name && items.length === 1) name(items[0], op.name);
    if (op.detail) for (const it of items) detail(it, op.detail, text);
  }
  // Ops ya saneadas por el cliente IA: destino inexistente → se ignora; nunca se borra nada.
  function apply(ops, sn, text = '') {
    ops = (Array.isArray(ops) ? ops : []).slice(0, MAX_OPS);
    const named = new Set(ops.filter(o => o.op === 'name').map(o => nameKey(o.name)));
    // "Toby tenía un sombrero rojo": el rojo es del sombrero. Un color para el mismo destino que ya va en su detalle no lo tiñe.
    const detColors = new Map(ops.filter(o => o.op === 'detail').map(o => [o.target, new Set(String(o.detail).split(/[\s,]+/).map(w => COLORS[nameKey(w)]).filter(Boolean))]));
    for (const op of ops) {
      try {
        if (op.op === 'add') { add(op, sn, text, named); continue; }
        const it = scene.byId(op.target); if (!it || it.band === 'fixed') continue;
        if (op.op === 'name') name(it, op.name);
        else if (op.op === 'color') { if (!detColors.get(op.target)?.has(op.color)) scene.retint(it, op.color); }
        else if (op.op === 'detail') detail(it, op.detail, text);
        // v1.6: "el perro, muy contento, se puso a saltar". Lo que la vía rápida ya animó en esta frase no se repite.
        else if (op.op === 'action' && !scene.didAct(it, op.action, sn)) scene.act(it, op.action, { sn });
      } catch { /* una op rara nunca tumba el cuento */ }
    }
    sync();
  }

  return {
    onEvents(events) {
      for (const ev of events) {
        if (ev.kind === 'noun') { const ids = scene.handle(ev); heads.push({ pos: ev.pos, key: ev.key, ids }); if (heads.length > 8) heads.shift(); }
        if (ev.compound) compound(ev.compound);
        if (ev.kind === 'none') { if (ev.gap) scene.touch(!!ev.attr); continue; } // "el cielo": el color siguiente es suyo
        if (ev.kind === 'name') {
          const f = !liveNamed(ev.name) && ev.naming ? characters?.get(ev.name) : null;
          const it = liveNamed(ev.name) || (f && adopt(ev.name, f)) || restore(ev.name) || scene.soonNamed(ev.name, !!ev.fresh);
          it ? scene.refer(it) : scene.touch(); continue;
        }
        if (ev.kind === 'unk') unknown(ev); else if (ev.kind !== 'noun') scene.handle(ev);
      }
      sync();
    },
    /** Se cerró una frase (resultado final de voz o frase escrita): se pide la comprensión si hay IA y ≥3 palabras. */
    sentence(text, { understand = true } = {}) {
      const sn = scene.sentenceN++, t = clean(text), prev = prevText; prevText = t;
      if (!understand || typeof ai.understand !== 'function' || !ai.enabled() || t.split(' ').filter(Boolean).length < 3) return;
      queue.push({ text: t, prev, sn }); if (queue.length > MAX_QUEUE) queue.shift();
      pump();
    },
    names,
    /** "Hoja nueva": las respuestas en vuelo de la hoja anterior ya no se aplican. Los personajes se quedan. */
    reset() { epoch++; queue.length = 0; busy = false; prevText = ''; held.clear(); },
    /** "Olvidar personajes": borra las fichas del dispositivo y los nombres de esta hoja; una respuesta en vuelo
     *  ya no puede volver a registrar un nombre. */
    forget() { epoch++; queue.length = 0; busy = false; characters?.clear(); for (const it of scene.items) delete it.name; scene.names.clear(); },
  };
}
