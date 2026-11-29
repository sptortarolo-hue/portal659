// @ts-nocheck
// Tests del carrito canónico: una sola representación de línea, sin redondeos
// de peso y sin fusionar líneas que tienen modificadores distintos.
const { normalizeItem, applyItem, applyItems, itemKey, replaceItems } = await import("./src/order-cart.mjs");

let fails = 0;
const ok = (label, cond) => {
  console.log(`${cond ? ">>> OK" : "!!! FALLA"}: ${label}`);
  if (!cond) fails++;
};

const emp = { offerId: "emp", name: "Empanada", qty: 2, price: 1000, modifiers: [] };
const coca = { offerId: "coca", name: "Coca", qty: 1, price: 500, modifiers: [] };

ok("kg: medio kilo no se redondea a 1", normalizeItem({ offerId: "mil", qty: 0.5, unit: "kg", weightKg: 0.5 }).qty === 0.5);
ok("kg: qty = weightKg", normalizeItem({ offerId: "mil", qty: 0.5, unit: "kg" }).weightKg === 0.5);
ok("unidad: decimal se baja a entero", normalizeItem({ offerId: "emp", qty: 2.9 }).qty === 2);
ok("peso inválido se descarta", normalizeItem({ offerId: "mil", qty: 0, unit: "kg" }) === null);
ok("modificadores distintos = líneas distintas", itemKey({ ...emp, modifiers: [{ label: "sin cebolla" }] }) !== itemKey({ ...emp, modifiers: [{ label: "doble queso" }] }));

let cart = applyItems([], [emp, coca]);
ok("agregar respeta líneas existentes", cart.length === 2);
cart = applyItem(cart, coca, "add");
ok("add suma cantidad", cart.find((i) => i.offerId === "coca").qty === 2);
cart = applyItem(cart, { offerId: "coca", name: "Coca", qty: 4 }, "setQty");
ok("setQty reemplaza cantidad", cart.find((i) => i.offerId === "coca").qty === 4);
cart = applyItem(cart, coca, "remove");
ok("remove elimina la línea", !cart.some((i) => i.offerId === "coca"));
ok("no muta el array de entrada", [emp, coca].length === 2 && coca.qty === 1);
ok("replaceItems dedupe", replaceItems([emp, emp]).length === 1 && replaceItems([emp, emp])[0].qty === 4);

console.log(`\n=== ORDER CART: ${fails === 0 ? "TODO OK" : `${fails} FALLAS`} ===`);
process.exit(fails ? 1 : 0);
