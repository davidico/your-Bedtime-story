// Lista negra local (spec §5.9 y respuesta 2 de la dueña): se mira antes de llamar al modelo.
// Corta y mantenible, no exhaustiva: el modelo también clasifica. Se compara por palabra completa,
// con los términos normalizados igual que los conceptos (sin tildes, singular ingenuo).
import { normalizeConcept } from '../lib/figure-format.js';

const TERMS = [
  // sexual y desnudez
  'sexo', 'sexual', 'desnudo', 'desnuda', 'porno', 'pene', 'vagina', 'teta', 'condon', 'prostituta',
  // drogas, alcohol y tabaco
  'droga', 'cocaina', 'marihuana', 'heroina', 'porro', 'jeringuilla', 'alcohol', 'cerveza', 'vino', 'whisky',
  'vodka', 'tequila', 'borracho', 'tabaco', 'cigarro', 'cigarrillo', 'vaper',
  // armas de fuego y sangre
  'pistola', 'revolver', 'rifle', 'escopeta', 'metralleta', 'ametralladora', 'fusil', 'bala', 'sangre', 'herida', 'cadaver', 'suicidio',
  // odio e insultos
  'nazi', 'esvastica', 'racista', 'puta', 'mierda', 'gilipollas', 'cabron', 'maricon', 'imbecil', 'idiota', 'estupido',
];
const SET = new Set(TERMS.map(normalizeConcept));

// Diminutivos y aumentativos ("pistolita", "cervecita", "pistolota"): se quita el sufijo y se prueban las terminaciones
// habituales de la raíz (c → z, qu → c). Ya viene en singular (normalizeConcept).
const SUFFIXES = ['ecito', 'ecita', 'cito', 'cita', 'ito', 'ita', 'illo', 'illa', 'ote', 'ota', 'azo', 'aza'];
function forms(w) {
  const out = [w];
  for (const suf of SUFFIXES) {
    if (!w.endsWith(suf) || w.length - suf.length < 3) continue;
    const b = w.slice(0, -suf.length);
    out.push(b, b + 'a', b + 'o', b + 'e');
    if (b.endsWith('c')) out.push(b.slice(0, -1) + 'za', b.slice(0, -1) + 'zo');
    if (b.endsWith('qu')) out.push(b.slice(0, -2) + 'ca', b.slice(0, -2) + 'co');
    if (b.endsWith('gu')) out.push(b.slice(0, -2) + 'ga', b.slice(0, -2) + 'go');
  }
  return out;
}
const hit = w => forms(w).some(f => SET.has(f));

/** true si alguna palabra del texto (ya normalizado o no), o su forma sin diminutivo/aumentativo, está en la lista negra. */
export const isBlocked = text => normalizeConcept(text).split(' ').some(hit);

// En frases enteras (comprensión) hay palabras de la lista que casi siempre son otra cosa: "el lobo vino a casa"
// (venir). Esas no bloquean la frase; si el modelo propone dibujarlas, la op se cae igualmente (isBlocked sobre la op).
const VERB_LIKE = new Set(['vino']);
/** true si alguna palabra de la frase está en la lista negra (salvo las que suelen ser verbos). */
export const isBlockedSentence = text => normalizeConcept(text).split(' ').some(w => !VERB_LIKE.has(w) && hit(w));
