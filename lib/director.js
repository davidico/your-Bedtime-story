// Director: reparte los tokens de voz. Los conocidos van a la escena; un desconocido (unk) deja un
// pendiente en su sitio y la IA lo resuelve o lo hace desaparecer en silencio. Un nombre de dos palabras ("oso panda")
// dibuja ya el conocido y la IA puede cambiarlo luego por el concepto entero. Sin IA ni caché, como hoy.
import { normalizeConcept } from './figure-format.js';

export function createDirector({ scene, ai }) {
  const drawable = r => r && (r.status === 'ok' || r.status === 'builtin') && r.key;
  function unknown(ev) {
    const concept = normalizeConcept(ev.word);
    // Sin código ni caché (modo local, pausa, código rechazado) o negativo ya conocido: ni pendiente ni red.
    // touch(): el color que venga detrás es de esta palabra, no del dibujo anterior.
    const hit = concept ? ai.cached?.(concept) : null;
    if (!concept || (hit ? !drawable(hit) : !ai.enabled())) return scene.touch();
    const ids = scene.addPending(concept, { plural: ev.plural });
    if (!ids.length) return; // "el panda": referencia a uno que ya está
    ai.figure(concept, ev.word).then(
      r => (drawable(r) ? scene.resolvePending(ids, r.key) : scene.dropPending(ids)),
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
  return {
    onEvents(events) {
      for (const ev of events) {
        if (ev.kind === 'noun') { const ids = scene.handle(ev); heads.push({ pos: ev.pos, key: ev.key, ids }); if (heads.length > 8) heads.shift(); }
        if (ev.compound) compound(ev.compound);
        if (ev.kind === 'none') { if (ev.gap) scene.touch(); continue; } // "el cielo": el color siguiente es suyo
        if (ev.kind === 'unk') unknown(ev); else if (ev.kind !== 'noun') scene.handle(ev);
      }
    },
  };
}
