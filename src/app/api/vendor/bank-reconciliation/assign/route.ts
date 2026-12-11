import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryMany, hasColumn, withTransaction } from "@/lib/db";
import { NextResponse } from "next/server";
import { isUsableAccount } from "@/lib/bank-accounts-server";

export const dynamic = "force-dynamic";

const POOL = {
  query: <T extends Record<string, any>>(sql: string, p: unknown[] = []) => queryMany<T>(sql, p),
};

const SOURCE_TABLE: Record<string, string> = {
  order_payment: "order_payments",
  order: "orders",
  booking: "bookings",
  manual_income: "manual_income",
  expense: "expenses",
  refund: "payment_refunds",
};

/**
 * POST /api/vendor/bank-reconciliation/assign
 * Body: { accountId, items: [{ sourceType, sourceId }] }
 * Asigna movimientos "sin cuenta" a una cuenta (históricos o
 * cargados sin elegir cuenta). Nada se asume solo.
 */
export async function POST(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json({ error: "Bancos forma parte del plan Gestión integral", code: "plan_limit" }, { status: 403 });
  }
  const body = await request.json().catch(() => ({}));
  const accountId = String(body?.accountId || "");
  if (!(await isUsableAccount(gate.vendor.id, accountId))) {
    return NextResponse.json({ error: "Elegí una cuenta bancaria del comercio" }, { status: 400 });
  }
  const items = Array.isArray(body?.items) ? body.items : [];
  if (items.length === 0) return NextResponse.json({ error: "No hay movimientos para asignar" }, { status: 400 });
  if (items.length > 200) return NextResponse.json({ error: "Asigná de a tandas de 200" }, { status: 400 });

  type ValidItem = { table: string; hasCol: boolean; sourceId: string };
  const valid: ValidItem[] = [];
  for (const it of items) {
    const table = SOURCE_TABLE[String(it?.sourceType || "")];
    if (!table) continue;
    const sourceId = String(it?.sourceId || "");
    if (!sourceId) continue;
    const hasCol = await hasColumn(POOL, table, "bank_account_id").catch(() => false);
    valid.push({ table, hasCol, sourceId });
  }
  if (valid.length === 0) return NextResponse.json({ error: "Movimientos inválidos" }, { status: 400 });
  if (valid.some((v) => !v.hasCol)) {
    return NextResponse.json(
      { error: "Falta aplicar la migración migrate-bank-reconciliation.sql (columnas de cuenta en egresos/ingresos manuales)", code: "migration_pending" },
      { status: 503 }
    );
  }

  const updated = await withTransaction(async (tx) => {
    let n = 0;
    for (const v of valid) {
      const rows = await tx.query<{ id: string }>(
        `UPDATE ${v.table} SET bank_account_id = $1 WHERE id = $2 AND vendor_id = $3 RETURNING id`,
        [accountId, v.sourceId, gate.vendor.id]
      );
      n += rows.length;
    }
    return n;
  }).catch(() => null);
  if (updated == null) return NextResponse.json({ error: "No se pudo asignar" }, { status: 500 });
  return NextResponse.json({ ok: true, updated });
}
