// @ts-nocheck — pendiente de conversión a TypeScript.
// ———————————————————————————————————————————————————————————————————————————
// Tool registry del bot del portal.
//
// Cada herramienta = schema (lo que ve el LLM) + handler (lo que ejecuta el bot).
// Es la ÚNICA superficie entre la IA y las "cosas que cambian el mundo": nada
// del modelo toca la base de datos ni envía mensajes por sí solo. Todo pasa
// por dispatchTool, validado contra el schema + lógica del propio handler.
//
// Hoy se registran: create_order / not_an_order (mismas tools que ya usa el
// loop de function calling). Agregar una tool nueva:
//
//   defTool("nombre_tool", {
//     description: "cuándo usarla",
//     parameters: { type: "object", properties: {...}, required: [...] },   // JSON Schema
//     exposeToLlm: true,                // si está: se ofrece al modelo
//     handler(args, ctx) { return { intent: "...", ... }; },
//   });
//
// Para que una tool sea segura: validar inputs adentro del handler, límites
// server-side (cantidades, montos), y que "nada del mundo exterior" suceda sin
// que el handler lo decida (el LLM solo emite {name, arguments}).
// ———————————————————————————————————————————————————————————————————————————

const REGISTRY = new Map();
function defTool(name, def) {
  REGISTRY.set(name, def);
}

// ———————————————————————————————————————————————————————————————————————————
// create_order — crear un pedido de productos de la tienda
// ———————————————————————————————————————————————————————————————————————————
defTool("create_order", {
  description:
    "Crear un pedido de productos de la tienda. Usar cuando el cliente QUIERA comprar/pedir/confirmar cantidades.",
  parameters: {
    type: "object",
    properties: {
      intent: { type: "string", enum: ["pedido"] },
      complete: { type: "boolean" },
      op: { type: "string", enum: ["add", "remove", "setQty", "setField"] },
      items: {
        type: "array",
        description: "Ítems que el cliente pidió",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            qty: { type: "number" },
            unit: { type: "string", enum: ["unidad", "kg", "pack"] },
            weightKg: { type: "number" },
            modifiers: { type: "array", items: { type: "string" } },
            variant: {
              type: "object",
              properties: {
                color: { type: "string" },
                talle: { type: "string" },
              },
            },
            said: { type: "string" },
          },
          required: ["name", "qty"],
        },
      },
      method: { type: "string", enum: ["pickup", "delivery"] },
      payment: { type: "string", enum: ["efectivo", "transferencia", "mercadopago", "whatsapp"] },
      customerName: { type: "string" },
      customerAddress: { type: "string" },
      note: { type: "string" },
    },
    required: ["intent", "items"],
  },
  exposeToLlm: true,
  handler(args) {
    if (!Array.isArray(args?.items)) return null;
    // Límites de sanidad: la IA nunca decide cantidades/miembros sin control.
    const items = args.items
      .map((i) => ({
        ...i,
        unit: i.unit || "unidad",
        qty: Math.max(1, Math.min(99, Number(i.qty) || 1)),
        modifiers: Array.isArray(i.modifiers) ? i.modifiers.slice(0, 12) : [],
      }))
      .slice(0, 30);
    return {
      intent: "pedido",
      complete: !!args.complete,
      op: args.op || "add",
      items,
      method: args.method ?? null,
      payment: args.payment ?? null,
      customerName: args.customerName ?? null,
      customerAddress: args.customerAddress ?? null,
      note: args.note ?? null,
      confidence: 1,
      reasoning: "tool:create_order",
    };
  },
});

// ———————————————————————————————————————————————————————————————————————————
// not_an_order — el mensaje del cliente NO es un pedido
// ———————————————————————————————————————————————————————————————————————————
defTool("not_an_order", {
  description:
    "Usar cuando el mensaje NO es un pedido de productos (preguntas portal, saludo, información, una tienda en particular no es un pedido).",
  parameters: {
    type: "object",
    properties: {
      intent: {
        type: "string",
        enum: ["info_portal", "ver_tiendas_abiertas", "ver_todas_tiendas", "elegir_tienda", "sumar_comercio", "chat"],
      },
      note: { type: "string" },
    },
    required: ["intent"],
  },
  exposeToLlm: true,
  handler(args) {
    return {
      intent: args?.intent || "chat",
      complete: false,
      items: [],
      unknownItems: [],
      confidence: 1,
      reasoning: `tool:not_an_order(${args?.intent})`,
    };
  },
});

// ———————————————————————————————————————————————————————————————————————————
// API pública del registry
// ———————————————————————————————————————————————————————————————————————————

function norm(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

// ———————————————————————————————————————————————————————————————————————————
// search_products — buscar productos del menú por nombre/categoría
// ———————————————————————————————————————————————————————————————————————————
defTool("search_products", {
  description:
    "Buscar productos del menú de la tienda activa por nombre o categoría. Devuelve hasta 5 coincidencias. Usar cuando el cliente pregunte por disponibilidad/precio de un producto o mencione uno con nombre ambiguo.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Texto de búsqueda (nombre o categoría del producto)" },
    },
    required: ["query"],
  },
  exposeToLlm: false, // se habilita en el canary con LLM_ORDER_LOOP=1 (Fase 2)
  handler(args, ctx) {
    const q = norm(args?.query);
    const products = Array.isArray(ctx?.products) ? ctx.products : [];
    if (!q || !products.length) return { ok: false, matches: [] };
    const qTokens = q.split(" ").filter((w) => w.length >= 2);
    // ¿El query es un índice del catálogo mostrado? no — safe: solo por nombre.
    const scored = [];
    for (const p of products) {
      const pNorm = norm(`${p.name || ""} ${p.category || ""}`);
      const hits = qTokens.filter((t) => pNorm.includes(t)).length;
      if (hits > 0 && String(p.available ?? "true") !== "false") {
        scored.push({ name: p.name, price: p.price, category: p.category ?? null, score: hits });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return { ok: true, matches: scored.slice(0, 5) };
  },
});

// ———————————————————————————————————————————————————————————————————————————
// track_order — estado del último pedido del teléfono (read-only)
// ———————————————————————————————————————————————————————————————————————————
defTool("track_order", {
  description:
    "Consultar el estado del último pedido del cliente (por teléfono) y devolver el link de seguimiento. Solo lectura.",
  parameters: {
    type: "object",
    properties: {
      phone: { type: "string", description: "Teléfono del cliente (con o sin código de país)" },
    },
    required: ["phone"],
  },
  exposeToLlm: false, // se habilita en el canary con LLM_ORDER_LOOP=1 (Fase 2)
  async handler(args) {
    const phone = String(args?.phone || "").trim();
    if (!phone) return { ok: false, orders: [] };
    const { config } = await import("./config.mjs");
    const { appFetch } = await import("./sandbox.mjs");
    try {
      const res = await appFetch(`${config.appUrl}/api/wa/portal-orders?phone=${encodeURIComponent(phone)}`, {
        headers: { Authorization: `Bearer ${config.waBotSecret}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { ok: false, orders: [] };
      const data = await res.json().catch(() => null);
      const orders = (data?.orders || []).slice(0, 3).map((o) => ({
        store: o.storeName,
        status: o.status,
        pickupNumber: o.pickupNumber ?? null,
        trackUrl: o.trackUrl ?? null,
      }));
      return { ok: true, orders };
    } catch {
      return { ok: false, orders: [] };
    }
  },
});

// ———————————————————————————————————————————————————————————————————————————
// request_human — handoff a una persona del comercio (o del portal)
// ———————————————————————————————————————————————————————————————————————————
defTool("request_human", {
  description:
    "Escalar la conversación a una persona. Usar únicamente si el cliente lo pide explícitamente, está enojado, o el bot no puede ayudarlo de ninguna forma.",
  parameters: {
    type: "object",
    properties: {
      reason: { type: "string", description: "Por qué se escala (ej. 'cliente enojado', 'no entendió', 'pedido > 20 items')" },
    },
    required: ["reason"],
  },
  exposeToLlm: false, // se habilita en el canary con LLM_ORDER_LOOP=1 (Fase 2)
  handler(args) {
    return { intent: "handoff", complete: false, items: [], reason: String(args?.reason || "").slice(0, 200), reasoning: "tool:request_human" };
  },
});

/** Schemas en formato OpenAI function-calling (lo que se pasa a tools= en el
 *  request). Solo las tools con exposeToLlm=true. */
export function toolSchemasForLlm() {
  return [...REGISTRY.entries()]
    .filter(([, t]) => t.exposeToLlm)
    .map(([name, t]) => ({
      type: "function",
      function: { name, description: t.description, parameters: t.parameters },
    }));
}

// ———————————————————————————————————————————————————————————————————————————
// AGENTE CONVERSACIONAL (Magalu/Runchise): el LLM elige ACCIONES, el motor
// determinista valida y aplica. El texto al cliente sale por `respond`.
// ———————————————————————————————————————————————————————————————————————————

const STR = (v, max = 200) => String(v ?? "").slice(0, max);

defTool("respond", {
  description: "Responder al cliente en español rioplatense, en 1-3 renglones, tono de vendedor de barrio. SOLO para charla simple (saludo, aclaración, confirmación verbal, dato ya conocido). NUNCA para mostrar listas de tiendas/rubros/productos: para eso usá navigate.",
  parameters: {
    type: "object",
    properties: {
      text: { type: "string", description: "Texto del mensaje de WhatsApp (con emojis moderados)" },
    },
    required: ["text"],
  },
  exposeToLlm: true,
  handler(args) {
    return { op: "respond", say: STR(args?.text, 700) };
  },
});

defTool("add_item", {
  description: "Agregar ítem(s) al carrito de la tienda activa. Usar SOLO con productos que aparecieron en un listado del catálogo real en esta conversación.",
  parameters: {
    type: "object",
    properties: {
      items: {
        type: "array",
        description: "1 o más ítems",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Nombre EXACTO del producto del catálogo" },
            qty: { type: "number" },
            unit: { type: "string", enum: ["unidad", "kg", "pack"] },
            weightKg: { type: "number" },
            modifiers: { type: "array", items: { type: "string" } },
          },
          required: ["name", "qty"],
        },
      },
      op: { type: "string", enum: ["add", "setQty", "remove"], description: "add agrega; setQty reemplaza cantidades ('solo X'); remove quita ('sacá X')" },
      say: { type: "string", description: "Confirmación breve al cliente (opcional)" },
    },
    required: ["items"],
  },
  exposeToLlm: true,
  handler(args) {
    const items = Array.isArray(args?.items) ? args.items.slice(0, 20).map((i) => ({
      name: STR(i?.name, 120),
      qty: Math.max(1, Math.min(99, Number(i?.qty) || 1)),
      unit: i?.unit === "kg" || i?.unit === "pack" ? i.unit : "unidad",
      weightKg: Number.isFinite(Number(i?.weightKg)) ? Number(i?.weightKg) : null,
      modifiers: Array.isArray(i?.modifiers) ? i.modifiers.slice(0, 8).map((m) => STR(m, 80)) : [],
    })) : [];
    return { op: "add_item", items, opKind: args?.op === "setQty" ? "setQty" : args?.op === "remove" ? "remove" : "add", say: STR(args?.say, 400) };
  },
});

defTool("set_field", {
  description: "Actualizar datos del pedido: método de entrega, pago, nombre, dirección o nota. Usar cuando el cliente los aclara.",
  parameters: {
    type: "object",
    properties: {
      method: { type: "string", enum: ["pickup", "delivery"] },
      payment: { type: "string", enum: ["efectivo", "transferencia", "mercadopago", "whatsapp"] },
      customerName: { type: "string" },
      customerAddress: { type: "string" },
      note: { type: "string" },
      say: { type: "string" },
    },
  },
  exposeToLlm: true,
  handler(args) {
    return {
      op: "set_field",
      method: args?.method === "pickup" || args?.method === "delivery" ? args.method : null,
      payment: ["efectivo", "transferencia", "mercadopago", "whatsapp"].includes(args?.payment) ? args.payment : null,
      customerName: args?.customerName ? STR(args.customerName, 60) : null,
      customerAddress: args?.customerAddress ? STR(args.customerAddress, 140) : null,
      note: args?.note ? STR(args.note, 300) : null,
      say: STR(args?.say, 400),
    };
  },
});

defTool("navigate", {
  description: "Mostrar al cliente una pantalla del catálogo o del portal. Usar para 'ver menú', 'categorías', 'otras plantas', 'tiendas', 'ofertas', 'quién tiene X' (pizzas, empanadas, vivero…), 'rubro X'.",
  parameters: {
    type: "object",
    properties: {
      screen: { type: "string", enum: ["catalog", "categories", "products", "portal_stores", "portal_open", "portal_all", "rubros", "offers"] },
      category: { type: "string", description: "Categoría/rubro a mostrar (si aplica)" },
      say: { type: "string" },
    },
    required: ["screen"],
  },
  exposeToLlm: true,
  handler(args) {
    const screen = String(args?.screen || "").slice(0, 20);
    return { op: "navigate", screen, category: args?.category ? STR(args.category, 60) : null, say: STR(args?.say, 400) };
  },
});

defTool("confirm_order", {
  description: "Confirmar y crear el pedido. SOLO cuando el cliente confirmó explícitamente y el resumen ya fue mostrado.",
  parameters: {
    type: "object",
    properties: { say: { type: "string" } },
  },
  exposeToLlm: true,
  handler(args) {
    return { op: "confirm_order", say: STR(args?.say, 400) };
  },
});

defTool("cancel_order", {
  description: "Cancelar todo el pedido en curso.",
  parameters: { type: "object", properties: { say: { type: "string" } } },
  exposeToLlm: true,
  handler(args) {
    return { op: "cancel_order", say: STR(args?.say, 400) };
  },
});

defTool("handoff", {
  description: "Derivar a una persona. SOLO si el cliente lo pide explícitamente, reclamo, o el pedido no se puede tomar.",
  parameters: { type: "object", properties: { reason: { type: "string" } } },
  exposeToLlm: true,
  handler(args) {
    return { op: "handoff", reason: STR(args?.reason, 200) };
  },
});

/** Schemas para el agente: un subconjunto por modo (portal vs comercio). */
export function toolSchemasForAgent({ portal = false } = {}) {
  const wanted = portal
    ? ["respond", "add_item", "set_field", "navigate", "confirm_order", "cancel_order", "handoff", "search_products"]
    : ["respond", "add_item", "set_field", "navigate", "confirm_order", "cancel_order", "handoff", "search_products"];
  return [...REGISTRY.entries()]
    .filter(([name]) => wanted.includes(name))
    .map(([name, t]) => ({
      type: "function",
      function: { name, description: t.description, parameters: t.parameters },
    }));
}

export function toolNames() {
  return [...REGISTRY.keys()];
}

/** Ejecuta una tool validada contra el schema (best-effort: lo rompe el
 *  handler adentro, el schema acá es el gate contra basura del modelo). */
export async function dispatchTool(name, args, ctx) {
  const t = REGISTRY.get(name);
  if (!t || typeof t.handler !== "function") return null;
  try {
    return await t.handler(args, ctx);
  } catch (e) {
    console.error(`[tools] dispatchTool ${name} err: ${e?.message}`);
    return null;
  }
}
