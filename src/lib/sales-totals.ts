import { queryMany, queryOne } from "@/lib/db";
import { logApiError } from "@/lib/api-error";
import type { TransferByAccountRow } from "@/lib/bank-accounts";
import { discountBreakdown, type DiscountBreakdown } from "@/lib/order-discounts";

/**
 * Totales de venta — fuente ÚNICA (plan de consolidación Caja vs. vistas).
 *
 * Dos puntas, no una que pisa a la otra:
 *  - **Vendido** (fecha de venta: `orders.created_at`, servicios por fecha del
 *    turno): pedidos NO cancelados, sin `is_preview`. Es lo que ve el KPI de
 *    Hoy, Estadísticas y Reportes.
 *  - **Cobrado** (fecha de cobro: `paid_at` + `order_payments`): todo lo que
 *    entró (pedidos, turnos, señas MP/Stripe, packs/giftcards manuales). Es lo
 *    que ve la Caja, el Z y el consolidado.
 *  - **Puente**: vendido del rango vs. cobrado del rango, con el pendiente de
 *    cobro (vendido y aún no cobrado) para que la diferencia deje de parecer
 *    un error.
 *
 * Reglas invariantes (heredadas de la Caja, verificadas por
 * `scripts/check-cash-consistency.mjs`):
 *  - las ventas nacidas de un ajuste post-cierre no vuelven a contar;
 *  - las señas de apartado con saldo pendiente NO suman al neto (se muestran
 *    aparte en la Caja para no duplicar cuando se cobra el saldo);
 *  - todo tolerante a migraciones sin aplicar (information_schema / to_regclass).
 */

const TZ_AR = "America/Argentina/Buenos_Aires";

export type MethodTotals = Record<string, { count: number; total: number }>;

/**
 * Opciones de `salesTotals`. `cashBoxId` (multi-caja): se computa solo lo
 * cobrado/vendido con esa caja física. Sin la opción (o null) = consolidado
 * de todas las cajas, comportamiento histórico intacto.
 */
export type SalesTotalsOpts = { cashBoxId?: string | null };

/** Descuentos por concepto: misma definición que usa el panel (helper
 *  client-safe compartido). */
export type DiscountConcepts = DiscountBreakdown;

export type SalesTotals = {
  since: string;
  until: string;
  /** VENDIDO: por fecha de venta. */
  sold: {
    /** Pedidos (no cancelados, sin preview). */
    ordersCount: number;
    /** Turnos/órdenes de servicio vendidos en el rango (por fecha del turno). */
    servicesCount: number;
    /** ordersCount + servicesCount. */
    count: number;
    /** De los pedidos, cuántos ya están completados. */
    completedCount: number;
    net: number;
    discounts: DiscountConcepts;
    /** net + todos los descuentos (precio de lista antes de descuentar). */
    gross: number;
    avg: number;
  };
  /** COBRADO: por fecha de cobro. */
  collected: {
    count: number;
    net: number;
    /** Efectivo del período (byMethod.efectivo). */
    cash: number;
    /** Descuento en efectivo de los pedidos cobrados (concepto del Z). */
    cashDiscounts: number;
    /** TODOS los conceptos de descuento de los pedidos cobrados. */
    discounts: DiscountConcepts;
    /** Precio de lista: neto + todos los descuentos (antes "bruto" solo
     *  devolvía el descuento en efectivo). */
    grossAll: number;
    byMethod: MethodTotals;
    byAccount: TransferByAccountRow[];
    fromOrders: number;
    fromBookings: number;
    fromDeposits: number;
    fromManualIncome: number;
    /** Señas MP/Stripe de turnos/consultas (subtotal informativo). */
    depositsCount: number;
    depositsByMethod: MethodTotals;
    /** Ingresos manuales (packs/giftcards) del período. */
    manualIncomeCount: number;
    manualIncomeByMethod: MethodTotals;
    /** Reembolsos del período (ya restados del neto y de cada medio). */
    refunds: { total: number; count: number; byMethod: MethodTotals };
    /** Cobrado por día civil AR del rango (para el desglose por día del turno). */
    byDay: Array<{ day: string; net: number; cash: number }>;
  };
  /** PUENTE vendido vs. cobrado. */
  bridge: {
    soldNet: number;
    collectedNet: number;
    /** Vendido (hasta `until`) que todavía no tiene registro de cobro. */
    pendingToCollect: number;
  };
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Día civil en horario argentino ("YYYY-MM-DD"). */
export function arDayKey(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString("en-CA", { timeZone: TZ_AR });
}

/** Inicio del día civil (AR) de una fecha, en ISO. */
export function startOfDayAr(date?: Date): string {
  const dayKey = (date ?? new Date()).toLocaleDateString("en-CA", { timeZone: TZ_AR });
  return new Date(`${dayKey}T00:00:00-03:00`).toISOString();
}

/** Columnas de `orders` que necesita el cálculo (tolerante a migraciones). */
async function orderColumns(): Promise<Set<string>> {
  const rows = await queryMany<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = 'orders'
        AND column_name IN ('payment_method','cash_discount','volume_discount','giftcard_discount','manual_discount','promo_discount','paid_via_payments','cash_box_id')`
  ).catch(() => []);
  return new Set((rows || []).map((r) => r.column_name));
}

async function hasColumn(table: string, column: string): Promise<boolean> {
  const row = await queryOne<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2) AS exists`,
    [table, column]
  ).catch(() => null);
  return row?.exists === true;
}

/**
 * Cláusula `AND <expr> = $<paramIndex>` cuando se pide una caja puntual y la
 * columna existe. Sin migración de multi-caja se ignora (degradación
 * tolerante: el total por caja se comporta como consolidado).
 */
async function boxClause(
  expr: string,
  table: string,
  cashBoxId: string | null | undefined,
  paramIndex = 4
): Promise<string> {
  if (!cashBoxId) return "";
  if (!(await hasColumn(table, "cash_box_id"))) return "";
  return ` AND ${expr} = $${paramIndex}`;
}

/**
 * Filtro SQL para que las ventas nacidas de un ajuste post-cierre no vuelvan a
 * contar en ningún Z (el ajuste ya representa esa plata en el cierre
 * congelado). "" si la tabla o la columna no existen (migración sin aplicar).
 */
export async function adjustmentSalesFilter(alias = "o"): Promise<string> {
  try {
    const t = await queryOne<{ ok: boolean }>(
      `SELECT to_regclass('public.cash_closing_adjustments') IS NOT NULL AS ok`
    );
    if (!t?.ok) return "";
    if (!(await hasColumn("cash_closing_adjustments", "order_id"))) return "";
    return `AND NOT EXISTS (SELECT 1 FROM cash_closing_adjustments aca WHERE aca.order_id = ${alias}.id)`;
  } catch {
    return "";
  }
}

/** Descuentos por concepto de una fila de pedido (helper compartido). */
export function discountsOf(row: Record<string, unknown>): DiscountConcepts {
  return discountBreakdown(row);
}

type SoldOrderRow = Record<string, unknown> & { status: string; total: number };

/** VENDIDO (pedidos): no cancelados, sin preview, por fecha de creación. */
async function fetchSoldOrders(
  vendorId: string,
  since: string,
  until: string,
  cashBoxId?: string | null
): Promise<{ rows: SoldOrderRow[]; cancelled: number }> {
  const cols = await orderColumns();
  const discCols = ["cash_discount", "volume_discount", "giftcard_discount", "manual_discount", "promo_discount"]
    .filter((c) => cols.has(c))
    .map((c) => `, ${c}`)
    .join("");
  const boxCol = cashBoxId && cols.has("cash_box_id") ? " AND cash_box_id = $4" : "";
  const params: unknown[] = boxCol ? [vendorId, since, until, cashBoxId] : [vendorId, since, until];
  const rows = await queryMany<SoldOrderRow>(
    `SELECT status, total${discCols} FROM orders
      WHERE vendor_id = $1 AND COALESCE(is_preview, false) = false
        AND created_at >= $2 AND created_at <= $3 AND status <> 'cancelled'${boxCol}`,
    params
  ).catch((e) => {
    logApiError("sales-totals/fetchSoldOrders", e);
    return [];
  });
  let cancelled = 0;
  try {
    const c = await queryOne<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM orders
        WHERE vendor_id = $1 AND COALESCE(is_preview, false) = false
          AND created_at >= $2 AND created_at <= $3 AND status = 'cancelled'${boxCol}`,
      params
    );
    cancelled = Number(c?.n) || 0;
  } catch {
    /* sin columna is_preview (DB vieja): cancelados en 0 */
  }
  return { rows: rows || [], cancelled };
}

/**
 * VENDIDO (servicios): turnos y órdenes por fecha del turno (`booking_date`),
 * no cancelados. El monto es el precio comprometido (snapshot del servicio),
 * NO lo cobrado: el cobro vive en la punta "cobrado".
 */
async function fetchSoldServices(
  vendorId: string,
  sinceDay: string,
  untilDay: string,
  cashBoxId?: string | null
): Promise<{ rows: Array<{ status: string; amount: number }>; cancelled: number }> {
  try {
    const previewCol = (await hasColumn("bookings", "is_preview"))
      ? " AND COALESCE(is_preview, false) = false"
      : "";
    const boxCol = await boxClause("cash_box_id", "bookings", cashBoxId);
    const params: unknown[] = boxCol ? [vendorId, sinceDay, untilDay, cashBoxId] : [vendorId, sinceDay, untilDay];
    const rows = await queryMany<{ status: string; amount: number }>(
      `SELECT status, COALESCE(service_price, amount_paid, 0)::float AS amount
         FROM bookings
        WHERE vendor_id = $1 AND booking_date >= $2::date AND booking_date <= $3::date
          AND COALESCE(status, '') <> 'cancelled'${previewCol}${boxCol}`,
      params
    );
    const c = await queryOne<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM bookings
        WHERE vendor_id = $1 AND booking_date >= $2::date AND booking_date <= $3::date
          AND status = 'cancelled'${previewCol}${boxCol}`,
      params
    );
    return { rows: rows || [], cancelled: Number(c?.n) || 0 };
  } catch {
    // Sin columna booking_date (DB vieja) o sin bookings: servicios en 0.
    return { rows: [], cancelled: 0 };
  }
}

/** ¿Existe la tabla del desglose de pagos? Tolerante a migración sin aplicar. */
async function hasPaymentsTable(): Promise<boolean> {
  const row = await queryOne<{ ok: boolean }>(
    `SELECT to_regclass('public.order_payments') IS NOT NULL AS ok`
  ).catch(() => null);
  return row?.ok === true;
}

/**
 * Desglose de cobros del período agrupado por medio (migrate-order-payments).
 * Dos bloques: `kind='cobro'` (anclado al `paid_at` del pedido) y
 * `kind='parcial'` (anclado a su propia fecha). Devuelve {} si no existe.
 */
async function fetchPaymentsByMethod(
  vendorId: string,
  since: string,
  until: string,
  cashBoxId?: string | null
): Promise<MethodTotals> {
  const byMethod: MethodTotals = {};
  try {
    const notAdjustment = await adjustmentSalesFilter("o");
    const previewCol = (await hasColumn("orders", "is_preview"))
      ? " AND COALESCE(o.is_preview, false) = false"
      : "";
    // Caja: el pago lleva su sello; si falta, el del pedido (históricos).
    const hasPBox = (await hasColumn("order_payments", "cash_box_id")) && !!cashBoxId;
    const hasOBox = (await hasColumn("orders", "cash_box_id")) && !!cashBoxId;
    const cobroBoxCol = hasPBox && hasOBox
      ? " AND COALESCE(p.cash_box_id, o.cash_box_id) = $4"
      : hasPBox
        ? " AND p.cash_box_id = $4"
        : hasOBox
          ? " AND o.cash_box_id = $4"
          : "";
    const cobroParams: unknown[] = cobroBoxCol ? [vendorId, since, until, cashBoxId] : [vendorId, since, until];
    const cobro = await queryMany<{ method: string; total: number | string; cnt: number | string }>(
      `SELECT p.method, SUM(p.amount) AS total, COUNT(*)::int AS cnt
         FROM order_payments p
         JOIN orders o ON o.id = p.order_id
        WHERE p.vendor_id = $1 AND p.kind = 'cobro'
          AND o.paid_at IS NOT NULL AND o.paid_at >= $2 AND o.paid_at <= $3
          AND o.status <> 'cancelled'${previewCol}${cobroBoxCol}
          ${notAdjustment}
        GROUP BY p.method`,
      cobroParams
    );
    for (const r of cobro || []) {
      byMethod[r.method] = {
        count: Number(r.cnt) || 0,
        total: round2(Number(r.total) || 0),
      };
    }
    const parcialBoxCol = hasPBox ? " AND cash_box_id = $4" : "";
    const parcialParams: unknown[] = parcialBoxCol ? [vendorId, since, until, cashBoxId] : [vendorId, since, until];
    const parcial = await queryMany<{ method: string; total: number | string; cnt: number | string }>(
      `SELECT method, SUM(amount) AS total, COUNT(*)::int AS cnt
         FROM order_payments
        WHERE vendor_id = $1 AND kind = 'parcial' AND created_at >= $2 AND created_at <= $3${parcialBoxCol}
        GROUP BY method`,
      parcialParams
    );
    for (const r of parcial || []) {
      if (!byMethod[r.method]) byMethod[r.method] = { count: 0, total: 0 };
      byMethod[r.method].count += Number(r.cnt) || 0;
      byMethod[r.method].total = round2(byMethod[r.method].total + (Number(r.total) || 0));
    }
  } catch {
    return {};
  }
  return byMethod;
}

/** Transferencias desglosadas por cuenta (multi-cuenta), mismo criterio que la Caja. */
async function fetchTransferByAccount(
  vendorId: string,
  since: string,
  until: string,
  cashBoxId?: string | null
): Promise<TransferByAccountRow[]> {
  const map = new Map<string, { label: string; count: number; total: number }>();
  const hasBankCol = await (async () => {
    try {
      const r = await queryOne<{ exists: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'order_payments' AND column_name = 'bank_account_id') AS exists`
      );
      return r?.exists === true;
    } catch {
      return false;
    }
  })();
  if (!hasBankCol) return [];

  const notAdjustment = await adjustmentSalesFilter("o");
  const previewCol = (await hasColumn("orders", "is_preview"))
    ? " AND COALESCE(o.is_preview, false) = false"
    : "";
  const hasPBox = (await hasColumn("order_payments", "cash_box_id")) && !!cashBoxId;
  const hasOBox = (await hasColumn("orders", "cash_box_id")) && !!cashBoxId;
  const hasBBox = (await hasColumn("bookings", "cash_box_id")) && !!cashBoxId;
  const cobroBoxCol = hasPBox && hasOBox
    ? " AND COALESCE(p.cash_box_id, o.cash_box_id) = $4"
    : hasPBox
      ? " AND p.cash_box_id = $4"
      : hasOBox
        ? " AND o.cash_box_id = $4"
        : "";
  const parcialBoxCol = hasPBox ? " AND p.cash_box_id = $4" : "";
  const ordersBoxCol = hasOBox ? " AND o.cash_box_id = $4" : "";
  const bookingsBoxCol = hasBBox ? " AND b.cash_box_id = $4" : "";
  const p3: unknown[] = [vendorId, since, until];
  const p4: unknown[] = [vendorId, since, until, cashBoxId];

  const hasOrdersBankCol = await (async () => {
    try {
      const r = await queryOne<{ exists: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'bank_account_id') AS exists`
      );
      return r?.exists === true;
    } catch {
      return false;
    }
  })();
  const hasBookingsBankCol = await (async () => {
    try {
      const r = await queryOne<{ exists: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'bookings' AND column_name = 'bank_account_id') AS exists`
      );
      return r?.exists === true;
    } catch {
      return false;
    }
  })();

  try {
    const cobro = await queryMany<{ bank_account_id: string; label: string | null; total: number | string; cnt: number | string }>(
      `SELECT p.bank_account_id, a.label, SUM(p.amount) AS total, COUNT(*)::int AS cnt
         FROM order_payments p
         JOIN orders o ON o.id = p.order_id
         LEFT JOIN vendor_bank_accounts a ON a.id = p.bank_account_id
        WHERE p.vendor_id = $1 AND p.method = 'transferencia' AND p.kind = 'cobro'
          AND p.bank_account_id IS NOT NULL
          AND o.paid_at IS NOT NULL AND o.paid_at >= $2 AND o.paid_at <= $3
          AND o.status <> 'cancelled'${previewCol}${cobroBoxCol}
          ${notAdjustment}
        GROUP BY p.bank_account_id, a.label`,
      cobroBoxCol ? p4 : p3
    );
    for (const r of cobro || []) {
      const cur = map.get(String(r.bank_account_id)) || { label: r.label || "Cuenta", count: 0, total: 0 };
      cur.count += Number(r.cnt) || 0;
      cur.total += Number(r.total) || 0;
      if (r.label) cur.label = r.label;
      map.set(String(r.bank_account_id), cur);
    }
    const parcial = await queryMany<{ bank_account_id: string; label: string | null; total: number | string; cnt: number | string }>(
      `SELECT p.bank_account_id, a.label, SUM(p.amount) AS total, COUNT(*)::int AS cnt
         FROM order_payments p
         LEFT JOIN vendor_bank_accounts a ON a.id = p.bank_account_id
        WHERE p.vendor_id = $1 AND p.method = 'transferencia' AND p.kind = 'parcial'
          AND p.bank_account_id IS NOT NULL AND p.created_at >= $2 AND p.created_at <= $3${parcialBoxCol}
        GROUP BY p.bank_account_id, a.label`,
      parcialBoxCol ? p4 : p3
    );
    for (const r of parcial || []) {
      const cur = map.get(String(r.bank_account_id)) || { label: r.label || "Cuenta", count: 0, total: 0 };
      cur.count += Number(r.cnt) || 0;
      cur.total += Number(r.total) || 0;
      if (r.label) cur.label = r.label;
      map.set(String(r.bank_account_id), cur);
    }
  } catch {
    /* sin migración: sin desglose */
  }

  if (hasOrdersBankCol) {
    try {
      const rows = await queryMany<{ bank_account_id: string; label: string | null; total: number; cnt: number }>(
        `SELECT o.bank_account_id, a.label, SUM(o.total) AS total, COUNT(*)::int AS cnt
           FROM orders o
           LEFT JOIN vendor_bank_accounts a ON a.id = o.bank_account_id
          WHERE o.vendor_id = $1 AND o.payment_method = 'transferencia'
            AND o.bank_account_id IS NOT NULL
            AND o.paid_at IS NOT NULL AND o.paid_at >= $2 AND o.paid_at <= $3
            AND o.status <> 'cancelled'
            AND COALESCE(o.paid_via_payments, false) = false
            AND COALESCE(o.is_preview, false) = false${ordersBoxCol}
            ${notAdjustment}
          GROUP BY o.bank_account_id, a.label`,
        ordersBoxCol ? p4 : p3
      );
      for (const r of rows || []) {
        const cur = map.get(String(r.bank_account_id)) || { label: r.label || "Cuenta", count: 0, total: 0 };
        cur.count += Number(r.cnt) || 0;
        cur.total += Number(r.total) || 0;
        if (r.label) cur.label = r.label;
        map.set(String(r.bank_account_id), cur);
      }
    } catch {
      /* sin migración */
    }
  }

  if (hasBookingsBankCol) {
    try {
      const rows = await queryMany<{ bank_account_id: string; label: string | null; amount: number }>(
        `SELECT b.bank_account_id, a.label, b.amount_paid AS amount
           FROM bookings b
           LEFT JOIN vendor_bank_accounts a ON a.id = b.bank_account_id
          WHERE b.vendor_id = $1 AND b.payment_method = 'transferencia'
            AND b.bank_account_id IS NOT NULL
            AND b.paid_at IS NOT NULL AND b.paid_at >= $2 AND b.paid_at <= $3
            AND COALESCE(b.payment_status, '') = 'paid'
            AND COALESCE(b.amount_paid, 0) > 0
            AND COALESCE(b.status, '') <> 'cancelled'${bookingsBoxCol}`,
        bookingsBoxCol ? p4 : p3
      );
      for (const r of rows || []) {
        const cur = map.get(String(r.bank_account_id)) || { label: r.label || "Cuenta", count: 0, total: 0 };
        cur.count += 1;
        cur.total += Number(r.amount) || 0;
        if (r.label) cur.label = r.label;
        map.set(String(r.bank_account_id), cur);
      }
    } catch {
      /* sin migración */
    }
  }

  const out = Array.from(map.entries()).map(([accountId, v]) => ({
    accountId,
    label: v.label,
    count: v.count,
    total: round2(v.total),
  }));
  return out.sort((a, b) => b.total - a.total);
}

/** Ingresos manuales (packs/giftcards) del período, agrupados por medio. */
async function fetchPeriodManualIncome(
  vendorId: string,
  since: string,
  until: string,
  cashBoxId?: string | null
): Promise<{ total: number; count: number; byMethod: MethodTotals }> {
  const byMethod: MethodTotals = {};
  let total = 0;
  let count = 0;
  try {
    const boxCol = await boxClause("cash_box_id", "manual_income", cashBoxId);
    const rows = await queryMany<{ amount: number; payment_method: string | null }>(
      `SELECT amount, payment_method FROM manual_income
        WHERE vendor_id = $1 AND created_at >= $2 AND created_at <= $3${boxCol}`,
      boxCol ? [vendorId, since, until, cashBoxId] : [vendorId, since, until]
    );
    for (const r of rows || []) {
      const a = Number(r.amount) || 0;
      if (!(a > 0)) continue;
      const m = r.payment_method || "efectivo";
      if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
      byMethod[m].count++;
      byMethod[m].total += a;
      count++;
      total += a;
    }
    for (const d of Object.values(byMethod)) d.total = round2(d.total);
  } catch {
    // tabla inexistente: sin ingresos manuales
  }
  return { total: round2(total), count, byMethod };
}

/**
 * Venta todavía sin registro de cobro (a la fecha `until`): pedidos no
 * cancelados sin `paid_at`, descontando lo ya pagado a cuenta (parciales de
 * mesa). Es el "pendiente de cobro" del puente.
 */
async function fetchPendingToCollect(
  vendorId: string,
  until: string,
  cashBoxId?: string | null
): Promise<number> {
  try {
    const hasPayments = await hasPaymentsTable();
    const paid = hasPayments
      ? `COALESCE((SELECT SUM(p.amount) FROM order_payments p WHERE p.order_id = o.id), 0)`
      : "0";
    const boxCol = await boxClause("o.cash_box_id", "orders", cashBoxId, 3);
    const row = await queryOne<{ pending: number | string }>(
      `SELECT COALESCE(SUM(GREATEST(o.total - ${paid}, 0)), 0) AS pending
         FROM orders o
        WHERE o.vendor_id = $1 AND COALESCE(o.is_preview, false) = false
          AND o.status <> 'cancelled' AND o.paid_at IS NULL AND o.created_at <= $2${boxCol}`,
      boxCol ? [vendorId, until, cashBoxId] : [vendorId, until]
    );
    return round2(Number(row?.pending) || 0);
  } catch {
    return 0;
  }
}

/** Reembolsos del período (Fase 7), ya clasificados por origen para restar. */
async function fetchRefunds(
  vendorId: string,
  since: string,
  until: string,
  cashBoxId?: string | null
): Promise<{
  total: number;
  count: number;
  byMethod: MethodTotals;
  ordersAmount: number;
  bookingsAmount: number;
}> {
  const empty = { total: 0, count: 0, byMethod: {} as MethodTotals, ordersAmount: 0, bookingsAmount: 0 };
  try {
    const t = await queryOne<{ ok: boolean }>(
      `SELECT to_regclass('public.payment_refunds') IS NOT NULL AS ok`
    ).catch(() => null);
    if (!t?.ok) return empty;
    const boxCol = await boxClause("cash_box_id", "payment_refunds", cashBoxId);
    const rows = await queryMany<{ amount: number; method: string | null; order_id: string | null; booking_id: string | null }>(
      `SELECT amount, method, order_id, booking_id FROM payment_refunds
        WHERE vendor_id = $1 AND created_at >= $2 AND created_at <= $3${boxCol}`,
      boxCol ? [vendorId, since, until, cashBoxId] : [vendorId, since, until]
    );
    const byMethod: MethodTotals = {};
    let total = 0;
    let ordersAmount = 0;
    let bookingsAmount = 0;
    for (const r of rows || []) {
      const a = Number(r.amount) || 0;
      if (!(a > 0)) continue;
      const m = r.method || "efectivo";
      if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
      byMethod[m].count++;
      byMethod[m].total += a;
      total += a;
      if (r.booking_id) bookingsAmount += a;
      else ordersAmount += a;
    }
    for (const d of Object.values(byMethod)) d.total = round2(d.total);
    return {
      total: round2(total),
      count: rows?.length || 0,
      byMethod,
      ordersAmount: round2(ordersAmount),
      bookingsAmount: round2(bookingsAmount),
    };
  } catch {
    return empty;
  }
}

/**
 * Cobrado por día civil AR (desglose por día del turno): mismos componentes
 * que el neto cobrado (pedidos + turnos + señas solo consolidado + manuales
 * − reembolsos), con su parte en efectivo. Los parciales de mesa pendientes
 * no entran (todavía no son neto cobrado; su efectivo sí suma al bucket
 * `byMethod`, como hasta hoy).
 */
async function fetchCollectedByDay(
  vendorId: string,
  since: string,
  until: string,
  cashBoxId: string | null | undefined
): Promise<Array<{ day: string; net: number; cash: number }>> {
  try {
    const cols = await orderColumns();
    const hasPayments = await hasPaymentsTable();
    const notAdj = await adjustmentSalesFilter("o");
    const previewOrders = (await hasColumn("orders", "is_preview"))
      ? " AND COALESCE(o.is_preview, false) = false"
      : "";
    const previewBookings = (await hasColumn("bookings", "is_preview"))
      ? " AND COALESCE(is_preview, false) = false"
      : "";
    const cashExpr =
      hasPayments && cols.has("paid_via_payments")
        ? `CASE WHEN COALESCE(o.paid_via_payments, false)
                THEN COALESCE((SELECT SUM(p.amount) FROM order_payments p WHERE p.order_id = o.id AND p.kind = 'cobro' AND p.method = 'efectivo'), 0)
                WHEN o.payment_method = 'efectivo' THEN o.total ELSE 0 END`
        : `CASE WHEN o.payment_method = 'efectivo' THEN o.total ELSE 0 END`;
    const boxOrders = cashBoxId && cols.has("cash_box_id") ? " AND o.cash_box_id = $4" : "";
    const boxBookings = await boxClause("cash_box_id", "bookings", cashBoxId);
    const boxManual = await boxClause("cash_box_id", "manual_income", cashBoxId);
    const boxRefunds = await boxClause("cash_box_id", "payment_refunds", cashBoxId);
    const hasBookingsPaid = await hasColumn("bookings", "paid_at");
    const hasBookingsDeposit = await hasColumn("bookings", "deposit_paid_at");
    const hasQuotesDeposit = await hasColumn("quotes", "deposit_paid_at");
    const hasRefunds = await queryOne<{ ok: boolean }>(
      `SELECT to_regclass('public.payment_refunds') IS NOT NULL AS ok`
    ).then((r) => r?.ok === true).catch(() => false);

    const events: string[] = [
      `SELECT (o.paid_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS day, o.total AS amount, ${cashExpr} AS cash_amount
         FROM orders o
        WHERE o.vendor_id = $1 AND o.paid_at IS NOT NULL AND o.paid_at >= $2 AND o.paid_at <= $3
          AND o.status <> 'cancelled'${previewOrders} ${boxOrders} ${notAdj}`,
    ];
    if (hasBookingsPaid) {
      events.push(
        `SELECT (paid_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS day, amount_paid AS amount,
                CASE WHEN COALESCE(payment_method, 'efectivo') = 'efectivo' THEN amount_paid ELSE 0 END AS cash_amount
           FROM bookings
          WHERE vendor_id = $1 AND paid_at IS NOT NULL AND paid_at >= $2 AND paid_at <= $3
            AND COALESCE(payment_status, '') = 'paid' AND COALESCE(amount_paid, 0) > 0
            AND COALESCE(status, '') <> 'cancelled' AND COALESCE(payment_method, 'efectivo') <> 'fiado'${previewBookings}${boxBookings}`
      );
    }
    if (!cashBoxId) {
      // Señas MP/Stripe: solo consolidado (sin caja física).
      if (hasBookingsDeposit) {
        events.push(
          `SELECT (deposit_paid_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS day, deposit_amount AS amount,
                  CASE WHEN COALESCE(deposit_method, '') = 'efectivo' THEN deposit_amount ELSE 0 END AS cash_amount
             FROM bookings
            WHERE vendor_id = $1 AND deposit_status = 'paid' AND deposit_paid_at IS NOT NULL
              AND deposit_paid_at >= $2 AND deposit_paid_at <= $3 AND COALESCE(deposit_amount, 0) > 0
              AND COALESCE(status, '') <> 'cancelled'${previewBookings}`
        );
      }
      if (hasQuotesDeposit) {
        events.push(
          `SELECT (deposit_paid_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS day, deposit_amount AS amount,
                  CASE WHEN COALESCE(deposit_method, '') = 'efectivo' THEN deposit_amount ELSE 0 END AS cash_amount
             FROM quotes
            WHERE vendor_id = $1 AND deposit_status = 'paid' AND deposit_paid_at IS NOT NULL
              AND deposit_paid_at >= $2 AND deposit_paid_at <= $3 AND COALESCE(deposit_amount, 0) > 0`
        );
      }
    }
    events.push(
      `SELECT (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS day, amount,
              CASE WHEN COALESCE(payment_method, 'efectivo') = 'efectivo' THEN amount ELSE 0 END AS cash_amount
         FROM manual_income
        WHERE vendor_id = $1 AND created_at >= $2 AND created_at <= $3${boxManual}`
    );
    if (hasRefunds) {
      events.push(
        `SELECT (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS day, -amount AS amount,
                CASE WHEN COALESCE(method, 'efectivo') = 'efectivo' THEN -amount ELSE 0 END AS cash_amount
           FROM payment_refunds
          WHERE vendor_id = $1 AND created_at >= $2 AND created_at <= $3${boxRefunds}`
      );
    }
    const anyBoxClause = !!(boxOrders || boxBookings || boxManual || boxRefunds);
    const rows = await queryMany<{ day: string; net: number | string; cash: number | string }>(
      `SELECT day, SUM(amount) AS net, SUM(cash_amount) AS cash FROM (${events.join(" UNION ALL ")}) e GROUP BY day ORDER BY day ASC`,
      anyBoxClause ? [vendorId, since, until, cashBoxId] : [vendorId, since, until]
    );
    return (rows || []).map((r) => ({ day: String(r.day), net: round2(Number(r.net) || 0), cash: round2(Number(r.cash) || 0) }));
  } catch (e) {
    logApiError("sales-totals/fetchCollectedByDay", e);
    return [];
  }
}

/**
 * Totales de venta del rango [since, until] (por defecto hasta ahora).
 * `since`/`until` en ISO; el rango de servicios se calcula por día civil AR.
 */
export async function salesTotals(
  vendorId: string,
  since: string,
  untilInput?: string,
  opts?: SalesTotalsOpts
): Promise<SalesTotals> {
  const until = untilInput ?? new Date().toISOString();
  const untilDay = arDayKey(until);
  const sinceDay = arDayKey(since);
  const cashBoxId = opts?.cashBoxId ?? null;

  // ---------- VENDIDO ----------
  const soldOrders = await fetchSoldOrders(vendorId, since, until, cashBoxId);
  const soldServices = await fetchSoldServices(vendorId, sinceDay, untilDay, cashBoxId);

  let soldNet = 0;
  let completedCount = 0;
  const discounts: DiscountConcepts = { cash: 0, volume: 0, giftcard: 0, manual: 0, promo: 0, total: 0 };
  for (const o of soldOrders.rows) {
    soldNet += Number(o.total) || 0;
    if (o.status === "completed") completedCount++;
    const d = discountsOf(o);
    discounts.cash += d.cash;
    discounts.volume += d.volume;
    discounts.giftcard += d.giftcard;
    discounts.manual += d.manual;
    discounts.promo += d.promo;
  }
  for (const s of soldServices.rows) soldNet += s.amount;
  const ordersCount = soldOrders.rows.length;
  const servicesCount = soldServices.rows.length;
  const count = ordersCount + servicesCount;
  for (const k of ["cash", "volume", "giftcard", "manual", "promo"] as const) {
    discounts[k] = round2(discounts[k]);
  }
  discounts.total = round2(discounts.cash + discounts.volume + discounts.giftcard + discounts.manual + discounts.promo);
  soldNet = round2(soldNet);

  // ---------- COBRADO ----------
  const cols = await orderColumns();
  const notAdjustment = await adjustmentSalesFilter("o");
  const previewCol = (await hasColumn("orders", "is_preview"))
    ? " AND COALESCE(o.is_preview, false) = false"
    : "";
  const discSelect = (["cash_discount"] as const).filter((c) => cols.has(c)).map((c) => `, o.${c}`).join("");
  const viaSelect = cols.has("paid_via_payments") ? ", COALESCE(o.paid_via_payments, false) AS via" : "";

  // Neto: TODOS los pedidos pagados del rango. El flag paid_via_payments ya no
  // excluye del neto (antes el "Total vendido" de la Caja se comía las ventas
  // cobradas con pago combinado, que el desglose por medio sí mostraba).
  const paidBoxCol = cashBoxId && cols.has("cash_box_id") ? " AND o.cash_box_id = $4" : "";
  const paidRows = await queryMany<{ payment_method: string | null; total: number; cash_discount?: number | null; via?: boolean }>(
    `SELECT o.payment_method, o.total${discSelect}${viaSelect}
       FROM orders o
      WHERE o.vendor_id = $1 AND o.paid_at IS NOT NULL
        AND o.paid_at >= $2 AND o.paid_at <= $3
        AND o.status <> 'cancelled'${previewCol} ${paidBoxCol} ${notAdjustment}`,
    paidBoxCol ? [vendorId, since, until, cashBoxId] : [vendorId, since, until]
  ).catch((e) => {
    // Nunca más tragarse el error en silencio: un SQL inválido acá se veía
    // como "Cobrado $0" en la Caja (bug falseAND, dic-2026).
    logApiError("sales-totals/paidRows", e);
    return [];
  });

  const byMethod: MethodTotals = {};
  let fromOrders = 0;
  let cashDiscounts = 0;
  const collectedDiscounts: DiscountConcepts = { cash: 0, volume: 0, giftcard: 0, manual: 0, promo: 0, total: 0 };
  for (const o of paidRows || []) {
    const total = Number(o.total) || 0;
    fromOrders += total;
    cashDiscounts += Number(o.cash_discount) || 0;
    const d = discountsOf(o);
    collectedDiscounts.cash += d.cash;
    collectedDiscounts.volume += d.volume;
    collectedDiscounts.giftcard += d.giftcard;
    collectedDiscounts.manual += d.manual;
    collectedDiscounts.promo += d.promo;
    // Con desglose propio (order_payments) el medio se arma con esas filas:
    // sumar además el medio único duplicaría la plata.
    if (o.via === true) continue;
    const m = o.payment_method || "efectivo";
    if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
    byMethod[m].count++;
    byMethod[m].total += total;
  }
  fromOrders = round2(fromOrders);
  cashDiscounts = round2(cashDiscounts);
  for (const k of ["cash", "volume", "giftcard", "manual", "promo"] as const) {
    collectedDiscounts[k] = round2(collectedDiscounts[k]);
  }
  collectedDiscounts.total = round2(
    collectedDiscounts.cash + collectedDiscounts.volume + collectedDiscounts.giftcard + collectedDiscounts.manual + collectedDiscounts.promo
  );

  // Turnos cobrados (servicios/estética/oficios): no viven en `orders`.
  let fromBookings = 0;
  let bookingsCount = 0;
  if (await hasColumn("bookings", "paid_at")) {
    const browsBoxCol = await boxClause("cash_box_id", "bookings", cashBoxId);
    const brows = await queryMany<{ payment_method: string | null; amount_paid: number }>(
      `SELECT payment_method, amount_paid
         FROM bookings
        WHERE vendor_id = $1 AND paid_at IS NOT NULL AND paid_at >= $2 AND paid_at <= $3
          AND COALESCE(payment_status, '') = 'paid'
          AND COALESCE(amount_paid, 0) > 0
          AND COALESCE(status, '') <> 'cancelled'
          AND COALESCE(payment_method, 'efectivo') <> 'fiado'
          ${await hasColumn("bookings", "is_preview") ? "AND COALESCE(is_preview, false) = false" : ""}${browsBoxCol}`,
      browsBoxCol ? [vendorId, since, until, cashBoxId] : [vendorId, since, until]
    ).catch(() => []);
    for (const b of brows || []) {
      const amount = Number(b.amount_paid) || 0;
      if (!(amount > 0)) continue;
      const m = b.payment_method || "efectivo";
      if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
      byMethod[m].count++;
      byMethod[m].total += amount;
      fromBookings += amount;
      bookingsCount++;
    }
    fromBookings = round2(fromBookings);
  }

  // Señas cobradas por MP/Stripe en turnos y consultas: ingresan cuando se
  // acreditan (deposit_paid_at), agrupadas por medio.
  let fromDeposits = 0;
  let depositsCount = 0;
  const depositRows: Array<{ method: string | null; amount: number }> = [];
  // Con caja puntual las señas MP/Stripe no entran: no son plata de ningún
  // cajón (solo consolidado), igual que el resto de lo online sin caja.
  if (!cashBoxId && (await hasColumn("bookings", "deposit_paid_at"))) {
    const drows = await queryMany<{ deposit_method: string | null; deposit_amount: number }>(
      `SELECT deposit_method, deposit_amount
         FROM bookings
        WHERE vendor_id = $1 AND deposit_status = 'paid'
          AND deposit_paid_at IS NOT NULL AND deposit_paid_at >= $2 AND deposit_paid_at <= $3
          AND COALESCE(deposit_amount, 0) > 0
          AND COALESCE(status, '') <> 'cancelled'
          ${await hasColumn("bookings", "is_preview") ? "AND COALESCE(is_preview, false) = false" : ""}`,
      [vendorId, since, until]
    ).catch(() => []);
    for (const d of drows || []) depositRows.push({ method: d.deposit_method, amount: Number(d.deposit_amount) || 0 });
  }
  if (!cashBoxId && (await hasColumn("quotes", "deposit_paid_at"))) {
    const qrows = await queryMany<{ deposit_method: string | null; deposit_amount: number }>(
      `SELECT deposit_method, deposit_amount
         FROM quotes
        WHERE vendor_id = $1 AND deposit_status = 'paid'
          AND deposit_paid_at IS NOT NULL AND deposit_paid_at >= $2 AND deposit_paid_at <= $3
          AND COALESCE(deposit_amount, 0) > 0`,
      [vendorId, since, until]
    ).catch(() => []);
    for (const d of qrows || []) depositRows.push({ method: d.deposit_method, amount: Number(d.deposit_amount) || 0 });
  }
  const depositsByMethod: MethodTotals = {};
  for (const d of depositRows) {
    if (!(d.amount > 0)) continue;
    const m = d.method || "mercadopago";
    if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
    byMethod[m].count++;
    byMethod[m].total += d.amount;
    if (!depositsByMethod[m]) depositsByMethod[m] = { count: 0, total: 0 };
    depositsByMethod[m].count++;
    depositsByMethod[m].total += d.amount;
    fromDeposits += d.amount;
    depositsCount++;
  }
  for (const d of Object.values(depositsByMethod)) d.total = round2(d.total);
  fromDeposits = round2(fromDeposits);

  // Ingresos manuales (packs/giftcards vendidos en panel o comprados online).
  const manualIncome = await fetchPeriodManualIncome(vendorId, since, until, cashBoxId);
  for (const [m, d] of Object.entries(manualIncome.byMethod)) {
    if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
    byMethod[m].count += d.count;
    byMethod[m].total += d.total;
  }

  // Desglose de cobros (pago combinado / medio real del cierre de mesa y
  // cobros parciales): suma al bucket de cada medio (nunca al neto, que ya
  // salió de los pedidos).
  const transferByAccount = await fetchTransferByAccount(vendorId, since, until, cashBoxId);
  if (await hasPaymentsTable()) {
    const paymentsByMethod = await fetchPaymentsByMethod(vendorId, since, until, cashBoxId);
    for (const [m, d] of Object.entries(paymentsByMethod)) {
      if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
      byMethod[m].count += d.count;
      byMethod[m].total = round2(byMethod[m].total + d.total);
    }
  }

  // Reembolsos (Fase 7): restan del neto del período en que salieron, del
  // medio original y de la caja desde donde salió la plata.
  const refunds = await fetchRefunds(vendorId, since, until, cashBoxId);
  for (const [m, d] of Object.entries(refunds.byMethod)) {
    if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
    byMethod[m].count -= d.count;
    byMethod[m].total -= d.total;
  }

  const rounded: MethodTotals = {};
  for (const [m, d] of Object.entries(byMethod)) {
    rounded[m] = { count: Math.max(0, d.count), total: round2(d.total) };
  }
  // Si un medio quedó solo por reembolsos de ventas de otro período, su total
  // negativo es correcto para este período; solo se limpia el cero pelado.
  for (const [m, d] of Object.entries(rounded)) {
    if (d.total === 0 && d.count === 0) delete rounded[m];
  }

  const fromOrdersNet = round2(fromOrders - refunds.ordersAmount);
  const fromBookingsNet = round2(fromBookings - refunds.bookingsAmount);
  const collectedNet = round2(fromOrdersNet + fromBookingsNet + fromDeposits + manualIncome.total);
  // Conteo coherente con el numerador: eventos cobrados − reembolsos.
  const collectedCount = Math.max(
    0,
    (paidRows || []).length + bookingsCount + depositsCount + manualIncome.count - refunds.count
  );
  const byDay = await fetchCollectedByDay(vendorId, since, until, cashBoxId);

  return {
    since,
    until,
    sold: {
      ordersCount,
      servicesCount,
      count,
      completedCount,
      net: soldNet,
      discounts,
      gross: round2(soldNet + discounts.total),
      avg: count > 0 ? round2(soldNet / count) : 0,
    },
    collected: {
      count: collectedCount,
      net: collectedNet,
      cash: rounded["efectivo"]?.total ?? 0,
      cashDiscounts,
      discounts: collectedDiscounts,
      grossAll: round2(collectedNet + collectedDiscounts.total),
      byMethod: rounded,
      byAccount: transferByAccount,
      fromOrders: fromOrdersNet,
      fromBookings: fromBookingsNet,
      fromDeposits,
      fromManualIncome: manualIncome.total,
      depositsCount,
      depositsByMethod,
      manualIncomeCount: manualIncome.count,
      manualIncomeByMethod: manualIncome.byMethod,
      refunds: { total: refunds.total, count: refunds.count, byMethod: refunds.byMethod },
      byDay,
    },
    bridge: {
      soldNet,
      collectedNet,
      pendingToCollect: await fetchPendingToCollect(vendorId, until, cashBoxId),
    },
  };
}