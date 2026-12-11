#!/usr/bin/env node
/**
 * Invariantes de la exclusión permanente de productos del descuento manual
 * del Mostrador (solo mostrador; mesas no cambia):
 *  - flag por producto `products.manual_discount_excluded` + switch en el
 *    editor (OfferForm siempre visible + form de moda), tolerante a la
 *    migración sin aplicar en todas las APIs.
 *  - base elegible server-side (`pricing.manualEligibleSubtotal` post-volumen)
 *    y espejo en el mostrador; $ y % topados a la base elegible.
 *  - snapshot `orders.manual_discount_excluded` persistido solo con descuento
 *    efectivo, calculado desde la DB (nunca del cliente).
 *  - ticket (térmico + offline) SIN la palabra "manual": "Descuento" +
 *    "Sin descuento: ..." para la trazabilidad.
 *
 * Uso: node scripts/check-manual-excluded.mjs
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

const checks = [];
const ok = (name, cond, detail = "") =>
  checks.push({ name, ok: !!cond, detail });

const migration = read("supabase/self-host/migrate-product-manual-excluded.sql");
const pricing = read("src/lib/pricing.ts");
const posOrder = read("src/app/api/vendor/pos/order/route.ts");
const offersPost = read("src/app/api/vendor/offers/route.ts");
const offersPatch = read("src/app/api/vendor/offers/[id]/route.ts");
const duplicate = read("src/app/api/vendor/products/duplicate/route.ts");
const presentations = read("src/app/api/vendor/products/presentations/route.ts");
const shared = read("src/components/dashboard/shared.tsx");
const menuStudio = read("src/components/dashboard/menu-studio.tsx");
const productManager = read("src/components/dashboard/product-manager.tsx");
const mostrador = read("src/components/vendor/mostrador.tsx");
const thermal = read("src/lib/thermal-printer.ts");
const offlinePrint = read("src/lib/offline-print.ts");
const orderDetail = read("src/components/dashboard/order-detail-modal.tsx");
const snapshot = read("src/lib/offline-snapshot.ts");

// 1) Migración: flag en productos + snapshot jsonb en pedidos.
ok(
  "migración crea products.manual_discount_excluded",
  migration.includes("manual_discount_excluded boolean NOT NULL DEFAULT false"),
);
ok(
  "migración crea orders.manual_discount_excluded jsonb",
  migration.includes("manual_discount_excluded jsonb"),
);

// 2) pricing lee la columna solo si existe (tolerante) y devuelve base+snapshot.
ok(
  "pricing consulta la columna condicionalmente (hasColumn)",
  pricing.includes('"manual_discount_excluded"') &&
    /hasColumn\(tx,\s*"products",\s*"manual_discount_excluded"\)/.test(pricing),
);
ok(
  "pricing devuelve manualEligibleSubtotal y manualExcludedLines",
  pricing.includes("manualEligibleSubtotal") && pricing.includes("manualExcludedLines"),
);
ok(
  "la base elegible usa el neto post-volumen por línea",
  pricing.includes("volumeNetLine.get(i) ?? s.lineGross") &&
    pricing.includes("manualExcludedByProduct"),
);

// 3) pos/order: manual sobre la base elegible; snapshot solo si hubo descuento.
ok(
  "pos/order calcula el manual sobre pricing.manualEligibleSubtotal",
  posOrder.includes("manualAmountFor(pricing.manualEligibleSubtotal + manualTotal)"),
);
ok(
  "pos/order solo snapshotea si el descuento fue > 0",
  posOrder.includes("if (manualDiscountAmount > 0) manualExcludedSnapshot = pricing.manualExcludedLines"),
);
ok(
  "pos/order persiste el snapshot condicionalmente (hasColumn)",
  posOrder.includes('hasColumn(POOL_QUERIER, "orders", "manual_discount_excluded")') &&
    posOrder.includes('["manual_discount_excluded", JSON.stringify(manualExcludedSnapshot)]'),
);

// 4) APIs de producto tolerantes.
ok(
  "POST offers guarda el flag solo si la columna existe",
  offersPost.includes("manual_discount_excluded") &&
    offersPost.includes('column_name = \'manual_discount_excluded\''),
);
ok(
  "PATCH offers acepta el flag y lo ignora sin migración",
  offersPatch.includes('"manual_discount_excluded"') &&
    offersPatch.includes("delete safeUpdate.manual_discount_excluded"),
);
ok(
  "duplicar y presentaciones copian el flag (columna opcional)",
  duplicate.includes('{ col: "manual_discount_excluded", val: source.manual_discount_excluded === true }') &&
    presentations.includes('{ col: "manual_discount_excluded", val: source.manual_discount_excluded === true }'),
);

// 5) Editor: switch siempre visible en OfferForm + form de moda; cableado completo.
ok(
  "OfferForm muestra el switch sin depender de la promo",
  shared.includes("Recibe descuento manual en el Mostrador") &&
    shared.includes("setOffManualExcluded && ("),
);
ok(
  "MenuStudio cablea estado, borrador, payload y props",
  menuStudio.includes("offManualExcluded") &&
    menuStudio.includes("manual_discount_excluded: offManualExcluded") &&
    menuStudio.includes("setOffManualExcluded={setOffManualExcluded}"),
);
ok(
  "ProductManager cablea estado, borrador, payloads y props",
  productManager.includes("manual_discount_excluded: offManualExcluded") &&
    productManager.includes("setOffManualExcluded={setOffManualExcluded}"),
);
ok(
  "el form propio de moda también muestra el switch",
  productManager.includes("Recibe descuento manual en el Mostrador"),
);

// 6) Mostrador: flag en la línea y base elegible en el espejo en vivo.
ok(
  "las líneas llevan manualExcluded desde el producto (producto y etiqueta)",
  (mostrador.match(/manualExcluded: p\.manual_discount_excluded === true/g) || []).length >= 2,
);
ok(
  "el espejo resta la base excluida antes de aplicar la pila de descuentos",
  mostrador.includes("manualExcludedBase") &&
    mostrador.includes("const discountBase = Math.max(0,") &&
    mostrador.includes("netSubtotal - manualExcludedBase"),
);
ok(
  "el despacho offline incluye manualDiscount y excluidos",
  mostrador.includes("manualDiscount:") &&
    mostrador.includes("manualDiscountExcluded:") &&
    mostrador.includes("manualExcludedLines.length > 0 && manualDiscountAmount > 0"),
);
ok(
  "el snapshot offline conserva el flag",
  snapshot.includes("manual_discount_excluded: p.manual_discount_excluded"),
);

// 7) Ticket: sin "manual", con línea "Sin descuento:" (térmico, comanda, precuenta y offline).
ok(
  "thermal-printer ya no imprime \"Desc. manual\"",
  !thermal.includes("Desc. manual"),
);
ok(
  "thermal-printer imprime Descuento + Sin descuento en comanda y ticket",
  thermal.includes("manualExcludedNames(order)") &&
    thermal.includes("Sin descuento: ${ticketExcluded.join") &&
    thermal.includes("Sin descuento: ${receiptExcluded.join"),
);
ok(
  "offline-print imprime Descuento + Sin descuento",
  !offlinePrint.includes("Desc. manual") &&
    offlinePrint.includes("Sin descuento: ${exclNames.join"),
);
ok(
  "el detalle del pedido muestra los excluidos con su base",
  orderDetail.includes("manual_discount_excluded") &&
    orderDetail.includes("Sin descuento:"),
);

// 8) Alcance: mesas NO usa la exclusión (su manual sigue como siempre).
const mesasSrcPath = join(root, "src/components/vendor/mesas.tsx");
ok(
  "mesas no referencia la exclusión (alcance solo Mostrador)",
  existsSync(mesasSrcPath) && !readFileSync(mesasSrcPath, "utf8").includes("manual_discount_excluded") &&
    !readFileSync(mesasSrcPath, "utf8").includes("manualExcluded"),
);

let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`${c.ok ? "ok" : "FAIL"}  ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
}
console.log(`\n${checks.length - failed}/${checks.length} invariantes`);
process.exit(failed ? 1 : 0);
