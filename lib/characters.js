// Personajes con nombre guardados en el dispositivo (spec §9, respuesta 1): la ficha de cada uno (figura, tinte, detalle,
// semilla y escala) vive en localStorage, nunca en el servidor. "Hoja nueva" no los borra; "Olvidar personajes" sí.
import { isValidConcept, isValidDetail } from './figure-format.js';
import { TINTS, isValidName, nameKey } from './understand-format.js';

export const CHARACTERS_KEY = 'ys:personajes:v1';
const MAX = 50; // si se pasa, sale el más antiguo

// Ficha válida (lo guardado puede estar viejo o tocado a mano): si no, se ignora.
function valid(f) {
  return f && typeof f === 'object' && isValidName(f.name) && isValidConcept(f.noun)
    && typeof f.figKey === 'string' && /^(g:)?[a-zñ ]{2,40}(\|[a-zñ0-9 ,]{1,60})?$/.test(f.figKey)
    && (f.tint === null || TINTS.includes(f.tint)) && (f.detail === '' || isValidDetail(f.detail))
    && Number.isFinite(f.seed) && Number.isFinite(f.scale) && f.scale > 0.05 && f.scale < 10;
}

export function createCharacters(storage = null) {
  const get = () => { try { return storage ? storage.getItem(CHARACTERS_KEY) : null; } catch { return null; } };
  const put = v => { try { storage && storage.setItem(CHARACTERS_KEY, v); } catch { /* solo memoria */ } };
  const del = () => { try { storage && storage.removeItem(CHARACTERS_KEY); } catch { /* nada */ } };
  const map = new Map(); // clave de nombre → ficha, en orden de uso
  try { for (const [k, f] of Object.entries(JSON.parse(get() || '{}'))) if (valid(f) && nameKey(f.name) === k) map.set(k, f); } catch { /* corrupta: vacía */ }
  const save = () => put(JSON.stringify(Object.fromEntries(map)));
  return {
    has: k => map.has(k),
    get: k => map.get(k) || null,
    keys: () => [...map.keys()],
    size: () => map.size,
    /** Guarda (o actualiza) la ficha; solo escribe si cambió. */
    set(f) {
      const ficha = { name: f.name, noun: f.noun, figKey: f.figKey, tint: f.tint ?? null, detail: f.detail || '', seed: f.seed, scale: f.scale };
      if (!valid(ficha)) return false;
      const k = nameKey(ficha.name), old = map.get(k);
      if (old && JSON.stringify(old) === JSON.stringify(ficha)) return false;
      map.delete(k); map.set(k, ficha);
      while (map.size > MAX) map.delete(map.keys().next().value);
      save(); return true;
    },
    clear() { map.clear(); del(); },
  };
}
