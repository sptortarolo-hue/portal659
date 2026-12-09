import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryOne, withTransaction } from "@/lib/db";
import { computeShiftSummary, getOpenShift } from "@/lib/cash-closing";
import { resolveRequestedCashBox } from "@/lib/cash-boxes-server";
import { normalizeExpenseCategory } from "@/lib/expenses";
import { recordExpense } from "@/lib/expenses-server";
import {
  claimSyncKey,
  getOfflineSyncCaps,
  normalizeClientKey,
  releaseSyncKey,
  storeSyncResult,
} from "@/lib/sync-idempotency";
import { NextResponse } from "next/server";

/**
 * Movimiento manual de efectivo dentro del turno abierto (no es una venta):
 * ingreso (fondo extra, cambio) o retiro (proveedor, retiro parcial).
 * El retiro se bloquea si supera el disponible (el cajón no queda negativo).
 * Un retiro con categoría alimenta el libro de Gastos (origen caja).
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

  const body = await request.json().catch(() => ({}));
  // Turno destino: shiftId explícito (pill con varias cajas) o la caja pedida.
  let shift = null as Awaited<ReturnType<typeof getOpenShift>>;
  const shiftIdRaw = typeof body?.shiftId === "string" ? body.shiftId.trim() : "";
  if (shiftIdRaw) {
    const row = await queryOne<{ id: string }>(
      `SELECT id FROM cash_shifts WHERE id = $1 AND vendor_id = $2 AND status = 'open' LIMIT 1`,
      [shiftIdRaw, gate.vendor.id]
    ).catch(() => null);
    if (row) shift = await getOpenShift(gate.vendor.id, null).then(async (first) => {
      // getOpenShift sin caja devuelve el primero; para el id puntual se
      // reconstruye vía la caja del turno si existe la columna.
      const withBox = await queryOne<{ cash_box_id: string | null }>(
        `SELECT cash_box_id FROM cash_shifts WHERE id = $1 LIMIT 1`,
        [row.id]
      ).catch(() => null);
      return withBox?.cash_box_id
        ? getOpenShift(gate.vendor.id, withBox.cash_box_id)
        : first?.id === row.id ? first : null;
    });
  }
  if (!shift) {
    const box = await resolveRequestedCashBox(
      gate.vendor.id,
      typeof body?.cashBoxId === "string" ? body.cashBoxId : typeof body?.cash_box_id === "string" ? body.cash_box_id : null
    );
    shift = await getOpenShift(gate.vendor.id, box.id);
  }
  if (!shift) {
    return NextResponse.json(
      { error: "Abrí la caja antes de registrar movimientos", code: "no_shift" },
      { status: 400 }
    );
  }
  const kind = body?.kind === "retiro" ? "retiro" : body?.kind === "ingreso" ? "ingreso" : null;
  const amount = Number(body?.amount);
  const reason =
    typeof body?.reason === "string" ? body.reason.trim().slice(0, 140) : "";
  if (!kind) {
    return NextResponse.json({ error: "Tipo inválido (ingreso o retiro)" }, { status: 400 });
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e9) {
    return NextResponse.json({ error: "Indicá un monto mayor a 0" }, { status: 400 });
  }
  if (!reason) {
    return NextResponse.json({ error: "Indicá el motivo del movimiento" }, { status: 400 });
  }
  // Categoría de gasto (opcional, solo retiros): alimenta el libro de Gastos.
  // Sin categoría el retiro no es gasto (ej. retiro parcial al safe).
  const category = kind === "retiro" ? normalizeExpenseCategory(body?.category) : null;

  const summary = await computeShiftSummary(gate.vendor.id, shift);
  if (kind === "retiro" && amount > summary.expectedCash) {
    return NextResponse.json(
      {
        error: `No hay suficiente: disponible ${summary.expectedCash.toLocaleString("es-AR")}`,
        code: "insufficient_cash",
        disponible: summary.expectedCash,
      },
      { status: 400 }
    );
  }

  const userId = gate.previewSession ? null : gate.user.id;

  // Idempotencia del sync offline: el mismo movimiento encolado se registra
  // una sola vez; el reintento devuelve el resultado guardado.
  const caps = await getOfflineSyncCaps();
  const clientKey = caps.syncTable ? normalizeClientKey(body?.client_key) : null;
  if (clientKey) {
    const claimed = await withTransaction(async (tx) =>
      claimSyncKey(tx, gate.vendor.id, clientKey, "cash_movement")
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

  let movement;
  try {
    movement = await queryOne<{ id: string; created_at: string }>(
      `INSERT INTO cash_movements (vendor_id, shift_id, kind, amount, reason, created_by, category)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, created_at`,
      [gate.vendor.id, shift.id, kind, Math.round(amount * 100) / 100, reason, userId, category]
    );
  } catch (e) {
    // Columna category sin migrar: se guarda sin categoría (y sin gasto).
    const msg = e instanceof Error ? e.message : "";
    if (!/column .*category.* does not exist|relation .*cash_movements.* does not exist/i.test(msg)) {
      await abortClaim();
      return NextResponse.json(
        { error: "Falta aplicar la migración de turnos de caja en la base de datos", code: "migration_missing" },
        { status: 503 }
      );
    }
    try {
      movement = await queryOne<{ id: string; created_at: string }>(
        `INSERT INTO cash_movements (vendor_id, shift_id, kind, amount, reason, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
        [gate.vendor.id, shift.id, kind, Math.round(amount * 100) / 100, reason, userId]
      );
    } catch {
      await abortClaim();
      return NextResponse.json(
        { error: "Falta aplicar la migración de turnos de caja en la base de datos", code: "migration_missing" },
        { status: 503 }
      );
    }
  }
  if (!movement) {
    await abortClaim();
    return NextResponse.json({ error: "No se pudo registrar el movimiento" }, { status: 500 });
  }
  // Auto-feed de gastos: el retiro categorizado genera su asiento (idempotente).
  if (kind === "retiro" && category && movement) {
    await recordExpense({
      vendorId: gate.vendor.id,
      source: "caja",
      sourceId: movement.id,
      category,
      amount,
      note: reason,
      paymentMethod: "efectivo",
      createdBy: userId,
      cashBoxId: shift.cash_box_id ?? null,
    });
  }
  const after = await computeShiftSummary(gate.vendor.id, shift);
  if (clientKey) {
    try {
      await withTransaction(async (tx) =>
        storeSyncResult(tx, gate.vendor.id, clientKey, null, {
          ok: true,
          movement,
          disponible: after.expectedCash,
        })
      );
    } catch {
      /* best-effort: el movimiento ya quedó registrado */
    }
  }
  return NextResponse.json({ ok: true, movement, disponible: after.expectedCash });
}
