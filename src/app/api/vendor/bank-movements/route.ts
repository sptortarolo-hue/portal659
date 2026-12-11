import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryOne, queryMany, hasTable } from "@/lib/db";
import { NextResponse } from "next/server";
import { isUsableAccount } from "@/lib/bank-accounts-server";

export const dynamic = "force-dynamic";
const MIGRATION = "migrate-bank-reconciliation.sql";

/**
 * POST /api/vendor/bank-movements — movimiento manual de cuenta.
 * Body: { kind: "in"|"out"|"transfer", amount, date?, concept,
 *         fromAccountId?, toAccountId? }
 * Cubre lo que nace en el banco y no en una venta/gasto: comisiones,
 * intereses, depósito de caja, traspasos entre cuentas.
 */
export async function POST(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json({ error: "Bancos forma parte del plan Gestión integral", code: "plan_limit" }, { status: 403 });
  }
  const ready = await hasTable(
    { query: <T extends Record<string, any>>(sql: string, p: unknown[] = []) => queryMany<T>(sql, p) },
    "bank_movements_manual"
  ).catch(() => false);
  if (!ready) {
    return NextResponse.json({ error: `Falta aplicar la migración ${MIGRATION} en la base de datos`, code: "migration_pending" }, { status: 503 });
  }
  const body = await request.json().catch(() => ({}));
  const kind = String(body?.kind || "");
  if (!["in", "out", "transfer"].includes(kind)) {
    return NextResponse.json({ error: "Tipo de movimiento inválido" }, { status: 400 });
  }
  const amount = Math.round((Number(body?.amount) || 0) * 100) / 100;
  if (!(amount > 0) || amount >= 1e9) return NextResponse.json({ error: "Indicá un monto mayor a 0" }, { status: 400 });
  const concept = String(body?.concept || "").trim().slice(0, 200);
  if (!concept) return NextResponse.json({ error: "Indicá el concepto" }, { status: 400 });
  const occurredOn =
    typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
      ? body.date
      : new Date().toISOString().slice(0, 10);
  const fromAccountId = typeof body?.fromAccountId === "string" && body.fromAccountId ? body.fromAccountId : null;
  const toAccountId = typeof body?.toAccountId === "string" && body.toAccountId ? body.toAccountId : null;

  if (kind === "in" && !(await isUsableAccount(gate.vendor.id, toAccountId))) {
    return NextResponse.json({ error: "Elegí la cuenta que recibe" }, { status: 400 });
  }
  if (kind === "out" && !(await isUsableAccount(gate.vendor.id, fromAccountId))) {
    return NextResponse.json({ error: "Elegí la cuenta que paga" }, { status: 400 });
  }
  if (kind === "transfer") {
    if (!(await isUsableAccount(gate.vendor.id, fromAccountId)) || !(await isUsableAccount(gate.vendor.id, toAccountId))) {
      return NextResponse.json({ error: "Elegí la cuenta de origen y la de destino" }, { status: 400 });
    }
    if (fromAccountId === toAccountId) {
      return NextResponse.json({ error: "El traspaso tiene que ser entre cuentas distintas" }, { status: 400 });
    }
  }

  const row = await queryOne<{ id: string }>(
    `INSERT INTO bank_movements_manual (vendor_id, kind, from_account_id, to_account_id, amount, occurred_on, concept, created_by)
     VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8) RETURNING id`,
    [gate.vendor.id, kind, fromAccountId, toAccountId, amount, occurredOn, concept, gate.previewSession ? null : gate.user.id]
  ).catch(() => null);
  if (!row) return NextResponse.json({ error: "No se pudo guardar el movimiento" }, { status: 500 });
  return NextResponse.json({ ok: true, id: row.id });
}
