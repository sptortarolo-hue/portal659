import { NextResponse } from "next/server";
import { getVendorByRequest } from "@/lib/vendor-utils";
import { queryMany, queryOne, withTransaction } from "@/lib/db";
import { listVendorBankAccounts } from "@/lib/bank-accounts-server";
import {
  OPENING_BALANCE_MIGRATION,
  isOpeningConfigured,
  normalizeOpeningRows,
  openingTotals,
  type OpeningBalanceRow,
} from "@/lib/opening-balance";

export const dynamic = "force-dynamic";

/** Cuenta del comercio (sólo lo que necesita el PUT: dueño + nombre). */
type OwnedAccount = { id: string; label: string };

/** Fila guardada + metadatos de auditoría (sirven para el panel). */
type StoredRow = OpeningBalanceRow & {
  created_at: string | null;
  updated_at: string | null;
  updated_by_name: string | null;
};

async function tableReady(): Promise<boolean> {
  try {
    const row = await queryOne<{ ok: boolean }>(
      `SELECT to_regclass('public.vendor_opening_balances') IS NOT NULL AS ok`
    );
    return row?.ok === true;
  } catch {
    return false;
  }
}

async function readRows(vendorId: string): Promise<StoredRow[]> {
  try {
    const rows = await queryMany<Record<string, any>>(
      `SELECT b.id, b.kind, b.bank_account_id, b.label, b.amount,
              b.created_at, b.updated_at, p.full_name AS updated_by_name
         FROM vendor_opening_balances b
         LEFT JOIN profiles p ON p.id = b.updated_by
        WHERE b.vendor_id = $1
        ORDER BY (b.kind = 'efectivo') DESC, b.amount DESC, b.id ASC`,
      [vendorId]
    );
    return (rows || []).map((r) => ({
      id: String(r.id),
      kind: (r.kind === "efectivo" ? "efectivo" : "banco") as OpeningBalanceRow["kind"],
      bank_account_id: r.bank_account_id ? String(r.bank_account_id) : null,
      label: String(r.label || ""),
      amount: Number(r.amount) || 0,
      created_at: r.created_at ? String(r.created_at) : null,
      updated_at: r.updated_at ? String(r.updated_at) : null,
      updated_by_name: r.updated_by_name ?? null,
    }));
  } catch {
    return [];
  }
}

/** Primer carga y última corrección, para el "Cargado el / corregido por".
 *  Distingue el alta original de una corrección real: en el INSERT se
 *  sellan `created_at` y `updated_at` juntos, así que una corrección se
 *  anuncia sólo cuando hay diferencia real de tiempo (>1s). */
function audit(stored: StoredRow[]): { created_at: string | null; updated_at: string | null; updated_by_name: string | null } {
  const CORRECTION_MS = 1000;
  const times = stored.map((r) => new Date(r.created_at as string).getTime()).filter((n) => Number.isFinite(n));
  const created = times.length ? new Date(Math.min(...times)).toISOString() : null;
  const edited = stored
    .filter((r) => r.created_at && r.updated_at)
    .filter((r) => new Date(r.updated_at as string).getTime() - new Date(r.created_at as string).getTime() > CORRECTION_MS)
    .sort((a, b) => new Date(b.updated_at as string).getTime() - new Date(a.updated_at as string).getTime())[0];
  return {
    created_at: created,
    updated_at: edited?.updated_at ?? null,
    updated_by_name: edited?.updated_by_name ?? null,
  };
}

function snapshot(stored: StoredRow[]) {
  const rows: OpeningBalanceRow[] = stored.map(({ id, kind, bank_account_id, label, amount }) => ({
    id,
    kind,
    bank_account_id,
    label,
    amount,
  }));
  return {
    configured: isOpeningConfigured(rows),
    rows,
    ...openingTotals(rows),
    ...audit(stored),
  };
}

/**
 * GET /api/vendor/opening-balance — saldo de inicio de actividades.
 * Lo lee cualquier sesión del local (el bloque de Caja lo ve también
 * el Empleado). Tolerante a migración sin aplicar: `migration` en vez
 * de 500, y el panel simplemente no ofrece la carga.
 */
export async function GET(request: Request) {
  const { vendor } = await getVendorByRequest(request);
  if (!vendor) return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  if (!(await tableReady())) {
    return NextResponse.json({
      configured: false,
      rows: [],
      cash: 0,
      bank: 0,
      total: 0,
      created_at: null,
      updated_at: null,
      updated_by_name: null,
      accounts: [],
      migration: OPENING_BALANCE_MIGRATION,
    });
  }
  const [stored, accounts] = await Promise.all([readRows(vendor.id), listVendorBankAccounts(vendor.id)]);
  return NextResponse.json({
    ...snapshot(stored),
    accounts: accounts.map((a) => ({ id: a.id, label: a.label, alias: a.alias, cbu: a.cbu, active: a.active })),
    migration: null,
  });
}

/**
 * PUT /api/vendor/opening-balance — cargar (o corregir) el saldo.
 * Solo el dueño o el Encargado; la sesión de prueba NO puede (es
 * plata, no operativa). Reemplaza el set en una transacción: el
 * efectivo y las filas de cuenta hacen upsert (conservan la fecha de
 * carga original) y las que ya no vienen se borran.
 *
 * Body: { cash?: number, banks?: [{ account_id?: string, label?: string, amount: number }] }
 */
export async function PUT(request: Request) {
  const { vendor, userId, staffRole, staffLevel, previewSession } = await getVendorByRequest(request);
  if (!vendor) return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  if (previewSession) {
    return NextResponse.json(
      { error: "El saldo de inicio no se carga desde la vista de prueba", code: "preview" },
      { status: 403 }
    );
  }
  if (staffRole === "delivery") {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  if (staffRole === "staff" && staffLevel !== "admin") {
    return NextResponse.json(
      { error: "Tu nivel de usuario no puede cargar el saldo de inicio" },
      { status: 403 }
    );
  }
  if (!(await tableReady())) {
    return NextResponse.json(
      { error: `Falta aplicar la migración ${OPENING_BALANCE_MIGRATION} en la base de datos`, code: "migration_pending" },
      { status: 503 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const parsed = normalizeOpeningRows({
    cash: body?.cash,
    banks: Array.isArray(body?.banks) ? body.banks : [],
  });
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  // Etiquetas DEFINIDAS por el servidor: si la fila apunta a una cuenta
  // del comercio se usa ese nombre (nunca lo que manda el cliente).
  const accountIds = parsed.rows
    .map((r) => r.bank_account_id)
    .filter((id): id is string => typeof id === "string");
  const accountById = new Map<string, OwnedAccount>();
  if (accountIds.length > 0) {
    let accounts: OwnedAccount[] = [];
    try {
      accounts = (await queryMany<Record<string, any>>(
        `SELECT id, label FROM vendor_bank_accounts
          WHERE vendor_id = $1 AND id = ANY($2::uuid[])`,
        [vendor.id, accountIds]
      )) as OwnedAccount[];
    } catch {
      accounts = [];
    }
    for (const a of accounts) accountById.set(String(a.id), a);
    if (accountById.size !== accountIds.length) {
      return NextResponse.json({ error: "La cuenta bancaria no pertenece a este comercio" }, { status: 400 });
    }
    for (const r of parsed.rows) {
      if (r.kind === "banco" && r.bank_account_id) r.label = accountById.get(r.bank_account_id)!.label;
    }
  }

  const rows: OpeningBalanceRow[] = parsed.rows;
  const cashRow = rows.find((r) => r.kind === "efectivo") || null;
  const bankRows = rows.filter((r) => r.kind === "banco");
  const bankAccountIds = bankRows.map((r) => r.bank_account_id).filter((id): id is string => !!id);
  const freeRow = bankRows.find((r) => !r.bank_account_id) || null;
  const actor = userId || null;

  try {
    await withTransaction(async (tx) => {
      if (cashRow) {
        await tx.queryVoid(
          `INSERT INTO vendor_opening_balances (vendor_id, kind, bank_account_id, label, amount, created_by, updated_by)
           VALUES ($1, 'efectivo', NULL, $2, $3, $4, $4)
           ON CONFLICT (vendor_id) WHERE kind = 'efectivo'
           DO UPDATE SET amount = EXCLUDED.amount, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [vendor.id, cashRow.label || "Efectivo", cashRow.amount, actor]
        );
      } else {
        await tx.queryVoid(`DELETE FROM vendor_opening_balances WHERE vendor_id = $1 AND kind = 'efectivo'`, [
          vendor.id,
        ]);
      }

      for (const r of bankRows) {
        if (!r.bank_account_id) continue;
        await tx.queryVoid(
          `INSERT INTO vendor_opening_balances (vendor_id, kind, bank_account_id, label, amount, created_by, updated_by)
           VALUES ($1, 'banco', $2, $3, $4, $5, $5)
           ON CONFLICT (vendor_id, bank_account_id) WHERE bank_account_id IS NOT NULL
           DO UPDATE SET label = EXCLUDED.label, amount = EXCLUDED.amount, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [vendor.id, r.bank_account_id, r.label, r.amount, actor]
        );
      }

      // Filas que ya no vienen: las libres (se re-insertan abajo si hay)
      // y las de cuenta que quedaron fuera del set.
      await tx.queryVoid(
        `DELETE FROM vendor_opening_balances
          WHERE vendor_id = $1 AND kind = 'banco'
            AND (bank_account_id IS NULL OR NOT (bank_account_id = ANY($2::uuid[])))`,
        [vendor.id, bankAccountIds]
      );
      if (freeRow) {
        await tx.queryVoid(
          `INSERT INTO vendor_opening_balances (vendor_id, kind, bank_account_id, label, amount, created_by, updated_by)
           VALUES ($1, 'banco', NULL, $2, $3, $4, $4)`,
          [vendor.id, freeRow.label, freeRow.amount, actor]
        );
      }
    });
  } catch (e) {
    const { logApiError } = await import("@/lib/api-error");
    logApiError("vendor/opening-balance", e);
    return NextResponse.json({ error: "No se pudo guardar el saldo de inicio" }, { status: 500 });
  }

  const saved = await readRows(vendor.id);
  return NextResponse.json({ ok: true, ...snapshot(saved) });
}