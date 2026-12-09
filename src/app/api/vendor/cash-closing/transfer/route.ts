import { gateRequest, gateError } from "@/lib/subscription-gate";
import { withTransaction } from "@/lib/db";
import { getCashBoxById, hasCashBoxesTable } from "@/lib/cash-boxes-server";
import { computeShiftSummary, getOpenShift } from "@/lib/cash-closing";
import { NextResponse } from "next/server";

/**
 * Traspaso de efectivo entre cajas (Fase 8): par atómico salida/entrada
 * unido por `cash_transfers.id`. Valida disponible en origen y turno
 * abierto en ambas cajas. No alimenta Gastos y en el consolidado se
 * neutraliza (es plata que cambia de cajón, no ingreso/egreso del negocio).
 *
 * POST {fromCashBoxId, toCashBoxId, amount, reason}
 */
export async function POST(request: Request) {
  const gate = await gateRequest(request, { allowStaff: true });
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json(
      { error: "La caja forma parte del plan Gestión integral", code: "plan_limit" },
      { status: 403 }
    );
  }
  if (!(await hasCashBoxesTable())) {
    return NextResponse.json(
      { error: "Falta aplicar la migración de cajas (migrate-cash-boxes.sql)", code: "migration_missing" },
      { status: 503 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const fromId = String(body?.fromCashBoxId || body?.from_cash_box_id || "").trim();
  const toId = String(body?.toCashBoxId || body?.to_cash_box_id || "").trim();
  const amount = Math.round((Number(body?.amount) || 0) * 100) / 100;
  const reason = String(body?.reason || "").trim().slice(0, 140);
  if (!fromId || !toId) {
    return NextResponse.json({ error: "Elegí la caja de origen y de destino" }, { status: 400 });
  }
  if (fromId === toId) {
    return NextResponse.json({ error: "El destino tiene que ser otra caja" }, { status: 400 });
  }
  if (!(amount > 0) || amount >= 1e9) {
    return NextResponse.json({ error: "Indicá un monto mayor a 0" }, { status: 400 });
  }
  if (!reason) {
    return NextResponse.json({ error: "Indicá el motivo del traspaso" }, { status: 400 });
  }

  const fromBox = await getCashBoxById(gate.vendor.id, fromId);
  const toBox = await getCashBoxById(gate.vendor.id, toId);
  if (!fromBox || !toBox) {
    return NextResponse.json({ error: "Caja no encontrada" }, { status: 404 });
  }
  if (!fromBox.active || !toBox.active) {
    return NextResponse.json({ error: "Una de las cajas está desactivada" }, { status: 400 });
  }

  const fromShift = await getOpenShift(gate.vendor.id, fromBox.id);
  if (!fromShift) {
    return NextResponse.json(
      { error: `La caja ${fromBox.name} no tiene un turno abierto`, code: "no_shift" },
      { status: 400 }
    );
  }
  const toShift = await getOpenShift(gate.vendor.id, toBox.id);
  if (!toShift) {
    return NextResponse.json(
      { error: `La caja ${toBox.name} no tiene un turno abierto: abrila antes de recibir el traspaso`, code: "no_shift" },
      { status: 400 }
    );
  }
  const fromSummary = await computeShiftSummary(gate.vendor.id, fromShift);
  if (amount > fromSummary.expectedCash) {
    return NextResponse.json(
      {
        error: `No hay suficiente en ${fromBox.name}: disponible $${fromSummary.expectedCash.toLocaleString("es-AR")}`,
        code: "insufficient_cash",
      },
      { status: 400 }
    );
  }

  const userId = gate.previewSession ? null : gate.user.id;
  const transfer = await withTransaction(async (tx) => {
    const t = await tx.queryOne<{ id: string }>(
      `INSERT INTO cash_transfers (vendor_id, from_box_id, to_box_id, from_shift_id, to_shift_id, amount, reason, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [gate.vendor.id, fromBox.id, toBox.id, fromShift.id, toShift.id, amount, reason, userId]
    );
    if (!t) throw new Error("transfer_failed");
    const hasTransferCol = await tx.queryOne<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'cash_movements' AND column_name = 'transfer_id') AS exists`
    ).then((r) => r?.exists === true).catch(() => false);
    const movCols = hasTransferCol
      ? "(vendor_id, shift_id, kind, amount, reason, created_by, transfer_id)"
      : "(vendor_id, shift_id, kind, amount, reason, created_by)";
    const outReason = `Traspaso a ${toBox.name}: ${reason}`;
    const inReason = `Traspaso desde ${fromBox.name}: ${reason}`;
    if (hasTransferCol) {
      await tx.queryVoid(
        `INSERT INTO cash_movements ${movCols} VALUES ($1, $2, 'retiro', $3, $4, $5, $6)`,
        [gate.vendor.id, fromShift.id, amount, outReason, userId, t.id]
      );
      await tx.queryVoid(
        `INSERT INTO cash_movements ${movCols} VALUES ($1, $2, 'ingreso', $3, $4, $5, $6)`,
        [gate.vendor.id, toShift.id, amount, inReason, userId, t.id]
      );
    } else {
      await tx.queryVoid(
        `INSERT INTO cash_movements (vendor_id, shift_id, kind, amount, reason, created_by) VALUES ($1, $2, 'retiro', $3, $4, $5)`,
        [gate.vendor.id, fromShift.id, amount, outReason, userId]
      );
      await tx.queryVoid(
        `INSERT INTO cash_movements (vendor_id, shift_id, kind, amount, reason, created_by) VALUES ($1, $2, 'ingreso', $3, $4, $5)`,
        [gate.vendor.id, toShift.id, amount, inReason, userId]
      );
    }
    return t;
  }).catch(() => null);

  if (!transfer) {
    return NextResponse.json({ error: "No se pudo registrar el traspaso" }, { status: 500 });
  }
  const [fromAfter, toAfter] = await Promise.all([
    computeShiftSummary(gate.vendor.id, fromShift).catch(() => null),
    computeShiftSummary(gate.vendor.id, toShift).catch(() => null),
  ]);
  return NextResponse.json({
    ok: true,
    transfer: { id: transfer.id, amount, reason, from: fromBox.name, to: toBox.name },
    disponibleFrom: fromAfter?.expectedCash ?? null,
    disponibleTo: toAfter?.expectedCash ?? null,
  });
}
