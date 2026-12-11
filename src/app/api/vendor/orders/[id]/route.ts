import { getVendorByRequest } from "@/lib/vendor-utils";
import { queryMany, queryOne, withTransaction } from "@/lib/db";
import { sendEmail, reviewRequestEmail } from "@/lib/email";
import { sendPushToUser } from "@/lib/push";
import { getSiteUrl } from "@/lib/site-url";
import { NextResponse } from "next/server";
import { canTransition } from "@/lib/order-utils";
import { adjustStockForItems, stockItemsForMovement, OutOfStockError, type StockMove } from "@/lib/stock";
import { logStockMovement } from "@/lib/stock-ledger";
import { isRetailVendor } from "@/lib/plans";
import { PricingError, resolveOrderPricing } from "@/lib/pricing";
import { fetchVendorDelivery } from "@/lib/delivery-server";
import { resolveDeliveryFee, type DeliverySelection } from "@/lib/delivery";
import { phoneVariantsAR } from "@/lib/phone";
import { decrementCustomerFromOrder } from "@/lib/customers";
import { sendWeighedOrder } from "@/lib/weighed-order-message";
import { resolveRequestedCashBox } from "@/lib/cash-boxes-server";
import {
  hasOrderPaymentsTable,
  insertOrderPayments,
  isSplitMethod,
  normalizeSplitPayments,
  primaryMethod,
  type SplitMethod,
  type SplitPayment,
} from "@/lib/order-payments";
import type { OrderItem, OrderStatus } from "@/types/database";

const STATUS_LABELS: Record<string, string> = {
  confirmed: "confirmado",
  preparing: "en preparación",
  ready: "listo",
  sent: "enviado",
  completed: "entregado",
  cancelled: "cancelado",
};

/** Textos de la notificación al cliente; los verticales retail (moda/comercio) tienen wording propio (aceptación/empaque). */
function customerNotificationText(
  status: string,
  isRetail: boolean,
  storeName: string | undefined,
  total: number,
  pickupNumber: number | null,
  cancelReason?: string | null,
  cashAmount?: number | null
): { title: string; body: string } | null {
  const totalStr = `$${Number(total).toLocaleString("es-AR")}`;
  const numStr = pickupNumber != null ? ` Nro. ${pickupNumber}` : "";
  const reasonStr = cancelReason ? ` El motivo: ${cancelReason}.` : "";
  // "¿Con cuánto abonás?" (efectivo + delivery): el push avisa lo que tiene
  // que preparar el cliente.
  const abonaStr =
    status === "sent" && Number(cashAmount) > 0
      ? ` Abonás con $${Number(cashAmount).toLocaleString("es-AR")} (tu cambio: $${Math.max(0, Math.round((Number(cashAmount) - Number(total)) * 100) / 100).toLocaleString("es-AR")})`
      : "";
  if (!isRetail) {
    const label = STATUS_LABELS[status];
    if (!label) return null;
    return {
      title: `Tu pedido${numStr} fue ${label}`,
      body: `${storeName} ${label} tu pedido${numStr} de ${totalStr}${abonaStr}`,
    };
  }
  switch (status) {
    case "confirmed":
      return { title: `¡Pedido${numStr} aceptado!`, body: `${storeName} aceptó tu pedido${numStr} de ${totalStr} y ya lo está empaquetando` };
    case "preparing":
      return { title: `Estamos empaquetando tu pedido${numStr}`, body: `${storeName} está empaquetando tu pedido${numStr} de ${totalStr}` };
    case "ready":
      return { title: `¡Tu pedido${numStr} está listo!`, body: `${storeName} ya tiene listo tu pedido${numStr} de ${totalStr}. Si elegiste retiro, ya podés pasar a buscarlo` };
    case "sent":
      return { title: `¡Tu pedido${numStr} va en camino!`, body: `${storeName} despachó tu pedido${numStr} de ${totalStr}.${abonaStr}` };
    case "completed":
      return { title: `¡Tu pedido${numStr} fue entregado!`, body: `Gracias por comprarle a ${storeName}` };
    case "cancelled":
      return { title: `Tu pedido${numStr} fue cancelado`, body: `${storeName} canceló tu pedido${numStr} de ${totalStr}.${reasonStr}` };
    default:
      return null;
  }
}

const RETURN_COLUMNS =
  "status, customer_phone, customer_name, customer_address, total, payment_method, payment_status, notes, modification_notes, method, items, pickup_number, transfer_proof_url, track_token, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'cancel_reason') THEN cancel_reason ELSE NULL END AS cancel_reason, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'cancelled_by') THEN cancelled_by ELSE NULL END AS cancelled_by, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'kitchen_done') THEN kitchen_done ELSE '[]'::jsonb END AS kitchen_done, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'delivery_zone_id') THEN delivery_zone_id ELSE NULL END AS delivery_zone_id, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'delivery_zone_name') THEN delivery_zone_name ELSE NULL END AS delivery_zone_name, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'delivery_out_of_area') THEN delivery_out_of_area ELSE false END AS delivery_out_of_area, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'delivery_fee') THEN delivery_fee ELSE 0 END AS delivery_fee, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'weight_confirmed_at') THEN weight_confirmed_at ELSE NULL END AS weight_confirmed_at, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'weight_estimated_total') THEN weight_estimated_total ELSE NULL END AS weight_estimated_total, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'weight_approved_at') THEN weight_approved_at ELSE NULL END AS weight_approved_at, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'cash_box_id') THEN cash_box_id ELSE NULL END AS cash_box_id, CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'pay_at_pickup') THEN pay_at_pickup ELSE false END AS pay_at_pickup";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;

  const { vendor } = await getVendorByRequest(request);
  if (!vendor) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const order = await queryOne<Record<string, unknown>>(
    `SELECT * FROM orders WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
    [params.id, vendor.id]
  );

  if (!order) {
    return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 });
  }

  return NextResponse.json({ order });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;

  const { vendor } = await getVendorByRequest(request);
  if (!vendor) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const fullVendor = await queryOne<{ id: string; store_name: string; slug: string | null; block_unpaid_orders: boolean; vertical: string; delivery_fee: number | null; free_delivery_min: number | null; cash_discount_pct: number | null; kitchen_strict_close: boolean | null; address: string | null; transfer_expiry_hours: number | null; }>(
    `SELECT id, store_name, slug, block_unpaid_orders, vertical, delivery_fee, free_delivery_min, cash_discount_pct,
      -- Tolerante a migración de cierre estricto sin aplicar (default: libre).
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'vendors' AND column_name = 'kitchen_strict_close')
        THEN kitchen_strict_close ELSE false END AS kitchen_strict_close,
      -- Vencimiento de transferencias (M4.2): al confirmar el peso arranca el
      -- plazo del cliente para pagar (modos pesables con total real).
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'vendors' AND column_name = 'transfer_expiry_hours')
        THEN transfer_expiry_hours ELSE NULL END AS transfer_expiry_hours,
      address
      FROM vendors WHERE id = $1 LIMIT 1`,
    [vendor.id]
  );

  const body = await request.json();
  const { status, estimated_minutes, modification_notes, payment_status } = body;
  // Confirmación de peso (pesables): el comercio pesa, ajusta kg y sella el
  // total real. Con el sello, el cliente puede pagar (link MP/seguimiento).
  const weightConfirmFlag = body.weight_confirm === true;
  // Motivo de la cancelación (M4.1): viaja al cliente en el push y queda en
  // el detalle/seguimiento. Máx 200 char, ignorado si no cancela.
  const cancel_reason =
    status === "cancelled" && typeof body.cancel_reason === "string" && body.cancel_reason.trim()
      ? body.cancel_reason.trim().slice(0, 200)
      : undefined;
  const rawItems = body.items; // validado/recomputado server-side si viene
  const method = body.method;
  const customer_phone = body.customer_phone;
  const customer_address = body.customer_address;
  const delivery_zone_id = body.delivery_zone_id;
  const delivery_out_of_area = body.delivery_out_of_area;
  const delivery_manual_fee = body.delivery_manual_fee;
  const toggleItem = body.toggle_item;
  const rawKitchenDone = body.kitchen_done;
  // Cobrar al retirar (Mostrador): el cobro se registra JUNTO con el pase a
  // entregado — medio real (o desglose combinado), vuelto en efectivo y
  // cuenta destino. Se valida más abajo contra el pedido ya cargado.
  const chargeRaw = (body as any)?.charge_on_complete;

  // Conversión de mostrador pickup → delivery en el medio del circuito.
  const isConvertDelivery =
    method === "delivery" &&
    !status &&
    !payment_status &&
    rawItems === undefined &&
    modification_notes === undefined &&
    toggleItem === undefined &&
    rawKitchenDone === undefined;

  const isModifyOnly = !status && !payment_status && (rawItems !== undefined || modification_notes !== undefined || weightConfirmFlag);

  // Tildado de cocina (KDS acumulativo): alterna o reemplaza el array de
  // progreso sin cambiar el estado del pedido. Solo en estados operativos.
  const isKitchenOnly =
    !status && !payment_status && rawItems === undefined &&
    modification_notes === undefined && !isConvertDelivery &&
    (toggleItem !== undefined || rawKitchenDone !== undefined);

  if (toggleItem !== undefined && (!Number.isInteger(toggleItem) || toggleItem < 0)) {
    return NextResponse.json({ error: "Ítem inválido" }, { status: 400 });
  }
  if (rawKitchenDone !== undefined && !Array.isArray(rawKitchenDone)) {
    return NextResponse.json({ error: "Progreso inválido" }, { status: 400 });
  }

  if (status && !["new", "confirmed", "preparing", "ready", "sent", "completed", "cancelled"].includes(status)) {
    return NextResponse.json({ error: "Estado inválido" }, { status: 400 });
  }

  if (payment_status && !["paid", "pending"].includes(payment_status)) {
    return NextResponse.json({ error: "Estado de pago inválido" }, { status: 400 });
  }

  const currentOrder = await queryOne<{ status: string; payment_status: string; payment_method: string; channel: string; method: string; items: OrderItem[] | null; customer_name: string | null; customer_phone: string | null; total: number; is_preview: boolean | null; paid_at: string | null; kitchen_done: boolean[] | null; cash_amount: number | null; weight_confirmed_at: string | null; weight_estimated_total: number | null; pay_at_pickup: boolean | null; cash_box_id: string | null }>(
    `SELECT status, payment_status, payment_method, channel, method, items, customer_name, customer_phone, total, is_preview, paid_at,
      -- Tolerante a migración de progreso de cocina sin aplicar.
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'kitchen_done')
        THEN kitchen_done ELSE '[]'::jsonb END AS kitchen_done,
      -- "¿Con cuánto abonás?" (efectivo + delivery). Tolerante a migración.
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'cash_amount')
        THEN cash_amount ELSE NULL END AS cash_amount,
      -- Pesables (migrate-weight-confirm.sql): sello de peso + estimado.
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'weight_confirmed_at')
        THEN weight_confirmed_at ELSE NULL END AS weight_confirmed_at,
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'weight_estimated_total')
        THEN weight_estimated_total ELSE NULL END AS weight_estimated_total,
      -- Cobrar al retirar (migrate-pay-on-pickup.sql) + caja del cobro.
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'pay_at_pickup')
        THEN pay_at_pickup ELSE false END AS pay_at_pickup,
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'cash_box_id')
        THEN cash_box_id ELSE NULL END AS cash_box_id
      FROM orders WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
    [params.id, vendor.id]
  );

  if (!currentOrder) {
    return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 });
  }

  // Idempotencia del sync offline (Fase 0): un reintento que ya dejó el
  // pedido en el estado/pago objetivo devuelve el pedido actual con
  // dedup:true, en vez de 400 por transición inválida (canTransition no
  // acepta quedarse en el mismo estado).
  {
    const wantsStatus = typeof status === "string" ? status : undefined;
    const wantsPayment =
      payment_status === "paid" || payment_status === "pending" ? payment_status : undefined;
    const hasOtherOps =
      estimated_minutes !== undefined ||
      rawItems !== undefined ||
      modification_notes !== undefined ||
      method !== undefined ||
      customer_phone !== undefined ||
      customer_address !== undefined ||
      toggleItem !== undefined ||
      rawKitchenDone !== undefined;
    if (
      !hasOtherOps &&
      (wantsStatus !== undefined || wantsPayment !== undefined) &&
      (wantsStatus === undefined || wantsStatus === currentOrder.status) &&
      (wantsPayment === undefined || wantsPayment === currentOrder.payment_status)
    ) {
      const same = await queryOne<Record<string, unknown>>(
        `SELECT ${RETURN_COLUMNS} FROM orders WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
        [params.id, vendor.id]
      );
      return NextResponse.json({ order: same ?? null, dedup: true });
    }
  }

  const ADVANCE_STATUSES = ["preparing", "ready", "sent", "completed"];
  const DISPATCH_STATUSES = ["sent", "completed"];
  // Flujo de pesada (modo "confirmar"): el pedido nació "pendiente de peso" y el
  // comercio pesa en PREPARACIÓN, con "Confirmar peso". Reglas del gate:
  // - Preparar (new → preparing) queda libre: el cliente NO puede pagar antes de
  //   que exista el total real, así que bloquearlo era un deadlock.
  // - Listo (ready) exige haber confirmado el peso: sin el total real no hay
  //   nada que cobrar.
  // - Enviar/Entregar (sent/completed) exigen el pago (transferencia/MP).
  //   Efectivo queda fuera a propósito: se cobra al entregar o al retirar.
  const isWeightFlow = currentOrder.weight_estimated_total != null;
  // Si este mismo PATCH confirma el peso, el gate no debe rechazar (el sello
  // se hace en la transacción).
  const weightConfirmedAfter =
    currentOrder.weight_confirmed_at != null || weightConfirmFlag;
  const weightNeedsConfirmGate =
    !!status &&
    isWeightFlow &&
    !weightConfirmedAfter &&
    ADVANCE_STATUSES.includes(status) &&
    status !== "preparing";
  if (weightNeedsConfirmGate) {
    return NextResponse.json(
      { error: "Pesá y confirmá el peso real antes de continuar", code: "weight_not_confirmed" },
      { status: 403 }
    );
  }
  // Toggle del comercio: no avanzar transferencias app sin marcar pagado. En
  // flujo de pesada manda la regla propia (pesar en Preparación, cobrar antes
  // de despachar): el toggle no bloquea el aceptado ni el Listo.
  const blockUnpaidGate =
    !!status &&
    !isWeightFlow &&
    fullVendor?.block_unpaid_orders === true &&
    currentOrder.payment_method === "transferencia" &&
    currentOrder.channel === "app" &&
    currentOrder.payment_status === "pending" &&
    ADVANCE_STATUSES.includes(status);
  const weightUnpaidGate =
    !!status &&
    isWeightFlow &&
    DISPATCH_STATUSES.includes(status) &&
    currentOrder.payment_status === "pending" &&
    (currentOrder.payment_method === "transferencia" || currentOrder.payment_method === "mercadopago");
  if (blockUnpaidGate || weightUnpaidGate) {
    return NextResponse.json(
      { error: "Primero confirmá el pago (marcá el pedido como pagado) para avanzar", code: "payment_pending" },
      { status: 403 }
    );
  }

  // Cobrar al retirar: el pedido nació marcado sin cobrar (Mostrador retiro).
  // El cobro real se registra junto con el pase a entregado: medio único
  // (efectivo/transferencia/tarjeta, con vuelto y cuenta destino) o desglose
  // combinado que suma el total. Sin cobro no se entrega; el "marcar pagado"
  // pelado tampoco alcanza (no registra el medio real).
  const isPayAtPickupPending =
    currentOrder.pay_at_pickup === true &&
    currentOrder.payment_status === "pending" &&
    currentOrder.status !== "cancelled";
  let charge: {
    method: SplitMethod;
    tendered: number | null;
    bankAccountId: string | null;
    payments: SplitPayment[] | null;
  } | null = null;
  if (chargeRaw != null) {
    if (!isPayAtPickupPending) {
      return NextResponse.json(
        { error: "Este pedido no está marcado para cobrarse al retirar" },
        { status: 400 }
      );
    }
    if (status !== "completed") {
      return NextResponse.json(
        { error: "El cobro al retirar se registra al entregar el pedido" },
        { status: 400 }
      );
    }
    if (typeof chargeRaw !== "object" || Array.isArray(chargeRaw)) {
      return NextResponse.json({ error: "Cobro inválido" }, { status: 400 });
    }
    const orderTotal = Math.max(0, Number(currentOrder.total) || 0);
    if (Array.isArray(chargeRaw.payments) && chargeRaw.payments.length > 0) {
      if (!(await hasOrderPaymentsTable())) {
        return NextResponse.json(
          { error: "Falta aplicar migrate-order-payments.sql (pago combinado)", code: "migration_missing" },
          { status: 503 }
        );
      }
      const norm = normalizeSplitPayments(chargeRaw.payments, orderTotal);
      if (!norm) {
        return NextResponse.json(
          { error: "El pago combinado no suma el total del pedido" },
          { status: 400 }
        );
      }
      charge = { method: primaryMethod(norm), tendered: null, bankAccountId: null, payments: norm };
    } else {
      if (!isSplitMethod(chargeRaw.method)) {
        return NextResponse.json({ error: "Medio de cobro inválido" }, { status: 400 });
      }
      let tendered: number | null = null;
      if (chargeRaw.method === "efectivo" && chargeRaw.tendered != null && String(chargeRaw.tendered).trim() !== "") {
        const t = Number(chargeRaw.tendered);
        if (!Number.isFinite(t) || t <= 0 || t < orderTotal - 0.001) {
          return NextResponse.json(
            { error: "El monto entregado no alcanza el total del pedido" },
            { status: 400 }
          );
        }
        tendered = Math.round(t * 100) / 100;
      }
      const bankAccountId =
        chargeRaw.method === "transferencia" && typeof chargeRaw.bank_account_id === "string" && chargeRaw.bank_account_id.trim()
          ? chargeRaw.bank_account_id.trim()
          : null;
      charge = { method: chargeRaw.method, tendered, bankAccountId, payments: null };
    }
  }
  if (isPayAtPickupPending && status === "completed" && !charge) {
    return NextResponse.json(
      { error: "Cobralo al retirar para entregarlo", code: "payment_pending" },
      { status: 403 }
    );
  }
  if (isPayAtPickupPending && payment_status === "paid" && !charge) {
    return NextResponse.json(
      { error: "Registrá el cobro con el medio real desde “Cobrar y entregar”", code: "payment_pending" },
      { status: 403 }
    );
  }

  // Pesables: un pedido con peso pendiente de confirmar (nació "pendiente de
  // peso") se puede seguir ajustando en cualquier estado no-final: el comercio
  // pesa cuando el producto está en la balanza, no cuando el pedido entra.
  const isWeightPending =
    currentOrder.weight_confirmed_at == null && currentOrder.weight_estimated_total != null;
  // Cobrar al retirar: el ticket abierto sigue editable hasta el retiro
  // (agregar/quitar productos en preparación o listo). Al modificar en
  // "listo" vuelve a preparación y el tildado se rehace (abajo).
  const payPickupEditable =
    isPayAtPickupPending && (currentOrder.status === "preparing" || currentOrder.status === "ready");
  if (isModifyOnly && currentOrder.status !== "new" && !payPickupEditable && !(isWeightPending && currentOrder.status !== "completed" && currentOrder.status !== "cancelled")) {
    return NextResponse.json(
      { error: "Solo se pueden modificar pedidos en estado nuevo" },
      { status: 400 }
    );
  }

  if (isConvertDelivery) {
    if (currentOrder.channel !== "mostrador") {
      return NextResponse.json(
        { error: "Solo se puede convertir a domicilio un pedido de mostrador" },
        { status: 400 }
      );
    }
    if (currentOrder.status === "completed" || currentOrder.status === "cancelled") {
      return NextResponse.json(
        { error: "No se puede convertir un pedido ya finalizado" },
        { status: 400 }
      );
    }
    const phoneClean = typeof customer_phone === "string" ? customer_phone.trim() : "";
    if (!phoneClean) {
      return NextResponse.json({ error: "El envío a domicilio requiere el teléfono del cliente" }, { status: 400 });
    }
  }

  if (status && !canTransition(currentOrder.status as OrderStatus, status as OrderStatus)) {
    return NextResponse.json(
      { error: `No se puede pasar de "${currentOrder.status}" a "${status}"` },
      { status: 400 }
    );
  }

  if (isKitchenOnly && (currentOrder.status === "completed" || currentOrder.status === "cancelled")) {
    return NextResponse.json(
      { error: "No se puede tildar un pedido ya finalizado" },
      { status: 400 }
    );
  }

  // Cierre estricto con tildado (on/off "Exigir tildado" por comercio):
  // - Gastronomía con elaboración: tildado de cocina en el KDS.
  // - Retail (moda/comercio/estética): tildado de empaque en el detalle (todos
  //   los ítems, sin distinción de requires_prep). Pedidos sin cocina no pasan.
  // - Pedido solo-tarjetas: no hay nada que empaquetar — se exime (el salto
  //   new → ready directo lo necesita, si no choca con 409).
  // Atajo "Entregar ya" (un toque a completed desde un estado operativo):
  // mismas reglas — no se marca entregado lo que la cocina no terminó de
  // tildar. Desde ready el cierre normal ya pasaba por este gate.
  const strictTickGate =
    status === "ready" ||
    (status === "completed" && currentOrder.status !== "completed" && currentOrder.status !== "cancelled");
  if (strictTickGate && fullVendor?.kitchen_strict_close !== false) {
    let giftOnlyOrder = false;
    try {
      let grows = await queryMany<{ id: string }>(
        `SELECT id FROM products WHERE vendor_id = $1 AND (sku LIKE 'GC-%' OR lower(category) = 'giftcards')`,
        [vendor.id]
      ).catch(() => [] as { id: string }[]);
      if (grows.length === 0) {
        grows = await queryMany<{ id: string }>(
          `SELECT id FROM products WHERE vendor_id = $1 AND lower(category) = 'giftcards'`,
          [vendor.id]
        ).catch(() => [] as { id: string }[]);
      }
      const gset = new Set((grows || []).map((r) => String(r.id)));
      const pids = ((currentOrder.items || []) as any[]).map((i) => String(i?.product_id || ""));
      giftOnlyOrder = pids.length > 0 && pids.every((p) => p !== "" && gset.has(p));
    } catch {
      giftOnlyOrder = false;
    }
    if (!giftOnlyOrder) {
      const vertical = fullVendor?.vertical ?? null;
      const isGastro = vertical === null || vertical === "gastronomia";
      const isRetail = vertical === "moda" || vertical === "comercio" || vertical === "estetica" || vertical === "salud" || vertical === "taller";
      const needsKitchen = (currentOrder.items || []).some(
        (i) => (i as OrderItem)?.requires_prep !== false
      );
      if ((isGastro && needsKitchen) || isRetail) {
        const itemsLen = (currentOrder.items || []).length;
        const rawDone = Array.isArray(currentOrder.kitchen_done) ? currentOrder.kitchen_done : [];
        const pending = itemsLen - rawDone.filter(Boolean).length;
        // Si el pedido trae ítems legacy con `done` embebido, también cuentan.
        const legacyDone = (currentOrder.items || []).filter(
          (it, idx) => idx >= rawDone.length && (it as { done?: boolean })?.done === true
        ).length;
        if (pending - legacyDone > 0) {
          return NextResponse.json(
            { error: isRetail ? `Faltan ${pending - legacyDone} productos por tildar en el empaque` : `Faltan ${pending - legacyDone} ítems por tildar en cocina`, code: "kitchen_incomplete" },
            { status: 409 }
          );
        }
      }
    }
  }

  let order: Record<string, unknown> | null = null;
  try {
    order = await withTransaction(async (tx) => {
      const updateData: Record<string, unknown> = {};
      // Cobrar al retirar: modificar un pedido "listo" lo devuelve a
      // preparación (se re-tilda el empaque antes de cobrar).
      let statusRevertedToPreparing = false;
      // Tolerante a migración de progreso de cocina sin aplicar.
      let hasKitchenCol = false;
      try {
        const col = await tx.query<{ exists: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_name = 'orders' AND column_name = 'kitchen_done'
           ) AS exists`
        );
        hasKitchenCol = col[0]?.exists === true;
      } catch {
        hasKitchenCol = false;
      }
      if (isKitchenOnly && !hasKitchenCol) {
        throw new PricingError("Progreso de cocina no disponible (falta migración)");
      }
      if (status) updateData.status = status;
      if (status === "completed" || status === "cancelled") {
        // En mesas, "entregado" (Llevar a la mesa) NO cierra la cuenta: la
        // consumición sigue abierta hasta "Cobrar y cerrar" de la mesa. Por
        // eso no se sella closed_at (la cuenta se filtra por closed_at).
        if (status === "cancelled" || currentOrder.channel !== "mesa") {
          updateData.closed_at = new Date().toISOString();
        }
      }
      // Cancelación: motivo electivo + quién lo hizo (para distinguir de un
      // auto-cancel por vencimiento de transferencia, M4.2). Tolerante a
      // migración sin aplicar: sin las columnas, cancela como siempre.
      if (status === "cancelled") {
        try {
          const cc = await tx.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'cancelled_by'
             ) AS exists`
          );
          if (cc[0]?.exists === true) {
            if (cancel_reason) updateData.cancel_reason = cancel_reason;
            updateData.cancelled_by = fullVendor?.store_name || "el comercio";
          }
        } catch {
          /* sin columnas: cancela igual */
        }
      }
      // Corte de privacidad del punto vivo: al entregar/cancelar se borra la
      // última posición (tolerante a migración sin aplicar).
      if (status === "completed" || status === "cancelled") {
        try {
          const cc = await tx.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'courier_lat'
             ) AS exists`
          );
          if (cc[0]?.exists === true) {
            updateData.courier_lat = null;
            updateData.courier_lng = null;
            updateData.courier_updated_at = null;
          }
        } catch {
          /* sin columnas: nada que borrar */
        }
      }
      if (estimated_minutes !== undefined) updateData.estimated_minutes = estimated_minutes;
      if (modification_notes !== undefined) updateData.modification_notes = modification_notes;
      if (isConvertDelivery) {
        updateData.method = "delivery";
        updateData.customer_phone = (customer_phone as string).trim();
        updateData.customer_address = typeof customer_address === "string" && customer_address.trim() ? customer_address.trim() : null;
        // pickup_number se mantiene igual: es el número universal del pedido
        // del día, y al convertir a delivery no debe "saltar" de nombre.
        // Envío por zona: se suma el fee al total (el pedido nació en
        // mostrador sin envío). El comerciante es autoridad: admite manual.
        const deliveryCfg = await fetchVendorDelivery(vendor.id).catch(() => null);
        if (deliveryCfg) {
          const sel: DeliverySelection = delivery_out_of_area === true
            ? { kind: "out_of_area", manualFee: Number(delivery_manual_fee) || null }
            : deliveryCfg.mode === "zones" && typeof delivery_zone_id === "string" && delivery_zone_id
              ? { kind: "zone", zoneId: delivery_zone_id }
              : { kind: "in_area" };
          const resolved = resolveDeliveryFee({
            mode: deliveryCfg.mode,
            baseFee: deliveryCfg.baseFee,
            freeMin: deliveryCfg.freeMin,
            zones: deliveryCfg.zones,
            selection: sel,
            netSubtotal: Number(currentOrder.total) || 0,
            allowManual: true,
          });
          updateData.total = Math.max(0, Math.round(((Number(currentOrder.total) || 0) + resolved.fee) * 100) / 100);
          // Columnas de zona (tolerante a migración sin aplicar).
          try {
            const zc = await tx.query<{ exists: boolean }>(
              `SELECT EXISTS (
                 SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'orders' AND column_name = 'delivery_zone_id'
               ) AS exists`
            );
            if (zc[0]?.exists === true) {
              updateData.delivery_zone_id = resolved.zoneId;
              updateData.delivery_zone_name = resolved.zoneName;
              updateData.delivery_out_of_area = resolved.outOfArea;
              updateData.delivery_fee = resolved.fee;
            }
          } catch {
            /* sin columnas: se sigue sin persistir la zona */
          }
        }
      }
      if (payment_status !== undefined) {
        updateData.payment_status = payment_status;
        if (payment_status === "paid") updateData.paid_at = new Date().toISOString();
      }

      // Cobrar al retirar: el cobro real sella medio/pago junto con la entrega
      // (la caja se estampa más abajo con el bloque de `paid_at`).
      if (charge) {
        updateData.payment_status = "paid";
        updateData.paid_at = new Date().toISOString();
        updateData.payment_method = charge.method;
        if (!charge.payments && charge.method === "efectivo" && charge.tendered != null) {
          try {
            const cc = await tx.query<{ exists: boolean }>(
              `SELECT EXISTS (
                 SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'orders' AND column_name = 'cash_amount'
               ) AS exists`
            );
            if (cc[0]?.exists === true) updateData.cash_amount = charge.tendered;
          } catch {
            /* sin columna: el vuelto no queda en el pedido */
          }
        }
        if (!charge.payments && charge.method === "transferencia" && charge.bankAccountId) {
          try {
            const bc = await tx.query<{ exists: boolean }>(
              `SELECT EXISTS (
                 SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'orders' AND column_name = 'bank_account_id'
               ) AS exists`
            );
            if (bc[0]?.exists === true) updateData.bank_account_id = charge.bankAccountId;
          } catch {
            /* sin columna: el cobro queda sin cuenta (solo consolidado) */
          }
        }
      }

      // Confirmación de peso (pesables): sella la fecha y, si el pedido era de
      // transferencia con vencimiento, el plazo del cliente arranca recién acá
      // (el total real recién existe después de pesar).
      if (weightConfirmFlag) {
        try {
          const wc = await tx.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'weight_confirmed_at'
             ) AS exists`
          );
          if (wc[0]?.exists === true) {
            updateData.weight_confirmed_at = new Date().toISOString();
            const expiryH = Number(fullVendor?.transfer_expiry_hours) || 0;
            if (expiryH > 0 && expiryH <= 168 && currentOrder.payment_method === "transferencia") {
              const dc = await tx.query<{ exists: boolean }>(
                `SELECT EXISTS (
                   SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'orders' AND column_name = 'transfer_deadline_at'
                 ) AS exists`
              );
              if (dc[0]?.exists === true) {
                updateData.transfer_deadline_at = new Date(Date.now() + expiryH * 3_600_000).toISOString();
              }
            }
          }
        } catch {
          /* sin migración: se salta el sello (el flujo sigue tolerante) */
        }
      }

      // Modificación de ítems: los precios/total se recalculan server-side
      // (desde la DB, no desde el body) para que el pedido quede coherente y
      // el cliente no pueda forzar un precio.
      if (isModifyOnly && rawItems !== undefined) {
        // Los ítems llegan en formato OrderItem (product_id/variant_id). Se
        // normalizan a la forma que espera resolveOrderPricing (offerId/variantId).
        const priceItems = (Array.isArray(rawItems) ? rawItems : []).map((i: any) => ({
          offerId: i.offerId ?? i.product_id ?? null,
          variantId: i.variantId ?? i.variant_id ?? null,
          qty: i.qty ?? 1,
          modifiers: i.modifiers ?? undefined,
        }));
        const pricing = await resolveOrderPricing({
          tx,
          vendorId: vendor.id,
          items: priceItems,
          method: currentOrder.method,
          deliveryFee: fullVendor?.delivery_fee,
          freeDeliveryMin: fullVendor?.free_delivery_min,
          // Cobrar al retirar: el medio provisorio guardado es "efectivo" pero
          // todavía no hay medio — sin descuento de efectivo al recalcular.
          paymentMethod:
            currentOrder.pay_at_pickup === true && currentOrder.payment_status === "pending"
              ? "transferencia"
              : currentOrder.payment_method,
          cashDiscountPct: fullVendor?.cash_discount_pct ?? null,
          // El comercio edita el peso real: la balanza manda, sin paso/mínimo.
          skipWeightRules: true,
        });
        updateData.items = JSON.stringify(pricing.items);
        updateData.total = pricing.total;
        updateData.cash_discount = pricing.cashDiscount;
        updateData.cash_pct = pricing.cashPct;
        // Descuento por promo (migrate-promo-discount.sql, tolerante sin aplicar).
        try {
          const pc = await tx.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'promo_discount'
             ) AS exists`
          );
          if (pc[0]?.exists === true) updateData.promo_discount = pricing.promoDiscount;
        } catch {
          /* sin columna: la promo sigue cocinada en el precio */
        }
        // Tolerante a migración de volumen sin aplicar.
        try {
          const col = await tx.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'volume_discount'
             ) AS exists`
          );
          if (col[0]?.exists === true) updateData.volume_discount = pricing.volumeDiscount;
        } catch {
          /* sin columna: se sigue sin persistir el detalle */
        }

        // Re-stock del pedido viejo + reserva del nuevo (canales que reservan
        // stock al crear: app y mostrador; mesa nunca reserva).
        // Por peso (kg) nunca toca stock (evita 22P02 con decimales).
        if (currentOrder.channel === "app" || currentOrder.channel === "mostrador") {
          // Por peso (kg) nunca toca stock — EXCEPTO productos "cuento
          // paquetes" (envasado): 1 paquete por línea, como en la venta.
          const restock = await stockItemsForMovement(tx, vendor.id, currentOrder.items as OrderItem[]);
          const reserve = await stockItemsForMovement(tx, vendor.id, pricing.items as OrderItem[]);
          const returnedStock: StockMove[] = await adjustStockForItems(tx, restock, "increment");
          const reservedStock: StockMove[] = await adjustStockForItems(tx, reserve, "decrement");
          for (const m of returnedStock) {
            await logStockMovement(tx, { vendorId: vendor.id, product_id: m.product_id, variant_id: m.variant_id, qty_delta: m.qty, reason: "devolucion", ref_order: params.id });
          }
          for (const m of reservedStock) {
            await logStockMovement(tx, { vendorId: vendor.id, product_id: m.product_id, variant_id: m.variant_id, qty_delta: -m.qty, reason: "venta", ref_order: params.id });
          }
        }
        // Ítems nuevos = producción nueva: se resetea el tildado de cocina.
        if (hasKitchenCol) {
          updateData.kitchen_done = JSON.stringify(
            Array.from({ length: pricing.items.length }, () => false)
          );
        }
        // Cobrar al retirar: si estaba listo para retirar, vuelve a
        // preparación — se re-empaqueta y se reimprime el talón antes de cobrar.
        if (payPickupEditable && currentOrder.status === "ready") {
          updateData.status = "preparing";
          statusRevertedToPreparing = true;
        }
      }

      // Tildado de cocina (KDS acumulativo): se normaliza al largo de items.
      if (isKitchenOnly) {
        const itemsLen = (currentOrder.items || []).length;
        if (toggleItem !== undefined && (toggleItem as number) >= itemsLen) {
          throw new PricingError("Ítem inválido");
        }
        const base = Array.isArray(currentOrder.kitchen_done)
          ? currentOrder.kitchen_done
          : [];
        // Legacy: ítems con `done` embebido cuentan como tildados.
        const normalized: boolean[] = Array.from({ length: itemsLen }, (_, i) =>
          i < base.length ? base[i] === true : (currentOrder.items?.[i] as { done?: boolean } | undefined)?.done === true
        );
        if (toggleItem !== undefined) {
          normalized[toggleItem as number] = !normalized[toggleItem as number];
        } else {
          const incoming = rawKitchenDone as unknown[];
          for (let i = 0; i < normalized.length; i++) {
            if (i < incoming.length) normalized[i] = incoming[i] === true;
          }
        }
        updateData.kitchen_done = JSON.stringify(normalized);
      }

      // Registro de COBRO del efectivo online: los pedidos app pagados en
      // efectivo/"coordinar" nacen con payment_status='paid' pero sin
      // `paid_at` (solo se sellaba al marcar pagado, que en la UI es
      // exclusivo de transferencias) → la Caja no los veía NUNCA. Al
      // completar el pedido (entregado/retirado: la plata ya está junta) se
      // sella la fecha, así la venta entra a la Caja y al puente
      // vendido/cobrado. Los ya pagados por MP/transferencia no se tocan.
      if (
        status === "completed" &&
        currentOrder.paid_at == null &&
        currentOrder.payment_status === "paid" &&
        currentOrder.is_preview !== true
      ) {
        updateData.paid_at = new Date().toISOString();
      }

      // Multi-caja: si este PATCH sella el cobro (marcar pagado o completar
      // efectivo online), estampa la caja que entrega (body.cashBoxId o la
      // default). Tolerante a migración sin aplicar.
      if (updateData.paid_at != null && currentOrder.is_preview !== true) {
        try {
          const bc = await tx.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'cash_box_id'
             ) AS exists`
          );
          if (bc[0]?.exists === true) {
            const box = await resolveRequestedCashBox(
              vendor.id,
              typeof (body as any)?.cashBoxId === "string"
                ? (body as any).cashBoxId
                : typeof (body as any)?.cash_box_id === "string"
                  ? (body as any).cash_box_id
                  : null
            );
            if (box.id) updateData.cash_box_id = box.id;
          }
        } catch {
          /* sin columna: el cobro queda sin caja (solo consolidado) */
        }
      }

      const setClauses: string[] = [];
      const values: unknown[] = [params.id, vendor.id];
      let idx = 3;
      for (const [key, val] of Object.entries(updateData)) {
        setClauses.push(`${key} = $${idx}`);
        values.push(val);
        idx++;
      }
      if (setClauses.length === 0) {
        throw new PricingError("Nada para actualizar");
      }

      const orderRows = await tx.query<Record<string, unknown>>(
        `UPDATE orders SET ${setClauses.join(", ")} WHERE id = $1 AND vendor_id = $2 RETURNING ${RETURN_COLUMNS}`,
        values
      );
      if (orderRows.length === 0) {
        return null;
      }

      if (status) {
        await tx.queryVoid(
          `INSERT INTO order_status_log (order_id, status) VALUES ($1, $2)`,
          [params.id, status]
        );
      }
      if (statusRevertedToPreparing) {
        await tx.queryVoid(
          `INSERT INTO order_status_log (order_id, status) VALUES ($1, 'preparing')`,
          [params.id]
        );
      }

      // Cobrar al retirar con desglose: las filas del pago combinado entran en
      // la MISMA transacción que la entrega (nunca cobro sin desglose). Con
      // medio único no hay filas: la Caja cae al `payment_method` sellado.
      if (charge?.payments && charge.payments.length > 0) {
        await insertOrderPayments(tx, {
          vendorId: vendor.id,
          cashBoxId:
            (typeof updateData.cash_box_id === "string" ? updateData.cash_box_id : null) ??
            currentOrder.cash_box_id ??
            null,
          orderId: params.id,
          payments: charge.payments,
          clientKey: null,
          createdBy: (vendor as any)?.user_id ?? null,
        });
        try {
          const pv = await tx.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'paid_via_payments'
             ) AS exists`
          );
          if (pv[0]?.exists === true) {
            await tx.queryVoid(`UPDATE orders SET paid_via_payments = true WHERE id = $1`, [params.id]);
          }
        } catch {
          /* sin columna: las filas igual alimentan la Caja por medio */
        }
      }

      // Cancelación/rechazo: reposición del stock reservado al crear el pedido
      // (app y mostrador reservan; mesa nunca reservó; los pedidos de prueba
      // tampoco descontaron → no hay nada que reponer).
      if (status === "cancelled" && (currentOrder.channel === "app" || currentOrder.channel === "mostrador") && currentOrder.is_preview !== true) {
        const updatedItems = ((orderRows[0].items as OrderItem[] | null) ?? currentOrder.items) || [];
        // Por peso (kg) nunca tocó stock → no se repone (evita 22P02).
        const returnedStock: StockMove[] = await adjustStockForItems(tx, await stockItemsForMovement(tx, vendor.id, updatedItems), "increment");
        for (const m of returnedStock) {
          await logStockMovement(tx, { vendorId: vendor.id, product_id: m.product_id, variant_id: m.variant_id, qty_delta: m.qty, reason: "devolucion", ref_order: params.id });
        }
      }

      // CRM: la compra cancelada sale del libro (solo pedidos con cliente real:
      // app y mostrador delivery; mesa/mostrador-retiro nunca generaron ficha).
      if (status === "cancelled" && currentOrder.customer_phone) {
        const hasCustomerRow =
          currentOrder.channel === "app" ||
          (currentOrder.channel === "mostrador" && currentOrder.method === "delivery");
        if (hasCustomerRow && !currentOrder.customer_phone.startsWith("lid:")) {
          await decrementCustomerFromOrder(tx, vendor.id, {
            phone: currentOrder.customer_phone,
            total: currentOrder.total,
          });
        }
      }

      // Venta cancelada: los códigos emitidos por este pedido se anulan
      // (si ya se canjearon, quedan como están: el saldo usado no vuelve).
      if (status === "cancelled" && currentOrder.is_preview !== true) {
        try {
          const { voidGiftcardsForOrder } = await import("@/lib/giftcards");
          await voidGiftcardsForOrder(tx, { vendorId: vendor.id, orderId: params.id, note: "venta cancelada" });
        } catch {
          /* best-effort */
        }
      }

      // Emisión automática de giftcards vendidas (F2): al completar el pedido
      // o al marcarlo cobrado (cubre transferencia/efectivo online). Solo en
      // transición (no re-emite lo ya emitido: idempotente por unidad).
      // Preview nunca emite. Best-effort + log: la venta queda igual y se
      // puede emitir a mano desde el detalle.
      const justCompleted = status === "completed" && currentOrder.status !== "completed";
      const justPaid = payment_status === "paid" && currentOrder.payment_status !== "paid";
      if ((justCompleted || justPaid) && currentOrder.is_preview !== true) {
        try {
          const { issueGiftcardsForOrder } = await import("@/lib/giftcards");
          const patchedItems = ((orderRows[0].items as OrderItem[] | null) ?? currentOrder.items) || [];
          await issueGiftcardsForOrder(tx, {
            vendorId: vendor.id,
            orderId: params.id,
            items: patchedItems as any[],
            customerName: ((orderRows[0].customer_name as string | null) ?? currentOrder.customer_name) as string | null,
            customerPhone: ((orderRows[0].customer_phone as string | null) ?? currentOrder.customer_phone) as string | null,
            isPreview: false,
            note: `Pedido #${(orderRows[0].pickup_number as number | null) ?? params.id.slice(0, 8)}`,
          });
        } catch (e) {
          const { logApiError } = await import("@/lib/api-error");
          logApiError("orders-patch/giftcard-issue", e);
        }
      }

      return orderRows[0];
    });
  } catch (e) {
    if (e instanceof OutOfStockError) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    if (e instanceof PricingError) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    throw e;
  }

  if (!order) {
    return NextResponse.json({ error: "Error al actualizar" }, { status: 500 });
  }

  // Notificaciones al cliente solo tienen sentido cuando hay un cliente real
  // esperando novedades (online o mostrador→delivery). Mesa y mostrador-retiro
  // son presenciales y guardan el WhatsApp del propio comercio.
  const isCounterPickup =
    currentOrder.channel === "mesa" ||
    (currentOrder.channel === "mostrador" && order.method !== "delivery");

  // Confirmación de peso (pesables): aviso al cliente con el total real y link
  // de seguimiento (ahí puede pagar con MP si el cobro era online).
  if (weightConfirmFlag && order.customer_phone && !isCounterPickup && !order.is_preview) {
    try {
      const phoneVariants = phoneVariantsAR(order.customer_phone as string);
      const customerProfile = await queryOne<{ id: string; email: string | null }>(
        `SELECT id, email FROM profiles
         WHERE regexp_replace(phone, '[^0-9]', '', 'g') = ANY($1)
            OR regexp_replace(whatsapp, '[^0-9]', '', 'g') = ANY($1)
         LIMIT 1`,
        [phoneVariants]
      );
      if (customerProfile) {
        const estTotal = Number(currentOrder.weight_estimated_total) || 0;
        const realTotal = Number(order.total) || 0;
        const diffBig = estTotal > 0 && Math.abs(realTotal - estTotal) / estTotal > 0.001;
        const title = "⚖️ Peso confirmado";
        const body = `${fullVendor?.store_name || "El comercio"} confirmó el peso de tu pedido: total ${diffBig ? "real" : ""} $${realTotal.toLocaleString("es-AR")}${diffBig ? ` (estimado $${estTotal.toLocaleString("es-AR")})` : ""}. Ya podés pagarlo${currentOrder.payment_method === "mercadopago" ? " desde el seguimiento con Mercado Pago" : ""}.`;
        await queryMany<Record<string, unknown>>(
          `INSERT INTO notifications (user_id, title, body, type, link)
           VALUES ($1, $2, $3, $4, $5)`,
          [customerProfile.id, title, body, "order", order.track_token ? `/seguimiento/${order.track_token}` : "/mis-pedidos"]
        );
        await sendPushToUser(customerProfile.id, {
          title,
          body,
          link: order.track_token ? `/seguimiento/${order.track_token}` : "/mis-pedidos",
        });
      }
    } catch {
      // best-effort: la confirmación queda igual
    }
  }

  // WhatsApp AUTOMÁTICO al confirmar el peso: "preparado y pesado" + total real
  // + datos para pagar (link MP / alias-CBU / efectivo / coordinar según el
  // método que eligió el cliente en el checkout). Best-effort: sin el bot
  // conectado la confirmación queda igual y el panel ofrece el reenvío manual
  // (wa.me con el texto).
  let weighedWa: { ok: boolean; sent?: boolean; text?: string; error?: string } | null = null;
  if (weightConfirmFlag && order.customer_phone && !isCounterPickup && !order.is_preview) {
    weighedWa = await sendWeighedOrder({ vendorId: vendor.id, orderId: params.id }).catch(() => ({
      ok: false,
      error: "No se pudo enviar el WhatsApp",
    }));
  }

  const pushText = customerNotificationText(
    status,
    isRetailVendor({ vertical: fullVendor?.vertical ?? null }) || (fullVendor?.vertical === "estetica" || fullVendor?.vertical === "salud" || fullVendor?.vertical === "taller"),
    fullVendor?.store_name,
    Number(order.total),
    order.pickup_number as number | null,
    status === "cancelled" ? cancel_reason ?? null : null,
    status === "sent" &&
      (currentOrder as any)?.payment_method === "efectivo" &&
      Number((currentOrder as any)?.cash_amount) > 0
      ? Number((currentOrder as any).cash_amount)
      : null
  );

  if (order && pushText && order.customer_phone && !isCounterPickup) {
    try {
      const phoneVariants = phoneVariantsAR(order.customer_phone as string);
      const customerProfile = await queryOne<{ id: string; email: string | null }>(
        `SELECT id, email FROM profiles
         WHERE regexp_replace(phone, '[^0-9]', '', 'g') = ANY($1)
            OR regexp_replace(whatsapp, '[^0-9]', '', 'g') = ANY($1)
         LIMIT 1`,
        [phoneVariants]
      );

      if (customerProfile) {
        const { title, body } = pushText;

        await queryMany<Record<string, unknown>>(
          `INSERT INTO notifications (user_id, title, body, type, link)
           VALUES ($1, $2, $3, $4, $5)`,
          [customerProfile.id, title, body, "order", "/mis-pedidos"]
        );

        await sendPushToUser(customerProfile.id, { title, body, link: "/mis-pedidos" });

        if (status === "completed" && customerProfile.email) {
          const baseUrl = getSiteUrl();
          const reviewUrl = `${baseUrl}/tienda/${fullVendor?.slug || ""}`;
          const { subject, html } = reviewRequestEmail(fullVendor?.store_name || "tu pedido", reviewUrl);
          await sendEmail({ to: customerProfile.email, subject, html });
        }
      }
    } catch {
      // Notification is best-effort, don't fail the request
    }
  }

  // WhatsApp (bot): envío automático SOLO para "listo para retirar" (ready+pickup)
  // y "envío a domicilio" (sent+delivery). El "aceptado" se manda manual desde
  // el panel (botón "Avisar recibido/confirmado") para no spamear. Todo
  // best-effort: sin el bot conectado el flow sigue igual que siempre.
  const isOnRoadEvent = status === "sent" && order.method === "delivery";
  const isReadyEvent = status === "ready" && order.method === "pickup";
  // Configurabilidad: si el comercio desactivó los avisos automáticos
  // (vendors.wa_auto_notify = false), no se envía nada automáticamente.
  let autoNotify = true;
  try {
    const vrow = await queryOne<{ wa_auto_notify: boolean | null }>(
      `SELECT wa_auto_notify FROM vendors WHERE id = $1 LIMIT 1`,
      [vendor.id]
    );
    if (vrow && vrow.wa_auto_notify === false) autoNotify = false;
  } catch {
    /* columna sin migrar: se asume activado */
  }
  const hasRealPhone = typeof order.customer_phone === "string" && !!order.customer_phone && !(order.customer_phone as string).startsWith("lid:");
  if (
    (isOnRoadEvent || isReadyEvent) &&
    autoNotify &&
    !isCounterPickup &&
    hasRealPhone
  ) {
    try {
      const nro = order.pickup_number != null ? `Nro. ${order.pickup_number}` : `#${params.id.slice(0, 8)}`;
      const link = typeof order.track_token === "string" && order.track_token
        ? ` Seguí tu pedido acá: ${getSiteUrl()}/seguimiento/${order.track_token}`
        : "";
      const store = fullVendor?.store_name || "el comercio";
      const addr = fullVendor?.address ? ` Nos encontrás en ${fullVendor.address}.` : "";
      const text = isOnRoadEvent
        ? `🛵 ¡Tu pedido ${nro} va en camino! (${store}).${link}`
        : `🛍️ ¡Tu pedido ${nro} está listo para retirar! Pasá a buscarlo por *${store}*.${addr}`;
      const wabotUrl = (process.env.WABOT_URL || "http://wabot:8792").replace(/\/$/, "");
      await fetch(`${wabotUrl}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.WA_BOT_SECRET || ""}` },
        body: JSON.stringify({
          vendorId: vendor.id,
          waId: order.customer_phone,
          text,
          orderId: params.id,
          noState: true, // eventos de pedido: no tocan la máquina del chat del bot
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      // best-effort: sin el bot conectado el flow sigue igual
    }
  }

  return NextResponse.json({ order, weighed_wa: weighedWa, payments: charge?.payments ?? null });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;

  const { vendor } = await getVendorByRequest(request);
  if (!vendor) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const order = await queryOne<{ id: string; channel: string; status: string; items: OrderItem[] | null; is_preview: boolean | null }>(
    `SELECT id, channel, status, items, is_preview FROM orders WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
    [params.id, vendor.id]
  );
  if (!order) {
    return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 });
  }

  await withTransaction(async (tx) => {
    // Reponer stock reservado: si el pedido no está en estado terminal
    // (cancelado ya repuso al cancelar; completado ya vendió el stock).
    // Los pedidos de prueba nunca descontaron: nada que reponer.
    if (
      (order.channel === "app" || order.channel === "mostrador") &&
      order.status !== "completed" &&
      order.status !== "cancelled" &&
      order.is_preview !== true &&
      order.items &&
      order.items.length > 0
    ) {
      // Por peso (kg) nunca tocó stock → no se repone (evita 22P02).
      const returnedStock: StockMove[] = await adjustStockForItems(tx, await stockItemsForMovement(tx, vendor.id, (order.items || []) as OrderItem[]), "increment");
      for (const m of returnedStock) {
        await logStockMovement(tx, { vendorId: vendor.id, product_id: m.product_id, variant_id: m.variant_id, qty_delta: m.qty, reason: "devolucion", ref_order: params.id });
      }
    }
    // Códigos emitidos por la venta: se anulan antes de borrar el pedido.
    if (order.is_preview !== true) {
      try {
        const { voidGiftcardsForOrder } = await import("@/lib/giftcards");
        await voidGiftcardsForOrder(tx, { vendorId: vendor.id, orderId: params.id, note: "venta borrada" });
      } catch {
        /* best-effort */
      }
    }
    await tx.queryVoid(`DELETE FROM orders WHERE id = $1 AND vendor_id = $2`, [params.id, vendor.id]);
  });

  return NextResponse.json({ ok: true });
}