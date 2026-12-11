import { hasColumn, hasTable, queryMany, queryOne } from "@/lib/db";
import { logApiError } from "@/lib/api-error";
import { adjustmentSalesFilter } from "@/lib/sales-totals";

/**
 * Libro bancario por cuenta (Finanzas > Bancos) — fuente ÚNICA del
 * informe y de la conciliación. Detalla, movimiento por movimiento,
 * todo lo que debería haber impactado en UNA cuenta bancaria del
 * comercio en un período, con saldo corrido:
 *
 *  Créditos: cobros por transferencia ya atribuidos a la cuenta
 *    (`order_payments`, pedidos sin filas, cobros de turnos,
 *    ingresos manuales) + movimientos manuales de entrada.
 *  Débitos: gastos y reembolsos pagados por transferencia desde la
 *    cuenta + movimientos manuales de salida/traspasos.
 *
 * Mismas invariantes que la Caja (`sales-totals.ts`): excluye
 * pedidos cancelados, de prueba y ventas nacidas de un ajuste
 * post-cierre (ya representadas en su Z). Un pedido con filas en
 * `order_payments` nunca se duplica desde `orders`.
 *
 * Tolerante a migraciones sin aplicar: sin `migrate-bank-accounts`
 * no hay fuentes; sin `migrate-bank-reconciliation` los egresos no
 * tienen cuenta posible y caen en el grupo "sin asignar".
 */

const POOL = {
  query: <T extends Record<string, any>>(sql: string, params: unknown[] = []) => queryMany<T>(sql, params),
};

export type BankLedgerSourceType =
  | "order_payment"
  | "order"
  | "booking"
  | "manual_income"
  | "expense"
  | "refund"
  | "bank_manual";

export type BankLedgerEntry = {
  sourceType: BankLedgerSourceType;
  sourceId: string;
  /** Día civil AR del movimiento ("YYYY-MM-DD"). */
  date: string;
  concept: string;
  reference: string;
  counterparty: string;
  debit: number;
  credit: number;
  /** Saldo corrido tras este movimiento (null para "sin asignar"). */
  balance: number | null;
  bankAccountId: string | null;
  /** Monto ya emparejado contra el extracto importado ($0 = pendiente). */
  matchedAmount: number;
};

export type BankLedgerResult = {
  entries: BankLedgerEntry[];
  unassigned: BankLedgerEntry[];
  openingBalance: number;
  openingSource: "param" | "opening_balance" | "zero";
  totalCredits: number;
  totalDebits: number;
  closingBalance: number;
  /** La migración de egresos atribuibles está aplicada. */
  egressesAttributed: boolean;
  /** Existe tabla de extractos importados. */
  statementsReady: boolean;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const TZ_EXPR = (col: string) => `((${col}) AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text`;

type RawEntry = Omit<BankLedgerEntry, "balance" | "matchedAmount">;

async function sourceEntries(
  vendorId: string,
  since: string,
  until: string,
  accountId: string | null,
  unassigned: boolean
): Promise<RawEntry[]> {
  const out: RawEntry[] = [];
  // accountId en modo cuenta; null en modo "sin asignar".
  const bankPred = (alias: string) => {
    const p = alias ? `${alias}.` : "";
    return unassigned ? `${p}bank_account_id IS NULL` : `${p}bank_account_id = $4`;
  };
  const params: unknown[] = unassigned ? [vendorId, since, until] : [vendorId, since, until, accountId];
  const notAdjustment = await adjustmentSalesFilter("o");
  const ordersHasBank = await hasColumn(POOL, "orders", "bank_account_id").catch(() => false);
  const ordersHasPreview = await hasColumn(POOL, "orders", "is_preview").catch(() => false);
  const ordersHasNumber = await hasColumn(POOL, "orders", "order_number").catch(() => false);
  const bookingsHasBank = await hasColumn(POOL, "bookings", "bank_account_id").catch(() => false);
  const manualHasBank = await hasColumn(POOL, "manual_income", "bank_account_id").catch(() => false);
  const expensesHasBank = await hasColumn(POOL, "expenses", "bank_account_id").catch(() => false);
  const refundsHasBank = await hasColumn(POOL, "payment_refunds", "bank_account_id").catch(() => false);
  const hasPayments = await hasTable(POOL, "order_payments").catch(() => false);
  const hasManualTable = await hasTable(POOL, "manual_income").catch(() => false);
  const hasExpenses = await hasTable(POOL, "expenses").catch(() => false);
  const hasRefunds = await hasTable(POOL, "payment_refunds").catch(() => false);
  const hasManualMovements = await hasTable(POOL, "bank_movements_manual").catch(() => false);
  const previewCol = ordersHasPreview ? "AND COALESCE(o.is_preview, false) = false" : "";
  const numberExpr = ordersHasNumber ? "o.order_number" : "NULL";

  // 1) Pagos combinados/parciales por transferencia (filas propias).
  if (hasPayments && (unassigned || accountId)) {
    try {
      const rows = await queryMany<Record<string, any>>(
        `SELECT p.id, p.order_id, p.amount, p.kind, ${TZ_EXPR("CASE WHEN p.kind = 'cobro' THEN o.paid_at ELSE p.created_at END")} AS day,
                ${numberExpr} AS order_number, o.customer_name
           FROM order_payments p JOIN orders o ON o.id = p.order_id
          WHERE p.vendor_id = $1 AND p.method = 'transferencia'
            AND ${unassigned ? "p.bank_account_id IS NULL" : "p.bank_account_id = $4"}
            AND CASE WHEN p.kind = 'cobro'
                     THEN o.paid_at >= $2 AND o.paid_at < $3
                     ELSE p.created_at >= $2 AND p.created_at < $3 END
            AND o.status <> 'cancelled' ${previewCol} ${notAdjustment}`,
        params
      );
      for (const r of rows || []) {
        out.push({
          sourceType: "order_payment",
          sourceId: String(r.id),
          date: String(r.day || "").slice(0, 10),
          concept: `Cobro de pedido${r.kind === "parcial" ? " (parcial)" : ""}`,
          reference: r.order_number != null ? `Pedido N°${r.order_number}` : `Pedido ${String(r.order_id).slice(0, 8)}`,
          counterparty: String(r.customer_name || ""),
          debit: 0,
          credit: round2(Number(r.amount) || 0),
          bankAccountId: unassigned ? null : accountId,
        });
      }
    } catch (e) {
      logApiError("bank-ledger/payments", e);
    }
  }

  // 2) Pedidos por transferencia SIN filas (medio único).
  if (ordersHasBank) {
    try {
      const viaCol = await hasColumn(POOL, "orders", "paid_via_payments").catch(() => false);
      const rows = await queryMany<Record<string, any>>(
        `SELECT o.id, o.total, ${TZ_EXPR("o.paid_at")} AS day, ${numberExpr} AS order_number, o.customer_name
           FROM orders o
          WHERE o.vendor_id = $1 AND o.payment_method = 'transferencia'
            AND ${bankPred("o")}
            AND o.paid_at >= $2 AND o.paid_at < $3
            AND o.status <> 'cancelled' ${previewCol}
            ${viaCol ? "AND COALESCE(o.paid_via_payments, false) = false" : ""} ${notAdjustment}`,
        params
      );
      for (const r of rows || []) {
        out.push({
          sourceType: "order",
          sourceId: String(r.id),
          date: String(r.day || "").slice(0, 10),
          concept: "Cobro de pedido por transferencia",
          reference: r.order_number != null ? `Pedido N°${r.order_number}` : `Pedido ${String(r.id).slice(0, 8)}`,
          counterparty: String(r.customer_name || ""),
          debit: 0,
          credit: round2(Number(r.total) || 0),
          bankAccountId: unassigned ? null : accountId,
        });
      }
    } catch (e) {
      logApiError("bank-ledger/orders", e);
    }
  }

  // 3) Cobros de turnos/órdenes por transferencia.
  if (bookingsHasBank) {
    try {
      const previewB = (await hasColumn(POOL, "bookings", "is_preview").catch(() => false))
        ? "AND COALESCE(is_preview, false) = false"
        : "";
      const rows = await queryMany<Record<string, any>>(
        `SELECT b.id, b.amount_paid, ${TZ_EXPR("b.paid_at")} AS day, b.customer_name, b.service_name
           FROM bookings b
          WHERE b.vendor_id = $1 AND b.payment_method = 'transferencia'
            AND ${bankPred("b")}
            AND b.paid_at >= $2 AND b.paid_at < $3
            AND COALESCE(b.payment_status, '') = 'paid' AND COALESCE(b.amount_paid, 0) > 0
            AND COALESCE(b.status, '') <> 'cancelled' ${previewB}`,
        params
      );
      for (const r of rows || []) {
        out.push({
          sourceType: "booking",
          sourceId: String(r.id),
          date: String(r.day || "").slice(0, 10),
          concept: `Cobro de turno${r.service_name ? ` · ${r.service_name}` : ""}`,
          reference: `Turno ${String(r.id).slice(0, 8)}`,
          counterparty: String(r.customer_name || ""),
          debit: 0,
          credit: round2(Number(r.amount_paid) || 0),
          bankAccountId: unassigned ? null : accountId,
        });
      }
    } catch (e) {
      logApiError("bank-ledger/bookings", e);
    }
  }

  // 4) Ingresos manuales (packs/giftcards) por transferencia.
  if (hasManualTable && (manualHasBank || unassigned)) {
    try {
      const rows = await queryMany<Record<string, any>>(
        manualHasBank
          ? `SELECT id, amount, ${TZ_EXPR("created_at")} AS day, kind, note FROM manual_income
              WHERE vendor_id = $1 AND payment_method = 'transferencia'
                AND ${bankPred("")}
                AND created_at >= $2 AND created_at < $3 ORDER BY created_at ASC`
          : `SELECT id, amount, ${TZ_EXPR("created_at")} AS day, kind, note FROM manual_income
              WHERE vendor_id = $1 AND payment_method = 'transferencia'
                AND created_at >= $2 AND created_at < $3 ORDER BY created_at ASC`,
        params
      );
      for (const r of rows || []) {
        out.push({
          sourceType: "manual_income",
          sourceId: String(r.id),
          date: String(r.day || "").slice(0, 10),
          concept: r.kind === "giftcard" ? "Venta de tarjeta de regalo" : "Venta de pack de sesiones",
          reference: `Ingreso manual ${String(r.id).slice(0, 8)}`,
          counterparty: String(r.note || ""),
          debit: 0,
          credit: round2(Number(r.amount) || 0),
          bankAccountId: unassigned ? null : accountId,
        });
      }
    } catch (e) {
      logApiError("bank-ledger/manualIncome", e);
    }
  }

  // 5) Gastos pagados por transferencia desde la cuenta.
  if (hasExpenses && (expensesHasBank || unassigned)) {
    try {
      const rows = await queryMany<Record<string, any>>(
        expensesHasBank
          ? `SELECT id, amount, spent_at::text AS day, category, supplier, note, source FROM expenses
              WHERE vendor_id = $1 AND payment_method = 'transferencia'
                AND ${bankPred("")}
                AND spent_at >= $2::date AND spent_at < $3::date ORDER BY spent_at ASC`
          : `SELECT id, amount, spent_at::text AS day, category, supplier, note, source FROM expenses
              WHERE vendor_id = $1 AND payment_method = 'transferencia'
                AND spent_at >= $2::date AND spent_at < $3::date ORDER BY spent_at ASC`,
        params
      );
      for (const r of rows || []) {
        out.push({
          sourceType: "expense",
          sourceId: String(r.id),
          date: String(r.day || "").slice(0, 10),
          concept: `Gasto · ${r.category || "Varios"}`,
          reference: `Gasto ${String(r.id).slice(0, 8)}`,
          counterparty: String(r.supplier || r.note || ""),
          debit: round2(Number(r.amount) || 0),
          credit: 0,
          bankAccountId: unassigned ? null : accountId,
        });
      }
    } catch (e) {
      logApiError("bank-ledger/expenses", e);
    }
  }

  // 6) Reembolsos devueltos por transferencia.
  if (hasRefunds && (refundsHasBank || unassigned)) {
    try {
      const rows = await queryMany<Record<string, any>>(
        refundsHasBank
          ? `SELECT id, amount, ${TZ_EXPR("created_at")} AS day, reason, order_id FROM payment_refunds
              WHERE vendor_id = $1 AND method = 'transferencia'
                AND ${bankPred("")}
                AND created_at >= $2 AND created_at < $3 ORDER BY created_at ASC`
          : `SELECT id, amount, ${TZ_EXPR("created_at")} AS day, reason, order_id FROM payment_refunds
              WHERE vendor_id = $1 AND method = 'transferencia'
                AND created_at >= $2 AND created_at < $3 ORDER BY created_at ASC`,
        params
      );
      for (const r of rows || []) {
        out.push({
          sourceType: "refund",
          sourceId: String(r.id),
          date: String(r.day || "").slice(0, 10),
          concept: "Reembolso de venta",
          reference: `Reembolso ${String(r.id).slice(0, 8)}`,
          counterparty: String(r.reason || ""),
          debit: round2(Number(r.amount) || 0),
          credit: 0,
          bankAccountId: unassigned ? null : accountId,
        });
      }
    } catch (e) {
      logApiError("bank-ledger/refunds", e);
    }
  }

  // 7) Movimientos manuales de cuenta (incl. traspasos: dos filas).
  if (hasManualMovements && !unassigned && accountId) {
    try {
      const rows = await queryMany<Record<string, any>>(
        `SELECT id, kind, amount, occurred_on::text AS day, concept, from_account_id, to_account_id
           FROM bank_movements_manual
          WHERE vendor_id = $1 AND (from_account_id = $4 OR to_account_id = $4)
            AND occurred_on >= $2::date AND occurred_on < $3::date
          ORDER BY occurred_on ASC, created_at ASC`,
        params
      );
      for (const r of rows || []) {
        const base = {
          sourceType: "bank_manual" as const,
          sourceId: String(r.id),
          date: String(r.day || "").slice(0, 10),
          reference: `Movimiento ${String(r.id).slice(0, 8)}`,
          counterparty: "",
          bankAccountId: accountId,
        };
        const label = String(r.concept || "Movimiento de cuenta");
        if (r.kind === "in" && String(r.to_account_id) === accountId) {
          out.push({ ...base, concept: label, debit: 0, credit: round2(Number(r.amount) || 0) });
        } else if (r.kind === "out" && String(r.from_account_id) === accountId) {
          out.push({ ...base, concept: label, debit: round2(Number(r.amount) || 0), credit: 0 });
        } else if (r.kind === "transfer") {
          if (String(r.from_account_id) === accountId) {
            out.push({ ...base, concept: `Traspaso · ${label}`, debit: round2(Number(r.amount) || 0), credit: 0 });
          }
          if (String(r.to_account_id) === accountId) {
            out.push({ ...base, concept: `Traspaso · ${label}`, debit: 0, credit: round2(Number(r.amount) || 0) });
          }
        }
      }
    } catch (e) {
      logApiError("bank-ledger/manualMovements", e);
    }
  }

  return out;
}

/** Mapa sourceType:sourceId → monto ya conciliado contra extractos. */
async function fetchMatchedAmounts(vendorId: string): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    if (!(await hasTable(POOL, "bank_matches"))) return map;
    const rows = await queryMany<{ source_type: string; source_id: string; total: number | string }>(
      `SELECT source_type, source_id, SUM(allocated_amount) AS total
         FROM bank_matches WHERE vendor_id = $1 GROUP BY source_type, source_id`,
      [vendorId]
    );
    for (const r of rows || []) map.set(`${r.source_type}:${r.source_id}`, round2(Number(r.total) || 0));
  } catch {
    /* sin migración: nada conciliado todavía */
  }
  return map;
}

/** `since`/`until` son instantes ISO en rango semiabierto [since, until). */
export async function fetchBankLedger(
  vendorId: string,
  opts: { accountId: string | null; since: string; until: string; openingBalance?: number | null }
): Promise<BankLedgerResult> {
  const { accountId, since, until } = opts;
  const egressesAttributed = await hasColumn(POOL, "expenses", "bank_account_id").catch(() => false);
  const statementsReady = await hasTable(POOL, "bank_statements").catch(() => false);
  const matched = await fetchMatchedAmounts(vendorId);

  let openingBalance = 0;
  let openingSource: BankLedgerResult["openingSource"] = "zero";
  if (accountId) {
    if (opts.openingBalance != null && Number.isFinite(opts.openingBalance)) {
      openingBalance = round2(opts.openingBalance);
      openingSource = "param";
    } else {
      try {
        const row = await queryOne<{ amount: number | string }>(
          `SELECT amount FROM vendor_opening_balances
            WHERE vendor_id = $1 AND kind = 'banco' AND bank_account_id = $2 LIMIT 1`,
          [vendorId, accountId]
        );
        if (row) {
          openingBalance = round2(Number(row.amount) || 0);
          openingSource = "opening_balance";
        }
      } catch {
        /* tabla de saldo inicial sin aplicar: arranca en 0 y el panel lo avisa */
      }
    }
  }

  const sortEntries = (list: RawEntry[]) =>
    list.sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));

  const raw = accountId ? sortEntries(await sourceEntries(vendorId, since, until, accountId, false)) : [];
  let running = openingBalance;
  const entries: BankLedgerEntry[] = raw.map((e) => {
    running = round2(running + e.credit - e.debit);
    return { ...e, balance: running, matchedAmount: matched.get(`${e.sourceType}:${e.sourceId}`) || 0 };
  });
  const totalCredits = round2(entries.reduce((s, e) => s + e.credit, 0));
  const totalDebits = round2(entries.reduce((s, e) => s + e.debit, 0));

  const rawUnassigned = sortEntries(await sourceEntries(vendorId, since, until, null, true));
  const unassigned: BankLedgerEntry[] = rawUnassigned.map((e) => ({
    ...e,
    balance: null,
    matchedAmount: matched.get(`${e.sourceType}:${e.sourceId}`) || 0,
  }));

  return {
    entries,
    unassigned,
    openingBalance,
    openingSource,
    totalCredits,
    totalDebits,
    closingBalance: round2(openingBalance + totalCredits - totalDebits),
    egressesAttributed,
    statementsReady,
  };
}
