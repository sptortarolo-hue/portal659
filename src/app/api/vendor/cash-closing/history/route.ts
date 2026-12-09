import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryMany } from "@/lib/db";
import {
  applyClosingAdjustments,
  listClosingAdjustments,
  type CashAdjustment,
} from "@/lib/cash-closing";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const gate = await gateRequest(request, { allowStaff: true });
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json(
      { error: "El cierre de caja forma parte del plan Gestión integral", code: "plan_limit" },
      { status: 403 }
    );
  }

  const boxParam = new URL(request.url).searchParams.get("cashBoxId");
  let closings: Record<string, any>[] = [];
  try {
    const hasBoxCol = await queryMany<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'cash_closings' AND column_name IN ('cash_box_id','cash_box_name','declared_by_method')`
    ).then((r) => new Set((r || []).map((x) => x.column_name))).catch(() => new Set<string>());
    const boxSelect = hasBoxCol.has("cash_box_id") ? ", cash_box_id" : "";
    const nameSelect = hasBoxCol.has("cash_box_name") ? ", cash_box_name" : "";
    const declaredSelect = hasBoxCol.has("declared_by_method") ? ", declared_by_method" : "";
    const boxFilter = boxParam && boxParam !== "all" && hasBoxCol.has("cash_box_id") ? " AND cash_box_id = $2" : "";
    closings = await queryMany<Record<string, any>>(
      `SELECT id, closed_at, since, orders_count, gross_total, discounts_total, net_total,
              by_method, cash_declared, cash_difference, notes${boxSelect}${nameSelect}${declaredSelect}
       FROM cash_closings
       WHERE vendor_id = $1${boxFilter}
       ORDER BY closed_at DESC
       LIMIT 30`,
      boxFilter ? [gate.vendor.id, boxParam] : [gate.vendor.id]
    );
  } catch {
    closings = await queryMany<Record<string, any>>(
      `SELECT id, closed_at, since, orders_count, gross_total, discounts_total, net_total,
              by_method, cash_declared, cash_difference, notes
       FROM cash_closings
       WHERE vendor_id = $1
       ORDER BY closed_at DESC
       LIMIT 30`,
      [gate.vendor.id]
    );
  }

  // Enriquecimiento con el turno (tolerante a migración sin aplicar o a
  // cierres legacy sin turno: esos quedan sin datos de apertura).
  // handed_to: perfil resuelto a nombre o texto libre (NULL = cierre común).
  try {
    const shifts = await queryMany<Record<string, any>>(
      `SELECT c.id AS closing_id, c.opening_amount, c.movements, c.expected_cash,
              s.opened_at, p.full_name AS opened_by_name, cb.full_name AS closed_by_name,
              COALESCE(hp.full_name, s.handed_to_name) AS handed_to
       FROM cash_closings c
       LEFT JOIN cash_shifts s ON s.id = c.shift_id
       LEFT JOIN profiles p ON p.id = s.opened_by
       LEFT JOIN profiles cb ON cb.id = c.created_by
       LEFT JOIN profiles hp ON hp.id = s.handed_to_profile
       WHERE c.vendor_id = $1`,
      [gate.vendor.id]
    );
    const byClosing = new Map((shifts || []).map((s) => [s.closing_id, s]));
    for (const c of closings || []) {
      const s = byClosing.get(c.id);
      if (!s) continue;
      if (s.opened_at != null) {
        c.opened_at = s.opened_at;
        c.opening_amount = s.opening_amount;
        c.movements = s.movements || { ingresos: 0, retiros: 0 };
        c.expected_cash = s.expected_cash;
        c.opened_by_name = s.opened_by_name;
      }
      c.closed_by_name = s.closed_by_name || null;
      c.handed_to = s.handed_to || null;
    }
  } catch {
    // Sin columnas/tablas de turnos: historial legacy sin enriquecer.
  }

  // Ajustes post-cierre (tolerante a migración sin aplicar: la tabla puede no
  // existir y el historial sale igual). Los campos `adjusted_*` corrigen el
  // neto y la diferencia sin pisar los valores congelados del Z.
  const adjustments = await listClosingAdjustments(gate.vendor.id);
  const adjByClosing = new Map<string, CashAdjustment[]>();
  for (const a of adjustments) {
    const list = adjByClosing.get(a.closing_id) || [];
    list.push(a);
    adjByClosing.set(a.closing_id, list);
  }
  const enriched = (closings || []).map((c) => {
    const applied = applyClosingAdjustments(c, adjByClosing.get(String(c.id)) || []);
    // Período que abarca el cierre (el Z multi-día dice cuántos días cubre).
    const sinceMs = c.since ? new Date(c.since).getTime() : NaN;
    const closedMs = c.closed_at ? new Date(c.closed_at).getTime() : NaN;
    const periodDays =
      Number.isFinite(sinceMs) && Number.isFinite(closedMs)
        ? Math.max(1, Math.ceil((closedMs - sinceMs) / 86_400_000))
        : null;
    return { ...applied, period_days: periodDays };
  });

  return NextResponse.json({ closings: enriched });
}
