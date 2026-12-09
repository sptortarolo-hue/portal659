import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryOne, withTransaction } from "@/lib/db";
import { getOpenShift } from "@/lib/cash-closing";
import { resolveRequestedCashBox } from "@/lib/cash-boxes-server";
import {
  claimSyncKey,
  getOfflineSyncCaps,
  normalizeClientKey,
  releaseSyncKey,
  storeSyncResult,
} from "@/lib/sync-idempotency";
import { NextResponse } from "next/server";

/**
 * Apertura de caja: fondo inicial en efectivo + responsable + momento.
 * Un turno abierto por caja (409 si esa caja ya tiene uno).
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
  const opening = Number(body?.opening_amount);
  if (!Number.isFinite(opening) || opening < 0 || opening >= 1e9) {
    return NextResponse.json(
      { error: "Indicá el monto inicial en efectivo (0 o más)" },
      { status: 400 }
    );
  }

  const box = await resolveRequestedCashBox(
    gate.vendor.id,
    typeof body?.cashBoxId === "string" ? body.cashBoxId : typeof body?.cash_box_id === "string" ? body.cash_box_id : null
  );
  // Idempotencia del sync offline: reintentar la misma apertura devuelve
  // el turno ya creado (dedup), no un 409 ni un segundo turno.
  const caps = await getOfflineSyncCaps();
  const clientKey = caps.syncTable ? normalizeClientKey(body?.client_key) : null;
  if (clientKey) {
    const claimed = await withTransaction(async (tx) =>
      claimSyncKey(tx, gate.vendor.id, clientKey, "cash_open")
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

  const existing = await getOpenShift(gate.vendor.id, box.id);
  if (existing) {
    await abortClaim();
    return NextResponse.json(
      { error: `La caja ${box.name} ya está abierta: cerrala antes de abrir otra`, code: "shift_open" },
      { status: 409 }
    );
  }

  const userId = gate.previewSession ? null : gate.user.id;
  // Eslabón con el turno anterior (para el pase Juan → María y la
  // verificación al abrir). Tolerante a migración de pase sin aplicar.
  let previousShiftId: string | null = null;
  let hasShiftBoxCol = false;
  try {
    const hasBoxCol = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'cash_shifts' AND column_name = 'cash_box_id') AS exists`
    ).then((r) => r?.exists === true).catch(() => false);
    const prev = await queryOne<{ id: string }>(
      hasBoxCol && box.id
        ? `SELECT id FROM cash_shifts
            WHERE vendor_id = $1 AND status = 'closed' AND cash_box_id = $2
            ORDER BY closed_at DESC NULLS LAST, opened_at DESC LIMIT 1`
        : `SELECT id FROM cash_shifts
            WHERE vendor_id = $1 AND status = 'closed'
            ORDER BY closed_at DESC NULLS LAST, opened_at DESC LIMIT 1`,
      hasBoxCol && box.id ? [gate.vendor.id, box.id] : [gate.vendor.id]
    );
    previousShiftId = prev?.id || null;
    hasShiftBoxCol = hasBoxCol;
  } catch {
    previousShiftId = null;
    hasShiftBoxCol = false;
  }
  let shift;
  try {
    const baseEntries: Array<[string, unknown]> = [
      ["vendor_id", gate.vendor.id],
      ["opening_amount", Math.round(opening * 100) / 100],
      ["opened_by", userId],
      ["previous_shift_id", previousShiftId],
    ];
    if (hasShiftBoxCol && box.id) baseEntries.push(["cash_box_id", box.id]);
    const tryInsert = async (withPrevious: boolean) => {
      const entries = withPrevious ? baseEntries : baseEntries.filter(([c]) => c !== "previous_shift_id");
      const cols = entries.map(([c]) => c);
      const placeholders = entries.map((_, i) => `$${i + 1}`).join(", ");
      return queryOne<{ id: string; opened_at: string }>(
        `INSERT INTO cash_shifts (${cols.join(", ")}) VALUES (${placeholders}) RETURNING id, opened_at`,
        entries.map(([, v]) => v)
      );
    };
    try {
      shift = await tryInsert(true);
    } catch (e: any) {
      // Migración de pase sin aplicar: apertura sin eslabón.
      if (e?.code !== "42703" && !String(e?.message || "").includes("previous_shift_id")) throw e;
      shift = await tryInsert(false);
    }
  } catch (e: any) {
    await abortClaim();
    // Carrera con otra apertura de la misma caja (índice único de turno).
    if (e?.code === "23505") {
      return NextResponse.json(
        { error: `La caja ${box.name} ya está abierta: cerrala antes de abrir otra`, code: "shift_open" },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Falta aplicar la migración de turnos de caja en la base de datos", code: "migration_missing" },
      { status: 503 }
    );
  }
  if (!shift) {
    await abortClaim();
    return NextResponse.json({ error: "No se pudo abrir la caja" }, { status: 500 });
  }
  if (clientKey) {
    try {
      await withTransaction(async (tx) =>
        storeSyncResult(tx, gate.vendor.id, clientKey, null, { ok: true, shift })
      );
    } catch {
      /* best-effort: la apertura ya quedó creada */
    }
  }
  return NextResponse.json({ ok: true, shift });
}
