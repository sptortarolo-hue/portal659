// @ts-nocheck
// Agente conversacional (LLM → tools): verifica que un turno realista
// termine en pedido creado, SIN LLM real (stub de fetch con tool_calls).
process.env.BOT_TAKE_ORDERS = "1";
process.env.BOT_AGENT_MODE = "1";
process.env.LLM_API_KEY = "test";
process.env.WA_MEMORY = "off";
process.env.WA_QUOTE_MODE = "off";

const { handleInbound } = await import("./src/bot.mjs");
const { clearState, getState } = await import("./src/state.mjs");

const PRODUCTS = [
  { id: "mila", name: "Milanesa Monstruo", price: 37000, category: "Platos", modifiers: [], variants: [] },
  { id: "coca", name: "Coca-Cola 500ml", price: 1000, category: "Bebidas", modifiers: [], variants: [] },
];
const VENDOR = {
  id: "store-agent", store_name: "Leo y Mari", slug: "leo-y-mari", vertical: "gastronomia",
  enabled: true, delivery_options: "ambos", store_open: true,
  transfer_alias: "alias", transfer_cbu: "cbu",
};
const WA = "5491100000031";

function toolResponse(calls) {
  return {
    ok: true,
    json: async () => ({
      choices: [{ message: { tool_calls: calls.map((c, i) => ({ function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    }),
  };
}

let lastOrder = null;
let orderCalls = 0;
let scenario = "";
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("/chat/completions")) {
    const body = JSON.parse(opts?.body || "{}");
    const user = (body.messages || []).filter((m) => m.role === "user").at(-1)?.content || "";
    if (user.includes("hola")) return toolResponse([{ name: "respond", args: { text: "¡Hola! ¿Qué te preparo? 🥟" } }]);
    if (user.includes("milanesas")) return toolResponse([{ name: "add_item", args: { items: [{ name: "Milanesa Monstruo", qty: 2 }], say: "Agregué 2 Milanesa Monstruo." } }]);
    if (user.includes("retiro")) return toolResponse([{ name: "set_field", args: { method: "pickup" } }]);
    if (user.includes("Juan")) return toolResponse([{ name: "set_field", args: { customerName: "Juan" } }]);
    if (user.includes("efectivo")) return toolResponse([{ name: "set_field", args: { payment: "efectivo", say: "¿Te lo llevo o lo retirás?" } }]);
    if (user.includes("sí")) return toolResponse([{ name: "confirm_order", args: {} }]);
    return toolResponse([{ name: "respond", args: { text: "¿Algo más?" } }]);
  }
  if (u.includes("/api/wa/menu")) return { ok: true, json: async () => ({ vendor: VENDOR, products: PRODUCTS }) };
  if (u.includes("/api/wa/portal-menu")) return { ok: true, json: async () => ({ vendors: [{ ...VENDOR, products: PRODUCTS }] }) };
  if (u.includes("/api/wa/order")) {
    orderCalls++;
    lastOrder = JSON.parse(opts?.body || "{}");
    return { ok: true, json: async () => ({ ok: true, orderId: "ord-agent", total: 75000, trackToken: "tok-agent" }) };
  }
  if (u.includes("/api/wa/customer")) return { ok: true, json: async () => ({ found: false }) };
  return { ok: true, json: async () => ({ ok: true }) };
};

let fails = 0;
const ok = (label, cond) => {
  console.log(`${cond ? ">>> OK" : "!!! FALLA"}: ${label}`);
  if (!cond) fails++;
};
const send = async (body) => (await handleInbound({ vendor: VENDOR, waId: WA, body })).replies.join("\n");

await clearState(VENDOR.id, WA);
const log = [];
for (const body of ["hola", "quiero 2 milanesas monstruo", "retiro", "Juan", "efectivo", "sí"]) {
  const r = await send(body);
  log.push(`CLIENTE: ${body}\nBOT: ${r}`);
  if (body === "efectivo") scenario = await getState(VENDOR.id, WA);
}
console.log("\n----- conversación -----\n" + log.join("\n\n") + "\n");

ok("agente responde con texto natural", /¡Hola!/.test(log[0]));
ok("agrega ítem con nombre del catálogo", (scenario?.items || []).some((i) => i.offerId === "mila" && Number(i.qty) === 2));
ok("setea método/nombre/pago", scenario?.method === "pickup" && scenario?.customerName === "Juan" && scenario?.payment === "efectivo");
ok("crea el pedido real", orderCalls === 1 && lastOrder?.items?.[0]?.offerId === "mila");
ok("no inventa productos", !log.join(" ").includes("No encontré"));

// Agregado parcial: un ítem matchea, otro no → agregar el válido y pedir solo el faltante.
{
  orderCalls = 0;
  const wa2 = "5491100000032";
  await clearState(VENDOR.id, wa2);
  const r2 = (await handleInbound({ vendor: VENDOR, waId: wa2, body: "hola" })).replies.join("\n");
  ok("2: saludo del agente", /¡Hola!/.test(r2));
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("/chat/completions")) {
      return toolResponse([{ name: "add_item", args: { items: [{ name: "Coca-Cola 500ml", qty: 1 }, { name: "nafta", qty: 1 }] } }]);
    }
    if (u.includes("/api/wa/menu")) return { ok: true, json: async () => ({ vendor: VENDOR, products: PRODUCTS }) };
    if (u.includes("/api/wa/order")) { orderCalls++; lastOrder = JSON.parse(opts?.body || "{}"); return { ok: true, json: async () => ({ ok: true, orderId: "x", total: 1000 }) }; }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const r3 = (await handleInbound({ vendor: VENDOR, waId: wa2, body: "agregá una coca y una nafta" })).replies.join("\n");
  const st2 = await getState(VENDOR.id, wa2);
  ok("2: agrega lo válido y pregunta lo faltante", st2.items?.some((i) => i.offerId === "coca") && /nafta/.test(r3));
}

console.log(`\n=== AGENT: ${fails === 0 ? "TODO OK" : `${fails} FALLAS`} ===`);
process.exit(fails ? 1 : 0);
