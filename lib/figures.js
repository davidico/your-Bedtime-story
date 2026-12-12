// Figuras: cada una se define en una caja local de 100x100 con el suelo en y=100.
// Las hechas a mano vienen como figura JSON v2 (builtin-figures.js) y pasan por sanitizeFigure + expandFigure, igual que las de la IA.
import { P, PALETTE_KEYS, circ, ell, rect, S, L, dot } from './palette.js';
import { sanitizeFigure, expandFigure } from './figure-format.js';
import { BUILTIN_FIGS } from './builtin-figures.js';
export { P, PALETTE_KEYS, circ, ell, rect, S, L, dot };

export const W = 1000, H = 700, GROUND = 600;

export const recolor = (prims, map) => prims.map(p => (p.fill && map[p.fill]) ? { ...p, fill: map[p.fill] } : p);

// band: 'sky' (cielo), 'ground' (suelo), 'water' (mar), 'fixed' (fondo de pantalla completa)
// size: alto aproximado en píxeles de la escena; layer: 0 fondo, 1 medio, 2 delante (sólo suelo)
// main: clave de P del color principal del cuerpo (la que se tiñe), o 'none' si no tiene uno claro
// Cada figura hecha a mano conserva su banda, tamaño, capa y color principal (main: el que se tiñe).
function builtin(json) {
  const fig = sanitizeFigure(json); if (!fig || fig.status !== 'ok') throw new Error(`figura hecha a mano inválida: ${json?.canonical}`);
  const { draw } = expandFigure(fig);
  return { band: json.band, size: json.size, ...(json.layer !== undefined ? { layer: json.layer } : {}), main: json.main, draw };
}
export const FIG = {
  ...Object.fromEntries(Object.entries(BUILTIN_FIGS).map(([k, j]) => [k, builtin(j)])),
  mar: { band: 'fixed', main: 'none', draw: () => {
    const top = []; for (let x = 0; x <= W; x += 25) top.push([x, 612 + 7 * Math.sin(x / 40)]);
    const o = [S([...top, [W, H], [0, H]], P.lblue)];
    for (let r = 0; r < 2; r++) for (let x = 60 + r * 90; x < W; x += 180) o.push(L([[x, 645 + r * 28], [x + 14, 639 + r * 28], [x + 28, 645 + r * 28]], P.blue));
    return o;
  } },
  // interna: marcador de espera mientras llega una figura generada (garabato tenue a lápiz)
  __pending: { band: 'ground', size: 110, main: 'none', draw: () => [62, 74, 86].map((y, k) => L(Array.from({ length: 14 }, (_, i) => [22 + i * 4.3 + k * 2, y + 5 * Math.sin(i * 1.3 + k * 2)]), P.grey)) },
};

// builtin válido: figura propia de FIG (nada heredado como 'constructor'), ni interna ('__pending'), ni generada ('g:'),
// ni de fondo fijo ('mar'). Lo usan el Worker, el cliente y el prompt de figuras.
export const isBuiltinKey = k => typeof k === 'string' && Object.hasOwn(FIG, k) && !k.startsWith('__') && !k.startsWith('g:') && FIG[k].band !== 'fixed';

// Registro en tiempo de ejecución de figuras generadas; sus claves llevan prefijo 'g:' para no pisar las locales.
export function registerFigure(key, def) {
  if (typeof key !== 'string' || !key.startsWith('g:')) throw new Error(`clave de figura sin prefijo g: ${key}`);
  FIG[key] = def;
}

// Tinte: cambia el relleno del color main por el de tintKey; el resto (ojos, contornos, detalles) queda igual.
// Los puntos sin contorno (ojos, brillos, mejillas) nunca se tiñen: un panda rojo no tiene brillos rojos.
export function tintPrims(prims, mainKey, tintKey) {
  if (!tintKey || mainKey === 'none' || !P[mainKey] || !P[tintKey]) return prims;
  const from = P[mainKey], to = P[tintKey];
  return prims.map(p => (p.fill === from && !p.nostroke ? { ...p, fill: to } : p));
}
