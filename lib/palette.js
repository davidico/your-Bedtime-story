// Paleta y ayudantes de forma (caja local 100x100, suelo en y=100). Módulo aparte para que figure-format.js no
// dependa de figures.js (figures.js construye sus figuras con figure-format: así no hay import circular).
export const P = {
  ink: '#2b2a33', yellow: '#f6c445', orange: '#ef8a3c', red: '#e2533f', pink: '#f19bb0',
  green: '#6fae5b', dkgreen: '#3f7d4e', blue: '#4f8fd6', lblue: '#a9d4ef', brown: '#9a6a43',
  lbrown: '#c99a6b', grey: '#b9b4ad', white: '#fbfaf6', purple: '#8b6cc4', skin: '#f2c9a0',
  sand: '#efd3a0', stone: '#c9c2b6', slate: '#8fa3b8', hair: '#6b4a32', dark: '#3a3842',
  // tonos claros para barrigas, hocicos y manchas de las figuras generadas (estilo v2)
  lgreen: '#c8e3a8', lpurple: '#c7b4e8', lyellow: '#f9dc85',
};
export const PALETTE_KEYS = Object.keys(P);

export const circ = (cx, cy, r, n = 26) => Array.from({ length: n }, (_, i) => { const a = i / n * Math.PI * 2; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
export const ell = (cx, cy, rx, ry, n = 26) => Array.from({ length: n }, (_, i) => { const a = i / n * Math.PI * 2; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
export const rect = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
export const S = (pts, fill) => ({ pts, fill, closed: true });
export const L = (pts, color) => ({ pts, closed: false, color });
export const dot = (x, y, r = 2) => ({ pts: circ(x, y, r, 8), fill: P.ink, closed: true, nostroke: true });

