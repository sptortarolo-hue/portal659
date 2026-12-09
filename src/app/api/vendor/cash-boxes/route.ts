import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryOne } from "@/lib/db";
import {
  createCashBox,
  getCashBoxById,
  hasCashBoxesTable,
  listCashBoxes,
} from "@/lib/cash-boxes-server";
import { getOpenShift, computeShiftSummary } from "@/lib/cash-closing";
import { NextResponse } from "next/server";

/**
 * Cajas (puestos de cobro), Fase 5 multi-caja.
 * GET: lista con su turno abierto y disponible (para la pill y el selector).
 * POST {name}: crea una caja (máx. 5 activas, enforceado server-side).
 * PATCH {id, name?, active?}: renombra / activa / desactiva. No se puede
 *  desactivar la default ni una caja con turno abierto.
 * Sin migración aplicada responde 503 nombrando el archivo (el panel sigue
 * funcionando con la caja única legacy).
 */
export async function GET(request: Request) {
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
  const boxes = await listCashBoxes(gate.vendor.id);
  const enriched = [];
  for (const box of boxes) {
    const shift = box.id ? await getOpenShift(gate.vendor.id, box.id) : await getOpenShift(gate.vendor.id);
    let disponible: number | null = null;
    if (shift) {
      const s = await computeShiftSummary(gate.vendor.id, shift).catch(() => null);
      disponible = s ? s.expectedCash : null;
    }
    enriched.push({ ...box, openShift: shift, disponible });
  }
  return NextResponse.json({ boxes: enriched });
}

export async function POST(request: Request) {
  const gate = await gateRequest(request);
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
  const name = String(body?.name || "").trim().slice(0, 40);
  if (!name) {
    return NextResponse.json({ error: "Indicá el nombre de la caja" }, { status: 400 });
  }
  try {
    const box = await createCashBox(gate.vendor.id, name);
    return NextResponse.json({ ok: true, box });
  } catch (e: any) {
    if (e?.code === "too_many_boxes") {
      return NextResponse.json({ error: e.message, code: "too_many_boxes" }, { status: 400 });
    }
    return NextResponse.json({ error: "No se pudo crear la caja" }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const gate = await gateRequest(request);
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
  const id = String(body?.id || "").trim();
  if (!id) return NextResponse.json({ error: "Falta la caja" }, { status: 400 });
  const box = await getCashBoxById(gate.vendor.id, id);
  if (!box) return NextResponse.json({ error: "Caja no encontrada" }, { status: 404 });

  const name =
    typeof body?.name === "string" && body.name.trim() ? body.name.trim().slice(0, 40) : null;
  const active = typeof body?.active === "boolean" ? body.active : null;
  if (name == null && active == null) {
    return NextResponse.json({ error: "Nada para actualizar" }, { status: 400 });
  }
  if (active === false && box.isDefault) {
    return NextResponse.json(
      { error: "La caja principal no se puede desactivar" },
      { status: 400 }
    );
  }
  if (active === false) {
    const open = await getOpenShift(gate.vendor.id, box.id);
    if (open) {
      return NextResponse.json(
        { error: "Cerrá el turno de esa caja antes de desactivarla" },
        { status: 409 }
      );
    }
  }
  const row = await queryOne<{ id: string; name: string; is_default: boolean; active: boolean; sort_order: number }>(
    `UPDATE vendor_cash_boxes
        SET name = COALESCE($3, name), active = COALESCE($4, active), updated_at = now()
      WHERE vendor_id = $1 AND id = $2
      RETURNING id, name, is_default, active, sort_order`,
    [gate.vendor.id, id, name, active]
  );
  if (!row) return NextResponse.json({ error: "Caja no encontrada" }, { status: 404 });
  return NextResponse.json({
    ok: true,
    box: { id: row.id, name: row.name, isDefault: row.is_default, active: row.active, sortOrder: row.sort_order },
  });
}
