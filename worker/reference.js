// Figura de referencia para una variante con detalle (decisión 25): el modelo recibe la figura base (hecha a mano o
// ya generada) para conservar proporciones, colores y colocación, y solo añade lo que dice el detalle.
import { FIG, P } from '../lib/figures.js';
import { BUILTIN_FIGS } from '../lib/builtin-figures.js';
import { sanitizeFigure } from '../lib/figure-format.js';

const KEY_OF = Object.fromEntries(Object.entries(P).map(([k, v]) => [v, k]));
const i1 = v => Math.round(v * 10) / 10;
// Como mucho 12 puntos por forma: basta para ver la silueta y no infla el turno.
const thin = pts => { const k = Math.max(1, Math.ceil(pts.length / 12)); return pts.filter((_, i) => i % k === 0); };

/** Figura de FIG (puntos ya expandidos) → JSON compacto en el formato de primitivas (poly/line/dot). */
export function builtinReference(key) {
  const fig = FIG[key]; if (!fig || fig.band === 'fixed') return '';
  // las hechas a mano ya son figura JSON v2 (curvas): van tal cual, como las generadas
  if (Object.hasOwn(BUILTIN_FIGS, key)) return figureReference(sanitizeFigure(BUILTIN_FIGS[key]));
  const prims = fig.draw().map(p => {
    const color = (p.fill || p.color) ? KEY_OF[p.fill || p.color] || 'ink' : 'ink';
    if (p.nostroke) {
      const xs = p.pts.map(q => q[0]), ys = p.pts.map(q => q[1]);
      return { t: 'dot', n: [i1((Math.min(...xs) + Math.max(...xs)) / 2), i1((Math.min(...ys) + Math.max(...ys)) / 2), i1((Math.max(...xs) - Math.min(...xs)) / 2)], color };
    }
    return { t: p.closed && p.fill ? 'poly' : 'line', n: thin(p.pts).flat().map(i1), color };
  });
  return JSON.stringify({ band: fig.band, size: fig.size, layer: fig.layer ?? 2, main: fig.main, prims });
}

/** Figura generada y saneada → JSON compacto con lo que importa para redibujarla. */
export const figureReference = f => (f && f.status === 'ok'
  ? JSON.stringify({ band: f.band, size: f.size, layer: f.layer, main: f.main, prims: f.prims }) : '');
