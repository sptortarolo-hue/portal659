// @ts-nocheck
// Máquina de estados del pedido. Estado explícito, transiciones puras.
// La única fuente de verdad de "qué falta" y de cuándo se pasa a revisión.
// bot.mjs queda como adaptador: traduce mensajes → intents, ejecuta estas
// funciones y convierte los códigos de prompt en texto (replies.mjs).

import { applyItems, replaceItems, itemKey } from "./order-cart.mjs";

export const STEP = {
  IDLE: "idle",
  FLOW: "flow",
  CONFIRM: "confirm",
  RECEIPT: "awaiting_receipt",
  DONE: "done",
};

export const FIELD_LABEL = {
  method: "Entrega",
  address: "Dirección",
  name: "Nombre",
  payment: "Pago",
};

function acceptsTransfer(vendor) {
  return !!(vendor?.transfer_alias || vendor?.transfer_cbu);
}

/** Campos obligatorios que faltan. MUTA state.method cuando el comercio sólo
 *  acepta un método (comportamiento histórico, ahora en un solo lugar). */
export function missingFields(state, vendor) {
  const out = [];
  const deliveryOpts = vendor?.delivery_options || "ambos";
  if (!state.method) {
    if (deliveryOpts === "retiro") state.method = "pickup";
    else if (deliveryOpts === "domicilio") state.method = "delivery";
    else out.push("method");
  }
  if (state.method === "delivery" && !state.customerAddress) out.push("address");
  if (!state.customerName) out.push("name");
  if (!state.payment && acceptsTransfer(vendor)) out.push("payment");
  return out;
}

/** Aplica un intent parseado al estado. No muta el array de entrada. */
export function applyParsed(state, parsed, op = "add") {
  const next = { ...state };
  if (!Array.isArray(next.items)) next.items = [];

  if (op === "setQty") {
    // "sólo/mejor X" actualiza cantidades sin borrar otras líneas.
    for (const it of parsed?.items || []) {
      const key = itemKey(it);
      const idx = next.items.findIndex((i) => itemKey(i) === key);
      if (idx >= 0) next.items[idx] = { ...next.items[idx], qty: it.qty, weightKg: it.weightKg ?? next.items[idx].weightKg };
      else next.items = applyItems(next.items, [it], "add");
    }
  } else if (op === "remove") {
    for (const it of parsed?.items || []) next.items = applyItems(next.items, [it], "remove");
  } else if ((parsed?.items || []).length) {
    next.items = applyItems(next.items, parsed.items, "add");
  }

  const contact = parsed || {};
  if (contact.customerName) next.customerName = contact.customerName;
  if (contact.customerAddress) next.customerAddress = contact.customerAddress;
  if (contact.method === "pickup" || contact.method === "delivery") next.method = contact.method;
  if (contact.payment) next.payment = contact.payment;
  if (contact.note) next.note = contact.note;
  return next;
}

/** Reemplaza el carrito (re-declaración completa del pedido). */
export function setItems(state, items) {
  return { ...state, items: replaceItems(items) };
}

/** Transición canónica después de cualquier cambio. Devuelve el nuevo estado
 *  y un código de prompt que el adaptador convierte en texto. */
export function advance(state, vendor) {
  const next = { ...state };
  if (next.pendingProduct) {
    next.step = STEP.FLOW;
    next.pendingFields = missingFields(next, vendor);
    return { state: next, prompt: "askProduct" };
  }
  const fields = missingFields(next, vendor);
  if (fields.length === 0) {
    next.step = STEP.CONFIRM;
    next.pendingFields = [];
    return { state: next, prompt: "review" };
  }
  next.step = STEP.FLOW;
  next.pendingFields = fields;
  return { state: next, prompt: "questions" };
}

/** ¿Está todo listo para crear el pedido? (cinturón y tirantes del confirm). */
export function isReadyToOrder(state, vendor) {
  return state.items?.length > 0 && missingFields({ ...state }, vendor).length === 0;
}

/** Siguiente campo pendiente (para numerar las preguntas). */
export function firstPendingField(state) {
  return (state.pendingFields || [])[0] || null;
}

export { itemKey };
