import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryOne, withTransaction } from "@/lib/db";
import { nextOrderNumber } from "@/lib/order-number";
import {
  resolveOrderPricing,
  PricingError,
  type IncomingOrderItem,
} from "@/lib/pricing";
import {
  claimSyncKey,
  getOfflineSyncCaps,
  normalizeClientKey,
  parseOccurredAt,
  releaseSyncKey,
  storeSyncResult,
} from "@/lib/sync-idempotency";
import { resolveRequestedCashBox } from "@/lib/cash-boxes-server";
import { NextResponse } from "next/server";

const PAYMENT_METHODS = ["efectivo", "transferencia", "tarjeta", "mixto", "whatsapp"] as const;
type PaymentMethod = (typeof PAYMENT_METHODS)[number];

type MesaOrder = {
  id: string;
  items: { name: string; price: number; qty: number; modifiers?: string[]; requires_prep?: boolean; product_id?: string }[];
  total: number;
};

type TxOut =
  | { ok: false; status: number; error: string }
  | { ok: true; order: Record<string, any>; table: Record<string, any> }
  | { inProgress: true }
  | { replayOrderId: string };

export async function POST(request: Request) {
  const gate = await gateRequest(request, { allowStaff: true });
  if (!gate.ok) return gateError(gate);

  if (!gate.plan.can("mesas")) {
    return NextResponse.json(
      { error: "Las mesas forman parte del plan Gestión integral" },
      { status: 403 }
    );
  }
  // vendorId capturado: el narrowing del gate no entra a funciones anidadas.
  const vendorId = gate.vendor.id;

  const body = await request.json().catch(() => ({}));
  const { tableId, items, total, paymentMethod, notes } = body;
  const cashBox = await resolveRequestedCashBox(
    vendorId,
    typeof body?.cashBoxId === "string" ? body.cashBoxId : typeof body?.cash_box_id === "string" ? body.cash_box_id : null
  );

  if (!tableId) return NextResponse.json({ error: "Falta la mesa" }, { status: 400 });
  if (!items || !Array.isArray(items) || items.length === 0 || !total) {
    return NextResponse.json({ error: "Faltan productos o total" }, { status: 400 });
  }

  // Descuento manual por cuenta ($ o % con motivo). Se valida acá; el monto
  // se calcula al resolver (base = neto mercadería) y se recalcula al mergear.
  type ManualDiscountIn = { kind: "amount" | "percent"; value: number; reason: string | null };
  let manualIn: ManualDiscountIn | null = null;
  const mdRaw = (body as any)?.manualDiscount;
  if (mdRaw != null && typeof mdRaw === "object") {
    const kind = mdRaw.kind === "percent" ? "percent" : mdRaw.kind === "amount" ? "amount" : null;
    const value = Number(mdRaw.value);
    const reason = String(mdRaw.reason || "").trim().slice(0, 120) || null;
    if (kind && Number.isFinite(value) && value > 0) {
      if (kind === "percent" && value > 100) {
        return NextResponse.json({ error: "El porcentaje no puede superar el 100%" }, { status: 400 });
      }
      manualIn = { kind, value, reason };
    } else {
      return NextResponse.json({ error: "Descuento manual inválido" }, { status: 400 });
    }
  }

  // Idempotencia del sync offline (Fase 0): la consumición mergea en la
  // cuenta abierta, así que un reintento sin clave duplicaría ítems. Con
  // client_key el reintento devuelve la cuenta ya guardada (dedup:true).
  const caps = await getOfflineSyncCaps();
  const clientKey = caps.syncTable ? normalizeClientKey(body?.client_key) : null;
  const occurredAt = caps.ordersOccurredAt
    ? parseOccurredAt(body?.occurred_at) ?? new Date().toISOString()
    : null;

  const out = await withTransaction(async (tx): Promise<TxOut> => {
    if (clientKey) {
      const claim = await claimSyncKey(tx, gate.vendor.id, clientKey, "consumicion");
      if (!claim.fresh) {
        if (claim.inProgress || !claim.orderId) return { inProgress: true };
        return { replayOrderId: claim.orderId };
      }
    }
    const fail = async (status: number, error: string): Promise<TxOut> => {
      if (clientKey) await releaseSyncKey(tx, gate.vendor.id, clientKey);
      return { ok: false, status, error };
    };

    const table = await tx.queryOne<Record<string, any>>(
      `SELECT id, name, status FROM tables WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
      [tableId, gate.vendor.id]
    );
    if (!table) return fail(404, "Mesa no encontrada");

    // Bloqueo por ventana de turno (estilo Fudo): la mesa solo se bloquea
    // dentro de [reserved_at - lead, reserved_at + tolerancia]. Fuera de la
    // ventana opera normal aunque tenga reservas futuras.
    let blockedByReservation = table.status === "reservada";
    try {
      const cfg = await tx.queryOne<{ lead: number | null; tolerance: number | null }>(
        `SELECT reservation_lead_min AS lead, reservation_tolerance_min AS tolerance
         FROM vendors WHERE id = $1 LIMIT 1`,
        [gate.vendor.id]
      );
      const lead = Math.max(0, Math.min(180, Math.round(Number(cfg?.lead) || 15)));
      const tol = Math.max(0, Math.min(180, Math.round(Number(cfg?.tolerance) || 15)));
      const hit = await tx.queryOne<{ id: string }>(
        `SELECT id FROM reservations
         WHERE vendor_id = $1 AND table_id = $2 AND status = 'pendiente'
           AND reserved_at <= NOW() + ($3 || ' minutes')::interval
           AND reserved_at >= NOW() - ($4 || ' minutes')::interval
         LIMIT 1`,
        [gate.vendor.id, table.id, String(lead), String(tol)]
      );
      blockedByReservation = !!hit;
    } catch {
      // Migración de reservas pendiente: se conserva el bloqueo por estado.
    }
    if (blockedByReservation) {
      return fail(409, "Mesa reservada en este turno: sentá o cancelá la reserva antes de cargar");
    }

    // Si la mesa está libre, se abre automáticamente al cargar la primera consumición
    if (table.status !== "ocupada") {
      await tx.queryVoid(`UPDATE tables SET status = 'ocupada' WHERE id = $1`, [table.id]);
    }

    const payment = (PAYMENT_METHODS as readonly string[]).includes(paymentMethod)
      ? (paymentMethod as PaymentMethod)
      : "efectivo";

    // Los ids "manual:..." NO son uuids: se limpian al normalizar para que
    // no contaminen "Lo más pedido" (el flag `manual`, nombre y precio se
    // conservan para cuenta/totales).
    const isUuid = (s: unknown): s is string =>
      typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
    const normalizedItems: { product_id?: any; name: any; price: number; qty: number; modifiers?: any; requires_prep: boolean; manual?: boolean }[] = items.map((i: any) => ({
      product_id: isUuid(i.product_id) ? i.product_id : undefined,
      name: i.name,
      price: Number(i.price),
      qty: Number(i.qty) || 1,
      modifiers: Array.isArray(i.modifiers) && i.modifiers.length > 0 ? i.modifiers : undefined,
      requires_prep: i.requires_prep !== false,
      manual: i.manual === true ? true : undefined,
    }));

    // Precios (fuente de verdad): la cuenta de la mesa se resuelve con la
    // misma regla que el canal app (precios de DB + volumen). Así los
    // combinados por pack aplican también en mesa, incluso sumando varias
    // consumiciones. Líneas manuales o sin uuid van al precio declarado.
    const round2 = (n: number) => Math.round(n * 100) / 100;
    type ResolvedTable = { items: Record<string, any>[]; total: number; volumeDiscount: number; manualDiscount: number; manualKind: string | null; manualReason: string | null };
    async function resolveTableItems(raw: typeof normalizedItems, md: ManualDiscountIn | null): Promise<ResolvedTable> {
      const priced: IncomingOrderItem[] = [];
      const pricedPrep: boolean[] = [];
      const passthrough: typeof normalizedItems = [];
      for (const i of raw) {
        if (i.manual === true || !isUuid(i.product_id)) {
          passthrough.push(i);
          continue;
        }
        priced.push({ offerId: i.product_id as string, qty: i.qty, modifiers: i.modifiers });
        pricedPrep.push(i.requires_prep !== false);
      }
      const manualTotal = round2(passthrough.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 1), 0));
      // Descuento manual sobre el neto de mercadería (capado a la base).
      const manualFor = (base: number, pricingTotal: number, items: Record<string, any>[], vol: number): ResolvedTable => {
        const b = Math.max(0, round2(base));
        const amount = !md ? 0 : md.kind === "percent" ? Math.min(b, round2((b * md.value) / 100)) : Math.min(b, round2(md.value));
        return {
          items,
          total: Math.max(0, round2(pricingTotal + manualTotal - amount)),
          volumeDiscount: vol,
          manualDiscount: amount,
          manualKind: md ? md.kind : null,
          manualReason: md ? md.reason : null,
        };
      };
      if (priced.length === 0) {
        return manualFor(manualTotal, 0, passthrough as unknown as Record<string, any>[], 0);
      }
      let pricing;
      try {
        pricing = await resolveOrderPricing({
          tx,
          vendorId,
          items: priced,
          method: "pickup",
          paymentMethod: null,
          cashDiscountPct: null,
          // Consumición de mesa: mismo criterio que el mostrador (la balanza manda).
          skipWeightRules: true,
        });
      } catch (e) {
        if (e instanceof PricingError) return fail(400, e.message) as never;
        throw e;
      }
      pricing.items.forEach((it, idx) => {
        (it as any).requires_prep = pricedPrep[idx] !== false;
      });
      return manualFor(
        pricing.subtotal - pricing.volumeDiscount + manualTotal,
        pricing.total,
        [...(pricing.items as unknown as Record<string, any>[]), ...passthrough] as Record<string, any>[],
        pricing.volumeDiscount
      );
    }

    // Columna de volumen (tolerante a migración sin aplicar).
    let hasVolumeCol = false;
    try {
      const vc = await tx.queryOne<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'orders' AND column_name = 'volume_discount'
         ) AS exists`
      );
      hasVolumeCol = vc?.exists === true;
    } catch {
      hasVolumeCol = false;
    }

    // Columnas de descuento manual (tolerante a migración sin aplicar).
    let hasManualCol = false;
    try {
      const mc = await tx.queryOne<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'orders' AND column_name = 'manual_discount'
         ) AS exists`
      );
      hasManualCol = mc?.exists === true;
    } catch {
      hasManualCol = false;
    }

    // Caja física (multi-caja, tolerante sin aplicar).
    let hasCashBoxCol = false;
    try {
      const bc = await tx.queryOne<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'orders' AND column_name = 'cash_box_id'
         ) AS exists`
      );
      hasCashBoxCol = bc?.exists === true;
    } catch {
      hasCashBoxCol = false;
    }

    // Acumular en la cuenta abierta de la mesa: si ya existe una orden "new"
    // (pedido de mesa sin cerrar), le sumamos ítems y total (una sola cuenta en
    // vez de un pedido suelto por cada "Agregar consumición").
    const openOrder = await tx.queryOne<MesaOrder>(
      `SELECT id, items, total FROM orders
       WHERE vendor_id = $1 AND table_id = $2 AND channel = 'mesa' AND status = 'new'
       ORDER BY created_at ASC LIMIT 1`,
      [gate.vendor.id, table.id]
    );
    // Descuento manual ya guardado en la cuenta (si el request no trae uno
    // nuevo, se conserva y se recalcula sobre la cuenta mergeada).
    let storedManual: ManualDiscountIn | null = null;
    if (hasManualCol && openOrder) {
      try {
        const sm = await tx.queryOne<{ manual_discount_kind: unknown; manual_discount_value: unknown; manual_discount_reason: unknown }>(
          `SELECT manual_discount_kind, manual_discount_value, manual_discount_reason FROM orders WHERE id = $1`,
          [openOrder.id]
        );
        const sk = sm?.manual_discount_kind === "percent" ? "percent" : sm?.manual_discount_kind === "amount" ? "amount" : null;
        const sv = Number(sm?.manual_discount_value);
        if (sk && Number.isFinite(sv) && sv > 0) {
          storedManual = {
            kind: sk,
            value: sv,
            reason: sm?.manual_discount_reason != null ? String(sm.manual_discount_reason) : null,
          };
        }
      } catch {
        storedManual = null;
      }
    }

    if (openOrder) {
      const existing = Array.isArray(openOrder.items) ? (openOrder.items as any[]) : [];
      const mergedRaw = [...existing, ...normalizedItems] as typeof normalizedItems;
      const resolved = await resolveTableItems(mergedRaw, manualIn ?? storedManual);
      const order = await tx.queryOne<Record<string, any>>(
        hasVolumeCol && hasManualCol
          ? `UPDATE orders SET items = $1, total = $2, volume_discount = $3, manual_discount = $4, manual_discount_kind = $5, manual_discount_reason = $6, manual_discount_value = $7 WHERE id = $8 RETURNING *`
          : hasVolumeCol
            ? `UPDATE orders SET items = $1, total = $2, volume_discount = $3 WHERE id = $4 RETURNING *`
            : `UPDATE orders SET items = $1, total = $2 WHERE id = $3 RETURNING *`,
        hasVolumeCol && hasManualCol
          ? [JSON.stringify(resolved.items), resolved.total, resolved.volumeDiscount, resolved.manualDiscount, resolved.manualKind, resolved.manualReason, (manualIn ?? storedManual)?.value ?? null, openOrder.id]
          : hasVolumeCol
            ? [JSON.stringify(resolved.items), resolved.total, resolved.volumeDiscount, openOrder.id]
            : [JSON.stringify(resolved.items), resolved.total, openOrder.id]
      );
      if (hasCashBoxCol && order) {
        await tx.query(`UPDATE orders SET cash_box_id = $1 WHERE id = $2`, [cashBox.id, openOrder.id]);
      }
      // La cuenta abierta conserva su occurred_at original (momento en que
      // se abrió la mesa); la consumición queda registrada en el sync log.
      if (clientKey && order) {
        await storeSyncResult(tx, gate.vendor.id, clientKey, order.id as string, {
          orderId: order.id,
          tableId: table.id,
          merged: true,
        });
      }
      return { ok: true, order: order ?? {}, table };
    }

    // En sesión de prueba todo nace marcado como prueba.
    const previewOrder = gate.previewSession === true;
    const resolved = await resolveTableItems(normalizedItems, manualIn);
    const syncCols = [
      ...(caps.ordersClientKey ? ["client_key"] : []),
      ...(caps.ordersOccurredAt ? ["occurred_at"] : []),
    ];
    const cols = [
      "vendor_id", "customer_name", "customer_phone", "customer_address",
      "method", "payment_method", "items", "total", "status", "channel",
      "table_id", "notes", "pickup_number", "is_preview",
      ...(hasVolumeCol ? ["volume_discount"] : []),
      ...(hasManualCol ? ["manual_discount", "manual_discount_kind", "manual_discount_reason", "manual_discount_value"] : []),
      ...(hasCashBoxCol ? ["cash_box_id"] : []),
      ...syncCols,
    ];
    const vals: unknown[] = [
      gate.vendor.id,
      table.name,
      gate.vendor.whatsapp || "",
      null,
      "pickup",
      payment,
      JSON.stringify(resolved.items),
      resolved.total,
      "new",
      "mesa",
      table.id,
      notes || null,
      // Número universal de pedido diario (mesas también lo producen).
      await nextOrderNumber(tx, gate.vendor.id),
      previewOrder,
      ...(hasVolumeCol ? [resolved.volumeDiscount] : []),
      ...(hasManualCol ? [resolved.manualDiscount, resolved.manualKind, resolved.manualReason, manualIn?.value ?? null] : []),
      ...(hasCashBoxCol ? [cashBox.id] : []),
      ...(caps.ordersClientKey ? [clientKey] : []),
      ...(caps.ordersOccurredAt ? [occurredAt] : []),
    ];
    const order = await tx.queryOne<Record<string, any>>(
      `INSERT INTO orders (${cols.join(", ")}) VALUES (${vals.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`,
      vals
    );
    if (clientKey && order) {
      await storeSyncResult(tx, gate.vendor.id, clientKey, order.id as string, {
        orderId: order.id,
        tableId: table.id,
        merged: false,
      });
    }
    return { ok: true, order: order ?? {}, table };
  });

  if ("inProgress" in out) {
    return NextResponse.json(
      { error: "Sincronización en curso, reintentá en unos segundos", code: "sync_in_progress" },
      { status: 409 }
    );
  }
  if ("replayOrderId" in out) {
    const order = await queryOne<Record<string, any>>(
      `SELECT * FROM orders WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
      [out.replayOrderId, gate.vendor.id]
    );
    if (!order) {
      return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 });
    }
    const table = await queryOne<Record<string, any>>(
      `SELECT id, name, status FROM tables WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
      [(order.table_id as string) ?? tableId, gate.vendor.id]
    );
    return NextResponse.json({ ok: true, orderId: order.id, order, table, dedup: true });
  }
  if (!out.ok) {
    return NextResponse.json({ error: out.error }, { status: out.status });
  }
  return NextResponse.json({ ok: true, orderId: out.order?.id, order: out.order, table: out.table });
}
