/** Estabilidad de los parciales de voz: la Web Speech API reescribe los resultados
 *  no finales ("un pan" → "un panda"). Un `unk` que sea el último token de un parcial
 *  se retiene (`held`) hasta que se estabilice; el resto (sin los `none`) está listo. */
export function splitHeld(toks, isFinal) {
  const last = toks[toks.length - 1];
  const held = !isFinal && last?.kind === 'unk' ? last : null;
  const ready = toks.filter(t => t.kind !== 'none' && t !== held);
  return { ready, held };
}

export const HOLD_MS = 600; // espera de un desconocido final antes de darlo por estable

/** De-dup por índice de resultado + temporizador del retenido. emit(events) recibe solo lo nuevo.
 *  feed(i, toks, isFinal): emite los `ready` nuevos; si hay `held`, lo emite tras `ms` sin otro feed de ese índice.
 *  clear(): descarta los retenidos pendientes (pausa); reset(): además olvida lo visto (nueva sesión). */
const bare = t => { if (!t.compound) return t; const { compound, ...r } = t; return r; };

export function createHolds(emit, ms = HOLD_MS) {
  let done = new Map(), timers = new Map(), gaps = new Map(); // gaps: índice → avisos (gap/compound) ya enviados
  const clear = () => { timers.forEach(t => clearTimeout(t)); timers = new Map(); };
  return {
    feed(i, toks, isFinal) {
      const { ready, held } = splitHeld(toks, isFinal);
      const seen = done.get(i) || 0;
      // Los avisos ('none' + gap: "el cielo"; compound: "oso panda") no cuentan en `ready`: viajan aparte, una vez por
      // posición (compound: por posición y concepto), en su orden. El compound solo con el resultado final: un parcial puede
      // traer media palabra ("oso pan" → "oso panda") y el sustantivo ya está dibujado, así que no se pierde nada.
      // En `ready` va sin compound ("mar" en "estrella de mar" se dibuja ya; el nombre entero llega con el final).
      const sent = gaps.get(i) || new Set(); gaps.set(i, sent);
      const sig = t => (t.compound ? `${t.pos}:${t.compound.concept}` : t.pos);
      const fresh = toks.filter(t => (t.compound ? isFinal : t.kind === 'none' && t.gap) && !sent.has(sig(t)))
        .map(t => (t.compound ? { raw: t.raw, kind: 'none', compound: t.compound, pos: t.pos } : t));
      fresh.forEach(t => sent.add(sig(t)));
      const out = [...ready.slice(seen).map(bare), ...fresh].sort((a, b) => a.pos - b.pos);
      if (out.length) emit(out);
      done.set(i, Math.max(seen, ready.length));
      clearTimeout(timers.get(i)); timers.delete(i);
      // `held` sale de este mismo texto: si se reescribe ("pan" → "panda") el feed siguiente rehace el temporizador
      if (held) timers.set(i, setTimeout(() => {
        timers.delete(i);
        if ((done.get(i) || 0) > ready.length) return; // ya contado
        emit([held]); done.set(i, ready.length + 1);
        // aceptado por la spec: una reescritura posterior en esta posición ya cuenta como vista y no se re-emite
      }, ms));
    },
    clear,
    reset() { clear(); done = new Map(); gaps = new Map(); },
  };
}

/** Android: al reanudarse la escucha, Chrome a veces vuelve a mandar el último resultado final (y sus parciales).
 *  skip(text, isFinal) dice si hay que ignorar ese resultado: un final igual (normalizado) al anterior en menos de `ms`;
 *  y, justo tras reanudar (restart()), los parciales que repiten el comienzo de ese final. Repetir de verdad una frase
 *  pasados `ms` dibuja otra vez, como siempre. */
export const REPEAT_MS = 3000;
const normText = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function createFinalGuard({ ms = REPEAT_MS, now = () => Date.now() } = {}) {
  let last = null, restartedAt = -Infinity;
  return {
    skip(text, isFinal) {
      const n = normText(text); if (!n) return false;
      const recent = last && now() - last.at <= ms;
      if (!isFinal) return !!(recent && restartedAt >= last.at && last.text.startsWith(n));
      if (recent && n === last.text) return true;
      last = { text: n, at: now() }; return false;
    },
    restart() { restartedAt = now(); },
    reset() { last = null; restartedAt = -Infinity; },
  };
}
