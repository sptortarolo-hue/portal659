// @ts-nocheck
// Aceptación del núcleo reestructurado: 5 conversaciones reales, sin LLM, con
// /api/wa/order y /api/wa/menu simulados. Si esto falla, el bot no toma pedidos.
process.env.BOT_TAKE_ORDERS = "1";
process.env.WA_MEMORY = "off";
process.env.WA_QUOTE_MODE = "off";
process.env.DATABASE_URL = "";

const { handleInbound } = await import("./src/bot.mjs");
const { clearState } = await import("./src/state.mjs");

const PRODUCTS = [
  { id: "emp", name: "Empanada de carne", price: 1200, category: "Empanadas", variants: [] },
  { id: "coca", name: "Coca-Cola 500ml", price: 1000, category: "Bebidas", variants: [] },
  { id: "mil", name: "Milanesa", price: 5000, category: "Platos", unit: "kg", variants: [] },
  { id: "rem", name: "Remera", price: 8000, category: "Moda", variants: [
    { id: "v-m", color: "Negro", talle: "M" },
  ] },
];

const VENDOR = {
  id: "store-v2", store_name: "Tienda V2", slug: "tienda-v2", vertical: "gastronomia",
  enabled: true, delivery_options: "ambos", store_open: true,
  transfer_alias: "alias.v2", transfer_cbu: "0000000000000000000000",
  delivery_fee: 500, free_delivery_min: 5000, cash_discount_pct: 10,
};

let lastOrder = null;
let orderCalls = 0;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("/api/wa/menu")) return { ok: true, json: async () => ({ vendor: VENDOR, products: PRODUCTS }) };
  if (u.includes("/api/wa/portal-menu")) return { ok: true, json: async () => ({ vendors: [{ ...VENDOR, products: PRODUCTS }] }) };
  if (u.includes("/api/wa/order")) {
    orderCalls++;
    lastOrder = JSON.parse(opts?.body || "{}");
    return { ok: true, json: async () => ({ ok: true, orderId: "ord-v2", total: 9000, trackToken: "tok-v2" }) };
  }
  if (u.includes("/api/wa/customer") || u.includes("/api/wa/portal-orders")) return { ok: true, json: async () => ({ found: false, orders: [] }) };
  if (u.includes("/api/wa/quote")) return { ok: true, json: async () => ({ ok: true, total: 9000 }) };
  return { ok: true, json: async () => ({ ok: true }) };
};

let fails = 0;
const ok = (label, cond) => {
  console.log(`${cond ? ">>> OK" : "!!! FALLA"}: ${label}`);
  if (!cond) fails++;
};
const send = (waId, body) => handleInbound({ vendor: VENDOR, waId, body });
const text = (r) => (r.replies || []).join("\n");

// 1) Prosa + retiro + nombre + efectivo + confirmación.
{
  const wa = "5491100000001";
  await clearState(VENDOR.id, wa);
  for (const body of ["hola", "quiero 2 empanadas de carne y una coca", "retiro", "Juan"]) await send(wa, body);
  const resumen = await send(wa, "efectivo");
  ok("1: resumen con total antes de confirmar", /todo bien/i.test(text(resumen)) && /Total: \$/.test(text(resumen)));
  await send(wa, "sí");
  ok("1: pedido creado", orderCalls === 1);
  ok("1: ítems con offerId y cantidades", lastOrder?.items?.find((i) => i.offerId === "emp")?.qty === 2 && lastOrder?.items?.find((i) => i.offerId === "coca")?.qty === 1);
  ok("1: pickup + nombre + efectivo", lastOrder?.method === "pickup" && lastOrder?.customerName === "Juan" && lastOrder?.paymentMethod === "efectivo");
}

// 2) Mensaje combinado con dirección, nombre y pago en la primera respuesta.
{
  orderCalls = 0;
  const wa = "5491100000002";
  await clearState(VENDOR.id, wa);
  await send(wa, "hola");
  let r = await send(wa, "quiero 2 empanadas de carne y una coca, envío a calle 5 123, Ana, transferencia");
  ok("2: captura dirección/nombre/pago sin preguntarlos", !/dirección/i.test(text(r)) && !/nombre de quién/i.test(text(r)) && !/Pagás/i.test(text(r)));
  r = await send(wa, "sí");
  ok("2: pedido creado", orderCalls === 1);
  ok("2: delivery con dirección", lastOrder?.method === "delivery" && /calle 5 123/i.test(String(lastOrder?.customerAddress)));
  ok("2: nombre y pago", lastOrder?.customerName === "Ana" && lastOrder?.paymentMethod === "transferencia");
}

// 3) Correcciones: agregar, quitar y re-declarar sin duplicar.
{
  orderCalls = 0;
  const wa = "5491100000003";
  await clearState(VENDOR.id, wa);
  await send(wa, "hola");
  await send(wa, "quiero 2 empanadas de carne y una coca");
  let r = await send(wa, "agregá otra coca");
  const state = (await import("./src/state.mjs")).getState;
  const st = await state(VENDOR.id, wa);
  ok("3: agregar suma (coca ×2)", st.items.find((i) => i.offerId === "coca")?.qty === 2);
  r = await send(wa, "sacá la coca");
  ok("3: quitar elimina la línea", !(await state(VENDOR.id, wa)).items.some((i) => i.offerId === "coca"));
  r = await send(wa, "solo 3 empanadas de carne");
  const st3 = await state(VENDOR.id, wa);
  ok("3: re-declarar no duplica", st3.items.length === 1 && st3.items[0].qty === 3);
}

// 4) Peso decimal NO se redondea (bug histórico de la tool create_order).
{
  const wa = "5491100000004";
  await clearState(VENDOR.id, wa);
  await send(wa, "hola");
  await send(wa, "medio kilo de milanesa");
  const st = await (await import("./src/state.mjs")).getState(VENDOR.id, wa);
  ok("4: kg decimal preservado (0,5)", st.items[0]?.unit === "kg" && Math.abs(Number(st.items[0]?.qty) - 0.5) < 0.001);
  const r = await send(wa, "retiro");
  ok("4: sigue el flujo sin ReferenceError", !/Uy, hubo un error/i.test(text(r)));
}

// 5) Portal: sin tienda elegida NO se crea pedido; al elegirla por número, sí.
{
  orderCalls = 0;
  const portal = { ...VENDOR, id: "portal-v2", slug: "portal659-bot" };
  const wa = "5491100000005";
  await clearState(portal.id, wa);
  let r = await handleInbound({ vendor: portal, waId: wa, body: "hola" });
  r = await handleInbound({ vendor: portal, waId: wa, body: "comercios" });
  ok("5: lista de tiendas con opción numerada", /Tienda V2|tiendas/i.test(text(r)));
  r = await handleInbound({ vendor: portal, waId: wa, body: "1" });
  ok("5: eligió tienda y muestra menú", /estás pidiendo de/i.test(text(r)) && orderCalls === 0);
  for (const body of ["quiero 2 empanadas de carne", "retiro", "Ana", "efectivo", "sí"]) r = await handleInbound({ vendor: portal, waId: wa, body });
  ok("5: pedido del portal creado en el comercio elegido", orderCalls === 1 && lastOrder?.vendorId === VENDOR.id);
}

// 6) Regresiones del transcript real: nombre parcial de tienda, vendor del
//    fast-path y dirección con "a nombre de" en un solo mensaje.
{
  orderCalls = 0;
  const portal = { ...VENDOR, id: "portal-v2b", slug: "portal659-bot" };
  const wa = "5491100000006";
  await clearState(portal.id, wa);
  await handleInbound({ vendor: portal, waId: wa, body: "hola" });
  await handleInbound({ vendor: portal, waId: wa, body: "2" });
  let r = await handleInbound({ vendor: portal, waId: wa, body: "Tienda" });
  ok("6: nombre parcial elige la tienda", /estás pidiendo de/i.test(text(r)) && /Tienda V2/.test(text(r)));
  await handleInbound({ vendor: portal, waId: wa, body: "quiero 2 empanadas de carne" });
  r = await handleInbound({ vendor: portal, waId: wa, body: "a domicilio" });
  ok("6: fast-path no usa el vendor del portal", !/Portal 659 central/i.test(text(r)));
  await handleInbound({ vendor: portal, waId: wa, body: "670 y 19 a nombre de Santiago" });
  const st6 = await (await import("./src/state.mjs")).getState(portal.id, wa);
  ok("6: dirección y nombre separados", st6.customerAddress === "670 y 19" && st6.customerName === "Santiago");
  r = await handleInbound({ vendor: portal, waId: wa, body: "transferencia" });
  ok("6: resumen con el nombre de la tienda elegida", /Tienda V2/.test(text(r)) && !/Portal 659 central/i.test(text(r)));
}

// 7) Guard crítico: nunca confirmar un pedido vacío (bug de "Juan" tomado
//    como producto → resumen $0 → "sí" creaba el pedido).
{
  orderCalls = 0;
  const portal = { ...VENDOR, id: "portal-v2c", slug: "portal659-bot" };
  const wa = "5491100000007";
  await clearState(portal.id, wa);
  await handleInbound({ vendor: portal, waId: wa, body: "hola" });
  await handleInbound({ vendor: portal, waId: wa, body: "2" });
  await handleInbound({ vendor: portal, waId: wa, body: "1" });
  await handleInbound({ vendor: portal, waId: wa, body: "retirar" });
  const nameReply = await handleInbound({ vendor: portal, waId: wa, body: "Juan" });
  ok("7: 'Juan' se toma como nombre, no como producto", /Anotado, Juan/.test((nameReply.replies || []).join(" ")) && !/de cuál/.test((nameReply.replies || []).join(" ")));
  const payReply = await handleInbound({ vendor: portal, waId: wa, body: "efectivo" });
  ok("7: sin resumen de $0 con carrito vacío", !/Total: \$0/.test((payReply.replies || []).join(" ")));
  const yesReply = await handleInbound({ vendor: portal, waId: wa, body: "sí" });
  ok("7: NUNCA se crea un pedido vacío", orderCalls === 0 && !/Pedido confirmado/i.test((yesReply.replies || []).join(" ")));
}

console.log(`\n=== ORDER V2: ${fails === 0 ? "TODO OK" : `${fails} FALLAS`} ===`);
process.exit(fails ? 1 : 0);
