/**
 * Verificación de "cobrar al retirar" (Mostrador, solo Retiro).
 * Corre con: node scripts/check-pay-on-pickup.mjs
 *
 * El pedido se arma sin cobrar (preparado igual, stock reservado) y el cobro
 * real se registra al entregar. Invariantes que este script vigila:
 *
 *   1. la marca `pay_at_pickup` existe como migración tolerante y el server
 *      de creación responde 503 nombrándola (nunca un pendiente ambiguo);
 *   2. al armar: pendiente + sin `paid_at`, sin descuento de efectivo, sin
 *      fiscal, sin giftcards emitidas y sin canje de giftcard anticipado;
 *   3. al entregar: el PATCH exige `charge_on_complete` (medio único o
 *      desglose que suma el total) en la misma transacción — sin cobro no
 *      hay entrega, y el "marcar pagado" pelado tampoco alcanza;
 *   4. la UI del Mostrador solo ofrece la opción en Retiro y el detalle /
 *      Kanban muestran el pendiente con su cobro desde ahí.
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
const posRoute = read("src/app/api/vendor/pos/order/route.ts");
const patchRoute = read("src/app/api/vendor/orders/[id]/route.ts");
const mostrador = read("src/components/vendor/mostrador.tsx");
const detail = read("src/components/dashboard/order-detail-modal.tsx");
const kanban = read("src/components/dashboard/orders-kanban.tsx");
const chargeModal = read("src/components/dashboard/order-charge-modal.tsx");
const thermal = read("src/lib/thermal-printer.ts");
const dashboardPage = read("src/app/vendor/dashboard/page.tsx");
const migrationPath = join(root, "supabase/self-host/migrate-pay-on-pickup.sql");

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`, extra ?? "");
  }
};

// --- 1. migración tolerante ----------------------------------------------
check("migración migrate-pay-on-pickup.sql existe", existsSync(migrationPath));
if (existsSync(migrationPath)) {
  const migration = readFileSync(migrationPath, "utf8");
  check("columna pay_at_pickup con default false", /ADD COLUMN IF NOT EXISTS pay_at_pickup boolean NOT NULL DEFAULT false/.test(migration));
  check("índice parcial de pendientes", /idx_orders_pay_at_pickup[\s\S]*WHERE pay_at_pickup = true AND paid_at IS NULL/.test(migration));
}
check("pos/order nombra la migración (503)", /migrate-pay-on-pickup\.sql/.test(posRoute) && /migration_missing/.test(posRoute));

// --- 2. al armar: pendiente limpio ----------------------------------------
check("pos/order parsea payAtPickup", /payAtPickup: payAtPickupIn/.test(posRoute) && /const payAtPickup = payAtPickupIn === true/.test(posRoute));
check("solo retiro (delivery → 400)", /payAtPickup && isDelivery/.test(posRoute));
check("no se combina con fiado", /payAtPickup && payment === "fiado"/.test(posRoute));
check("giftcard no se canjea al armar", /payAtPickup[\s\S]*?giftcardCode/.test(posRoute) && /La giftcard se canjea al cobrar/.test(posRoute));
check("pricing sin descuento de efectivo al armar", /paymentMethod: payAtPickup \? "transferencia" : payment/.test(posRoute));
check("nace pending y sin paid_at", /"paid_at", \(deferPayment === true \|\| payAtPickup/.test(posRoute) && /payment_status", \(deferPayment === true \|\| payAtPickup\) \? "pending"/.test(posRoute));
check("la marca se persiste", /pay_at_pickup", true/.test(posRoute));
check("sin emisión de giftcards al armar", /payment !== "fiado" && !payAtPickup/.test(posRoute));
check("sin factura al armar", /fiscal && deferPayment !== true && !payAtPickup/.test(posRoute));
check("el ajuste post-cierre rechaza payAtPickup", /deferPayment === true \|\| payAtPickup\) \{\s*\n\s*return NextResponse\.json\(\s*\n\s*\{ error: "El ajuste registra/.test(posRoute));

// --- 3. al entregar: cobro atómico -----------------------------------------
check("PATCH parsea charge_on_complete", /charge_on_complete/.test(patchRoute));
check("sin cobro no se entrega (403 payment_pending)", /isPayAtPickupPending && status === "completed" && !charge/.test(patchRoute) && /Cobralo al retirar para entregarlo/.test(patchRoute));
check("el marcar-pagado pelado no alcanza", /isPayAtPickupPending && payment_status === "paid" && !charge/.test(patchRoute));
check("el cobro exige estar marcado al retirar", /Este pedido no está marcado para cobrarse al retirar/.test(patchRoute));
check("el cobro va junto con completed", /status !== "completed"\) \{\s*\n\s*return NextResponse\.json\(\s*\n\s*\{ error: "El cobro al retirar se registra al entregar/.test(patchRoute));
check("desglose normalizado contra el total real", /normalizeSplitPayments\(chargeRaw\.payments, orderTotal\)/.test(patchRoute));
check("desglose sin tabla de pagos → 503 nombrando la migración", /migrate-order-payments\.sql/.test(patchRoute));
check("medio único válido (efectivo/transferencia/tarjeta)", /isSplitMethod\(chargeRaw\.method\)/.test(patchRoute));
check("vuelto insuficiente → 400", /El monto entregado no alcanza el total del pedido/.test(patchRoute));
check("sella medio + pago al cobrar", /updateData\.payment_method = charge\.method/.test(patchRoute) && /updateData\.payment_status = "paid"/.test(patchRoute));
check("filas del desglose en la misma tx", /insertOrderPayments\(tx, \{[\s\S]*?orderId: params\.id/.test(patchRoute));
check("RETURN_COLUMNS tolerante a la migración", /column_name = 'pay_at_pickup'\) THEN pay_at_pickup ELSE false END AS pay_at_pickup/.test(patchRoute));
check("sin estado de pedido nuevo (el flow no cambia)", !/updateData\.status = "pending"/.test(patchRoute) && !/status:\s*"pending"/.test(patchRoute));

// --- 4. UI ------------------------------------------------------------------
check("modal de cobro manda status + charge_on_complete", /status: "completed",\s*charge_on_complete/.test(chargeModal));
check("modal reusa pago combinado y vuelto", /PaymentSplit/.test(chargeModal) && /CashTender/.test(chargeModal));
check("Mostrador: toggle solo en Retiro", /method === "pickup" && !adjustContext\?\.closingId/.test(mostrador) && /Cobrar al retirar/.test(mostrador));
check("Mostrador: payload con payAtPickup", /payAtPickup: payAtPickupEff/.test(mostrador));
check("Mostrador: total en vivo sin descuento de efectivo", /payAtPickupEff \? 0 : cashResult\.cashDiscount/.test(mostrador));
check("detalle: banner + botón cobrar y entregar", /isPayAtPickupPending/.test(detail) && /Cobrar y entregar/.test(detail) && /OrderChargeModal/.test(detail));
check("detalle: el atajo Entregar ya se oculta", /!isPayAtPickupPending &&\s*\n\s*!isBlockedByPayment/.test(detail));
check("Kanban: badge al retirar", /Cobrar al retirar \$/.test(kanban));
check("Kanban: avance frenado en Listo", /payAtPickupCard && order\.status === "ready"/.test(kanban));

// --- 5. nombre + talón + modificar al retirar ------------------------------
check("nombre obligatorio al armar (server)", /El pedido pendiente de cobro requiere el nombre del cliente/.test(posRoute));
check("nombre obligatorio al armar (Mostrador)", /payAtPickupEff && !customerName\.trim\(\)/.test(mostrador));
check("PATCH: excepción de edición para pendientes", /payPickupEditable =\s*\n?\s*isPayAtPickupPending && \(currentOrder\.status === "preparing" \|\| currentOrder\.status === "ready"\)/.test(patchRoute));
check("PATCH: modificar en listo vuelve a preparación", /updateData\.status = "preparing"/.test(patchRoute) && /statusRevertedToPreparing/.test(patchRoute));
check("PATCH: edición sin descuento de efectivo anticipado", /pay_at_pickup === true && currentOrder\.payment_status === "pending"\s*\n?\s*\? "transferencia"/.test(patchRoute));
check("PATCH: RETURN_COLUMNS incluye status (refresh tras modificar)", /const RETURN_COLUMNS =\s*\n\s*"status,/.test(patchRoute));
check("talón: nombre + monto solo para pendientes", /pay_at_pickup === true && !order\.paid_at/.test(thermal) && /A cobrar al retirar:/.test(thermal));
check("detalle: modificar habilitado en pendientes", /order\.pay_at_pickup === true && order\.payment_status === "pending"/.test(detail));
check("detalle: botón de talón al estar en preparación/listo", /Imprimir talón de retiro/.test(detail) && /handlePrint\("retiro"\)/.test(detail));
check("detalle: puente a Mostrador", /portal:load-pending-order/.test(detail) && /onAdjustInPos/.test(detail));
check("modal de cobro: ajustar en Mostrador", /onAdjustInPos/.test(chargeModal) && /Ajustar productos en Mostrador/.test(chargeModal));
check("dashboard: escucha y pasa el contexto al Mostrador", /portal:load-pending-order/.test(dashboardPage) && /loadOrder=\{loadPendingCtx\}/.test(dashboardPage));
check("Mostrador: modo carga con guardado por PATCH de ítems", /saveLoadedOrder/.test(mostrador) && /onLoadDone\?\.\(updated, orderId\)/.test(mostrador));
check("Mostrador: la carga no pisa en silencio una venta en curso", /Hay una venta en curso en el Mostrador/.test(mostrador));

if (failures > 0) {
  console.error(`\n${failures} invariante(s) incumplida(s)`);
  process.exit(1);
}
console.log("\nCobrar al retirar: todas las invariantes OK");
