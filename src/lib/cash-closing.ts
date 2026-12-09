import { queryMany, queryOne } from "@/lib/db";
import { salesTotals } from "@/lib/sales-totals";

const TZ_AR = "America/Argentina/Buenos_Aires";

export { CASH_METHOD_LABELS as CLOSING_METHOD_LABELS } from "@/lib/cash-methods";

export type ClosingMethodTotals = { count: number; total: number };

export type CashClosingSummary = {
  since: string;
  /** Caja del resumen (null = consolidado de todas). */
  cashBoxId?: string | null;
  /** Reembolsos del período (ya restados del neto). */
  refundsTotal?: number;
  refundsCount?: number;
  /** Cobrado por día civil AR (desglose por día del turno). */
  byDay?: Array<{ day: string; net: number; cash: number }>;
  ordersCount: number;
  /** VENDIDO del mismo período (por fecha de venta): lo que se vendió, no
   *  lo que entró. La diferencia contra `netTotal` es lo vendido que todavía
   *  no tiene registro de cobro (puente vendido/cobrado). */
  soldNet: number;
  grossTotal: number;
  discountsTotal: number;
  netTotal: number;
  byMethod: Record<string, ClosingMethodTotals>;
  /** Transferencias desglosadas por cuenta (multi-cuenta). Vacío si no
   *  hay cuentas o la migración no se aplicó. */
  transferByAccount: import("@/lib/bank-accounts").TransferByAccountRow[];
  cashTotal: number;
  avgTicket: number;
  /** Señas de apartados cobradas en el rango con saldo aún pendiente. Van
   * aparte para no duplicar: cuando se cobra el saldo, el total entra por
   * paid_at y la seña sale de acá. Visualización en Fase D (Caja para moda). */
  senasTotal: number;
  senasCount: number;
  senasByMethod: Record<string, ClosingMethodTotals>;
  /** TODOS los conceptos de descuento de los pedidos cobrados en el período
   *  (efectivo, volumen, giftcard, manual, promo): antes la Caja solo mostraba
   *  el de efectivo. Misma definición que Estadísticas y los reportes. */
  discounts: import("@/lib/order-discounts").DiscountBreakdown;
  /** Precio de lista: neto + todos los descuentos. */
  grossAll: number;
  /** Señas de turnos/consultas cobradas en el período (MP/Stripe). Se
   * suman al total del período en el mismo momento en que se acreditaron,
   * para que el cierre refleje todos los ingresos. */
  depositsTotal: number;
  depositsCount: number;
  depositsByMethod: Record<string, ClosingMethodTotals>;
  /** Egresos del libro de Gastos (manual + compras) creados en el período.
   *  Los retiros de caja categorizados (source='caja') ya están en los
   *  movimientos y se excluyen aquí para no duplicar. */
  egresosGastos: number;
  egresosGastosCount: number;
  /** Parte de esos gastos pagada en efectivo (baja el efectivo esperado). */
  gastosEfectivo: number;
  /** Ingresos manuales (packs/giftcards) creados en el período. */
  manualIncomeTotal: number;
  manualIncomeCount: number;
  manualIncomeByMethod: Record<string, ClosingMethodTotals>;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Inicio del día civil actual en horario argentino (offset fijo -03:00). */
function startOfTodayAr(): string {
  const dayKey = new Date().toLocaleDateString("en-CA", { timeZone: TZ_AR });
  return new Date(`${dayKey}T00:00:00-03:00`).toISOString();
}

/**
 * Momento desde el que se computan los cobros: si hay turno abierto, la
 * apertura; si no, el último Z guardado (o el arranque del día civil).
 * Así el resumen "en vivo" de la Caja se ancla al turno cuando lo hay.
 */
export async function lastClosingSince(vendorId: string, cashBoxId?: string | null): Promise<string> {
  if (cashBoxId) {
    const shift = await getOpenShift(vendorId, cashBoxId);
    if (shift?.opened_at) return new Date(shift.opened_at).toISOString();
    try {
      const hasBoxCol = await hasColumn("cash_closings", "cash_box_id");
      const last = await queryOne<{ closed_at: string }>(
        hasBoxCol
          ? `SELECT closed_at FROM cash_closings WHERE vendor_id = $1 AND cash_box_id = $2 ORDER BY closed_at DESC LIMIT 1`
          : `SELECT closed_at FROM cash_closings WHERE vendor_id = $1 ORDER BY closed_at DESC LIMIT 1`,
        hasBoxCol ? [vendorId, cashBoxId] : [vendorId]
      );
      if (last?.closed_at) return new Date(last.closed_at).toISOString();
    } catch {
      /* sin migración: cae al arranque de hoy */
    }
    return startOfTodayAr();
  }
  // Consolidado: desde la apertura más antigua entre los turnos abiertos.
  try {
    const earliest = await queryOne<{ opened_at: string }>(
      `SELECT MIN(opened_at) AS opened_at FROM cash_shifts WHERE vendor_id = $1 AND status = 'open'`,
      [vendorId]
    );
    if (earliest?.opened_at) return new Date(earliest.opened_at).toISOString();
  } catch {
    /* sin turnos */
  }
  const last = await queryOne<{ closed_at: string }>(
    `SELECT closed_at FROM cash_closings WHERE vendor_id = $1 ORDER BY closed_at DESC LIMIT 1`,
    [vendorId]
  );
  if (last?.closed_at) return new Date(last.closed_at).toISOString();
  return startOfTodayAr();
}

/** Turno de caja abierto de una caja (o el primero abierto sin especificar). */
export type CashShift = {
  id: string;
  cash_box_id: string | null;
  cash_box_name: string | null;
  opened_at: string;
  opening_amount: number;
  opened_by: string | null;
  opened_by_name: string | null;
  status: "open" | "closed";
};

/** Movimiento manual de efectivo dentro del turno. */
export type CashMovement = {
  id: string;
  kind: "ingreso" | "retiro";
  amount: number;
  reason: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  /** Si el movimiento es mitad de un traspaso entre cajas (Fase 8). */
  transfer_id?: string | null;
};

/**
 * Turno abierto del comercio (con nombre de quien lo abrió).
 * Tolerante a migración sin aplicar: devuelve null y la caja sigue en
 * modo legacy (período desde último Z).
 */
export async function getOpenShift(vendorId: string, cashBoxId?: string | null): Promise<CashShift | null> {
  try {
    const hasBoxCol = await hasColumn("cash_shifts", "cash_box_id");
    const boxSelect = hasBoxCol ? ", s.cash_box_id" : "";
    const boxFilter = cashBoxId && hasBoxCol ? " AND s.cash_box_id = $2" : "";
    const row = await queryOne<{
      id: string;
      cash_box_id?: string | null;
      opened_at: string;
      opening_amount: number;
      opened_by: string | null;
      opened_by_name: string | null;
      status: string;
    }>(
      `SELECT s.id${boxSelect}, s.opened_at, s.opening_amount, s.opened_by, s.status,
              p.full_name AS opened_by_name
       FROM cash_shifts s LEFT JOIN profiles p ON p.id = s.opened_by
       WHERE s.vendor_id = $1 AND s.status = 'open'${boxFilter}
       ORDER BY s.opened_at ASC LIMIT 1`,
      cashBoxId && hasBoxCol ? [vendorId, cashBoxId] : [vendorId]
    );
    if (!row) return null;
    let boxName: string | null = null;
    if (row.cash_box_id) {
      const b = await queryOne<{ name: string }>(
        `SELECT name FROM vendor_cash_boxes WHERE id = $1 LIMIT 1`,
        [row.cash_box_id]
      ).catch(() => null);
      boxName = b?.name ?? null;
    }
    return {
      id: row.id,
      cash_box_id: row.cash_box_id ?? null,
      cash_box_name: boxName,
      opened_at: new Date(row.opened_at).toISOString(),
      opening_amount: Number(row.opening_amount) || 0,
      opened_by: row.opened_by,
      opened_by_name: row.opened_by_name,
      status: "open",
    };
  } catch {
    return null;
  }
}

/** Todos los turnos abiertos del comercio (uno por caja), para la pill/consolidado. */
export async function listOpenShifts(vendorId: string): Promise<CashShift[]> {
  try {
    const hasBoxCol = await hasColumn("cash_shifts", "cash_box_id");
    const boxSelect = hasBoxCol ? ", s.cash_box_id" : "";
    const rows = await queryMany<{
      id: string;
      cash_box_id?: string | null;
      opened_at: string;
      opening_amount: number;
      opened_by: string | null;
      opened_by_name: string | null;
      status: string;
    }>(
      `SELECT s.id${boxSelect}, s.opened_at, s.opening_amount, s.opened_by, s.status,
              p.full_name AS opened_by_name
       FROM cash_shifts s LEFT JOIN profiles p ON p.id = s.opened_by
       WHERE s.vendor_id = $1 AND s.status = 'open'
       ORDER BY s.opened_at ASC`,
      [vendorId]
    );
    const out: CashShift[] = [];
    for (const row of rows || []) {
      let boxName: string | null = null;
      if (row.cash_box_id) {
        const b = await queryOne<{ name: string }>(
          `SELECT name FROM vendor_cash_boxes WHERE id = $1 LIMIT 1`,
          [row.cash_box_id]
        ).catch(() => null);
        boxName = b?.name ?? null;
      }
      out.push({
        id: row.id,
        cash_box_id: row.cash_box_id ?? null,
        cash_box_name: boxName,
        opened_at: new Date(row.opened_at).toISOString(),
        opening_amount: Number(row.opening_amount) || 0,
        opened_by: row.opened_by,
        opened_by_name: row.opened_by_name,
        status: "open",
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Movimientos del turno, ordenados por creación. */
export async function listShiftMovements(shiftId: string): Promise<CashMovement[]> {
  try {
    const hasTransferCol = await hasColumn("cash_movements", "transfer_id");
    const rows = await queryMany<{
      id: string;
      kind: string;
      amount: number;
      reason: string;
      created_by: string | null;
      created_by_name: string | null;
      created_at: string;
      transfer_id?: string | null;
    }>(
      `SELECT m.id, m.kind, m.amount, m.reason, m.created_by, m.created_at${hasTransferCol ? ", m.transfer_id" : ""},
              p.full_name AS created_by_name
       FROM cash_movements m LEFT JOIN profiles p ON p.id = m.created_by
       WHERE m.shift_id = $1 ORDER BY m.created_at ASC`,
      [shiftId]
    );
    return (rows || []).map((r) => ({
      id: r.id,
      kind: r.kind === "retiro" ? "retiro" : "ingreso",
      amount: Number(r.amount) || 0,
      reason: r.reason || "",
      created_by: r.created_by,
      created_by_name: r.created_by_name,
      created_at: new Date(r.created_at).toISOString(),
      transfer_id: r.transfer_id ?? null,
    }));
  } catch {
    return [];
  }
}

export type ShiftSummary = {
  shift: CashShift;
  movements: CashMovement[];
  ingresosTotal: number;
  retirosTotal: number;
  /** Traspasos entre cajas dentro de este turno (ya incluidos en ingresos/retiros). */
  transferInTotal: number;
  transferOutTotal: number;
  /** Egresos del libro de Gastos (manual + compras) creados en el período.
   *  Los retiros de caja categorizados (source='caja') ya están en
   *  retirosTotal y no se duplican. */
  egresosGastos: number;
  egresosGastosCount: number;
  gastosEfectivo: number;
  /**
   * Efectivo esperado/disponible ahora (estilo Lightspeed):
   * apertura + ventas en efectivo del turno (+ señas en efectivo con
   * saldo pendiente: plata física en el cajón) + ingresos − retiros.
   */
  expectedCash: number;
};

/** Resumen del turno: ventas del período + movimientos + esperado. */
export async function computeShiftSummary(
  vendorId: string,
  shift: CashShift
): Promise<ShiftSummary> {
  const sales = await computeCashClosing(vendorId, shift.opened_at, { cashBoxId: shift.cash_box_id });
  const movements = await listShiftMovements(shift.id);
  let ingresosTotal = 0;
  let retirosTotal = 0;
  let transferInTotal = 0;
  let transferOutTotal = 0;
  for (const m of movements) {
    if (m.kind === "retiro") retirosTotal += m.amount;
    else ingresosTotal += m.amount;
    if (m.transfer_id) {
      if (m.kind === "retiro") transferOutTotal += m.amount;
      else transferInTotal += m.amount;
    }
  }
  const senasCash = sales.senasByMethod?.["efectivo"]?.total ?? 0;
  const gastosEfectivo = sales.gastosEfectivo ?? 0;
  const expectedCash = round2(
    shift.opening_amount + sales.cashTotal + senasCash + ingresosTotal - retirosTotal - gastosEfectivo
  );
  return {
    shift,
    movements,
    ingresosTotal: round2(ingresosTotal),
    retirosTotal: round2(retirosTotal),
    transferInTotal: round2(transferInTotal),
    transferOutTotal: round2(transferOutTotal),
    egresosGastos: sales.egresosGastos ?? 0,
    egresosGastosCount: sales.egresosGastosCount ?? 0,
    gastosEfectivo: round2(gastosEfectivo),
    expectedCash,
  };
}

/**
 * Ajuste post-cierre (migrate-cash-adjustments).
 *
 * El Z congela el período y no se reescribe: si después aparece una venta sin
 * registrar, una venta duplicada o un medio de pago equivocado, se carga un
 * ajuste firmado. `amount` positivo sube el neto (y el efectivo esperado si el
 * medio es efectivo); negativo lo baja. Nunca mueve dinero ni reabre el turno.
 */
export type CashAdjustmentKind = "venta_faltante" | "venta_duplicada" | "otro";

export type CashAdjustment = {
  id: string;
  closing_id: string;
  amount: number;
  method: string;
  kind: CashAdjustmentKind;
  reason: string;
  /** Venta vinculada: la creada (faltante) o la anulada (duplicada). */
  order_id?: string | null;
  /** Número de pedido (pickup_number) para mostrarlo en el panel/A4/ticket. */
  order_number?: number | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

export type AdjustmentTotals = {
  count: number;
  /** Suma firmada de todos los ajustes (corrige el neto del cierre). */
  net: number;
  /** Parte en efectivo (corrige el esperado y la diferencia del arqueo). */
  cash: number;
  byMethod: Record<string, ClosingMethodTotals>;
};

/**
 * Ajustes de un comercio (o de un conjunto de cierres), con autor resuelto.
 * Tolerante a migración sin aplicar: sin tabla devuelve [].
 */
export async function listClosingAdjustments(
  vendorId: string,
  closingIds?: string[]
): Promise<CashAdjustment[]> {
  if (closingIds && closingIds.length === 0) return [];
  try {
    // order_id es de migrate-cash-adjustments-orders.sql: sin esa columna el
    // ajuste sigue siendo de solo números (tolerante a migración pendiente).
    const hasOrderCol = await hasColumn("cash_closing_adjustments", "order_id");
    const params: unknown[] = [vendorId];
    let scope = "";
    if (closingIds && closingIds.length > 0) {
      params.push(closingIds);
      scope = "AND a.closing_id = ANY($2)";
    }
    const rows = await queryMany<{
      id: string;
      closing_id: string;
      amount: number | string;
      method: string | null;
      kind: string | null;
      reason: string | null;
      order_id?: string | null;
      order_number?: number | null;
      created_by: string | null;
      created_by_name: string | null;
      created_at: string;
    }>(
      `SELECT a.id, a.closing_id, a.amount, a.method, a.kind, a.reason,
              a.created_by, a.created_at, p.full_name AS created_by_name
              ${hasOrderCol ? ", a.order_id, o.pickup_number AS order_number" : ""}
       FROM cash_closing_adjustments a
       LEFT JOIN profiles p ON p.id = a.created_by
       ${hasOrderCol ? "LEFT JOIN orders o ON o.id = a.order_id" : ""}
       WHERE a.vendor_id = $1 ${scope}
       ORDER BY a.created_at ASC`,
      params
    );
    return (rows || []).map((r) => ({
      id: r.id,
      closing_id: r.closing_id,
      amount: round2(Number(r.amount) || 0),
      method: r.method || "efectivo",
      kind:
        r.kind === "venta_faltante" || r.kind === "venta_duplicada" ? r.kind : "otro",
      reason: r.reason || "",
      order_id: r.order_id ?? null,
      order_number: r.order_number != null ? Number(r.order_number) : null,
      created_by: r.created_by,
      created_by_name: r.created_by_name,
      created_at: new Date(r.created_at).toISOString(),
    }));
  } catch {
    return [];
  }
}

/** Totales firmados de una lista de ajustes (neto, efectivo y por medio). */
export function summarizeAdjustments(list: CashAdjustment[]): AdjustmentTotals {
  const byMethod: Record<string, ClosingMethodTotals> = {};
  let net = 0;
  let cash = 0;
  for (const a of list) {
    const amount = Number(a.amount) || 0;
    if (amount === 0) continue;
    const m = a.method || "efectivo";
    if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
    byMethod[m].count++;
    byMethod[m].total += amount;
    net += amount;
    if (m === "efectivo") cash += amount;
  }
  for (const d of Object.values(byMethod)) d.total = round2(d.total);
  return { count: list.length, net: round2(net), cash: round2(cash), byMethod };
}

function parseByMethod(raw: unknown): Record<string, ClosingMethodTotals> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) || {};
    } catch {
      return {};
    }
  }
  return (raw as Record<string, ClosingMethodTotals>) || {};
}

/**
 * Cierre + ajustes post-cierre: agrega los campos derivados que consumen el
 * panel, el A4 y el ticket. Nunca toca lo congelado (`net_total`,
 * `cash_declared`, `cash_difference`): el "antes" queda intacto.
 *
 * Base del esperado: `expected_cash` del turno; en cierres legacy (sin turno)
 * el efectivo del cierre (`by_method.efectivo`).
 */
export function applyClosingAdjustments<
  T extends {
    gross_total?: unknown;
    net_total?: unknown;
    expected_cash?: unknown;
    cash_declared?: unknown;
    by_method?: unknown;
  }
>(closing: T, adjustments: CashAdjustment[]) {
  const byMethod = parseByMethod(closing.by_method);
  const cashFrozen = Number(byMethod["efectivo"]?.total) || 0;
  const totals = summarizeAdjustments(adjustments);
  const expectedBase =
    closing.expected_cash != null ? Number(closing.expected_cash) || 0 : cashFrozen;
  const declared = closing.cash_declared != null ? Number(closing.cash_declared) || 0 : null;
  const adjustedExpected = round2(expectedBase + totals.cash);
  return {
    ...closing,
    adjustments,
    adjustment_count: totals.count,
    adjustment_total: totals.net,
    adjustment_cash: totals.cash,
    adjusted_net_total: round2((Number(closing.net_total) || 0) + totals.net),
    adjusted_gross_total: round2((Number(closing.gross_total) || 0) + totals.net),
    adjusted_expected_cash: adjustedExpected,
    adjusted_cash_difference:
      declared == null ? null : round2(declared - adjustedExpected),
  };
}

/**
 * Cobros del rango. El cálculo de ventas (neto, descuentos, medios, cuentas)
 * vive en `sales-totals.ts` (fuente única, compartida con Estadísticas y
 * Reportes); acá solo se agregan los egresos del turno y las señas de
 * apartado, que son exclusivas de la Caja.
 */
async function hasColumn(table: string, column: string): Promise<boolean> {
  const row = await queryOne<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2) AS exists`,
    [table, column]
  ).catch(() => null);
  return row?.exists === true;
}

/** Egresos del libro de Gastos (manual + compras) creados en el período.
 *  Tolerante a migración sin aplicar: si la tabla no existe devuelve ceros. */
async function fetchPeriodGastos(
  vendorId: string,
  since: string,
  cashBoxId?: string | null
): Promise<{ total: number; count: number; efectivo: number }> {
  try {
    const hasBoxCol = cashBoxId ? await hasColumn("expenses", "cash_box_id") : false;
    const rows = await queryMany<{ amount: number; payment_method: string | null }>(
      `SELECT amount, payment_method
       FROM expenses
       WHERE vendor_id = $1 AND created_at >= $2
         AND source IN ('manual', 'compra')${hasBoxCol ? " AND cash_box_id = $3" : ""}`,
      hasBoxCol ? [vendorId, since, cashBoxId] : [vendorId, since]
    );
    let total = 0;
    let efectivo = 0;
    let count = 0;
    for (const r of rows || []) {
      const a = Number(r.amount) || 0;
      if (!(a > 0)) continue;
      total += a;
      count++;
      if ((r.payment_method || "") === "efectivo") efectivo += a;
    }
    return { total: round2(total), count, efectivo: round2(efectivo) };
  } catch {
    return { total: 0, count: 0, efectivo: 0 };
  }
}

export async function computeCashClosing(
  vendorId: string,
  since: string,
  opts?: { cashBoxId?: string | null }
): Promise<CashClosingSummary> {
  const cashBoxId = opts?.cashBoxId ?? null;
  // Las ventas del período (neto, descuentos, medios, cuentas, señas MP,
  // ingresos manuales) salen de la fuente única compartida con Estadísticas y
  // Reportes: mismo número en todas las vistas.
  const t = await salesTotals(vendorId, since, undefined, { cashBoxId });

  // Señas de apartados cobradas en el rango con saldo aún pendiente: la plata
  // está en el cajón pero el pedido no tiene paid_at todavía. Van aparte para
  // no duplicar cuando se cobra el saldo. Sin preview.
  let senasTotal = 0;
  let senasCount = 0;
  const senasByMethod: Record<string, ClosingMethodTotals> = {};
  try {
    const senasBoxCol = cashBoxId ? await hasColumn("orders", "cash_box_id") : false;
    const srows = await queryMany<{
      payment_method: string | null;
      deposit_amount: number;
    }>(
      `SELECT payment_method, deposit_amount
       FROM orders
       WHERE vendor_id = $1 AND is_apartado = true AND deposit_status = 'paid'
         AND remainder_paid_at IS NULL AND status != 'cancelled'
         AND COALESCE(is_preview, false) = false
         AND deposit_paid_at IS NOT NULL AND deposit_paid_at >= $2${senasBoxCol ? " AND cash_box_id = $3" : ""}`,
      senasBoxCol ? [vendorId, since, cashBoxId] : [vendorId, since]
    );
    for (const s of srows || []) {
      const amount = Number(s.deposit_amount) || 0;
      if (!(amount > 0)) continue;
      const m = s.payment_method || "efectivo";
      if (!senasByMethod[m]) senasByMethod[m] = { count: 0, total: 0 };
      senasByMethod[m].count++;
      senasByMethod[m].total += amount;
      senasCount++;
      senasTotal += amount;
    }
    for (const d of Object.values(senasByMethod)) d.total = round2(d.total);
  } catch {
    // Sin columnas de apartado: sin señas para sumar.
  }

  // Egresos del libro de Gastos (manual + compras) del período.
  const gastosPeriodo = await fetchPeriodGastos(vendorId, since, cashBoxId);

  const collected = t.collected;
  return {
    since,
    cashBoxId,
    refundsTotal: collected.refunds.total,
    refundsCount: collected.refunds.count,
    byDay: collected.byDay,
    ordersCount: collected.count,
    soldNet: t.sold.net,
    grossTotal: round2(collected.net + collected.cashDiscounts),
    discountsTotal: collected.cashDiscounts,
    netTotal: collected.net,
    discounts: collected.discounts,
    grossAll: collected.grossAll,
    byMethod: collected.byMethod,
    transferByAccount: collected.byAccount,
    cashTotal: collected.cash,
    avgTicket: collected.count > 0 ? round2(collected.net / collected.count) : 0,
    senasTotal: round2(senasTotal),
    senasCount,
    senasByMethod,
    depositsTotal: collected.fromDeposits,
    depositsCount: collected.depositsCount,
    depositsByMethod: collected.depositsByMethod,
    egresosGastos: gastosPeriodo.total,
    egresosGastosCount: gastosPeriodo.count,
    gastosEfectivo: gastosPeriodo.efectivo,
    manualIncomeTotal: collected.fromManualIncome,
    manualIncomeCount: collected.manualIncomeCount,
    manualIncomeByMethod: collected.manualIncomeByMethod,
  };
}
