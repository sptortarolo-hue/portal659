// @ts-nocheck
// Parser ÚNICO del bot: reglas deterministas primero, LLM como refinement
// opcional (nunca escribe el estado). Reemplaza la duplicación de
// nlu.parseWithLlm + nlu.parseByRules + order-intent.sanitizeParsed que antes
// se repetía en handleIdle y handleStep con regex distintas.

import { stripAddVerb, parseByRules, parseWithLlm, normalizeEs } from "./nlu.mjs";
import { sanitizeParsed } from "./order-intent.mjs";
import { resolveOfferIds } from "./catalog-match.mjs";
import { config } from "./config.mjs";
import { trackEvent } from "./telemetry.mjs";

export const RE_PICKUP = /\b(retiro|retirar|paso por|voy por|busco)\b/i;
export const RE_DELIVERY = /\b(envío|envio|delivery|domicilio|despachen)\b/i;
export const RE_TRANSFER = /\b(transferencia|transferir|cbu|alias)\b/i;
export const RE_CASH = /\b(efectivo|cash)\b/i;
export const RE_CONFIRM = /^(sí|si|dale|ok|okey|bueno|perfecto|confirmo|confirmar|listo)(?=[\s.,!¡]|$)/i;
export const RE_CANCEL = /^(cancelar|no gracias|basta)\b/i;
export const RE_NO = /^(no|nop|cancelar todo)\s*[.!?]*$/i;
export const RE_HUMAN = /hablar con (una )?persona|hablar con alguien|humano|dueño|dueña|atención humana/i;
export const RE_AYUDA = /\bayuda\b/i;

const FLOW_WORDS = /\b(retiro|retirar|envío|envio|delivery|domicilio|despachen|efectivo|cash|transferencia|transferir|cbu|alias|mercadopago|tarjeta|hola|buenas|chau|gracias|volver|atr[aá]s|inicio|menú|menu|comercios|tiendas|cat[aá]logo|opci[oó]n|detalles|confirmo|dale|listo|ok|bueno|perfecto)\b/i;
const NAME_STOP = /^(sí|si|no|dale|ok|okey|bueno|perfecto|cancelar|no gracias|basta|listo|confirmo|confirmar|hola|buenas|hi|hey|buen|chau|gracias|volver|atras|atrás|inicio|menú|menu|comercios|tiendas|ayuda)$/i;

/** ¿El cliente quiere navegar el catálogo / volver a las categorías?
 *  Lenguaje natural, no sólo comandos literales: "quiero agregar otras
 *  plantas" debe abrir el menú de secciones sin perder el carrito. */
export function isBrowseIntent(text) {
  const t = String(text || "").trim();
  if (/^(ver men[uú]|ver cat[aá]logo|ver productos|cat[aá]logo|categor[ií]as|rubros|ver m[aá]s|men[uú] de |volver al men[uú])$/i.test(t)) return true;
  if (/(?:ver|mirar|mostrar|abrir|volver a)\s+(?:el\s+)?(?:men[uú]|cat[aá]logo|productos|categor[ií]as|rubros|secciones)/i.test(t)) return true;
  if (/(?:agregar|sumar|quiero|necesito)\s+(?:m[aá]s|otra|otras)\s+(?:plantas?|productos?|categor[ií]as?|rubros?|art[ií]culos?|cosas?)/i.test(t)) return true;
  if (/(?:agregar|sumar)\s+(?:algo\s+m[aá]s|m[aá]s\s+productos?)/i.test(t)) return true;
  return false;
}

/** Comandos globals: el flujo los maneja ANTES del parseo de ítems. */
export function detectCommand(text) {
  const t = String(text || "").trim();
  if (RE_CANCEL.test(t)) return "cancel";
  if (/^(volver|atrás|atras|anterior)$/i.test(t)) return "back";
  if (/^(inicio|principio|menu|menú)$/i.test(t)) return "home";
  if (RE_HUMAN.test(t) || RE_AYUDA.test(t)) return "human";
  if (/^(ver carrito|mi carrito|cesta|mi carrito de compras)$/i.test(t)) return "cart";
  if (/^(ver menú|ver menu|ver catálogo|ver catalogo|ver productos)/i.test(t)) return "menu";
  if (RE_CONFIRM.test(t)) return "confirm";
  return null;
}

/** Campos de contacto que se pueden extraer SIN IA, con el texto completo. */
export function extractContact(text, pending = []) {
  const t = String(text || "").trim();
  const out = {};
  if (RE_PICKUP.test(t)) out.method = "pickup";
  else if (RE_DELIVERY.test(t)) out.method = "delivery";

  if (RE_TRANSFER.test(t)) out.payment = "transferencia";
  else if (RE_CASH.test(t)) out.payment = "efectivo";
  else if (/mercadopago|mercado pago|\bmp\b/i.test(t)) out.payment = "mercadopago";

  // "envío a calle 5 123, Juan, transferencia" → dirección + nombre.
  const m = t.match(/(?:envío|envio|delivery|domicilio|entrega)\s+(?:a|en)\s+(?:la\s+)?([^,;\n]+)/i);
  if (m) {
    const addr = String(m[1]).trim().slice(0, 80);
    if (/\d/.test(addr)) out.customerAddress = addr;
    const rest = t.slice(m.index + m[0].length);
    for (const part of rest.split(/[,;]/).map((s) => s.trim()).filter(Boolean)) {
      if (RE_TRANSFER.test(part) || RE_CASH.test(part) || RE_PICKUP.test(part) || RE_DELIVERY.test(part)) continue;
      if (/^(sí|si|no|dale|ok|bueno|gracias|hola|chau)$/i.test(part)) continue;
      if (part.length >= 2 && part.length <= 40 && !/\d/.test(part)) {
        out.customerName = part;
        break;
      }
    }
  }

  // "670 y 19 a nombre de Santiago" → dirección + nombre en UN mensaje.
  const named = t.match(/^(.{3,80}?)\s+a nombre de\s+(.{2,40})$/i);
  if (named) {
    out.customerAddress = named[1].trim().slice(0, 120);
    out.customerName = named[2].trim();
  }

  // Nombre suelto: sólo si el bot lo estaba preguntando y no parece producto
  // ni comando ni dirección.
  if (!out.customerName && pending.includes("name") && t.length <= 40 && !/\d/.test(t) && !NAME_STOP.test(t) && !FLOW_WORDS.test(t)) {
    const words = t.split(/\s+/).filter(Boolean);
    const orderVerbs = /quier|quisiera|dame|démela|trae|traig|agreg|sum|pedir|compr|necesito|talle|color|docena|kilo|peso|modific|prepar|arm|enví|retir/i;
    const looksName = words.length >= 1 && words.length <= 4 && words.every((w) => /^[A-ZÁÉÍÓÚÑ][\p{L}'’-]{1,20}$/u.test(w));
    if (looksName && !orderVerbs.test(t)) out.customerName = t;
  }
  // Dirección suelta: cuando la está pidiendo y trae número o prefijo de calle.
  if (!out.customerAddress && pending.includes("address") && t.length >= 4 && !NAME_STOP.test(t) && /\d|calle|av\.|avenida/i.test(t)) {
    out.customerAddress = t.slice(0, 120);
  }
  return out;
}

/** Parser principal. Devuelve el mismo contrato que el viejo parseItems. */
export async function understandMessage({ text, products, state = {}, vendor, ctx = {}, pending = [] }) {
  const original = String(text || "").trim();
  const stripped = stripAddVerb(original);
  const textForParse = stripped && stripped !== original ? stripped : original;

  const llmOrRules = async (s) => {
    try {
      return (await parseWithLlm(s, products, ctxForLlm(state, vendor, pending))) || parseByRules(s, products);
    } catch {
      return parseByRules(s, products);
    }
  };

  let parsed = await llmOrRules(textForParse);
  if (!parsed?.items?.length && textForParse !== original) parsed = await llmOrRules(original);

  // Reconciliación: lo que el LLM dropea lo suman las reglas (cobertura total).
  try {
    const rules = parseByRules(textForParse, products);
    if (rules?.items?.length) {
      const have = new Set();
      for (const p of parsed?.items || []) {
        if (p?.offerId || p?.id) have.add(`id:${p.offerId || p.id}`);
        if (p?.name) have.add(`name:${normalizeEs(p.name)}`);
        if (p?.said) have.add(`name:${normalizeEs(p.said)}`);
      }
      const before = (parsed?.items || []).length;
      const merged = [...(parsed?.items || [])];
      for (const ri of rules.items) {
        const id = String(ri?.offerId || ri?.id || "");
        const nameKey = ri?.said ? `name:${normalizeEs(ri.said)}` : (ri?.name ? `name:${normalizeEs(ri.name)}` : null);
        if ((id && have.has(`id:${id}`)) || (nameKey && have.has(nameKey))) continue;
        merged.push(ri);
        if (id) have.add(`id:${id}`);
        if (nameKey) have.add(nameKey);
      }
      if (merged.length !== (parsed?.items || []).length) {
        parsed = { ...(parsed || {}), items: merged, op: parsed?.op || "add" };
        try { trackEvent(vendor?.id, "llm_miss_fixed", undefined, { added: merged.length - before }); } catch {}
      }
    }
  } catch { /* best-effort */ }

  if (!parsed) parsed = {};
  const contact = extractContact(original, pending);
  // Los campos deterministas ganan cuando el LLM no los vio (o los inventó).
  if (contact.method) parsed.method = contact.method;
  if (contact.payment) parsed.payment = contact.payment;
  if (contact.customerName) parsed.customerName = contact.customerName;
  if (contact.customerAddress) parsed.customerAddress = contact.customerAddress;

  parsed = sanitizeParsed(parsed, {
    text: original,
    products: Array.isArray(products) ? products : [],
    cart: state.items || [],
    pending,
  });
  parsed.items = resolveOfferIds(products, parsed.items);

  try {
    const tool = parsed.reasoning === "tool:create_order" ? "create_order"
      : parsed.reasoning === "tool:not_an_order" ? "not_an_order"
      : (parsed.__llm ? "llm" : "rules");
    trackEvent(vendor?.id, "llm_tool_call", undefined, {
      tool,
      intent: parsed.intent || null,
      items: (parsed.items || []).map((i) => ({ name: i?.name, qty: i?.qty })).slice(0, 20),
      stage: state.step || "idle",
      provider: parsed.__llm ? "llm" : "rules",
    });
  } catch {}
  return parsed;
}

function ctxForLlm(state, vendor, pending) {
  return {
    cart: state.items || [],
    pending,
    history: state.history || [],
    agentPrompt: state._agentPrompt || "",
    agentModel: state._agentModel || null,
    agentTemperature: state._agentTemperature,
    agentMaxTokens: state._agentMaxTokens,
    agentMemoryLimit: state._agentMemoryLimit,
    agentKey: state._agentKey || null,
    vendorId: vendor?.id || null,
    vertical: vendor?.vertical || null,
    storeName: vendor?.store_name || vendor?.slug || "el comercio",
    stage: state.step || "idle",
  };
}

export { config };
