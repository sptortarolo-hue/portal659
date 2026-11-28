// @ts-nocheck
// Regresión del transcript real del playground: "retirar" después de un miss
// contaba como segundo strike → handoff → pausa de 30 min → el bot callaba
// ante Juan/efectivo/sí. Acá debe seguir vivo y en el flujo.
process.env.BOT_TAKE_ORDERS = "1";
process.env.DATABASE_URL = "";

const { handleInbound } = await import("./src/bot.mjs");
const { clearState, getState } = await import("./src/state.mjs");

const AZAHAR = {
  id: "azahar", store_name: "Azahar Café ConSentido", slug: "azahar", vertical: "gastronomia",
  store_open: false, next_open_text: "hoy 16:30", delivery_options: "ambos",
  transfer_alias: "alias", transfer_cbu: "cbu",
  products: [
    { id: "emp", name: "Empanada Arg", price: 2500, category: "Comidas / Panaderia", modifiers: [], variants: [] },
    { id: "cafe", name: "Café con leche", price: 2500, category: "Bebidas / Cafes", modifiers: [], variants: [] },
  ],
};
const MENU = { vendors: [AZAHAR] };

globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("/api/wa/portal-menu")) return { ok: true, json: async () => MENU };
  if (u.includes("/api/wa/menu")) return { ok: true, json: async () => ({ vendor: AZAHAR, products: AZAHAR.products }) };
  return { ok: true, json: async () => ({}) };
};

const PORTAL = { id: "portal-vendor", store_name: "Portal 659", slug: "portal659-bot", enabled: true, is_portal: true };
const WA = "5491100004444";
const steps = ["hola", "comercios", "1", "quiero 2 boca juniors", "retirar", "Juan", "efectivo", "sí"];
const log = [];

let fails = 0;
const ok = (label, cond) => {
  console.log(`${cond ? ">>> OK" : "!!! FALLA"}: ${label}`);
  if (!cond) fails++;
};

await clearState(PORTAL.id, WA);
for (const body of steps) {
  const r = await handleInbound({ vendor: PORTAL, waId: WA, body });
  log.push({ user: body, bot: (r.replies || []).join("\n") });
}
console.log("----- conversación -----\n" + log.map((x) => `CLIENTE: ${x.user}\nBOT: ${x.bot || "(sin respuesta)"}`).join("\n\n") + "\n");

const st = await getState(PORTAL.id, WA);
const afterRetire = log.filter((x) => ["retirar", "Juan", "efectivo", "sí"].includes(x.user));

ok("'retirar' registra método pickup", st.method === "pickup");
ok("'retirar' NO deriva a persona", !log.some((x) => /Enseguida te atiende una persona/.test(x.bot)));
ok("'retirar' NO silencia al bot", /Anotado: retiro en el local/i.test(log.find((x) => x.user === "retirar").bot));
ok("Juan / efectivo / sí reciben respuesta", afterRetire.every((x) => x.bot.trim().length > 0));
ok("no queda en pausa", !st.pausedUntil || st.pausedUntil < Date.now());
ok("handoffCount se reseteó", (st.handoffCount || 0) < 2);

console.log(`\n=== PORTAL TRANSCRIPT: ${fails === 0 ? "TODO OK" : `${fails} FALLAS`} ===`);
process.exit(fails ? 1 : 0);
