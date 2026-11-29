// Compatibilidad: el carrito canónico vive en ./order-cart.mjs.
// Este módulo se conserva para los tests y los callers históricos; las
// funciones nuevas deben importar directo de order-cart.mjs.

import { normalizeItem, isValidItem, applyItem, findItemIndex, itemKey } from "./order-cart.mjs";

export const UNIT_UNIDAD = "unidad";
export const UNIT_KG = "kg";
export const UNIT_PACK = "pack";

export const normalizeDraftItem = normalizeItem;
export const isValidDraftItem = isValidItem;

/** Aplica un ítem al carrito (legacy: siempre suma cantidades). */
export function applyDraftToCart(stateItems, draftItem) {
  return applyItem(stateItems, draftItem, "add");
}

/** Quita un ítem del carrito por nombre fuzzy (mismo criterio histórico). */
export function removeDraftFromCart(stateItems, search) {
  const items = Array.isArray(stateItems) ? [...stateItems] : [];
  const s = normalizeLabel(search);
  if (!s) return items;
  const idx = items.findIndex((i) => normalizeLabel(i.name || "") === s);
  const found = idx >= 0 ? idx : items.findIndex((i) => {
    const n = normalizeLabel(i.name || "");
    return n.includes(s) || s.includes(n);
  });
  if (found >= 0) items.splice(found, 1);
  return items;
}

function normalizeLabel(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export { findItemIndex, itemKey };
