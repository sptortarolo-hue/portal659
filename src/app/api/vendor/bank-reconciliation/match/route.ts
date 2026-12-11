import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryOne, queryMany, hasTable, withTransaction } from "@/lib/db";
import { NextResponse } from "next/server";
import { isUsableAccount } from "@/lib/bank-accounts-server";

export const dynamic = "force-dynamic";
const round2 = (n: number) => Math.round(n * 100) / 100;

const SOURCE_TABLE: Record<string, string> = {
  order_payment: "order_payments",
  order: "orders",
  booking: "bookings",
  manual_income: "manual_income",
  expense: "expenses",
  refund: "payment_refunds",
};

type EntryInfo = { amount: number; bankAccountId: string | null; isCredit: boolean };

async function entryInfo(vendorId: string, sourceType: string, sourceId: string): Promise<EntryInfo | null> {
  try {
    if (sourceType === "settlement") {
      const r = await queryOne<{ net: number }>(
        `SELECT net FROM provider_settlements WHERE id = $1 AND vendor_id = $2`,
        [sourceId, vendorId]
      );
      return r ? { amount: round2(Number(r.net) || 0), bankAccountId: null, isCredit: true } : null;
    }
    if (sourceType === "bank_manual") {
      const r = await queryOne<{ amount: number; kind: string; from_account_id: string | null; to_account_id: string | null }>(
        `SELECT amount, kind, from_account_id, to_account_id FROM bank_movements_manual WHERE id = $1 AND vendor_id = $2`,
        [sourceId, vendorId]
      );
      if (!r) return null;
      return {
        amount: round2(Number(r.amount) || 0),
        bankAccountId: r.to_account_id || r.from_account_id,
        isCredit: r.kind === "in" || (r.kind === "transfer" && !!r.to_account_id),
      };
    }
    const table = SOURCE_TABLE[sourceType];
    if (!table) return null;
    if (sourceType === "order_payment") {
      const r = await queryOne<{ amount: number; bank_account_id: string | null }>(
        `SELECT amount, bank_account_id FROM order_payments WHERE id = $1 AND vendor_id = $2`,
        [sourceId, vendorId]
      );
      return r ? { amount: round2(Number(r.amount) || 0), bankAccountId: r.bank_account_id, isCredit: true } : null;
    }
    if (sourceType === "order") {
      const r = await queryOne<{ total: number; bank_account_id: string | null }>(
        `SELECT total, bank_account_id FROM orders WHERE id = $1 AND vendor_id = $2`,
        [sourceId, vendorId]
      );
      return r ? { amount: round2(Number(r.total) || 0), bankAccountId: r.bank_account_id, isCredit: true } : null;
    }
    if (sourceType === "booking") {
      const r = await queryOne<{ amount_paid: number; bank_account_id: string | null }>(
        `SELECT amount_paid, bank_account_id FROM bookings WHERE id = $1 AND vendor_id = $2`,
        [sourceId, vendorId]
      );
      return r ? { amount: round2(Number(r.amount_paid) || 0), bankAccountId: r.bank_account_id, isCredit: true } : null;
    }
    if (sourceType === "manual_income") {
      const r = await queryOne<{ amount: number; bank_account_id: string | null }>(
        `SELECT amount, bank_account_id FROM manual_income WHERE id = $1 AND vendor_id = $2`,
        [sourceId, vendorId]
      );
      return r ? { amount: round2(Number(r.amount) || 0), bankAccountId: r.bank_account_id, isCredit: true } : null;
    }
    if (sourceType === "expense") {
      const r = await queryOne<{ amount: number; bank_account_id: string | null }>(
        `SELECT amount, bank_account_id FROM expenses WHERE id = $1 AND vendor_id = $2`,
        [sourceId, vendorId]
      );
      return r ? { amount: round2(Number(r.amount) || 0), bankAccountId: r.bank_account_id, isCredit: false } : null;
    }
    if (sourceType === "refund") {
      const r = await queryOne<{ amount: number; bank_account_id: string | null }>(
        `SELECT amount, bank_account_id FROM payment_refunds WHERE id = $1 AND vendor_id = $2`,
        [sourceId, vendorId]
      );
      return r ? { amount: round2(Number(r.amount) || 0), bankAccountId: r.bank_account_id, isCredit: false } : null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * POST /api/vendor/bank-reconciliation/match
 *  - { lineId, sourceType, sourceId, confidence? } → crea el match
 *  - { lineId, action: "ignore" | "unignore" } → marca la línea
 */
export async function POST(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json({ error: "Bancos forma parte del plan Gestión integral", code: "plan_limit" }, { status: 403 });
  }
  const ready = await hasTable(
    { query: <T extends Record<string, any>>(sql: string, p: unknown[] = []) => queryMany<T>(sql, p) },
    "bank_matches"
  ).catch(() => false);
  if (!ready) {
    return NextResponse.json({ error: "Falta aplicar la migración migrate-bank-reconciliation.sql", code: "migration_pending" }, { status: 503 });
  }
  const body = await request.json().catch(() => ({}));
  const lineId = String(body?.lineId || "");
  if (!lineId) return NextResponse.json({ error: "Falta la línea del extracto" }, { status: 400 });

  const line = await queryOne<{ id: string; bank_account_id: string | null; debit: number; credit: number; ignored_at: string | null }>(
    `SELECT id, bank_account_id, debit, credit, ignored_at FROM bank_statement_lines WHERE id = $1 AND vendor_id = $2`,
    [lineId, gate.vendor.id]
  );
  if (!line) return NextResponse.json({ error: "Línea del extracto no encontrada" }, { status: 404 });

  if (body?.action === "ignore" || body?.action === "unignore") {
    await queryOne(
      `UPDATE bank_statement_lines
          SET ignored_at = ${body.action === "ignore" ? "now()" : "NULL"}
        WHERE id = $1 AND vendor_id = $2`,
      [lineId, gate.vendor.id]
    ).catch(() => null);
    return NextResponse.json({ ok: true });
  }

  const sourceType = String(body?.sourceType || "");
  const sourceId = String(body?.sourceId || "");
  if (!sourceId || !(SOURCE_TABLE[sourceType] || sourceType === "bank_manual" || sourceType === "settlement")) {
    return NextResponse.json({ error: "Falta el movimiento del libro a conciliar" }, { status: 400 });
  }
  const info = await entryInfo(gate.vendor.id, sourceType, sourceId);
  if (!info) return NextResponse.json({ error: "Movimiento del libro no encontrado" }, { status: 404 });
  if (line.bank_account_id && info.bankAccountId && info.bankAccountId !== line.bank_account_id) {
    return NextResponse.json({ error: "Ese movimiento es de otra cuenta bancaria" }, { status: 400 });
  }
  const lineIsCredit = Number(line.credit) > 0;
  if (info.isCredit !== lineIsCredit) {
    return NextResponse.json({ error: "Un crédito del extracto solo se concilia contra un ingreso (y viceversa)" }, { status: 400 });
  }

  const created = await withTransaction(async (tx) => {
    const lineAllocated = await tx.queryOne<{ total: number | string }>(
      `SELECT COALESCE(SUM(allocated_amount), 0) AS total FROM bank_matches WHERE statement_line_id = $1`,
      [lineId]
    );
    const entryAllocated = await tx.queryOne<{ total: number | string }>(
      `SELECT COALESCE(SUM(allocated_amount), 0) AS total FROM bank_matches WHERE vendor_id = $1 AND source_type = $2 AND source_id = $3`,
      [gate.vendor.id, sourceType, sourceId]
    );
    const lineAmount = round2(lineIsCredit ? Number(line.credit) : Number(line.debit));
    const lineRemaining = round2(lineAmount - (Number(lineAllocated?.total) || 0));
    const entryRemaining = round2(info.amount - (Number(entryAllocated?.total) || 0));
    const allocated = round2(Math.min(lineRemaining, entryRemaining));
    if (!(allocated > 0)) return { error: "Ese movimiento ya está conciliado por completo (o la línea ya no tiene saldo)" } as const;
    const confidence = body?.confidence === "exact" || body?.confidence === "probable" ? String(body.confidence) : "manual";
    const row = await tx.queryOne<{ id: string }>(
      `INSERT INTO bank_matches (vendor_id, statement_line_id, source_type, source_id, allocated_amount, confidence, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (statement_line_id, source_type, source_id) DO NOTHING
       RETURNING id`,
      [gate.vendor.id, lineId, sourceType, sourceId, allocated, confidence, gate.previewSession ? null : gate.user.id]
    );
    if (!row) return { error: "Ese par ya estaba conciliado" } as const;
    return { id: row.id, allocated } as const;
  }).catch(() => null);
  if (!created) return NextResponse.json({ error: "No se pudo guardar la conciliación" }, { status: 500 });
  if ("error" in created) return NextResponse.json({ error: created.error }, { status: 409 });
  return NextResponse.json({ ok: true, matchId: created.id, allocated: created.allocated });
}
