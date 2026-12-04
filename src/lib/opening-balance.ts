/**
 * Saldo de inicio de actividades (efectivo + banco), discriminado.
 *
 * Client-safe: no importa `pg` ni la base. Lo consumen el panel
 * (card de Hoy, bloque de Caja, modal de carga) y el script de
 * verificación; la API valida con las MISMAS reglas.
 *
 * El registro es único por comercio y se carga una sola vez desde
 * Hoy; después se corrige (queda quién y cuándo) y se muestra de
 * solo lectura en Caja. No toca arqueo ni cierres: es la foto del
 * día en que el comercio empezó a operar.
 */

export const OPENING_BALANCE_MIGRATION = "migrate-opening-balance.sql";

/** Tope por línea: con $1.000.000.000 basta y sobra (mismo orden que la caja). */
export const OPENING_MAX_AMOUNT = 1e9;

/** Máximo de filas de banco (3 cuentas, o 1 fila libre si no hay cuentas). */
export const OPENING_MAX_BANK_ROWS = 4;

export type OpeningRowKind = "efectivo" | "banco";

export type OpeningBalanceRow = {
  id?: string;
  kind: OpeningRowKind;
  /** Fila de cuenta (null = fila libre "plata en el banco"). */
  bank_account_id: string | null;
  /** Snapshot del nombre al cargar ("Efectivo", "Banco Nación", ...). */
  label: string;
  amount: number;
};

export type OpeningTotals = { cash: number; bank: number; total: number };

/** Lo que manda el modal (vacío = esa línea no se carga). */
export type OpeningBalanceInput = {
  cash?: number | null;
  banks?: {
    account_id?: string | null;
    label?: string | null;
    amount?: number | null;
  }[];
};

/** Redondeo a 2 decimales (evita 0.30000000000000004). */
export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/** Monto válido de una línea (null = no se cargó esa línea). */
export function normalizeAmount(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(",", "."));
  if (!Number.isFinite(n) || n < 0 || n >= OPENING_MAX_AMOUNT) return null;
  return round2(n);
}

/**
 * Valida y normaliza lo que envía el panel. Mismas reglas que la API:
 *  - montos finitos, 0 ≤ x < 1.000.000.000, redondeados a 2 decimales;
 *  - un solo efectivo;
 *  - sin cuentas repetidas y como máximo UNA fila libre de banco;
 *  - al menos una línea cargada (aunque sea en 0).
 */
export function normalizeOpeningRows(input: OpeningBalanceInput): {
  ok: boolean;
  error?: string;
  rows: OpeningBalanceRow[];
} {
  const bad = (error: string) => ({ ok: false, error, rows: [] as OpeningBalanceRow[] });
  const cash = normalizeAmount(input?.cash);
  if (input?.cash != null && String(input.cash).trim() !== "" && cash === null) {
    return bad("El efectivo en caja debe ser un monto de 0 o más");
  }
  const banksRaw = Array.isArray(input?.banks) ? input.banks : [];
  if (banksRaw.length > OPENING_MAX_BANK_ROWS) {
    return bad("No podés cargar más de 4 cuentas bancarias");
  }
  const rows: OpeningBalanceRow[] = [];
  const seen = new Set<string>();
  let free = 0;
  for (const b of banksRaw) {
    const amount = normalizeAmount(b?.amount);
    if (amount === null) continue; // línea en blanco: no se carga
    const accountId = typeof b?.account_id === "string" && b.account_id.trim() ? b.account_id.trim() : null;
    if (accountId) {
      if (seen.has(accountId)) return bad("La misma cuenta bancaria aparece dos veces");
      seen.add(accountId);
      rows.push({ kind: "banco", bank_account_id: accountId, label: "", amount });
      continue;
    }
    const label = String(b?.label ?? "").trim();
    if (label.length < 1 || label.length > 60) {
      return bad("Ponele un nombre a la cuenta bancaria (ej: Banco Nación)");
    }
    free += 1;
    if (free > 1) return bad("Solo puede haber una cuenta bancaria sin datos cargados");
    rows.push({ kind: "banco", bank_account_id: null, label, amount });
  }
  if (cash !== null) rows.push({ kind: "efectivo", bank_account_id: null, label: "Efectivo", amount: cash });
  if (rows.length === 0) return bad("Cargá al menos un monto: efectivo o plata en el banco");
  return { ok: true, rows };
}

/** Totales discriminados (efectivo / banco / total). */
export function openingTotals(rows: OpeningBalanceRow[]): OpeningTotals {
  let cash = 0;
  let bank = 0;
  for (const r of rows || []) {
    const a = Number(r.amount) || 0;
    if (r.kind === "efectivo") cash += a;
    else bank += a;
  }
  return { cash: round2(cash), bank: round2(bank), total: round2(cash + bank) };
}

/** ¿El comercio ya cargó su saldo de inicio? (con filas = sí, incluso en 0). */
export function isOpeningConfigured(rows: OpeningBalanceRow[] | null | undefined): boolean {
  return Array.isArray(rows) && rows.length > 0;
}

/** Fecha legible corta (día mes, año). */
export function openingDateLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
}