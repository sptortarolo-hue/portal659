import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryMany, queryOne, withTransaction, hasColumn } from "@/lib/db";
import { isUsableAccount } from "@/lib/bank-accounts-server";
import { resolveRequestedCashBox } from "@/lib/cash-boxes-server";
import { getOpenShift } from "@/lib/cash-closing";
import { adjustStockForItems, stockItemsForMovement, type StockMove } from "@/lib/stock";
import { logStockMovement } from "@/lib/stock-ledger";
import { decrementCustomerFromOrder } from "@/lib/customers";
import { CASH_METHOD_LABELS } from "@/lib/cash-methods";
import type { OrderItem } from "@/types/database";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Reembolsos (Fase 7): devolución de plata de una venta ya cobrada.
 * - POST {amount, method?, cashBoxId?, reason, restock?}: registra el
 *   reembolso contra el tender original (parcial o total). La plata sale de
 *   la caja indicada (la activa del dispositivo) en la fecha de hoy: los
 *   totales restan en la punta COBRADO por fecha/medio/caja.
 * - MP/Stripe: el token del comercio solo cobra (sin refund API por diseño):
 *   acá se asienta una devolución ya realizada por fuera (external_ref).
 * - GET: reembolsos de este pedido.
 */

const REFUNDABLE_METHODS = new Set(["efectivo", "transferencia", "tarjeta", "mercadopago", "stripe", "whatsapp", "fiado"]);

async function hasRefundsTable(): Promise<boolean> {
  const r = await queryOne<{ ok: boolean }>(
    `SELECT to_regclass('public.payment_refunds') IS NOT NULL AS ok`
  ).catch(() => null);
  return r?.ok === true;
}

async function remainingByMethod(vendorId: string, orderId: string, orderTotal: number, orderMethod: string | null) {
  const tendered: Record<string, number> = {};
  const paymentRows = await queryMany<{ id: string; method: string; amount: number }>(
    `SELECT id, method, amount FROM order_payments
      WHERE vendor_id = $1 AND order_id = $2 AND kind = 'cobro'`,
    [vendorId, orderId]
  ).catch(() => []);
  if (paymentRows && paymentRows.length > 0) {
    for (const p of paymentRows) tendered[p.method] = (tendered[p.method] || 0) + (Number(p.amount) || 0);
  } else {
    tendered[orderMethod || "efectivo"] = Number(orderTotal) || 0;
  }
  const refundRows = await queryMany<{ method: string; amount: number }>(
    `SELECT method, SUM(amount) AS amount FROM payment_refunds
      WHERE vendor_id = $1 AND order_id = $2 GROUP BY method`,
    [vendorId, orderId]
  ).catch(() => []);
  const out: Record<string, number> = {};
  for (const [m, gross] of Object.entries(tendered)) {
    const refunded = (refundRows || []).find((r) => r.method === m);
    out[m] = Math.round((gross - (Number(refunded?.amount) || 0)) * 100) / 100;
  }
  return out;
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await gateRequest(request, { allowStaff: true });
  if (!gate.ok) return gateError(gate);
  const { id } = await params;
  if (!(await hasRefundsTable())) return NextResponse.json({ refunds: [] });
  const refunds = await queryMany<Record<string, any>>(
    `SELECT r.id, r.amount, r.method, r.cash_box_id, r.reason, r.restock, r.external_ref, r.created_at,
            p.full_name AS created_by_name
       FROM payment_refunds r LEFT JOIN profiles p ON p.id = r.created_by
      WHERE r.vendor_id = $1 AND r.order_id = $2 ORDER BY r.created_at DESC`,
    [gate.vendor.id, id]
  ).catch(() => []);
  return NextResponse.json({ refunds: refunds || [] });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await gateRequest(request, { allowStaff: true });
  if (!gate.ok) return gateError(gate);
  const { id } = await params;
  if (!(await hasRefundsTable())) {
    return NextResponse.json(
      { error: "Falta aplicar la migración de reembolsos (migrate-payment-refunds.sql)", code: "migration_missing" },
      { status: 503 }
    );
  }
  const body = await request.json().catch(() => ({}));
  const amount = Math.round((Number(body?.amount) || 0) * 100) / 100;
  const reason = String(body?.reason || "").trim().slice(0, 280);
  const restock = body?.restock === true;
  if (!(amount > 0) || amount >= 1e9) {
    return NextResponse.json({ error: "Indicá un monto mayor a 0" }, { status: 400 });
  }
  if (!reason) {
    return NextResponse.json({ error: "Indicá el motivo de la devolución" }, { status: 400 });
  }

  const order = await queryOne<{
    id: string;
    status: string;
    total: number;
    payment_method: string | null;
    payment_status: string | null;
    paid_at: string | null;
    is_preview: boolean | null;
    channel: string | null;
    customer_phone: string | null;
    items: OrderItem[] | null;
  }>(
    `SELECT id, status, total, payment_method, payment_status, paid_at, is_preview, channel, customer_phone, items
       FROM orders WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
    [id, gate.vendor.id]
  );
  if (!order) return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 });
  if (order.is_preview === true) {
    return NextResponse.json({ error: "Un pedido de prueba no se reembolsa" }, { status: 400 });
  }
  if (order.status === "cancelled") {
    return NextResponse.json({ error: "Este pedido ya está cancelado" }, { status: 400 });
  }
  const isPaid = order.paid_at != null || order.payment_status === "paid";
  if (!isPaid) {
    return NextResponse.json({ error: "Este pedido no tiene un cobro registrado para devolver" }, { status: 400 });
  }

  const remaining = await remainingByMethod(gate.vendor.id, id, Number(order.total) || 0, order.payment_method);
  const remainingTotal = Math.round(Object.values(remaining).reduce((s, n) => s + Math.max(0, n), 0) * 100) / 100;
  if (!(remainingTotal > 0)) {
    return NextResponse.json({ error: "Este pedido ya fue devuelto por completo" }, { status: 400 });
  }

  let method = typeof body?.method === "string" ? body.method.trim() : "";
  if (!method) {
    const methodsWithBalance = Object.entries(remaining).filter(([, n]) => n > 0);
    method = methodsWithBalance.length === 1 ? methodsWithBalance[0][0] : order.payment_method || "efectivo";
  }
  if (!REFUNDABLE_METHODS.has(method) || method === "mixto") {
    return NextResponse.json({ error: "Medio de devolución inválido" }, { status: 400 });
  }
  const methodRemaining = Math.round((remaining[method] ?? 0) * 100) / 100;
  if (amount > methodRemaining + 0.01) {
    return NextResponse.json(
      {
        error: `Solo quedan $${methodRemaining.toLocaleString("es-AR")} por devolver en ${CASH_METHOD_LABELS[method] || method}`,
        code: "exceeds_paid",
      },
      { status: 400 }
    );
  }

  let bankAccountId: string | null = null;
  if (method === "transferencia" && typeof body?.bank_account_id === "string" && body.bank_account_id.trim()) {
    if (!(await isUsableAccount(gate.vendor.id, body.bank_account_id.trim()))) {
      return NextResponse.json({ error: "La cuenta bancaria elegida no es del comercio" }, { status: 400 });
    }
    bankAccountId = body.bank_account_id.trim();
  }
  const hasRefundBankCol = bankAccountId
    ? await hasColumn({ query: <T extends Record<string, any>>(sql: string, p: unknown[] = []) => queryMany<T>(sql, p) }, "payment_refunds", "bank_account_id").catch(() => false)
    : false;

  const box = await resolveRequestedCashBox(
    gate.vendor.id,
    typeof body?.cashBoxId === "string" ? body.cashBoxId : typeof body?.cash_box_id === "string" ? body.cash_box_id : null
  );
  const isPhysicalCash = method === "efectivo";
  if (isPhysicalCash && gate.vendor.require_open_shift === true) {
    const shift = await getOpenShift(gate.vendor.id, box.id);
    if (!shift) {
      return NextResponse.json(
        { error: `Abrí la caja ${box.name} para devolver efectivo`, code: "shift_required" },
        { status: 409 }
      );
    }
  }
  const cashBoxIdForRefund = ["efectivo", "transferencia", "tarjeta"].includes(method) ? box.id : null;
  const userId = gate.previewSession ? null : gate.user.id;
  const externalRef =
    typeof body?.external_ref === "string" && body.external_ref.trim()
      ? body.external_ref.trim().slice(0, 120)
      : null;

  const refund = await withTransaction(async (tx) => {
    const row = hasRefundBankCol
      ? await tx.queryOne<Record<string, any>>(
          `INSERT INTO payment_refunds (vendor_id, order_id, amount, method, cash_box_id, reason, restock, external_ref, created_by, bank_account_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [gate.vendor.id, id, amount, method, cashBoxIdForRefund, reason, restock, externalRef, userId, bankAccountId]
        )
      : await tx.queryOne<Record<string, any>>(
          `INSERT INTO payment_refunds (vendor_id, order_id, amount, method, cash_box_id, reason, restock, external_ref, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
          [gate.vendor.id, id, amount, method, cashBoxIdForRefund, reason, restock, externalRef, userId]
        );
    if (restock && order.items && order.items.length > 0 && order.channel !== "mesa") {
      const moves: StockMove[] = await adjustStockForItems(
        tx,
        await stockItemsForMovement(tx, gate.vendor.id, order.items),
        "increment"
      ).catch(() => [] as StockMove[]);
      for (const m of moves) {
        await logStockMovement(tx, {
          vendorId: gate.vendor.id,
          product_id: m.product_id,
          variant_id: m.variant_id,
          qty_delta: m.qty,
          reason: "devolucion",
          ref_order: id,
        }).catch(() => undefined);
      }
    }
    if (order.customer_phone && !order.customer_phone.startsWith("lid:") && order.channel === "app") {
      await decrementCustomerFromOrder(tx, gate.vendor.id, {
        phone: order.customer_phone,
        total: amount,
      }).catch(() => undefined);
    }
    // Reembolso total: los códigos emitidos por esta venta se anulan si aún
    // no se canjearon (mismo criterio que la cancelación).
    const isFull = amount >= remainingTotal - 0.01;
    if (isFull) {
      try {
        const { voidGiftcardsForOrder } = await import("@/lib/giftcards");
        await voidGiftcardsForOrder(tx, { vendorId: gate.vendor.id, orderId: id, note: "reembolso total" });
      } catch {
        /* best-effort */
      }
    }
    return row;
  }).catch(() => null);

  if (!refund) {
    return NextResponse.json({ error: "No se pudo registrar la devolución" }, { status: 500 });
  }
  return NextResponse.json({
    ok: true,
    refund,
    remainingByMethod: remaining,
    remainingTotal: Math.round((remainingTotal - amount) * 100) / 100,
  });
}
