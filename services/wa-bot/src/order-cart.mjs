// @ts-nocheck
// Carrito canónico del bot. Un único tipo de línea y un único conjunto de
// operaciones. Todo lo que antes escribía el carrito (draft.mjs,
// order-intent.mjs, mergeItems/applyParsed/applyExactItems/attachChosen) pasa
// por acá: así un producto por kg no se redondea a 1 y dos líneas iguales se
// fusionan por modificadores REALES, no por la cantidad de modificadores.

export const UNIT_UNIDAD = "unidad";
export const UNIT_KG = "kg";
export const UNIT_PACK = "pack";

const KG_MAX = 99;
const QTY_MAX = 99;

function finite(n, fallback = null) {
  const v = Number(n);
  return Number.isFinite(v) ? v : fallback;
}

/** Normaliza una línea al contrato del micrositio/order-service.
 *  - unidad/pack: entero >= 1, tope 99.
 *  - kg: qty = peso decimal (weightKg), 0 < qty <= 99. NUNCA se redondea.
 *  Devuelve siempre una línea válida o null si el peso es inválido. */
export function normalizeItem(raw) {
  if (!raw) return null;
  const unit = raw.unit === UNIT_KG || raw.unit === UNIT_PACK ? raw.unit : UNIT_UNIDAD;

  let qty;
  let weightKg = null;
  if (unit === UNIT_KG) {
    const declared = finite(raw.weightKg);
    const candidate = declared != null && declared > 0 ? declared : finite(raw.qty);
    if (candidate == null || candidate <= 0 || candidate > KG_MAX) return null;
    qty = Math.round(candidate * 1000) / 1000;
    weightKg = qty;
  } else {
    const candidate = finite(raw.qty, 1);
    qty = Math.min(QTY_MAX, Math.max(1, Math.floor(candidate)));
  }

  const modifiers = Array.isArray(raw.modifiers)
    ? raw.modifiers.map((m) => {
        if (typeof m === "string") return { label: m, group: null, price: null };
        const label = String(m?.label || m?.name || "").trim();
        return { label, group: m?.group || null, price: finite(m?.price) };
      }).filter((m) => m.label)
    : [];

  const comboMembers = Array.isArray(raw.comboMembers) || Array.isArray(raw.combo_members)
    ? (raw.comboMembers || raw.combo_members).map((cm) => ({
        product_id: cm?.product_id || null,
        variant_id: cm?.variant_id || null,
        qty: Math.max(1, finite(cm?.qty, 1)),
      }))
    : null;

  return {
    name: raw.name || null,
    offerId: raw.offerId || raw.id || null,
    variantId: raw.variantId || null,
    price: finite(raw.price),
    qty,
    unit,
    weightKg,
    modifiers,
    comboMembers,
    note: raw.note || null,
    // Campos de presentación que el LLM/reglas pueden traer. `variant` se
    // conserva para que resolveOfferIds pueda matchear color/talle contra el
    // catálogo ANTES de que la línea entre al carrito.
    said: raw.said || null,
    variant: raw.variant || null,
  };
}

export function isValidItem(item) {
  return !!item && !!item.offerId && Number(item.qty) > 0;
}

/** Clave de identidad de una línea: producto + variante + modificadores. */
export function itemKey(item) {
  const mods = (item?.modifiers || [])
    .map((m) => (typeof m === "string" ? m : m?.label || ""))
    .filter(Boolean)
    .slice()
    .sort()
    .join("|");
  return `${item?.offerId || ""}|${item?.variantId || ""}|${mods}`;
}

/** Busca el índice de una línea en el carrito (o -1). */
export function findItemIndex(cart, item) {
  const key = itemKey(item);
  return (Array.isArray(cart) ? cart : []).findIndex((i) => itemKey(i) === key);
}

/**
 * Aplica una línea al carrito. No muta el array recibido.
 * op = "setQty" reemplaza la cantidad de la línea existente; "add" (default)
 * la suma; "remove" la saca. Las cantidades kg se suman como peso, no como
 * unidades, y nunca se redondean.
 */
export function applyItem(cart, raw, op = "add") {
  const item = normalizeItem(raw);
  if (!isValidItem(item)) return Array.isArray(cart) ? cart.map((i) => ({ ...i })) : [];
  const next = (Array.isArray(cart) ? cart : []).map((i) => ({ ...i }));
  const idx = findItemIndex(next, item);

  if (op === "remove") {
    if (idx >= 0) next.splice(idx, 1);
    return next;
  }
  if (idx >= 0) {
    const base = next[idx];
    const qty = op === "setQty"
      ? item.qty
      : Math.round((Number(base.qty || 0) + item.qty) * 1000) / 1000;
    next[idx] = {
      ...base,
      qty,
      weightKg: base.unit === UNIT_KG || item.unit === UNIT_KG ? qty : null,
      price: item.price ?? base.price ?? null,
      name: item.name || base.name,
      modifiers: item.modifiers.length ? item.modifiers : (base.modifiers || []),
      comboMembers: item.comboMembers ?? base.comboMembers ?? null,
      note: item.note ?? base.note ?? null,
    };
    return next;
  }
  if (op === "remove") return next;
  next.push({
    offerId: item.offerId,
    variantId: item.variantId,
    name: item.name,
    qty: item.qty,
    price: item.price,
    unit: item.unit,
    weightKg: item.weightKg,
    modifiers: item.modifiers,
    comboMembers: item.comboMembers,
    note: item.note,
  });
  return next;
}

/** Aplica varias líneas de una vez (mismo orden que el mensaje). */
export function applyItems(cart, items, op = "add") {
  return (Array.isArray(items) ? items : []).reduce((acc, it) => applyItem(acc, it, op), cart);
}

/** Reemplaza el carrito por las líneas dadas (normalizadas), con dedupe. */
export function replaceItems(items) {
  return applyItems([], items, "add");
}

/** Cuenta las unidades (kg cuenta por línea, como en la UI del micrositio). */
export function countUnits(cart) {
  return (cart || []).reduce((n, i) => n + (i?.unit === UNIT_KG ? 1 : Number(i?.qty || 1)), 0);
}

/** Subtotal con los precios disponibles en la propia línea (estimación). */
export function roughSubtotal(cart) {
  return Math.round((cart || []).reduce((s, i) => s + Number(i?.price || 0) * Number(i?.qty || 1), 0) * 100) / 100;
}
