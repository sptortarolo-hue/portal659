// @ts-nocheck
// Regresión del transcript real: rubro por texto, secciones, desambiguación,
// modificador requerido, "agregar otras plantas" sin perder el carrito y
// pregunta única de "¿sumo algo más?" al confirmar. Sin LLM.
process.env.BOT_TAKE_ORDERS = "1";
process.env.WA_MEMORY = "off";
process.env.WA_QUOTE_MODE = "off";

const { handleInbound } = await import("./src/bot.mjs");
const { getState, clearState } = await import("./src/state.mjs");

const STORE = {
  id: "vivero-1", store_name: "Vivero Mburucuyá", slug: "vivero-mburucuya",
  vertical: "comercio", rubro: "vivero", rubro_label: "Vivero",
  enabled: true, store_open: true, delivery_options: "ambos",
  transfer_alias: "alias.vivero", transfer_cbu: null,
  payment_methods: "Efectivo, Transferencia",
};
const PRODUCTS = [
  { id: "aran", name: "Arandano", price: 40000, category: "Frutales", modifiers: [] },
  { id: "cir", name: "Ciruelo", price: 18000, category: "Frutales", modifiers: [] },
  { id: "lim4", name: "Limonero 4 Estaciones", price: 30000, category: "Frutales", modifiers: [
    { group_name: "Citricos", required: true, max_selections: 1, options: [{ label: "Maceta 3 litros" }, { label: "Maceta 7 a 10 litros" }] },
  ] },
  { id: "limp", name: "Limón Paraguayo", price: 40000, category: "Frutales", modifiers: [] },
  { id: "limv", name: "Limón Variegado", price: 40000, category: "Frutales", modifiers: [] },
  { id: "pom", name: "Pomelo Rosado", price: 30000, category: "Frutales", modifiers: [] },
  { id: "cer", name: "Cerezas 🍒", price: 6000, category: "Frutales", modifiers: [] },
  { id: "cone", name: "Conejito Doble", price: 1500, category: "Plantines de Flor", modifiers: [] },
  { id: "cos", name: "Cosmos", price: 1500, category: "Plantines de Flor", modifiers: [] },
  { id: "gaz", name: "Gazania", price: 2500, category: "Plantines de Flor", modifiers: [] },
  { id: "gir", name: "Girasol", price: 3200, category: "Plantines de Flor", modifiers: [] },
  { id: "kal", name: "Kalanchoe blossfeldiana", price: 2000, category: "Plantines de Flor", modifiers: [] },
  { id: "ver", name: "Verbenas", price: 2000, category: "Plantines de Flor", modifiers: [] },
  { id: "int", name: "Interior", price: 9000, category: "Interior", modifiers: [] },
];

let orderCalls = 0;
let lastOrder = null;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("/api/wa/portal-menu")) return { ok: true, json: async () => ({ vendors: [{ ...STORE, products: PRODUCTS }] }) };
  if (u.includes("/api/wa/menu")) return { ok: true, json: async () => ({ vendor: STORE, products: PRODUCTS }) };
  if (u.includes("/api/wa/order")) {
    orderCalls++;
    lastOrder = JSON.parse(opts?.body || "{}");
    return { ok: true, json: async () => ({ ok: true, orderId: "ord-nav", total: 91000, trackToken: "tok-nav" }) };
  }
  if (u.includes("/api/wa/customer") || u.includes("/api/wa/portal-orders")) return { ok: true, json: async () => ({ found: false, orders: [] }) };
  if (u.includes("/api/wa/quote")) return { ok: true, json: async () => ({ ok: true, total: 91000 }) };
  return { ok: true, json: async () => ({ ok: true }) };
};

const PORTAL = { ...STORE, id: "portal-nav", slug: "portal659-bot" };
const WA = "5491100000099";
let fails = 0;
const ok = (label, cond) => {
  console.log(`${cond ? ">>> OK" : "!!! FALLA"}: ${label}`);
  if (!cond) fails++;
};
const send = async (body) => (await handleInbound({ vendor: PORTAL, waId: WA, body })).replies.join("\n");

await clearState(PORTAL.id, WA);
let r = await send("hola");
ok("menú principal ofrece buscar por rubro", /Buscar por rubro/i.test(r));
r = await send("1");
ok("opción 1 muestra rubros reales", /Vivero \(1/.test(r) && /¿Qué te hace falta hoy\?/.test(r));
r = await send("vivero");
ok("texto libre 'vivero' encuentra la tienda", /Vivero Mburucuyá/.test(r) && orderCalls === 0);
r = await send("1");
ok("abre el catálogo de la tienda", /¿Qué se te antoja en \*Vivero Mburucuyá\*/.test(r));
r = await send("1");
ok("sección Frutales", /Ciruelo/.test(r) && /Limonero 4 Estaciones/.test(r));

r = await send("2 ciruelos y 1 limón");
ok("multi-ítem + desambiguación de limón", /cuántas querés y de cuál/.test(r) && /Ciruelo ×2/.test(r));
r = await send("1");
ok("eligió Limonero y pidió el modificador", /Citricos/i.test(r));
r = await send("De 3 litros");
let st = await getState(PORTAL.id, WA);
ok("modificador requerido guardado", st.items.some((i) => i.offerId === "lim4" && (i.modifiers || []).some((m) => /Maceta 3 litros/i.test(m.label || m))));

r = await send("Quiero agregar otras plantas");
st = await getState(PORTAL.id, WA);
ok("'agregar otras plantas' reabre las secciones", /¿Qué se te antoja en \*Vivero Mburucuyá\*/.test(r));
ok("carrito intacto y sin handoff", st.items.length === 2 && (st.handoffCount || 0) < 2 && !/No entendí/i.test(r));

r = await send("2");
ok("volvió a Plantines de Flor", /Conejito Doble/.test(r));
r = await send("1"); // abre la ficha de Conejito Doble
ok("ficha del producto desde la navegación", /Agregar al carrito/i.test(r));
await send("1"); // agrega 1
st = await getState(PORTAL.id, WA);
ok("sumó otro producto de otra sección", st.items.length === 3);

await send("retiro");
await send("Santiago");
r = await send("efectivo");
ok("resumen pregunta si agrega algo más de la tienda", /¿Sumo algo más de \*Vivero Mburucuyá\*/.test(r));
await send("sí");
ok("pedido creado en la tienda elegida", orderCalls === 1 && lastOrder?.vendorId === STORE.id);

// 7) Preguntas fuera de catálogo / typos / precio / despedida (otra sesión).
{
  const wa2 = "5491100000098";
  await clearState(PORTAL.id, wa2);
  const send2 = async (body) => (await handleInbound({ vendor: PORTAL, waId: wa2, body })).replies.join("\n");
  r = await send2("ola");
  ok("typo 'ola' saluda y muestra menú", /Hola/.test(r) && /Buscar por rubro/.test(r) && !/No encontré/.test(r));
  r = await send2("ke tieen");
  ok("'ke tieen' muestra tiendas/rubros", /Vivero Mburucuyá|Tiendas de tu zona|rubro/i.test(r) && !/No encontré/.test(r));
  r = await send2("hacen envíos a la luna?");
  ok("envío a la luna: respuesta honesta", /Jaja|dentro de la zona/i.test(r) && !/Café en Grano|Media luna/.test(r));
  r = await send2("puedo pagar en cripto?");
  ok("cripto: dice que no", /No encontré pagos en cripto/i.test(r));
  r = await send2("venden nafta?");
  ok("nafta: dice que no", /No encontré nafta/i.test(r) && !/chipas|Americano/.test(r));
  r = await send2("cuantos vale la cereza");
  ok("pregunta de precio responde precio", /Cerezas/.test(r) && /\$6\.000/.test(r));
  r = await send2("gracias");
  ok("gracias: cierre amable", /De nada/i.test(r) && !/No te entendí/.test(r));
}

// 8) Pregunta pendiente tiene prioridad sobre la navegación por números:
//    el "1" resuelve el ítem ambiguo, NO abre la primera sección.
{
  orderCalls = 0;
  const wa3 = "5491100000097";
  await clearState(PORTAL.id, wa3);
  const send3 = async (body) => (await handleInbound({ vendor: PORTAL, waId: wa3, body })).replies.join("\n");
  await send3("hola");
  await send3("2");
  await send3("1"); // Vivero
  let r = await send3("quiero limon");
  ok("8: desambiguación abierta", /de cu[aá]l/i.test(r));
  r = await send3("1");
  const st8 = await getState(PORTAL.id, wa3);
  ok("8: el número resuelve el ítem, no la sección", st8.items?.length > 0 && !/elegí:/i.test(r));
}

console.log(`\n=== PORTAL NAVIGATION: ${fails === 0 ? "TODO OK" : `${fails} FALLAS`} ===`);
process.exit(fails ? 1 : 0);
