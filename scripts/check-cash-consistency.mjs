#!/usr/bin/env node
/**
 * Invariantes de la consolidación VENDIDO vs. COBRADO (Fases 1-8).
 * Verifica que las vistas que muestran totales de venta usen UNA sola
 * definición y que los agujeros de datos que generaban las diferencias
 * reportadas por los comercios sigan cerrados.
 *
 * Uso: node scripts/check-cash-consistency.mjs
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

const checks = [];
const ok = (name, cond, detail = "") =>
  checks.push({ name, ok: !!cond, detail });

const salesTotals = read("src/lib/sales-totals.ts");
const cashClosing = read("src/lib/cash-closing.ts");
const analytics = read("src/app/api/vendor/analytics/route.ts");
const report = read("src/app/api/vendor/analytics/report/route.ts");
const ordersRoute = read("src/app/api/vendor/orders/route.ts");
const ordersPatch = read("src/app/api/vendor/orders/[id]/route.ts");
const mpWebhook = read("src/app/api/webhooks/mercadopago/route.ts");
const dashboardHome = read("src/components/dashboard/dashboard-home.tsx");
const cajaManager = read("src/components/dashboard/caja-manager.tsx");
const orderDiscounts = read("src/lib/order-discounts.ts");

// 1) Caja calcula sobre la fuente única (no duplica la lógica de plata).
ok(
  "cash-closing usa salesTotals",
  /from ["']@\/lib\/sales-totals["']/.test(cashClosing) &&
    salesTotals.includes("export async function salesTotals"),
);
ok(
  "cash-closing no tiene queries de orders duplicadas (fetchPaymentsByMethod/fetchTransferByAccount)",
  !cashClosing.includes("async function fetchPaymentsByMethod") &&
    !cashClosing.includes("async function fetchTransferByAccount") &&
    !cashClosing.includes("async function hasPaymentsTable"),
);

// 2) El neto cobrado incluye TODOS los pagados (paid_via_payments solo medio).
ok(
  "el neto de la Caja incluye los pagos combinados",
  salesTotals.includes("paid_at IS NOT NULL") &&
    !/WHERE o\.vendor_id = \$1 AND o\.paid_at IS NOT NULL[\s\S]{0,400}?paid_via_payments, false\) = false/.test(
      salesTotals
    ),
  "si vuelve a filtrar paid_via_payments, 'Total vendido' ≠ suma de medios"
);

// 3) Previa (modo prueba) fuera de todos los totales.
ok(
  "preview fuera del vendido",
  salesTotals.includes("COALESCE(is_preview, false) = false"),
);
ok(
  "preview fuera del cobrado (paidRows)",
  /COALESCE\(o\.is_preview, false\) = false/.test(salesTotals),
);
ok(
  "preview fuera de las señas de apartado en la Caja",
  /remainder_paid_at IS NULL[\s\S]{0,200}?is_preview/.test(cashClosing),
);

// 4) Registro de cobro del efectivo online: se sella al completar.
ok(
  "PATCH de pedidos sella paid_at al completar",
  /status === "completed"[\s\S]{0,400}?updateData\.paid_at/.test(ordersPatch),
);
ok(
  "existe la migración de backfill",
  existsSync(join(root, "supabase/self-host/migrate-backfill-paid-at.sql")),
);

// 5) Giftcard/pack online registran la plata.
ok(
  "el webhook MP registra manual_income idempotente",
  /async function registerOnlineIncome/.test(mpWebhook) &&
    mpWebhook.includes("INSERT INTO manual_income") &&
    /registerOnlineIncome\(\s*gVendorId/.test(mpWebhook) &&
    /registerOnlineIncome\(\s*pVendorId/.test(mpWebhook),
);

// 6) Estadísticas y Reportes miden VENDIDO (no completados) y exposan cobrado/puente.
ok(
  "analytics usa soldOrders para los totales",
  analytics.includes("const soldOrders =") &&
    analytics.includes("soldOrders.reduce((s, o) => s + Number(o.total), 0)"),
);
ok(
  "analytics expone cobrado + bridge",
  analytics.includes("cobrado: {") && analytics.includes("bridge: totals.bridge"),
);
ok(
  "reportes usan 'vendido' (no cancelados) y el concepto promo",
  report.includes("o.status !== \"cancelled\"") && report.includes("promo_discount"),
);

// 7) Promo discriminada: migración, cálculo y persistencia.
ok(
  "existe migrate-promo-discount.sql",
  existsSync(join(root, "supabase/self-host/migrate-promo-discount.sql")),
);
ok(
  "pricing calcula el descuento por promo",
  read("src/lib/pricing.ts").includes("promoDiscount += round2(Math.max(0, lineList - lineGross))"),
);
ok(
  "promo persistida al crear, en mostrador y al cerrar mesa",
  read("src/lib/order-service.ts").includes('hasPromoDiscountCol ? ", promo_discount" : ""') &&
    read("src/app/api/vendor/pos/order/route.ts").includes('entries.push(["promo_discount", promoDiscount])') &&
    read("src/app/api/vendor/tables/[id]/close/route.ts").includes("UPDATE orders SET promo_discount = $1 WHERE id = $2"),
);

// 8) Un solo helper de conceptos, compartido por las vistas.
ok(
  "helper compartido order-discounts.ts",
  orderDiscounts.includes("export function discountBreakdown") &&
    orderDiscounts.includes("export function activeDiscountConcepts"),
);
ok(
  "sales-totals consume el helper compartido",
  salesTotals.includes('from "@/lib/order-discounts"'),
);
ok(
  "la Caja muestra los conceptos (no solo el de efectivo)",
  cajaManager.includes("activeDiscountConcepts(summary.discounts)"),
);

// 9) KPI de Hoy server-side (no en el navegador sobre 200 pedidos).
ok(
  "/api/vendor/orders devuelve today",
  ordersRoute.includes("today = {") && ordersRoute.includes("salesTotals(vendor.id, startOfDayAr())"),
);
ok(
  "el panel consume salesToday",
  dashboardHome.includes("salesToday") && dashboardHome.includes("ventasHoy = salesToday"),
);

// 10) Puente visible en las vistas.
ok(
  "la Caja muestra vendido vs cobrado del período",
  cajaManager.includes("Vendido en el período (fecha de venta)"),
);
ok(
  "Estadísticas muestra el puente",
  read("src/components/dashboard/vendor-analytics.tsx").includes("Vendido vs. cobrado del período"),
);

// 11) Multi-caja (Fase 5): modelo, índice por caja y atribución al cobrar.
const boxesMig = read("supabase/self-host/migrate-cash-boxes.sql");
ok(
  "migración multi-caja crea vendor_cash_boxes y cambia el índice único por caja",
  boxesMig.includes("CREATE TABLE IF NOT EXISTS public.vendor_cash_boxes") &&
    boxesMig.includes("uq_cash_shifts_open_box") &&
    boxesMig.includes("DROP INDEX IF EXISTS public.uq_cash_shifts_open"),
);
ok(
  "un turno abierto por caja (getOpenShift por caja)",
  cashClosing.includes("export async function getOpenShift(vendorId: string, cashBoxId") &&
    cashClosing.includes("export async function listOpenShifts"),
);
ok(
  "salesTotals filtra por caja (opts.cashBoxId)",
  salesTotals.includes("export type SalesTotalsOpts") &&
    salesTotals.includes("cashBoxId?: string | null") &&
    salesTotals.includes("o.cash_box_id = $4"),
);
ok(
  "la venta se estampa al cobrar (mostrador, mesa y patch)",
  read("src/app/api/vendor/pos/order/route.ts").includes('entries.push(["cash_box_id", cashBox.id])') &&
    read("src/app/api/vendor/tables/[id]/close/route.ts").includes("UPDATE orders SET cash_box_id = $1 WHERE id = $2") &&
    ordersPatch.includes("updateData.cash_box_id = box.id"),
);
ok(
  "exigir caja abierta se valida por caja en mostrador y mesas",
  read("src/app/api/vendor/pos/order/route.ts").includes("getOpenShift(gate.vendor.id, cashBox.id)") &&
    read("src/app/api/vendor/tables/[id]/close/route.ts").includes("getOpenShift(gate.vendor.id, cashBox.id)"),
);
ok(
  "API de ABM de cajas con tope y guardas",
  existsSync(join(root, "src/app/api/vendor/cash-boxes/route.ts")) &&
    read("src/lib/cash-boxes-server.ts").includes("MAX_ACTIVE_CASH_BOXES"),
);

// 12) Arqueo Fudo (Fase 6): por día, medianoche, período y declarado por medio.
ok(
  "desglose por día del turno (byDay en totales y en la Caja)",
  salesTotals.includes("fetchCollectedByDay") &&
    cajaManager.includes("Cobrado por día"),
);
ok(
  "aviso de turno que cruzó la medianoche",
  cajaManager.includes("shiftCrossedMidnight") && cajaManager.includes("arDayKey"),
);
ok(
  "el Z declara su período (días) en ticket e historial",
  read("src/lib/thermal-printer.ts").includes("Período: ${days} días") &&
    cajaManager.includes("abarca ${c.period_days} días"),
);
ok(
  "declarado por medio al cerrar",
  read("src/app/api/vendor/cash-closing/route.ts").includes("declaredByMethod") &&
    cajaManager.includes("declaredByMethod"),
);
ok(
  "comercios nuevos nacen con require_open_shift (registro y alta de local)",
  read("src/app/api/register/route.ts").includes("SET require_open_shift = true") &&
    read("src/app/api/vendor/stores/route.ts").includes("SET require_open_shift = true"),
);

// 13) Reembolsos (Fase 7): ledger, tope por tender y resta en el neto cobrado.
ok(
  "existe migrate-payment-refunds.sql",
  existsSync(join(root, "supabase/self-host/migrate-payment-refunds.sql")),
);
ok(
  "la API de reembolso valida el remanente por medio",
  read("src/app/api/vendor/orders/[id]/refund/route.ts").includes("remainingByMethod") &&
    read("src/app/api/vendor/orders/[id]/refund/route.ts").includes("exceeds_paid"),
);
ok(
  "salesTotals resta reembolsos del neto y de cada medio",
  salesTotals.includes("fetchRefunds") && salesTotals.includes("fromOrdersNet"),
);
ok(
  "el detalle del pedido permite devolver",
  read("src/components/dashboard/order-detail-modal.tsx").includes("handleRefund") &&
    read("src/components/dashboard/order-detail-modal.tsx").includes("Devolver plata"),
);

// 14) Traspasos entre cajas (Fase 8): par atómico con transfer_id.
ok(
  "la API de traspaso valida disponible y ambas cajas abiertas",
  read("src/app/api/vendor/cash-closing/transfer/route.ts").includes("insufficient_cash") &&
    read("src/app/api/vendor/cash-closing/transfer/route.ts").includes("INSERT INTO cash_transfers"),
);
ok(
  "el traspaso no alimenta Gastos y suma cero en el consolidado (movimientos con transfer_id)",
  cashClosing.includes("transferInTotal") &&
    !read("src/app/api/vendor/cash-closing/transfer/route.ts").includes("recordExpense"),
);

const failed = checks.filter((c) => !c.ok);
for (const c of checks) {
  console.log(`${c.ok ? "✅" : "❌"} ${c.name}${c.ok || !c.detail ? "" : " — " + c.detail}`);
}
console.log(`\n${checks.length - failed.length}/${checks.length} invariantes OK`);
if (failed.length > 0) process.exit(1);