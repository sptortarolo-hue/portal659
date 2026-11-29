// @ts-nocheck
// Copy del flujo de pedidos. Un solo lugar para las respuestas del carrito,
// preguntas pendientes, resumen y total estimado. El tono "humano" se delega
// a talk.mjs para no duplicar textos.

import { config } from "./config.mjs";
import { getMenuSync } from "./menu.mjs";
import {
  summaryTextTone,
  pendingQuestionsTone,
  lowConfidenceTone,
  portalNavFooter,
} from "./talk.mjs";

export { portalNavFooter, lowConfidenceTone };

export function itemDisplay(i) {
  const mods = (i.modifiers || []).map((m) => (typeof m === "string" ? m : m?.label)).filter(Boolean);
  const base = `${i.name} ×${i.qty}${mods.length ? ` (${mods.join(", ")})` : ""}`;
  if (i.unit === "kg") return `${base} (${i.weightKg || i.qty} kg)`;
  return base;
}

/** Estimación del total con los precios del menú (promo-aware) + mods + envío
 *  + descuento en efectivo. El servidor recalcula el total real al crear. */
export function orderTotalEstimate(state, vendor) {
  try {
    const products = getMenuSync(vendor?.id);
    let subtotal = 0;
    let hasMods = false;
    let incomplete = false;
    let modsUnknown = false;
    for (const i of state.items || []) {
      const p = products.find((x) => String(x.id) === String(i.offerId));
      if (!p || p.price == null) { incomplete = true; continue; }
      let unit = Number(p.price);
      const mods = Array.isArray(i.modifiers) ? i.modifiers : [];
      if (mods.length) {
        hasMods = true;
        const modPrice = new Map();
        for (const g of p.modifiers || []) {
          for (const o of Array.isArray(g.options) ? g.options : []) {
            const label = String(o?.label ?? "").trim();
            if (label) modPrice.set(label, Number(o?.price_mod ?? 0) || 0);
          }
        }
        for (const m of mods) {
          const label = typeof m === "string" ? m : m?.label;
          if (!label) continue;
          const mp = modPrice.get(String(label));
          if (mp == null) modsUnknown = true;
          else unit += mp;
        }
      }
      subtotal += unit * Number(i.qty || 1);
    }
    let total = subtotal;
    if (state.method === "delivery") {
      const fee = Number(vendor?.delivery_fee) || 0;
      const freeMin = Number(vendor?.free_delivery_min) || 0;
      if (fee > 0 && !(freeMin > 0 && subtotal >= freeMin)) total += fee;
    }
    if (state.payment === "efectivo") {
      const pct = Number(vendor?.cash_discount_pct) || 0;
      if (pct > 0) total = Math.round(total * (100 - pct)) / 100;
    }
    return { total: Math.round(total * 100) / 100, aprox: hasMods || modsUnknown || incomplete };
  } catch (e) {
    console.error("[bot] estimate err:", e?.message || e);
    return { total: null, aprox: false };
  }
}

export function pendingQuestions(state) {
  if (config.waTone === "humano") return pendingQuestionsTone(state);
  const fields = state.pendingFields || [];
  const lines = [];
  let n = 0;
  if (fields.includes("method")) { lines.push("1️⃣ ¿Lo *retirás* por el local o te lo *enviamos* a domicilio?"); n++; }
  if (fields.includes("address")) { lines.push(`${n + 1}️⃣ ¿A qué dirección te lo llevamos?`); n++; }
  if (fields.includes("name")) { lines.push(`${n + 1}️⃣ ¿A nombre de quién va el pedido?`); n++; }
  if (fields.includes("payment")) lines.push(`${n + 1}️⃣ ¿Pagás en *efectivo* o por *transferencia*?`);
  const cart = state.items?.length
    ? `Tu pedido:\n${state.items.map((i) => `• ${itemDisplay(i)}`).join("\n")}\n\n`
    : "";
  const questions = lines.length ? `${lines.join("\n")}\n\n` : "";
  return `${cart}${questions}Decime lo que falte, todo junto o de a una cosa. 👇${portalNavFooter()}`;
}

export function summaryText(state, vendor, exactTotal = null) {
  if (config.waTone === "humano") return summaryTextTone(state, vendor, exactTotal);
  const lines = (state.items || []).map((i) => `• ${itemDisplay(i)}`);
  const method = state.method === "delivery" ? `🛵 Envío a ${state.customerAddress}` : "🏬 Retiro en el local";
  const payment =
    state.payment === "transferencia" ? "🏦 Transferencia" :
    state.payment === "efectivo" ? "💵 Efectivo" : "💳 Coordinamos por WhatsApp";
  const estimate = orderTotalEstimate(state, vendor);
  const totalToShow = state._quoteTotal != null ? state._quoteTotal : (exactTotal != null ? exactTotal : estimate.total);
  const totalLine = totalToShow != null
    ? `💰 Total: $${Math.round(totalToShow).toLocaleString("es-AR")}${state._quoteTotal != null ? "" : (exactTotal != null ? "" : (estimate.aprox ? " (aprox)" : ""))}`
    : "";
  return [
    "✅ Tu pedido:",
    lines.join("\n"),
    "",
    `${method} · ${payment}`,
    state.customerName ? `Nombre: ${state.customerName}` : "",
    totalLine,
    state.currentVendorName ? `¿Sumo algo más de *${state.currentVendorName}*? Escribí *ver menú*.` : "",
    "",
    "¿Está todo bien?",
    "1️⃣ Sí, confirmar",
    "2️⃣ No, cancelar",
    "3️⃣ Modificar pedido",
    portalNavFooter(),
  ].filter(Boolean).join("\n");
}

/** Convierte un código de prompt del reducer en texto listo para WhatsApp. */
export function renderPrompt(code, state, vendor, extra = {}) {
  switch (code) {
    case "review": return summaryText(state, vendor, extra.exactTotal ?? null);
    case "questions": return pendingQuestions(state);
    case "low_confidence": return lowConfidenceTone(extra.items || []);
    case "empty_cart": return "Pedido vacío. Mandame lo que quieras, o *cancelar* para empezar de nuevo.";
    case "unknown": return `No encontré en el menú: ${(extra.unknownItems || []).slice(0, 5).join(", ")}. ¿Podés decírmelo de otra forma?`;
    default: return "";
  }
}
