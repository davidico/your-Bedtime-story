// v1.6: animaciones. Vida en reposo (respirar, aletear, nubes que pasan, estrellas que titilan, peces que nadan) y
// acciones del cuento (saltar, correr, volar, caminar, dormir, bailar, nadar, girar, esconderse, reír, llorar).
// Todo es una transformación por fotograma alrededor del ancla de cada figura: nunca se reconstruyen los trazos por
// fotograma ni se toca su x/base guardados (las acciones que desplazan mueven x una sola vez, al empezar, y lo que se
// anima es la vuelta desde donde estaba). Determinista: la fase sale de la semilla del elemento.

export const ACTIONS = ['jump', 'run', 'fly', 'walk', 'sleep', 'dance', 'swim', 'spin', 'hide', 'wiggle', 'cry'];
export const MOVES = new Set(['run', 'walk', 'fly', 'swim']); // las que pueden llevar "hacia <algo>"
// lo que se lleva encima a quien va "sobre"/"dentro" (el gato sobre el perro salta con él)
export const CARRY = new Set(['jump', 'run', 'walk', 'fly', 'dance', 'swim']);
export const ACT_MS = { jump: 1500, run: 1300, fly: 2800, walk: 2200, sleep: 5000, dance: 3000, swim: 2400, spin: 1000, hide: 3800, wiggle: 1200, cry: 2600 };
export const ZZZ_MS = 5000;   // las "z" del que se duerme
export const IDLE_IN_MS = 700; // la vida en reposo entra poco a poco tras terminar de dibujarse

// Formas verbales (sin tildes) → acción y número: 's' singular, 'p' plural, '?' no se sabe (infinitivo, gerundio).
// "nada" no está (es "no había nada") ni "rio" suelto (es el río; "se rio" sí).
const FORMS = {
  jump: ['saltar:?', 'salta:s', 'salto:s', 'saltaba:s', 'saltan:p', 'saltaron:p', 'saltaban:p', 'saltando:?', 'saltitos:?',
    'brincar:?', 'brinca:s', 'brinco:s', 'brincaba:s', 'brincan:p', 'brincaron:p', 'brincaban:p', 'brincando:?'],
  run: ['correr:?', 'corre:s', 'corrio:s', 'corria:s', 'corren:p', 'corrieron:p', 'corrian:p', 'corriendo:?',
    'corretea:s', 'correteaba:s', 'corretearon:p', 'correteaban:p'],
  fly: ['volar:?', 'vuela:s', 'volo:s', 'volaba:s', 'vuelan:p', 'volaron:p', 'volaban:p', 'volando:?',
    'revolotea:s', 'revoloteo:s', 'revoloteaba:s', 'revolotean:p', 'revolotearon:p', 'revoloteaban:p', 'revoloteando:?'],
  walk: ['caminar:?', 'camina:s', 'camino:s', 'caminaba:s', 'caminan:p', 'caminaron:p', 'caminaban:p', 'caminando:?',
    'andar:?', 'anda:s', 'anduvo:s', 'andaba:s', 'andan:p', 'anduvieron:p', 'andaban:p', 'andando:?',
    'pasear:?', 'pasea:s', 'paseo:s', 'paseaba:s', 'pasean:p', 'pasearon:p', 'paseaban:p', 'paseando:?'],
  sleep: ['dormir:?', 'dormirse:?', 'duerme:s', 'durmio:s', 'dormia:s', 'duermen:p', 'durmieron:p', 'dormian:p', 'durmiendo:?',
    'dormido:s', 'dormida:s', 'dormidos:p', 'dormidas:p'],
  dance: ['bailar:?', 'baila:s', 'bailo:s', 'bailaba:s', 'bailan:p', 'bailaron:p', 'bailaban:p', 'bailando:?'],
  swim: ['nadar:?', 'nado:s', 'nadaba:s', 'nadan:p', 'nadaron:p', 'nadaban:p', 'nadando:?', 'bucea:s', 'buceaba:s', 'bucean:p', 'buceando:?'],
  spin: ['girar:?', 'gira:s', 'giro:s', 'giraba:s', 'giran:p', 'giraron:p', 'giraban:p', 'girando:?', 'vueltas:?', 'rodo:s', 'rodaba:s', 'rodando:?'],
  hide: ['esconder:?', 'esconderse:?', 'esconde:s', 'escondio:s', 'escondia:s', 'esconden:p', 'escondieron:p', 'escondian:p',
    'escondiendo:?', 'escondido:s', 'escondida:s', 'escondidos:p', 'escondidas:p'],
  wiggle: ['reir:?', 'reirse:?', 'rie:s', 'reia:s', 'rien:p', 'rieron:p', 'reian:p', 'riendo:?', 'carcajadas:?',
    'sonreir:?', 'sonrie:s', 'sonrio:s', 'sonreia:s', 'sonrien:p', 'sonrieron:p', 'sonreian:p', 'sonriendo:?'],
  cry: ['llorar:?', 'llora:s', 'lloro:s', 'lloraba:s', 'lloran:p', 'lloraron:p', 'lloraban:p', 'llorando:?'],
};
export const VERBS = {};
for (const [key, list] of Object.entries(FORMS)) for (const f of list) { const [w, num] = f.split(':'); VERBS[w] = { key, num }; }

/** Acción de una palabra normalizada (sin tildes, minúsculas), o null. `prev`: la palabra anterior ("se rio"). */
export function verbOf(w, prev = '') {
  if (w === 'rio' || w === 'rieron') return prev === 'se' ? { key: 'wiggle', num: w === 'rio' ? 's' : 'p' } : (w === 'rieron' ? VERBS[w] : null);
  return VERBS[w] || null;
}

/* ---------- vida en reposo ---------- */
const FLYERS = new Set(['pajaro', 'mariposa', 'abeja', 'murcielago', 'dragon', 'ave', 'aguila', 'buho', 'lechuza', 'loro', 'gaviota', 'colibri',
  'golondrina', 'paloma', 'cuervo', 'libelula', 'mosca', 'mosquito', 'hada', 'pegaso', 'avispa', 'mariquita', 'cigüeña', 'ciguena', 'flamenco',
  'periquito', 'canario', 'grulla', 'halcon', 'luciernaga', 'polilla']);
const SWIMMERS = new Set(['pez', 'ballena', 'delfin', 'tiburon', 'pulpo', 'medusa', 'tortuga', 'cangrejo', 'foca', 'nutria', 'calamar',
  'caballito de mar', 'estrella de mar', 'sirena', 'orca', 'pez payaso', 'pez espada', 'manta', 'langosta', 'gamba', 'pinguino']);
// seres del suelo que respiran (lo hecho a mano y lo que la IA dibuje con estos nombres; un personaje con nombre también)
const CREATURES = new Set(['gato', 'perro', 'lobo', 'zorro', 'conejo', 'oso', 'pato', 'persona', 'nino', 'nina', 'mama', 'papa', 'abuela', 'abuelo',
  'rey', 'reina', 'princesa', 'principe', 'dinosaurio', 'elefante', 'jirafa', 'leon', 'tigre', 'caballo', 'vaca', 'cerdo', 'oveja', 'cabra',
  'gallina', 'gallo', 'pollito', 'raton', 'mono', 'panda', 'koala', 'cocodrilo', 'serpiente', 'rana', 'sapo', 'hipopotamo', 'rinoceronte', 'cebra',
  'canguro', 'unicornio', 'bruja', 'mago', 'maga', 'monstruo', 'robot', 'pirata', 'caballero', 'gigante', 'duende', 'fantasma', 'ardilla',
  'erizo', 'burro', 'camello', 'llama', 'mapache', 'castor', 'tejon', 'topo', 'hormiga', 'caracol', 'oruga', 'arana', 'ciervo', 'reno', 'alce',
  'jabali', 'gorila', 'leopardo', 'pantera', 'puma', 'hamster', 'cachorro', 'gatito', 'perrito', 'bebe', 'hada', 'elfo', 'enano', 'ogro', 'troll',
  'astronauta', 'bombero', 'policia', 'medico', 'doctor', 'doctora', 'maestro', 'maestra', 'granjero', 'granjera', 'payaso', 'vampiro',
  'momia', 'zombi', 'extraterrestre', 'marciano', 'alien', 'muneco', 'muneca', 'osito', 'tio', 'tia', 'hermano', 'hermana', 'bebe', 'senor', 'senora',
  'hombre', 'mujer', 'chico', 'chica', 'amigo', 'amiga', 'caperucita', 'lobito', 'cerdito', 'pinguino', 'tortuga', 'perezoso', 'buey', 'toro', 'yegua',
  'pony', 'poni', 'cisne', 'oca', 'ganso', 'pavo', 'avestruz', 'flamenco', 'loro', 'buho', 'lechuza', 'aguila']);
const TREES = new Set(['arbol', 'pino', 'palmera', 'flor', 'girasol', 'tulipan', 'rosa', 'arbusto', 'planta', 'seta', 'hongo', 'cactus']);

/** Nombre canónico de una clave de figura ('g:elefante|sombrero' → 'elefante'). */
export const canonOf = key => (key.startsWith('g:') ? key.slice(2) : key).split('|')[0];

/** Tipo de vida en reposo para una figura: 'breathe' | 'flap' | 'hover' | 'cloud' | 'sun' | 'moon' | 'twinkle' | 'swim' |
 *  'boat' | 'sway' | 'pulse' | null (quieto: casas, castillos, montañas, coches, lo que no se sabe). */
export function idleKind(key, band, named = false) {
  if (!key || key.startsWith('__') || band === 'fixed') return null;
  const c = canonOf(key);
  if (c === 'nube') return 'cloud';
  if (c === 'sol') return 'sun';
  if (c === 'luna') return 'moon';
  if (c === 'estrella' || c === 'lucero') return 'twinkle';
  if (c === 'corazon') return 'pulse';
  if (c === 'barco' || c === 'barquito' || c === 'bote' || c === 'velero') return 'boat';
  if (FLYERS.has(c)) return 'flap';
  if (band === 'water') return SWIMMERS.has(c) || named || !key.startsWith('g:') ? 'swim' : 'boat';
  if (SWIMMERS.has(c)) return 'swim';
  if (band === 'sky') return c === 'arcoiris' || c === 'lluvia' ? null : 'hover';
  if (CREATURES.has(c) || named) return 'breathe';
  if (TREES.has(c)) return 'sway';
  return null;
}
/** ¿Puede ser sujeto de una acción por la vía rápida? (los seres antes que las cosas; nunca el fondo ni la montaña) */
export const isActor = it => !!it && it.band !== 'fixed' && it.layer > 0 && !it.fadeAt;
export const isAnimate = it => isActor(it) && (it.pending || ['breathe', 'flap', 'swim', 'hover'].includes(idleKind(it.key, it.band, !!it.name)));

const TAU = Math.PI * 2;
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeInOut = t => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
// envolvente: entra y sale suave en los bordes de la acción
const envelope = (ph, edge = 0.15) => Math.min(1, ph / edge, (1 - ph) / edge);

/** Pose de `it` en `now`: rellena `out` ({dx, dy, sx, sy, rot, ax, ay, alpha, act}) sin reservar memoria. Devuelve false si es
 *  la identidad (nada que transformar). `env`: {reduced, camX, viewW, bounds(key) → {x0,x1,y0,y1}}. `drawn`: instante en que
 *  la figura termina de trazarse (la vida en reposo empieza después). */
export function poseOf(it, now, out, env, drawn) {
  out.dx = 0; out.dy = 0; out.sx = 1; out.sy = 1; out.rot = 0; out.alpha = 1; out.act = null;
  const s = it.s || 1;
  out.ax = it.x; out.ay = it.base; // ancla: abajo en el centro
  let active = null, aph = 0;
  const acts = it.acts;
  if (acts && acts.length) {
    while (acts.length && now >= acts[0].t0 + acts[0].dur) acts.shift(); // terminadas (ya no desplazan nada)
    for (let i = 0; i < acts.length; i++) {
      const a = acts[i];
      if (now < a.t0) { out.dx += a.ox; out.dy += a.oy; continue; } // aún no empieza: sigue donde estaba
      const ph = (now - a.t0) / a.dur, e = easeInOut(clamp01(ph));
      out.dx += a.ox * (1 - e); out.dy += a.oy * (1 - e);
      if (!active) { active = a; aph = ph; }
    }
  }
  const idle = !env.reduced && (!active || active.type === 'sleep' || active.type === 'cry');
  if (idle) idlePose(it, now, out, env, drawn, s);
  if (active) actPose(active, aph, out, s, it);
  out.act = active;
  return out.dx !== 0 || out.dy !== 0 || out.sx !== 1 || out.sy !== 1 || out.rot !== 0 || out.alpha !== 1;
}

function idlePose(it, now, out, env, drawn, s) {
  const kind = it.idleKey === it.key && it.idleNamed === !!it.name ? it.idle : (it.idleKey = it.key, it.idleNamed = !!it.name, it.idle = idleKind(it.key, it.band, !!it.name));
  if (!kind) return;
  const amp = clamp01((now - drawn) / IDLE_IN_MS); if (amp <= 0) return;
  const dx0 = out.dx;
  const seed = it.seed || 1, phase = (seed % 997) / 997 * TAU, slow = 1 + (seed % 7) / 7; // fase y ritmo propios
  const t = now / 1000;
  switch (kind) {
    case 'breathe': { // respirar: 2,4–3,8 s (dormido, más lento y hondo)
      const period = (it.asleep ? 4.2 : 2.4) * (0.85 + 0.25 * (slow - 1)), w = Math.sin(t * TAU / period + phase);
      out.sy *= 1 + amp * (it.asleep ? 0.024 : 0.017) * w; out.sx *= 1 - amp * 0.006 * w; break;
    }
    case 'flap': { // aleteo suave y algo de deriva
      const big = canonOf(it.key) === 'dragon';
      const f = Math.abs(Math.sin(t * TAU / (big ? 1.4 : 0.55) + phase));
      out.ay = it.base - 50 * s;
      out.sy *= 1 - amp * (big ? 0.03 : 0.07) * f;
      if (it.band === 'sky') { out.dx += amp * 7 * Math.sin(t * TAU / (3.2 * slow) + phase); out.dy += amp * 4 * Math.sin(t * TAU / 1.9 + phase); }
      break;
    }
    case 'hover': out.dx += amp * 5 * Math.sin(t * TAU / (4 * slow) + phase); out.dy += amp * 4 * Math.sin(t * TAU / 2.6 + phase); break;
    case 'cloud': out.dx += 28 * amp * Math.sin(t * TAU / (26 * slow) + phase); break; // pasa despacio de un lado a otro
    case 'sun': out.ay = it.base - 50 * s; out.rot += amp * 0.06 * Math.sin(t * TAU / 9 + phase); { const k = 1 + amp * 0.025 * Math.sin(t * TAU / 4 + phase); out.sx *= k; out.sy *= k; } break;
    case 'moon': out.ay = it.base - 50 * s; out.rot += amp * 0.05 * Math.sin(t * TAU / 8 + phase); break;
    case 'twinkle': {
      const w = Math.sin(t * TAU / (1.4 * slow) + phase);
      out.ay = it.base - 50 * s; out.alpha *= 1 - amp * 0.25 * (0.5 + 0.5 * w); const k = 1 + amp * 0.06 * w; out.sx *= k; out.sy *= k; break;
    }
    case 'pulse': { out.ay = it.base - 50 * s; const k = 1 + amp * 0.04 * Math.sin(t * TAU / 1.6 + phase); out.sx *= k; out.sy *= k; break; }
    case 'swim': out.dx += amp * 16 * Math.sin(t * TAU / (6 * slow) + phase); out.dy += amp * 3 * Math.sin(t * TAU / 1.5 + phase);
      out.ay = it.base - 50 * s; out.rot += amp * 0.05 * Math.cos(t * TAU / 1.5 + phase); break;
    case 'boat': out.dy += amp * 2.5 * Math.sin(t * TAU / 2.8 + phase); out.rot += amp * 0.035 * Math.sin(t * TAU / 3.6 + phase); break;
    case 'sway': out.rot += amp * 0.01 * Math.sin(t * TAU / 5.5 + phase); break;
  }
  // lo que deriva no sale de lo que se ve: el vaivén se recorta al sitio que queda a cada lado (sin saltos: es continuo)
  const d = out.dx - dx0;
  if (d) {
    const b = env.bounds(it.key), l = it.x + (b.x0 - 50) * s + dx0, r = it.x + (b.x1 - 50) * s + dx0;
    const roomL = Math.max(0, l - (env.camX + 6)), roomR = Math.max(0, env.camX + env.viewW - 6 - r);
    out.dx = dx0 + (d > 0 ? Math.min(d, roomR) : -Math.min(-d, roomL));
  }
}

function actPose(a, ph, out, s, it) {
  ph = clamp01(ph);
  const env = envelope(ph);
  switch (a.type) {
    case 'jump': { const n = 2, l = (ph * n) % 1; out.dy -= a.lift * 4 * l * (1 - l); out.sy *= 1 + 0.05 * Math.sin(Math.PI * l); break; }
    case 'run': out.dy -= 14 * s * Math.abs(Math.sin(Math.PI * ph * 5)); out.rot += a.dir * 0.07 * env; break;
    case 'walk': out.dy -= 5 * s * Math.abs(Math.sin(Math.PI * ph * 4)); out.rot += a.dir * 0.05 * Math.sin(TAU * ph * 2); break;
    case 'fly': {
      out.ay = it.base - 50 * s;
      out.dy -= a.lift * Math.sin(Math.PI * easeInOut(ph));
      out.sy *= 1 - 0.07 * Math.abs(Math.sin(ph * Math.PI * 9)); out.rot += a.dir * 0.08 * env;
      break;
    }
    case 'dance': out.rot += env * 0.15 * Math.sin(TAU * ph * 3); out.dy -= env * 9 * s * Math.abs(Math.sin(TAU * ph * 3)); break;
    case 'swim':
      if (it.band === 'water') { out.dx += env * 34 * Math.sin(TAU * ph * 1.5); out.dy += env * 5 * Math.sin(TAU * ph * 3); out.ay = it.base - 50 * s; out.rot += env * 0.08 * Math.cos(TAU * ph * 3); }
      else { out.dy += 12 * s * Math.sin(Math.PI * ph); out.rot += env * 0.06 * Math.sin(TAU * ph * 2); } // un chapuzón
      break;
    case 'spin': out.ay = it.base - 50 * s; out.rot += TAU * easeInOut(ph); break;
    case 'hide': { const f = ph < 0.1 ? ph / 0.1 : ph > 0.85 ? (1 - ph) / 0.15 : 1; out.sx *= 1 - 0.45 * f; out.sy *= 1 - 0.45 * f; out.alpha *= 1 - 0.7 * f; break; }
    case 'wiggle': out.rot += env * 0.1 * Math.sin(TAU * ph * 7); out.dy -= env * 4 * s * Math.abs(Math.sin(TAU * ph * 3.5)); break;
    case 'cry': out.sy *= 1 - 0.02 * env; break;
    case 'sleep': break;
  }
}
