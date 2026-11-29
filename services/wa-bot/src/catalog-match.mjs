// @ts-nocheck
// Resolución producto/variante entre lo que dijo el cliente y el menú real.
// Antes vivía dentro de bot.mjs; acá es reutilizable por el parser unificado
// y por el adaptador del flujo sin importar el cerebro entero (evita ciclos).

import { normalizeItem } from "./order-cart.mjs";
import { matchProduct } from "./menu.mjs";

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

/** Matchea color/talle del mensaje contra las variantes reales del producto. */
export function matchVariant(product, item) {
  if (!Array.isArray(product?.variants) || !product.variants.length) return null;
  const v = item?.variant || {};
  const color = norm(v.color);
  const talle = norm(v.talle);
  if (!color && !talle) return null;
  let found = null;
  if (color && talle) {
    found = product.variants.find((x) => norm(x.color) === color && norm(x.talle) === talle);
    if (!found) found = product.variants.find((x) => norm(x.color).includes(color) && norm(x.talle) === talle);
    if (!found) found = product.variants.find((x) => norm(x.color) === color && norm(x.talle).includes(talle));
  }
  if (!found && color) {
    found = product.variants.find((x) => norm(x.color) === color);
    if (!found) found = product.variants.find((x) => norm(x.color).includes(color) || color.includes(norm(x.color)));
  }
  if (!found && talle) found = product.variants.find((x) => norm(x.talle) === talle);
  return found?.id ? found : null;
}

/** Enriquece los ítems del parseo con offerId/variantId/precio reales. */
export function resolveOfferIds(products, items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((p) => {
      const prod =
        (p.offerId && products.find((x) => String(x.id) === String(p.offerId))) ||
        matchProduct(products, p.name);
      const variant = prod ? matchVariant(prod, p) : null;
      const normalized = normalizeItem(p) || {};
      return {
        offerId: prod?.id || p.offerId || p.id,
        variantId: variant?.id,
        price: prod?.price != null ? Number(prod.price) : (p.price != null ? Number(p.price) : null),
        name: p.name || prod?.name || null,
        qty: normalized.qty ?? p.qty,
        unit: normalized.unit || p.unit || "unidad",
        weightKg: normalized.weightKg ?? p.weightKg ?? null,
        modifiers: Array.isArray(p.modifiers) ? p.modifiers : [],
        variant: p.variant,
        said: p.said,
        comboMembers: p.comboMembers || p.combo_members || null,
      };
    })
    .filter((p) => p.offerId);
}
