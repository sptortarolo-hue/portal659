import { gateRequest, gateError } from "@/lib/subscription-gate";
import {
  hasOrderPaymentsTable,
  insertOrderPayments,
  normalizeSplitPayments,
  primaryMethod,
  SPLIT_METHODS,
  type SplitPayment,
} from "@/lib/order-payments";
import { queryOne, queryMany, withTransaction } from "@/lib/db";
import { cashDiscountForItems, normalizeCashPct } from "@/lib/cash-discount";
import { resolveOrderPricing, PricingError, type IncomingOrderItem, type ResolvedPricing } from "@/lib/pricing";
import { getOpenShift } from "@/lib/cash-closing";
import { resolveRequestedCashBox } from "@/lib/cash-boxes-server";
import {
  claimSyncKey,
  findMissingSyncKeys,
  getOfflineSyncCaps,
  normalizeClientKey,
  releaseSyncKey,
  storeSyncResult,
} from "@/lib/sync-idempotency";
import { NextResponse } from "next/server";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await gateRequest(request, { allowStaff: true });
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("mesas")) {
    return NextResponse.json({ error: "Las mesas forman parte del plan Gestión integral" }, { status: 403 });
  }
  // vendorId capturado: el narrowing del gate no entra a funciones anidadas.
  const vendorId = gate.vendor.id;

  const body = await request.json().catch(() => ({}));
  const cashBox = await resolveRequestedCashBox(
    gate.vendor.id,
    typeof body?.cashBoxId === "string" ? body.cashBoxId : typeof body?.cash_box_id === "string" ? body.cash_box_id : null
  );

  // Idempotencia del sync offline (Fase 0): el claim va ANTES del gate de
  // turno — reintentar un cierre ya aplicado tras cerrar la caja devuelve
  // el resultado guardado, no un 409 shift_required que lo marque muerto.
  const caps = await getOfflineSyncCaps();
  const clientKey = caps.syncTable ? normalizeClientKey(body?.client_key) : null;
  if (clientKey) {
    const claimed = await withTransaction(async (tx) =>
      claimSyncKey(tx, gate.vendor.id, clientKey, "table_close")
    );
    if (!claimed.fresh) {
      if (claimed.inProgress || !claimed.result) {
        return NextResponse.json(
          { error: "Sincronización en curso, reintentá en unos segundos", code: "sync_in_progress" },
          { status: 409 }
        );
      }
      return NextResponse.json({ ...(claimed.result as Record<string, unknown>), dedup: true });
    }
  }
  const abortClaim = async () => {
    if (!clientKey) return;
    try {
      await withTransaction(async (tx) => releaseSyncKey(tx, gate.vendor.id, clientKey));
    } catch {
      /* best-effort */
    }
  };

  // Switch "exigir caja abierta": sin turno abierto de ESTA caja no se cobra
  // la mesa (cargar consumiciones sigue permitido; solo el cobro exige turno).
  if (gate.vendor.require_open_shift === true) {
    const shift = await getOpenShift(gate.vendor.id, cashBox.id);
    if (!shift) {
      await abortClaim();
      return NextResponse.json(
        { error: `Abrí la caja ${cashBox.name} para cobrar la mesa`, code: "shift_required" },
        { status: 409 }
      );
    }
  }

  const { id } = await params;
  const paymentMethod = ["efectivo", "transferencia", "tarjeta", "mixto", "whatsapp"].includes(body?.paymentMethod)
    ? body.paymentMethod
    : "efectivo";
  // "¿Con cuánto paga?" (mesa, efectivo). Opcional y tolerante: se valida
  // contra el total REAL recién re-resuelto (cash + volumen + manual); si no
  // alcanza o no es efectivo, se ignora.
  const cashAmountIn = Number(body?.cashAmount);
  // Pago combinado: desglose que manda el panel (contra el SALDO de la
  // mesa). Se normaliza más abajo, cuando se conoce el total real.
  const paymentsRaw = body?.payments;
  // Pago combinado (split) + cuánto ya se cobró en parciales de esta mesa:
  // el cierre solo registra el SALDO, así la Caja no cuenta dos veces la
  // plata que ya entró al cajón (los parciales se cuentan por su fecha).
  const hasPaymentsTable = await hasOrderPaymentsTable();
  let hasBankAccountCol = false;
  try {
    const col = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'bank_account_id') AS exists`
    );
    hasBankAccountCol = col?.exists === true;
  } catch {
    hasBankAccountCol = false;
  }

  // Descuento manual al cobrar ($ o % con motivo). Si no viene, se conserva
  // el ya guardado en cada cuenta (recalculado sobre la cuenta final).
  type ManualDiscountIn = { kind: "amount" | "percent"; value: number; reason: string | null };
  let closeManualIn: ManualDiscountIn | null = null;
  const mdRaw = (body as any)?.manualDiscount;
  if (mdRaw != null && typeof mdRaw === "object") {
    const kind = mdRaw.kind === "percent" ? "percent" : mdRaw.kind === "amount" ? "amount" : null;
    const value = Number(mdRaw.value);
    const reason = String(mdRaw.reason || "").trim().slice(0, 120) || null;
    if (kind && Number.isFinite(value) && value > 0) {
      if (kind === "percent" && value > 100) {
        return NextResponse.json({ error: "El porcentaje no puede superar el 100%" }, { status: 400 });
      }
      closeManualIn = { kind, value, reason };
    } else {
      return NextResponse.json({ error: "Descuento manual inválido" }, { status: 400 });
    }
  }

  // Gate causal del cierre: solo es válido si las consumiciones previas ya
  // están sincronizadas. El cliente offline manda expected_keys
  // (client_keys de lo cargado en la mesa); si falta alguna, responde 409
  // `sync_pending` para que las sincronice primero. (El claim/dedup ya
  // corrió arriba, antes del gate de turno.)
  const expectedKeys =
    caps.syncTable && caps.ordersClientKey && Array.isArray(body?.expected_keys)
      ? (body.expected_keys as unknown[])
          .filter((k): k is string => typeof k === "string")
          .map((k) => k.trim().slice(0, 64))
          .filter(Boolean)
          .slice(0, 100)
      : [];

  const table = await queryOne<Record<string, any>>(
    `SELECT id, name, status FROM tables WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
    [id, gate.vendor.id]
  );

  if (!table) { await abortClaim(); return NextResponse.json({ error: "Mesa no encontrada" }, { status: 404 }); }
  if (table.status !== "ocupada") {
    await abortClaim();
    return NextResponse.json({ error: "La mesa está libre" }, { status: 400 });
  }

  // Plata que ya entró por cobros parciales de esta mesa (se cuentan por su
  // propia fecha en la Caja: el cierre solo registra el saldo).
  let paidParcial = 0;
  if (hasPaymentsTable) {
    try {
      const prows = await queryMany<{ sum: number | string }>(
        `SELECT COALESCE(SUM(amount), 0) AS sum FROM table_payments WHERE vendor_id = $1 AND table_id = $2`,
        [vendorId, table.id]
      );
      paidParcial = Math.round((Number(prows[0]?.sum) || 0) * 100) / 100;
    } catch {
      paidParcial = 0;
    }
  }

  if (expectedKeys.length > 0) {
    const missing = await findMissingSyncKeys(gate.vendor.id, expectedKeys);
    if (missing.length > 0) {
      await abortClaim();
      return NextResponse.json(
        {
          error: "Hay consumiciones sin sincronizar en esta mesa. Sincronizalas antes de cerrar.",
          code: "sync_pending",
          missing,
        },
        { status: 409 }
      );
    }
  }

  const orders = await queryMany<Record<string, any>>(
    `SELECT id, total, status, paid_at, items FROM orders WHERE vendor_id = $1 AND table_id = $2 AND closed_at IS NULL AND status <> 'cancelled'`,
    [gate.vendor.id, table.id]
  );

  const list = orders || [];

  // Al cerrar se re-resuelve cada cuenta con la misma regla que el canal
  // app (precios de DB + volumen + cash sobre neto con combine_cash). Si una
  // cuenta no resuelve (ej: producto dado de baja a mitad del servicio), esa
  // cuenta cae al cálculo legacy (cash sobre lo guardado) sin frenar el cierre.
  const cashPct = paymentMethod === "efectivo" ? normalizeCashPct((gate.vendor as any).cash_discount_pct) : 0;
  let cashDiscountTotal = 0;
  let volumeDiscountTotal = 0;
  let manualDiscountTotal = 0;
  let promoDiscountTotal = 0;
  type ManualApplied = { amount: number; kind: string | null; reason: string | null; value: number | null };
  const perOrder = new Map<string, { cashPct: number; cashDiscount: number; total: number; items: unknown[]; volumeDiscount: number; promoDiscount: number; manual: ManualApplied }>();
  const noManual: ManualApplied = { amount: 0, kind: null, reason: null, value: null };

  let hasVolumeCol = false;
  try {
    const vc = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'orders' AND column_name = 'volume_discount'
       ) AS exists`
    );
    hasVolumeCol = vc?.exists === true;
  } catch {
    hasVolumeCol = false;
  }

  let hasManualCol = false;
  // Descuento por promo (migrate-promo-discount.sql, tolerante sin aplicar).
  let hasPromoDiscountCol = false;
  try {
    const pc = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'orders' AND column_name = 'promo_discount'
       ) AS exists`
    );
    hasPromoDiscountCol = pc?.exists === true;
  } catch {
    hasPromoDiscountCol = false;
  }
  // Caja física del cierre (multi-caja, tolerante sin aplicar).
  let hasCashBoxCol = false;
  try {
    const bc = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'orders' AND column_name = 'cash_box_id'
       ) AS exists`
    );
    hasCashBoxCol = bc?.exists === true;
  } catch {
    hasCashBoxCol = false;
  }
  try {
    const mc = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'orders' AND column_name = 'manual_discount'
       ) AS exists`
    );
    hasManualCol = mc?.exists === true;
  } catch {
    hasManualCol = false;
  }
  // Descuento manual guardado por cuenta (para conservarlo si el cierre no
  // trae uno nuevo). Tolerante a migración sin aplicar.
  const storedManual = new Map<string, ManualDiscountIn & { amount: number }>();
  if (hasManualCol && list.length > 0) {
    try {
      const mrows = await queryMany<{ id: string; manual_discount: unknown; manual_discount_kind: unknown; manual_discount_value: unknown; manual_discount_reason: unknown }>(
        `SELECT id, manual_discount, manual_discount_kind, manual_discount_value, manual_discount_reason FROM orders WHERE id = ANY($1)`,
        [list.map((o) => o.id)]
      );
      for (const m of mrows || []) {
        const sk = m?.manual_discount_kind === "percent" ? "percent" : m?.manual_discount_kind === "amount" ? "amount" : null;
        const sv = Number(m?.manual_discount_value);
        if (sk && Number.isFinite(sv) && sv > 0) {
          storedManual.set(String(m.id), {
            kind: sk,
            value: sv,
            reason: m?.manual_discount_reason != null ? String(m.manual_discount_reason) : null,
            amount: Number(m?.manual_discount) || 0,
          });
        }
      }
    } catch {
      /* sin columnas: sin descuento guardado */
    }
  }

  const isUuid = (s: unknown): s is string =>
    typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  // pricing solo lee: basta un querier sobre el pool.
  const poolTx = {
    query: async <T extends Record<string, any>>(sql: string, params: unknown[] = []): Promise<T[]> =>
      queryMany<T>(sql, params),
  };

  // Legacy (cash sobre lo guardado) para la cuenta que no re-resuelva.
  // Conserva el descuento manual ya guardado; si el cierre trae uno nuevo se
  // aplica sobre el total guardado (caso raro: pricing falló igual).
  async function legacyCash(orderId: string, stored: any[], storedTotal: number): Promise<void> {
    const sm = storedManual.get(orderId);
    const md = closeManualIn ?? sm ?? null;
    const mdNew = md !== null && md !== sm;
    const base = Math.max(0, storedTotal);
    const mdAmount = !mdNew || !md ? 0 : md.kind === "percent" ? Math.min(base, round2((base * md.value) / 100)) : Math.min(base, round2(md.value));
    const keptManual: ManualApplied = mdNew && md
      ? { amount: mdAmount, kind: md.kind, reason: md.reason, value: md.value }
      : sm ? { amount: sm.amount, kind: sm.kind, reason: sm.reason, value: sm.value } : noManual;
    const keptTotal = mdNew ? Math.max(0, round2(storedTotal - mdAmount)) : storedTotal;
    if (cashPct <= 0) {
      perOrder.set(orderId, {
        cashPct: 0, cashDiscount: 0, total: keptTotal, items: stored, volumeDiscount: 0, promoDiscount: 0,
        manual: keptManual,
      });
      if (keptManual.amount > 0) manualDiscountTotal += keptManual.amount;
      return;
    }
    const ids = new Set<string>();
    for (const i of stored) {
      if (isUuid(i?.product_id)) ids.add(i.product_id);
    }
    const prows = ids.size
      ? await queryMany<{ id: string; promo_price: number | null; cash_discount_excluded: boolean | null }>(
          `SELECT id, promo_price, cash_discount_excluded FROM products WHERE vendor_id = $1 AND id = ANY($2)`,
          [vendorId, [...ids]]
        )
      : [];
    const pmap = new Map((prows || []).map((p) => [p.id, p]));
    const { cashDiscount } = cashDiscountForItems(
      stored.map((i: any) => {
        const p = i?.product_id ? pmap.get(String(i.product_id)) : undefined;
        const pack = Math.floor(Number(i?.pack_size || 0));
        return {
          unitPrice: Number(i?.price) || 0,
          qty: pack >= 2 ? Number(i.qty) / pack : Number(i?.qty) || 1,
          hasPromo: p ? p.promo_price != null : false,
          excluded: p?.cash_discount_excluded ?? null,
        };
      }),
      cashPct
    );
    const newTotal = Math.max(0, Math.round((keptTotal - cashDiscount) * 100) / 100);
    perOrder.set(orderId, {
      cashPct, cashDiscount, total: newTotal, items: stored, volumeDiscount: 0, promoDiscount: 0,
      manual: keptManual,
    });
    cashDiscountTotal += cashDiscount;
    if (keptManual.amount > 0) manualDiscountTotal += keptManual.amount;
  }

  type ResolvedOne = {
    o: Record<string, any>;
    pricing: ResolvedPricing;
    manualTotal: number;
    cashManual: number;
    items: Record<string, any>[];
    pricedPrep: boolean[];
  };
  const resolvedList: ResolvedOne[] = [];
  for (const o of list) {
    const stored: any[] = Array.isArray(o.items) ? o.items : [];
    const storedTotal = Number(o.total) || 0;
    try {
      const priced: IncomingOrderItem[] = [];
      const pricedPrep: boolean[] = [];
      const passthrough: any[] = [];
      for (const i of stored) {
        if (isUuid(i?.product_id)) {
          priced.push({ offerId: String(i.product_id), variantId: isUuid(i?.variant_id) ? String(i.variant_id) : undefined, qty: Number(i?.qty) || 1, modifiers: i?.modifiers });
          pricedPrep.push((i as any)?.requires_prep !== false);
        } else {
          passthrough.push(i);
        }
      }
      if (priced.length === 0) {
        await legacyCash(o.id, stored, storedTotal);
        continue;
      }
      const pricing = await resolveOrderPricing({
        tx: poolTx,
        vendorId,
        items: priced,
        method: "pickup",
        paymentMethod,
        cashDiscountPct: (gate.vendor as any)?.cash_discount_pct,
        // Cierre de mesa: mismo criterio que el mostrador (la balanza manda).
        skipWeightRules: true,
      });
      pricing.items.forEach((it, idx) => {
        (it as any).requires_prep = pricedPrep[idx] !== false;
      });
      const manualTotal = round2(
        passthrough.reduce((s, i) => s + (Number(i?.price) || 0) * (Number(i?.qty) || 1), 0)
      );
      const cashManual =
        paymentMethod === "efectivo"
          ? cashDiscountForItems(
              passthrough.map((i: any) => ({ unitPrice: Number(i?.price) || 0, qty: Number(i?.qty) || 1, hasPromo: false, excluded: null })),
              (gate.vendor as any)?.cash_discount_pct
            ).cashDiscount
          : 0;
      const items = [...(pricing.items as unknown as Record<string, any>[]), ...passthrough];
      resolvedList.push({ o, pricing, manualTotal, cashManual, items, pricedPrep });
    } catch (e) {
      if (!(e instanceof PricingError)) throw e;
      await legacyCash(o.id, stored, storedTotal);
    }
  }

  // Descuento manual: el del cierre se prorratea entre las cuentas según su
  // base (un monto fijo no se multiplica por cuenta); si no vino, cada cuenta
  // conserva el suyo recalculado sobre su base final.
  const bases = resolvedList.map((r) => Math.max(0, round2(r.pricing.subtotal - r.pricing.volumeDiscount + r.manualTotal)));
  const totalBase = round2(bases.reduce((s, b) => s + b, 0));
  let remaining = closeManualIn?.kind === "amount" ? round2(closeManualIn.value) : 0;
  resolvedList.forEach((r, idx) => {
    const isLast = idx === resolvedList.length - 1;
    const base = bases[idx];
    const md = closeManualIn ?? storedManual.get(r.o.id) ?? null;
    let mdAmount = 0;
    if (md) {
      if (closeManualIn && md.kind === "amount") {
        mdAmount = isLast
          ? Math.max(0, Math.min(base, remaining))
          : totalBase > 0 ? Math.min(base, round2((closeManualIn.value * base) / totalBase)) : 0;
        remaining = round2(remaining - mdAmount);
      } else if (md.kind === "percent") {
        mdAmount = Math.min(base, round2((base * md.value) / 100));
      } else {
        mdAmount = Math.min(base, round2(md.value));
      }
    }
    const total = Math.max(0, round2(r.pricing.total + r.manualTotal - r.cashManual - mdAmount));
    const cashDiscount = round2(r.pricing.cashDiscount + r.cashManual);
    const manual: ManualApplied = md
      ? { amount: mdAmount, kind: md.kind, reason: md.reason, value: md.value }
      : noManual;
    perOrder.set(r.o.id, { cashPct: r.pricing.cashPct, cashDiscount, total, items: r.items, volumeDiscount: r.pricing.volumeDiscount, promoDiscount: r.pricing.promoDiscount, manual });
    cashDiscountTotal += cashDiscount;
    volumeDiscountTotal += r.pricing.volumeDiscount;
    promoDiscountTotal += r.pricing.promoDiscount;
    manualDiscountTotal += mdAmount;
  });

  // Total a cobrar: suma de las cuentas re-resueltas.
  const total = [...perOrder.values()].reduce((s, d) => s + d.total, 0);
  // "¿Con cuánto paga?": el vuelto no se guarda por pedido (cada cuenta de la
  // mesa tiene su propio total: un "vuelto" por cuenta mentiría en el
  // detalle). Viaja al panel para mostrarlo y al ticket fiscal del cierre.
  const cashAmountFinal =
    paymentMethod === "efectivo" && Number.isFinite(cashAmountIn) && cashAmountIn > 0 && cashAmountIn >= total - 0.001
      ? Math.round(cashAmountIn * 100) / 100
      : null;
  const cashChangeFinal =
    cashAmountFinal != null ? Math.round(Math.max(0, cashAmountFinal - total) * 100) / 100 : 0;
  // Pago combinado del cierre: el desglose se arma contra el SALDO (total
  // menos lo ya cobrado en parciales). Si el panel no manda split, un cierre
  // con un medio simple también se registra como fila: así la Caja cuadra
  // con el medio que realmente se usó al cerrar (hoy las consumiciones
  // arrastraban el medio de cuando se cargaron).
  const remainder = Math.max(0, Math.round((total - paidParcial) * 100) / 100);
  // 1) el desglose que manda el panel (contra el saldo),
  // 2) si no hay desglose: cierre todo-efectivo con "¿con cuánto paga?"
  //    (el tender viaja en la fila para el ticket), y
  // 3) si tampoco: un cierre con medio simple también deja fila, para que
  //    la Caja cuadre con el medio usado al cerrar.
  const splitFromClient =
    hasPaymentsTable && remainder > 0.01 ? normalizeSplitPayments(paymentsRaw, remainder) : null;
  const closeSplit: SplitPayment[] | null =
    splitFromClient ??
    (hasPaymentsTable && remainder > 0.01 && paymentMethod === "efectivo" && cashAmountIn >= remainder - 0.001
      ? [{ method: "efectivo", amount: remainder, tendered: Math.round(cashAmountIn * 100) / 100 }]
      : hasPaymentsTable && remainder > 0.01 && SPLIT_METHODS.includes(paymentMethod)
        ? [{ method: paymentMethod, amount: remainder, tendered: null, bankAccountId: (body as any)?.bankAccountId || null }]
        : null);
  // Vuelto de la parte en efectivo del cierre (incluye el "entregó" tipeado).
  const closeCashRow = closeSplit?.find((p) => p.method === "efectivo") ?? null;
  const primaryMethodDb = closeSplit ? primaryMethod(closeSplit) : paymentMethod;
  // Vuelto de la parte en efectivo: del "entregó" del desglose, o del
  // "¿con cuánto paga?" cuando el cierre es todo efectivo.
  const changeFinal =
    closeCashRow && closeCashRow.tendered != null && closeCashRow.tendered >= closeCashRow.amount
      ? Math.round((closeCashRow.tendered - closeCashRow.amount) * 100) / 100
      : cashChangeFinal;
  const now = new Date().toISOString();

  await withTransaction(async (tx) => {
    // Descuento por orden primero (items re-resueltos + cash_pct/cash_discount/
    // volume_discount/manual_discount + total real cobrado), después el cierre:
    // todo en la misma transacción.
    for (const [orderId, d] of perOrder) {
      // Promo (tolerante a migración sin aplicar): UPDATE aparte para no
      // reescribir las ramas de volumen/manual.
      if (hasPromoDiscountCol) {
        await tx.query(`UPDATE orders SET promo_discount = $1 WHERE id = $2`, [d.promoDiscount, orderId]);
      }
      if (hasCashBoxCol) {
        await tx.query(`UPDATE orders SET cash_box_id = $1 WHERE id = $2`, [cashBox.id, orderId]);
      }
      if (hasVolumeCol && hasManualCol) {
        await tx.query(
          `UPDATE orders SET cash_pct = $1, cash_discount = $2, total = $3, items = $4, volume_discount = $5, manual_discount = $6, manual_discount_kind = $7, manual_discount_reason = $8, manual_discount_value = $9 WHERE id = $10`,
          [d.cashPct, d.cashDiscount, d.total, JSON.stringify(d.items), d.volumeDiscount, d.manual.amount, d.manual.kind, d.manual.reason, d.manual.value, orderId]
        );
      } else if (hasVolumeCol) {
        await tx.query(
          `UPDATE orders SET cash_pct = $1, cash_discount = $2, total = $3, items = $4, volume_discount = $5 WHERE id = $6`,
          [d.cashPct, d.cashDiscount, d.total, JSON.stringify(d.items), d.volumeDiscount, orderId]
        );
      } else {
        await tx.query(
          `UPDATE orders SET cash_pct = $1, cash_discount = $2, total = $3, items = $4 WHERE id = $5`,
          [d.cashPct, d.cashDiscount, d.total, JSON.stringify(d.items), orderId]
        );
      }
    }

    // Todas las consumiciones de la cuenta (incluidas las ya "entregadas" a la
    // mesa, que tienen status completed pero closed_at NULL) se cierran y
    // cobran ahora. Idempotente: las que ya estaban completas solo reciben
    // paid_at/closed_at.
    if (list.length > 0) {
      await tx.query(
        `UPDATE orders SET status = 'completed', paid_at = $1, closed_at = $1 WHERE id = ANY($2)`,
        [now, list.map((o) => o.id)]
      );
    }

    // El cierre es el momento de la verdad del cobro: el medio que se usó
    // acá pisa el que tenía cada consumición de cuando se cargó (hoy la
    // Caja y el ticket podían mostrar un medio distinto al real).
    if (closeSplit || hasPaymentsTable) {
      await tx.query(`UPDATE orders SET payment_method = $1 WHERE id = ANY($2)`, [
        primaryMethodDb,
        list.map((o) => o.id),
      ]);
    }
    if (hasBankAccountCol && closeSplit) {
      const acct = closeSplit.find((p) => p.method === "transferencia")?.bankAccountId ?? null;
      await tx.query(`UPDATE orders SET bank_account_id = $1 WHERE id = ANY($2)`, [
        acct,
        list.map((o) => o.id),
      ]);
    }

    await tx.query(`UPDATE tables SET status = 'libre' WHERE id = $1`, [table.id]);

    // Desglose del cobro (pago combinado o medio único del cierre): se
    // distribuye entre las consumiciones proporcionalmente a su total —
    // misma técnica del descuento manual — y el último pedido absorbe los
    // centavos, así la suma siempre cierra con el total de la mesa.
    if (closeSplit) {
      const orderTotals = list.map((o) => [o.id, Math.max(0, Number(perOrder.get(o.id)?.total ?? o.total) || 0)] as const);
      const totalBase = Math.round(orderTotals.reduce((s, [, t]) => s + t, 0) * 100) / 100;
      const n = orderTotals.length;
      for (const p of closeSplit) {
        const amount = Math.round(p.amount * 100) / 100;
        let remaining = amount;
        for (let i = 0; i < n; i++) {
          const [orderId, base] = orderTotals[i];
          const isLast = i === n - 1;
          const share = isLast
            ? Math.round(Math.max(0, remaining) * 100) / 100
            : totalBase > 0
              ? Math.round(((amount * base) / totalBase) * 100) / 100
              : 0;
          if (!(share > 0)) continue;
          remaining = Math.round((remaining - share) * 100) / 100;
          // Sin client_key acá: cada pedido reemplaza SU fila (kind='cobro');
          // la idempotencia por mesa la da el DELETE por order_id.
          await insertOrderPayments(tx, {
            vendorId,
            cashBoxId: cashBox.id,
            orderId,
            tableId: table.id,
            payments: [
              {
                method: p.method,
                amount: share,
                // El "entregó" es un dato de la mesa (no de cada cuenta):
                // viaja en la respuesta del cierre y en el ticket de la mesa,
                // no en la fila de cada consumición.
                tendered: null,
                bankAccountId: p.bankAccountId ?? null,
              },
            ],
            createdBy: gate.previewSession ? null : gate.user?.id ?? null,
          });
        }
      }
      // Cubierto por desglose: la Caja no lo vuelve a contar por el medio
      // único del pedido (y una mesa saldada solo con parciales también
      // queda marcada, para no contar dos veces).
      await tx.query(
        `UPDATE orders SET paid_via_payments = true WHERE id = ANY($1)`,
        [list.map((o) => o.id)]
      );
    } else if (hasPaymentsTable && paidParcial > 0) {
      await tx.query(
        `UPDATE orders SET paid_via_payments = true WHERE id = ANY($1)`,
        [list.map((o) => o.id)]
      );
    }
  });

  // Factura C del cierre: misma opt-in del check "con fiscal" que mandaba el
  // navegador después de cerrar. Se emite acá para que la venta nunca quede
  // cobrada sin comprobante si se cierra la pestaña. Best-effort.
  const closeFiscal = body?.fiscal;
  const closeOrderIds = list.map((o) => o.id);
  const principalOrderId =
    [...list].sort((a, b) =>
      String((a as any).created_at) < String((b as any).created_at) ? -1 : 1
    ).slice(-1)[0]?.id ?? null;
  let fiscalResult:
    | { ok: boolean; invoice?: unknown; error?: string; hint?: string; code?: string; skipped?: string }
    | null = null;
  if (closeFiscal && closeOrderIds.length > 0 && principalOrderId) {
    try {
      const { emitFiscalForOrder } = await import("@/lib/arca/emit-for-order");
      fiscalResult = await emitFiscalForOrder({
        vendorId,
        orderIds: closeOrderIds,
        total: Number(total) || undefined,
        receptorDocTipo: closeFiscal.receptorDocTipo,
        receptorDocNro: closeFiscal.receptorDocNro,
        receptorNombre: closeFiscal.receptorNombre,
        receptorCondIva: closeFiscal.receptorCondIva,
      });
    } catch (e) {
      const { logApiError } = await import("@/lib/api-error");
      logApiError("tables/close/fiscal", e);
      fiscalResult = { ok: false, error: "No se pudo emitir el comprobante" };
    }
  }

  const result = {
    ok: true,
    table: { ...table, status: "libre" },
    total: Math.round(total * 100) / 100,
    cashDiscount: cashDiscountTotal > 0 ? Math.round(cashDiscountTotal * 100) / 100 : 0,
    cashPct: cashPct || 0,
    volumeDiscount: volumeDiscountTotal > 0 ? Math.round(volumeDiscountTotal * 100) / 100 : 0,
    manualDiscount: manualDiscountTotal > 0 ? Math.round(manualDiscountTotal * 100) / 100 : 0,
    ordersClosed: list.length,
    paymentMethod,
    // "¿Con cuánto paga?" (efectivo): null si no se cargó o no alcanzaba.
    cashAmount: cashAmountFinal,
    change: changeFinal,
    // Pago combinado del cierre: una fila por medio con su monto (null si
    // el comercio cobró con un medio no desglosable, ej. whatsapp).
    payments: closeSplit,
    paidParcial,
    // Factura C de la cuenta (check "con fiscal" en Mesas): pedidos cerrados
    // en ESTE cierre, principal (el más nuevo, donde se adjunta la factura,
    // UNIQUE vendor+order) e ítems agregados de toda la mesa.
    orderIds: closeOrderIds,
    fiscal: fiscalResult,
    principalOrderId:
      [...list]
        .sort((a, b) => (String((a as any).created_at) < String((b as any).created_at) ? -1 : 1))
        .slice(-1)[0]?.id ?? null,
    fiscalItems: (() => {
      const map = new Map<string, { name: string; qty: number; price: number; modifiers?: string[]; pack_size?: number; unit?: string; iva_rate?: number }>();
      for (const d of perOrder.values()) {
        for (const raw of d.items as any[]) {
          const name = String(raw?.name ?? "").trim() || "Ítem";
          const qty = Number(raw?.qty) || 1;
          const price = Number(raw?.price) || 0;
          const ivaRate = raw?.iva_rate != null && Number.isFinite(Number(raw.iva_rate)) ? Number(raw.iva_rate) : undefined;
          const packSize = Number(raw?.pack_size) >= 2 ? Math.floor(Number(raw.pack_size)) : undefined;
          const unit = raw?.unit === "kg" ? "kg" : undefined;
          const mods = Array.isArray(raw?.modifiers)
            ? raw.modifiers.map((m: any) => String(typeof m === "string" ? m : m?.label ?? "")).filter(Boolean).sort()
            : [];
          // La alícuota/pack forman parte de la clave: dos líneas iguales en
          // nombre y precio pero con distinto IVA no se fusionan (el bloque
          // de IVA del ticket fiscal agruparía mal).
          const key = `${name}|${price}|${mods.join(",")}|${ivaRate ?? ""}|${packSize ?? ""}|${unit ?? ""}`;
          const prev = map.get(key);
          if (prev) prev.qty = Math.round((prev.qty + qty) * 1000) / 1000;
          else map.set(key, { name, qty, price, ...(mods.length > 0 ? { modifiers: mods } : {}), ...(ivaRate != null ? { iva_rate: ivaRate } : {}), ...(packSize != null ? { pack_size: packSize } : {}), ...(unit ? { unit } : {}) });
        }
      }
      return [...map.values()].slice(0, 60);
    })(),
  };
  if (clientKey) {
    try {
      await withTransaction(async (tx) =>
        storeSyncResult(tx, gate.vendor.id, clientKey, null, result)
      );
    } catch {
      /* el cierre ya se aplicó: no fallar el request por el log */
    }
  }
  return NextResponse.json(result);
}