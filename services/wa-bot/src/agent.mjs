// @ts-nocheck
// AGENTE CONVERSACIONAL (modelo Magalu/Runchise + validadores deterministas):
// el LLM elige ACCIONES (tools), el motor valida y aplica. El carrito sigue
// viviendo en order-cart/order-flow; el LLM nunca lo toca directo.
//
//  - 1 turno = 1 llamada (o fallback a reglas si el proveedor no responde).
//  - El texto al cliente sale por la tool `respond` (1-3 renglones, tono
//    de vendedor de barrio) o por los renders deterministas (catálogo, resumen).
//  - `confidence < 0.7` NO se procesa a ciegas: se pregunta (Wonderfresh).

import { llmChat } from "./nlu.mjs";
import { toolSchemasForAgent, dispatchTool } from "./tools.mjs";
import { normalizeItem, applyItems, itemKey } from "./order-cart.mjs";
import { missingFields, advance as flowAdvance } from "./order-flow.mjs";
import { matchProduct, matchAllProducts } from "./menu.mjs";
import { SYSTEM_PROMPT } from "./system-prompt.mjs";
import { trackEvent } from "./telemetry.mjs";
import { isSandbox, appFetch } from "./sandbox.mjs";
import { config } from "./config.mjs";
import { clearState } from "./state.mjs";

const AGENT_RULES = `
ESTILO: atendés por WhatsApp como una persona del barrio. Español rioplatense, 1-3 renglones, emojis moderados. Una sola pregunta por mensaje.
REGLAS DURAS:
1. NUNCA inventes productos, precios, promos ni stock. Si no aparece en el catálogo en la conversación, usá navigate/search_products o decí que no tenés.
2. El carrito NO lo armás vos: usá add_item / set_field / confirm_order / cancel_order. El motor valida.
3. Si falta un dato obligatorio (método de entrega, dirección si delivery, nombre), preguntálo UNO por vez.
4. Si el cliente ya vio el resumen y confirma (sí/dale/ok), usá confirm_order.
5. Si el cliente pide ver tiendas, rubros, categorías o "quién tiene X" (pizzas, empanadas, vivero…), usá navigate con la pantalla correspondiente (rubros / portal_stores / portal_open). NUNCA respondas solo con texto: el cliente necesita la lista para elegir.
6. Si el cliente pide hablar con una persona o reclama, usá handoff.
7. Respondé SIEMPRE con una tool. Para charla simple usá respond(text).
`.trim();

function renderCart(state) {
  if (!state.items?.length) return "(carrito vacío)";
  return state.items.map((i) => {
    const mods = (i.modifiers || []).map((m) => (typeof m === "string" ? m : m?.label)).filter(Boolean);
    const kg = i.unit === "kg" ? ` (${i.qty} kg)` : "";
    return `- ${i.name}${kg} ×${mods.length ? `${i.qty} ${mods.join(", ")}` : i.qty}`;
  }).join("\n");
}

function buildSystem({ vendor, state, products, portal }) {
  const storeName = state.currentVendorName || vendor?.store_name || "Portal 659";
  const fields = missingFields(state, vendor);
  const lines = [
    SYSTEM_PROMPT.replace("{vertical}", vendor?.vertical || "desconocida").replace("{stage}", state.step || "idle"),
    `\n${AGENT_RULES}`,
    `\nCONTEXTO ACTUAL:`,
    `- Tienda activa: ${state.currentVendorName || storeName}${portal ? " (modo portal: puede ofrecer otras tiendas)" : ""}`,
    `- Paso: ${state.step || "idle"}`,
    `- Carrito:\n${renderCart(state)}`,
    `- Faltan: ${fields.length ? fields.join(", ") : "nada"}`,
  ];
  if (state.customerName) lines.push(`- Cliente: ${state.customerName}`);
  if (state.customerAddress) lines.push(`- Dirección: ${state.customerAddress}`);
  if (state.payment) lines.push(`- Pago: ${state.payment}`);
  if (state.method) lines.push(`- Entrega: ${state.method === "delivery" ? "domicilio" : "retiro"}`);
  if (Array.isArray(state.catalogSections) && state.catalogSections.length) {
    lines.push(`- Categorías visibles: ${state.catalogSections.join(" | ")}`);
  }
  const menu = (products || []).slice(0, 60).map((p) => {
    let l = `${p.id}|${p.name}|$${Number(p.price).toLocaleString("es-AR")}`;
    if (p.category) l += ` [${p.category}]`;
    if (p.stock_control) l += Number(p.stock) > 0 ? ` [stock ${p.stock}]` : ` [SIN STOCK]`;
    if (p.unit === "kg") l += ` [por kg]`;
    const mods = (p.modifiers || []).map((g) => {
      const opts = (g.options || []).map((o) => o?.label).filter(Boolean).slice(0, 6);
      return opts.length ? `${g.group_name}: ${opts.join(", ")}${g.required ? " (obligatorio)" : ""}` : null;
    }).filter(Boolean);
    if (mods.length) l += ` {${mods.join(" | ")}}`;
    return l;
  });
  if (menu.length) lines.push(`\nCATÁLOGO DISPONIBLE:\n${menu.join("\n")}`);
  return lines.join("\n");
}

/** Un turno conversacional. Devuelve null si el LLM no respondió (fallback). */
export async function runAgentTurn({ vendor, state, text, products, portal = false, waId }) {
  if (!Array.isArray(state.items)) state.items = [];
  if (!Array.isArray(state.history)) state.history = [];

  const messages = [
    { role: "system", content: buildSystem({ vendor, state, products, portal }) },
    ...(state.history || []).slice(-8).map((h) => ({ role: h.role === "bot" ? "assistant" : "user", content: String(h.text || "").slice(0, 500) })),
    { role: "user", content: String(text || "").slice(0, 800) },
  ];

  const started = Date.now();
  const res = await llmChat(messages, {
    tools: toolSchemasForAgent({ portal }),
    tool_choice: "required",
    temperature: 0.2,
    max_tokens: 500,
    timeout: portal ? 12000 : 10000,
    agentKey: state._agentKey || null,
    vendorId: vendor?.id || null,
    agentModel: state._agentModel || null,
    source: portal ? "agent_portal" : "agent",
  });
  if (!res) return null;

  const calls = Array.isArray(res.__toolCalls) && res.__toolCalls.length ? res.__toolCalls
    : res.__toolCall ? [res.__toolCall] : [];
  if (!calls.length) return null;

  const replies = [];
  let handoff = false;
  let touched = false;
  for (const call of calls) {
    const out = await dispatchTool(call.name, call.args, {
      products,
      pending: missingFields(state, vendor),
      cart: state.items,
      stage: state.step,
      vendorId: vendor?.id,
    });
    if (!out) continue;
    touched = true;
    switch (out.op) {
      case "respond":
        if (out.say) replies.push(out.say);
        break;
      case "add_item": {
        // Resolver nombre → offerId REAL antes de tocar el carrito.
        const resolved = out.items.map((it) => {
          const prod = products.find((p) => String(p.id) === String(it.name)) || matchProduct(products, it.name);
          if (!prod) return null;
          const normalized = normalizeItem({ ...it, offerId: prod.id, price: prod.price, name: prod.name });
          return normalized;
        }).filter(Boolean);
        if (!resolved.length) {
          const unknown = out.items.map((i) => i.name).join(", ");
          replies.push(`No encontré en el catálogo de *${state.currentVendorName || vendor?.store_name}*: ${unknown}. ¿Podés decirme de otra forma?`);
          break;
        }
        // Agregar SIEMPRE lo que sí matcheó; preguntar solo lo que quedó afuera
        // (bug: "2 blanco n1 y 3 xxl" se perdía entero si uno no matcheaba).
        const unmatched = out.items
          .filter((it) => !resolved.some((r) => String(r.name || "").toLowerCase() === String(it.name || "").toLowerCase()))
          .map((i) => i.name).filter(Boolean);
        const op = out.opKind === "setQty" ? "setQty" : out.opKind === "remove" ? "remove" : "add";
        if (op === "remove") {
          for (const it of resolved) {
            state.items = state.items.filter((i) => itemKey(i) !== itemKey(it));
          }
        } else {
          state.items = applyItems(state.items, resolved, op);
        }
        state.handoffCount = 0;
        state.welcomed = true;
        if (out.say) replies.push(out.say);
        else {
          const names = resolved.map((i) => `${i.name}${i.unit === "kg" ? ` (${i.qty} kg)` : ` ×${i.qty}`}`).join(", ");
          replies.push(op === "remove" ? `Saqué ${names}.` : `Agregué ${names}.`);
        }
        if (unmatched.length) {
          replies.push(`De ${unmatched.join(", ")} no encontré en el catálogo. ¿Podés decirme de otra forma?`);
        }
        break;
      }
      case "set_field": {
        if (out.method) state.method = out.method;
        if (out.payment) state.payment = out.payment;
        if (out.customerName) state.customerName = out.customerName;
        if (out.customerAddress) state.customerAddress = out.customerAddress;
        if (out.note) state.note = out.note;
        state.handoffCount = 0;
        if (out.say) replies.push(out.say);
        break;
      }
      case "navigate": {
        state.browseMode = true;
        state.pendingProduct = null;
        state.pendingVariant = null;
        state.pendingMods = null;
        state.step = state.items?.length ? "flow" : "idle";
        if (out.screen === "products") state.catalogSection = out.category || null;
        else if (out.screen === "categories" || out.screen === "catalog") state.catalogSection = null;
        replies.push(out.say || { render: out.screen === "portal_stores" ? "portal_stores" : out.screen === "portal_open" ? "portal_open" : out.screen === "portal_all" ? "portal_all" : out.screen === "rubros" ? "rubros" : out.screen === "offers" ? "offers" : out.screen === "products" ? "products" : "catalog", category: out.category || null });
        break;
      }
      case "confirm_order": {
        const fields = missingFields(state, vendor);
        if (!state.items?.length) {
          replies.push("Tu carrito está vacío 🙈. Decime qué querés pedir y lo armamos.");
          break;
        }
        if (fields.length) {
          state.step = "flow";
          state.pendingFields = fields;
          replies.push(out.say || { render: "questions" });
          break;
        }
        // El cliente ya confirmó: crear el pedido acá mismo (un solo turno).
        if (!state.clientKey) state.clientKey = (globalThis.crypto?.randomUUID?.()) || `wa-${vendor.id}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const order = await createOrder(vendor.id, state);
        try { trackEvent(vendor?.id, "order_created", undefined, { orderId: order?.orderId, total: order?.total, items: state.items?.length }); } catch {}
        state.orderId = order?.orderId || order?.id || null;
        const track = order?.trackToken ? `https://${config.publicUrl?.replace(/^https?:\/\//, "") || "www.portal659.com.ar"}/seguimiento/${order.trackToken}` : "";
        state._cleared = true;
        if (waId) await clearState(vendor.id, waId).catch(() => {});
        replies.push(out.say || `✅ ¡Pedido confirmado! Te avisamos cuando esté listo.${track ? `\n📦 Seguí tu pedido: ${track}` : ""}`);
        break;
      }
      case "cancel_order": {
        state.items = [];
        state.step = "idle";
        state.browseMode = false;
        state.pendingProduct = null;
        state.pendingVariant = null;
        state.pendingMods = null;
        replies.push(out.say || "Ok, cancelé todo. Cuando quieras retomamos. 👍");
        break;
      }
      case "handoff": {
        handoff = true;
        if (out.reason) state._handoffReason = out.reason;
        break;
      }
      default:
        break;
    }
  }

  if (!replies.length && !handoff) return null;

  // En el portal, si el cliente pidió ver tiendas/rubros/productos y el modelo
  // respondió SOLO texto, agregar la lista real (el cliente necesita opciones).
  if (portal && !replies.some((r) => typeof r === "object") &&
      /(qui[eé]n|cu[aá]l|qu[eé] tiene|qu[eé] vende|qu[eé] hace|ver tienda|ver rubro|rubros|categor[ií]as|tiendas abiertas|todas las tiendas)/i.test(text)) {
    replies.push({ render: "rubros" });
  }
  try {
    trackEvent(vendor?.id, "agent_turn", undefined, {
      portal,
      tools: calls.map((c) => c.name).slice(0, 5),
      latency: Date.now() - started,
      provider: res.provider,
    });
  } catch {}
  return { state, replies, handoff, provider: res.provider };
}

/** ¿El agente está habilitado para esta conversación? */
export function agentEnabled() {
  return process.env.BOT_AGENT_MODE !== "0";
}

/** Crear pedido igual que el flujo determinista (POST /api/wa/order). */
export async function createOrder(vendorId, state) {
  if (isSandbox()) {
    const total = state.items.reduce((s, i) => s + Number(i.price || 0) * Number(i.qty || 1), 0);
    return { ok: true, orderId: "SIMULADO", total, trackToken: "sim", pickupNumber: "SIM", sandbox: true };
  }
  const res = await appFetch(`${config.appUrl}/api/wa/order`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.waBotSecret}` },
    body: JSON.stringify({
      vendorId,
      customerName: state.customerName,
      customerPhone: state.customerPhone,
      customerAddress: state.customerAddress || null,
      method: state.method || "pickup",
      paymentMethod: state.payment || "whatsapp",
      items: state.items.map((i) => ({
        offerId: i.offerId,
        variantId: i.variantId || null,
        qty: i.qty,
        unit: i.unit || null,
        weightKg: i.weightKg || null,
        modifiers: i.modifiers,
        combo_members: i.comboMembers || null,
      })),
      notes: state.note || null,
      deliveryWindow: state.deliveryWindow || null,
      deliveryZoneId: state.deliveryZoneId || null,
      deliveryOutOfArea: state.deliveryOutOfArea || null,
      giftcardCode: state.giftcardCode || null,
      cashAmount: state.cashAmount || null,
      isPreview: state.isPreview || null,
      clientKey: state.clientKey || null,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `order ${res.status}`);
  return data;
}
