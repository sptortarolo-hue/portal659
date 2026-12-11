import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryOne, queryMany } from "@/lib/db";
import { NextResponse } from "next/server";
import { fetchBankLedger } from "@/lib/bank-ledger";

export const dynamic = "force-dynamic";
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * POST /api/vendor/bank-statements/[id]/close { closingBalance? }
 * Cierra la conciliación solo si no queda nada sin emparejar de
 * ninguno de los dos lados (extracto ↔ libro), criterio del sector.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json({ error: "Bancos forma parte del plan Gestión integral", code: "plan_limit" }, { status: 403 });
  }
  const { id } = await params;
  const statement = await queryOne<Record<string, any>>(
    `SELECT * FROM bank_statements WHERE id = $1 AND vendor_id = $2`,
    [id, gate.vendor.id]
  ).catch(() => null);
  if (!statement) return NextResponse.json({ error: "Extracto no encontrado" }, { status: 404 });
  if (String(statement.status) === "closed") {
    return NextResponse.json({ error: "Esta conciliación ya está cerrada" }, { status: 409 });
  }
  if (!statement.bank_account_id) {
    return NextResponse.json({ error: "El extracto no tiene cuenta asignada" }, { status: 400 });
  }

  const fromDay = String(statement.period_from).slice(0, 10);
  const toDay = String(statement.period_to).slice(0, 10);
  const sinceISO = new Date(`${fromDay}T00:00:00-03:00`).toISOString();
  const nextDay = new Date(Date.parse(`${toDay}T12:00:00-03:00`) + 86400000)
    .toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const untilISO = new Date(`${nextDay}T00:00:00-03:00`).toISOString();

  const ledger = await fetchBankLedger(gate.vendor.id, {
    accountId: String(statement.bank_account_id),
    since: sinceISO,
    until: untilISO,
    openingBalance: statement.opening_balance != null ? Number(statement.opening_balance) : null,
  });

  let unmatchedBookNet = 0;
  for (const e of ledger.entries) {
    const amount = e.credit > 0 ? e.credit : e.debit;
    const remaining = round2(amount - e.matchedAmount);
    if (remaining > 0) unmatchedBookNet = round2(unmatchedBookNet + (e.credit > 0 ? remaining : -remaining));
  }
  const lines = (await queryMany<{ id: string; debit: number; credit: number; ignored_at: string | null }>(
    `SELECT id, debit, credit, ignored_at FROM bank_statement_lines WHERE statement_id = $1`,
    [id]
  ).catch(() => [])) || [];
  let unmatchedLinesNet = 0;
  for (const l of lines) {
    if (l.ignored_at) continue;
    const allocatedRow = await queryOne<{ total: number | string }>(
      `SELECT COALESCE(SUM(allocated_amount), 0) AS total FROM bank_matches WHERE statement_line_id = $1`,
      [l.id]
    ).catch(() => null);
    const amount = round2(Number(l.credit) > 0 ? Number(l.credit) : Number(l.debit));
    const remaining = round2(amount - (Number(allocatedRow?.total) || 0));
    if (remaining > 0) {
      unmatchedLinesNet = round2(unmatchedLinesNet + (Number(l.credit) > 0 ? remaining : -remaining));
    }
  }

  if (Math.abs(unmatchedBookNet) >= 0.01 || Math.abs(unmatchedLinesNet) >= 0.01) {
    return NextResponse.json(
      {
        error: "Todavía quedan movimientos sin conciliar de alguno de los dos lados",
        code: "unmatched_pending",
        unmatchedBookNet,
        unmatchedLinesNet,
      },
      { status: 409 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const closingBalance =
    body?.closingBalance != null && Number.isFinite(Number(body.closingBalance))
      ? round2(Number(body.closingBalance))
      : statement.closing_balance != null
        ? round2(Number(statement.closing_balance))
        : ledger.closingBalance;
  const updated = await queryOne<{ id: string }>(
    `UPDATE bank_statements SET status = 'closed', closing_balance = $1, closed_at = now()
      WHERE id = $2 AND vendor_id = $3 AND status = 'open' RETURNING id`,
    [closingBalance, id, gate.vendor.id]
  ).catch(() => null);
  if (!updated) return NextResponse.json({ error: "No se pudo cerrar la conciliación" }, { status: 500 });
  return NextResponse.json({ ok: true, closingBalance });
}
