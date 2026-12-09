import { getAuthUser } from "@/lib/auth";
import { queryMany, queryOne } from "@/lib/db";
import { getVendorByRequest } from "@/lib/vendor-utils";
import { resolveVendorPlan } from "@/lib/plans";
import { salesTotals } from "@/lib/sales-totals";
import { NextResponse } from "next/server";
import type { Plan, Vendor } from "@/types/database";

const TZ_AR = "America/Argentina/Buenos_Aires";

/** Revenue de un ítem (pack-aware: con pack, price = paquete y qty = unidades). */
function itemRevenue(item: { price: number; qty: number; pack_size?: number | null }): number {
  const pack = Number(item.pack_size);
  if (pack >= 2) return item.price * (item.qty / pack);
  return item.price * item.qty;
}

/** Día civil en horario argentino. node-pg devuelve Date (no string) → normalizar. */
function dayKey(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString("en-CA", { timeZone: TZ_AR }); // "YYYY-MM-DD"
}

/** Hora 0-23 en horario argentino. */
function hourKey(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: TZ_AR });
}

export async function GET(request: Request) {
  const authUser = await getAuthUser(request);
  if (!authUser) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  const { vendor: resolved } = await getVendorByRequest(request);
  if (!resolved) return NextResponse.json({ error: "No tenés un local" }, { status: 403 });

  const vendor = await queryOne<Vendor>(
    `SELECT id, vertical, plan_id, plan_status, plan_expires_at, trial_ends_at, visible FROM vendors WHERE id = $1 LIMIT 1`,
    [resolved.id]
  );
  if (!vendor) return NextResponse.json({ error: "No tenés un local" }, { status: 403 });

  const plans = await queryMany<Plan>(`SELECT * FROM plans`);
  const plan = resolveVendorPlan(vendor, plans);
  const analyticsDays = plan.analyticsDays;

  const vendorId = vendor.id;

  // Rango del análisis: preset elegido desde el cliente (?range=N, Gestión),
  // o el lookback por defecto del plan (30-366 días). Cap a 1 año: con Gestión
  // analyticsDays es 99999 ("ilimitado") y sin tope el loop de días abajo era
  // O(100k) de Intl.toLocaleDateString — llevaba varios segundos de CPU por
  // request y el cliente mostraba "tildado".
  const rangeParam = Number(new URL(request.url).searchParams.get("range") || 0);
  const lookback = rangeParam > 0
    ? Math.min(Math.max(rangeParam, 7), 366)
    : Math.min(Math.max(analyticsDays, 30), 366); // 7-366 días
  const since = new Date(Date.now() - lookback * 24 * 60 * 60 * 1000).toISOString();
  // Días civiles AR del rango (para servicios, que se cuentan por fecha del
  // turno y no por fecha de cobro).
  const nowForRange = new Date();
  const sinceDay = dayKey(since);
  const untilDay = dayKey(nowForRange);

  // Columnas de cobro/descuentos (tolerante a migraciones sin aplicar: sin
  // ellas, byPay/discounts quedan vacíos en vez de romper el reporte).
  const payCols = await queryMany<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_name = 'orders' AND column_name IN ('payment_method', 'cash_discount', 'volume_discount', 'giftcard_discount', 'manual_discount')`
  );
  const havePayCol = new Set((payCols || []).map((r) => r.column_name));
  const extraOrderCols = ["payment_method", "cash_discount", "volume_discount", "giftcard_discount", "manual_discount"]
    .filter((c) => havePayCol.has(c))
    .map((c) => `, ${c}`)
    .join("");

  const [orders, products, reviews] = await Promise.all([
    queryMany<Record<string, any>>(
      `SELECT id, items, total, status, method, channel, customer_id, created_at, estimated_minutes${extraOrderCols} FROM orders WHERE vendor_id = $1 AND is_preview = false AND created_at >= $2 ORDER BY created_at DESC`,
      [vendorId, since]
    ),
    queryMany<Record<string, any>>(
      `SELECT id, name, price, category, available, stock, stock_low_threshold, parent_id FROM products WHERE vendor_id = $1`,
      [vendorId]
    ),
    queryMany<Record<string, any>>(
      `SELECT rating, comment, customer_name, created_at FROM reviews WHERE vendor_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [vendorId]
    ),
  ]);

  // Servicios VENDIDOS: por fecha del turno (`booking_date`), no cancelados.
  // El monto es el precio comprometido (snapshot del servicio), NO lo cobrado:
  // el cobro vive en la punta "cobrado" (`cobrado` / `bridge` al final).
  // Tolerante a migraciones sin aplicar (sin booking_date: fuera, como antes).
  const serviceSales = await queryMany<Record<string, any>>(
    `SELECT id, service_price, amount_paid, payment_status, payment_method,
            booking_date::text AS booking_date
       FROM bookings
      WHERE vendor_id = $1 AND booking_date >= $2::date AND booking_date <= $3::date
        AND COALESCE(status, '') <> 'cancelled' AND is_preview = false
      ORDER BY booking_date DESC`,
    [vendorId, sinceDay, untilDay]
  )
    .catch(() => [])
    .then((rows) =>
      (rows || []).map((b: any): Record<string, any> => ({
        id: b.id,
        items: [],
        total: Number(b.service_price) || Number(b.amount_paid) || 0,
        status: "completed",
        channel: "servicio",
        method: "servicio",
        payment_method: b.payment_method || "efectivo",
        created_at: b.booking_date,
      }))
    );

  // Mezcla para todos los cálculos: los servicios (turnos y órdenes) cuentan
  // como pedidos de canal "servicio", por fecha del turno.
  const ordersAll = [...orders, ...serviceSales];
  // VENDIDO: no cancelados (incluye los que todavía están en curso). Es la
  // única definición de "vendido" del sistema (compartida con la Caja vía
  // `sales-totals.ts`).
  const soldOrders = [
    ...orders.filter((o) => o.status !== "cancelled"),
    ...serviceSales,
  ];
  // Completados: se conserva para el margen real (costo ya snapshotado al
  // vender, pero la ganancia se mide sobre ventas efectivamente realizadas) y
  // para los conteos de conversión.
  const completedOrders = [
    ...orders.filter((o) => o.status === "completed"),
    ...serviceSales,
  ];
  const totalRevenue = soldOrders.reduce((s, o) => s + Number(o.total), 0);
  const avgOrderValue = soldOrders.length > 0 ? Math.round(totalRevenue / soldOrders.length) : 0;
  const avgRating = reviews.length > 0 ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : 0;

  // ==== Fase D: margen REAL del período (snapshot de costo en la venta) ====
  // Ganancia = plata neta de productos (itemRevenue menos descuentos
  // prorrateados, sin envío) − Σ (costo unitario × qty del snapshot).
  // Solo completados; líneas manuales ("Varios") fuera; los pedidos viejos
  // y las mesas sin snapshot no aportan costo → `coverage` lo hace visible.
  let realRevenue = 0;
  let realCost = 0;
  let revenueWithCost = 0;
  for (const o of completedOrders) {
    const disc =
      (Number((o as any).cash_discount) || 0) +
      (Number((o as any).volume_discount) || 0) +
      (Number((o as any).giftcard_discount) || 0) +
      (Number((o as any).manual_discount) || 0);
    const lines: { rev: number; cost: unknown; qty: number }[] = [];
    let orderRev = 0;
    for (const item of o.items || []) {
      if ((item as any)?.manual) continue;
      const rev = itemRevenue(item);
      lines.push({ rev, cost: (item as any)?.cost, qty: Number(item.qty) || 0 });
      orderRev += rev;
    }
    if (lines.length === 0) continue;
    // Los descuentos son solo sobre productos (nunca envío): se prorratean.
    const factor = orderRev > 0 ? Math.max(0, (orderRev - disc) / orderRev) : 1;
    for (const l of lines) {
      const netRev = l.rev * factor;
      realRevenue += netRev;
      const c = Number(l.cost);
      if (l.cost != null && Number.isFinite(c) && c >= 0) {
        realCost += c * l.qty;
        revenueWithCost += netRev;
      }
    }
  }
  const realMargin = {
    revenue: Math.round(realRevenue),
    cost: Math.round(realCost),
    margin: Math.round(realRevenue - realCost),
    marginPct: realRevenue > 0 ? Math.round(((realRevenue - realCost) / realRevenue) * 1000) / 10 : null,
    coverage: realRevenue > 0 ? Math.round((revenueWithCost / realRevenue) * 100) : 0,
  };

  // Panel "Hoy": VENDIDO de hoy (no cancelados, por fecha de venta).
  const now = new Date();
  const todayKey = dayKey(now);
  const todayOrders = ordersAll.filter((o) => dayKey(o.created_at) === todayKey && o.status !== "cancelled");
  const todayRevenue = todayOrders.reduce((s, o) => s + Number(o.total), 0);
  const today = {
    orders: todayOrders.length,
    revenue: todayRevenue,
    avgOrderValue: todayOrders.length > 0 ? Math.round(todayRevenue / todayOrders.length) : 0,
    completed: todayOrders.filter((o) => o.status === "completed").length,
  };

  // Comparativo vs semana anterior (solo si hay plan pago)
  const weekAgoStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const weekAgoEnd = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
  const thisWeek = soldOrders.filter((o) => new Date(o.created_at) >= weekAgoStart);
  const prevWeek = soldOrders.filter((o) => new Date(o.created_at) >= weekAgoEnd && new Date(o.created_at) < weekAgoStart);
  const thisWeekRevenue = thisWeek.reduce((s, o) => s + Number(o.total), 0);
  const prevWeekRevenue = prevWeek.reduce((s, o) => s + Number(o.total), 0);
  const revenueDelta = prevWeekRevenue > 0 ? Math.round(((thisWeekRevenue - prevWeekRevenue) / prevWeekRevenue) * 100) : null;
  const ordersDelta = prevWeek.length > 0 ? Math.round(((thisWeek.length - prevWeek.length) / prevWeek.length) * 100) : null;

  // Comparativo mensual: últimos 30 días vs los 30 anteriores (plan pago).
  const monthAgoStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const monthAgoEnd = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
  const thisMonth = soldOrders.filter((o) => new Date(o.created_at) >= monthAgoStart);
  const prevMonth = soldOrders.filter((o) => new Date(o.created_at) >= monthAgoEnd && new Date(o.created_at) < monthAgoStart);
  const thisMonthRevenue = thisMonth.reduce((s, o) => s + Number(o.total), 0);
  const prevMonthRevenue = prevMonth.reduce((s, o) => s + Number(o.total), 0);
  const monthRevenueDelta = prevMonthRevenue > 0 ? Math.round(((thisMonthRevenue - prevMonthRevenue) / prevMonthRevenue) * 100) : null;
  const monthOrdersDelta = prevMonth.length > 0 ? Math.round(((thisMonth.length - prevMonth.length) / prevMonth.length) * 100) : null;
  const thisMonthAvg = thisMonth.length > 0 ? thisMonthRevenue / thisMonth.length : 0;
  const prevMonthAvg = prevMonth.length > 0 ? prevMonthRevenue / prevMonth.length : 0;
  const monthTicketDelta = prevMonthAvg > 0 ? Math.round(((thisMonthAvg - prevMonthAvg) / prevMonthAvg) * 100) : null;

  // Insight: día pico de la semana (últimos 7 días)
  const dayCounts: Record<string, number> = {};
  for (const o of ordersAll) {
    if (new Date(o.created_at) < weekAgoStart) continue;
    const dow = new Date(o.created_at).getDay();
    dayCounts[dow] = (dayCounts[dow] || 0) + 1;
  }
  const DAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
  let peakDay: string | null = null;
  let peakCount = 0;
  for (const [dow, c] of Object.entries(dayCounts)) {
    if (c > peakCount) {
      peakCount = c;
      peakDay = DAY_NAMES[Number(dow)];
    }
  }

  // Insight: producto más vendido
  const productSales: Record<string, { name: string; count: number; revenue: number }> = {};
  // Roll-up por familia: agrupa presentaciones (hijas) bajo la raíz.
  const productToRoot: Record<string, string> = {};
  for (const p of products) {
    const rootId = p.parent_id ? String(p.parent_id) : String(p.id);
    const root = products.find((r: any) => String(r.id) === rootId);
    productToRoot[String(p.id)] = root ? String(root.name) : String(p.name);
  }
  const familySales: Record<string, { name: string; count: number; revenue: number; presentations: Record<string, { count: number; revenue: number }> }> = {};
  for (const order of soldOrders) {
    for (const item of order.items || []) {
      // Líneas manuales de mostrador ("Varios"): fuera de estadísticas.
      if ((item as any)?.manual) continue;
      const key = item.name;
      if (!productSales[key]) productSales[key] = { name: key, count: 0, revenue: 0 };
      productSales[key].count += item.qty;
      productSales[key].revenue += itemRevenue(item);

      // Family roll-up: agrupa ventas de presentaciones bajo la raíz.
      const pid = (item as any)?.product_id || (item as any)?.offerId;
      if (pid) {
        const product = products.find((p: any) => String(p.id) === String(pid));
        if (product) {
          const rootId = product.parent_id ? String(product.parent_id) : String(product.id);
          const root = products.find((r: any) => String(r.id) === rootId);
          // Solo familias que tienen al menos una presentación (hija).
          const hasChildren = products.some((p: any) => String(p.parent_id) === rootId);
          if (root && hasChildren) {
            const rootName = String(root.name);
            if (!familySales[rootName]) familySales[rootName] = { name: rootName, count: 0, revenue: 0, presentations: {} };
            familySales[rootName].count += item.qty;
            familySales[rootName].revenue += itemRevenue(item);
            const presName = key;
            if (!familySales[rootName].presentations[presName]) familySales[rootName].presentations[presName] = { count: 0, revenue: 0 };
            familySales[rootName].presentations[presName].count += item.qty;
            familySales[rootName].presentations[presName].revenue += itemRevenue(item);
          }
        }
      }
    }
  }
  const topProduct = Object.values(productSales).sort((a, b) => b.revenue - a.revenue)[0] || null;

  const insights: string[] = [];
  if (revenueDelta != null) {
    insights.push(
      revenueDelta >= 0
        ? `Ventas de esta semana ${revenueDelta}% vs la anterior.`
        : `Ventas de esta semana cayeron ${Math.abs(revenueDelta)}% vs la anterior.`
    );
  }
  if (peakDay && peakCount > 0) insights.push(`${peakDay} es tu día con más pedidos.`);
  if (topProduct) insights.push(`Tu producto más vendido es ${topProduct.name} (${topProduct.count} un.).`);

  // Solo computar el detalle histórico completo para planes pagos
  const isPaid = analyticsDays > 0;

  const responseBase: Record<string, any> = {
    plan: { slug: plan.slug, analyticsDays, range: lookback },
    today,
    comparison: { revenueDelta, ordersDelta },
    monthly: { revenueDelta: monthRevenueDelta, ordersDelta: monthOrdersDelta, ticketDelta: monthTicketDelta },
  };

  if (!isPaid) {
    // Gratuito: solo el panel "Hoy" (+ insights livianos de ventas).
    return NextResponse.json({ ...responseBase, insights });
  }

  const activeOrders = ordersAll.filter((o) => ["new", "preparing", "ready", "sent"].includes(o.status));
  const cancelledOrders = ordersAll.filter((o) => o.status === "cancelled");

  // Pedidos por día (cap: el loop nunca recorre más de 366 días aunque
  // plan Gestion declare analytics_days=99999 "ilimitado")
  const daysToShow = Math.min(Math.max(analyticsDays, 0), 366);
  const ordersByDay: Record<string, { count: number; revenue: number }> = {};
  for (let i = daysToShow - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const key = dayKey(d);
    ordersByDay[key] = { count: 0, revenue: 0 };
  }
  for (const order of soldOrders) {
    const key = dayKey(order.created_at);
    if (ordersByDay[key]) {
      ordersByDay[key].count++;
      ordersByDay[key].revenue += Number(order.total);
    }
  }

  const byChannel: Record<string, { count: number; revenue: number }> = {};
  for (const o of ordersAll) {
    const c = o.channel || "app";
    if (!byChannel[c]) byChannel[c] = { count: 0, revenue: 0 };
    if (o.status === "cancelled") continue;
    byChannel[c].count++;
    byChannel[c].revenue += Number(o.total);
  }

  const byMethod: Record<string, { count: number; revenue: number }> = {};
  for (const o of soldOrders) {
    const m = o.method || "delivery";
    if (!byMethod[m]) byMethod[m] = { count: 0, revenue: 0 };
    byMethod[m].count++;
    byMethod[m].revenue += Number(o.total);
  }

  // Ventas por medio de cobro elegido + descuentos otorgados en el período.
  // OJO: el medio de COBRO real (plata que entró) es `cobrado.byMethod` de la
  // fuente única; este desglose es el medio declarado en la venta.
  const byPay: Record<string, { count: number; revenue: number }> = {};
  let cashDiscountTotal = 0;
  let volumeDiscountTotal = 0;
  let giftcardDiscountTotal = 0;
  let manualDiscountTotal = 0;
  for (const o of soldOrders) {
    const m = (o as any).payment_method || "whatsapp";
    if (!byPay[m]) byPay[m] = { count: 0, revenue: 0 };
    byPay[m].count++;
    byPay[m].revenue += Number(o.total);
    cashDiscountTotal += Number((o as any).cash_discount) || 0;
    volumeDiscountTotal += Number((o as any).volume_discount) || 0;
    giftcardDiscountTotal += Number((o as any).giftcard_discount) || 0;
    manualDiscountTotal += Number((o as any).manual_discount) || 0;
  }

  // Tarjetas vendidas por pedido (emisión automática F2): plata cobrada por
  // anticipado. Línea separada (criterio Square): no infla product sales,
  // pero es caja real del período. Tolerante a migración sin aplicar.
  let giftcardSold = 0;
  let giftcardSoldCount = 0;
  try {
    const gs = await queryOne<{ s: string; c: string }>(
      `SELECT COALESCE(SUM(amount), 0) AS s, COUNT(*) AS c FROM giftcards
       WHERE vendor_id = $1 AND order_id IS NOT NULL AND created_at >= $2`,
      [vendorId, since]
    );
    giftcardSold = Math.round(Number(gs?.s) || 0);
    giftcardSoldCount = Number(gs?.c) || 0;
  } catch {
    /* sin tabla/columna: queda en 0 */
  }

  // Transferencias desglosadas por cuenta (multi-cuenta): mismo criterio que
  // la Caja, pero sobre el rango del reporte. Tolerante a migración sin aplicar.
  const transferByAccountMap = new Map<string, { label: string; count: number; total: number }>();
  try {
    const hasBankCol = await (async () => {
      try {
        const r = await queryOne<{ exists: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'order_payments' AND column_name = 'bank_account_id') AS exists`
        );
        return r?.exists === true;
      } catch { return false; }
    })();
    if (hasBankCol) {
      const cobro = await queryMany<{ bank_account_id: string; label: string | null; total: number | string; cnt: number | string }>(
        `SELECT p.bank_account_id, a.label, SUM(p.amount) AS total, COUNT(*)::int AS cnt
         FROM order_payments p JOIN orders o ON o.id = p.order_id
         LEFT JOIN vendor_bank_accounts a ON a.id = p.bank_account_id
         WHERE p.vendor_id = $1 AND p.method = 'transferencia' AND p.kind = 'cobro'
           AND p.bank_account_id IS NOT NULL
           AND o.created_at >= $2 AND o.status != 'cancelled'
         GROUP BY p.bank_account_id, a.label`,
        [vendorId, since]
      );
      for (const r of cobro || []) {
        const id = String(r.bank_account_id);
        const cur = transferByAccountMap.get(id) || { label: r.label || "Cuenta", count: 0, total: 0 };
        cur.count += Number(r.cnt) || 0;
        cur.total += Number(r.total) || 0;
        if (r.label) cur.label = r.label;
        transferByAccountMap.set(id, cur);
      }
      const parcial = await queryMany<{ bank_account_id: string; label: string | null; total: number | string; cnt: number | string }>(
        `SELECT p.bank_account_id, a.label, SUM(p.amount) AS total, COUNT(*)::int AS cnt
         FROM order_payments p LEFT JOIN vendor_bank_accounts a ON a.id = p.bank_account_id
         WHERE p.vendor_id = $1 AND p.method = 'transferencia' AND p.kind = 'parcial'
           AND p.bank_account_id IS NOT NULL AND p.created_at >= $2
         GROUP BY p.bank_account_id, a.label`,
        [vendorId, since]
      );
      for (const r of parcial || []) {
        const id = String(r.bank_account_id);
        const cur = transferByAccountMap.get(id) || { label: r.label || "Cuenta", count: 0, total: 0 };
        cur.count += Number(r.cnt) || 0;
        cur.total += Number(r.total) || 0;
        if (r.label) cur.label = r.label;
        transferByAccountMap.set(id, cur);
      }
    }
  } catch { /* sin migración */ }
  try {
    const hasOrdersBankCol = await (async () => {
      try {
        const r = await queryOne<{ exists: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'bank_account_id') AS exists`
        );
        return r?.exists === true;
      } catch { return false; }
    })();
    if (hasOrdersBankCol) {
      const rows = await queryMany<{ bank_account_id: string; label: string | null; total: number; cnt: number }>(
        `SELECT o.bank_account_id, a.label, SUM(o.total) AS total, COUNT(*)::int AS cnt
         FROM orders o LEFT JOIN vendor_bank_accounts a ON a.id = o.bank_account_id
         WHERE o.vendor_id = $1 AND o.payment_method = 'transferencia' AND o.bank_account_id IS NOT NULL
           AND o.created_at >= $2 AND o.status != 'cancelled'
           AND COALESCE(o.paid_via_payments, false) = false
         GROUP BY o.bank_account_id, a.label`,
        [vendorId, since]
      );
      for (const r of rows || []) {
        const id = String(r.bank_account_id);
        const cur = transferByAccountMap.get(id) || { label: r.label || "Cuenta", count: 0, total: 0 };
        cur.count += Number(r.cnt) || 0;
        cur.total += Number(r.total) || 0;
        if (r.label) cur.label = r.label;
        transferByAccountMap.set(id, cur);
      }
    }
  } catch { /* sin migración */ }
  try {
    const hasBookingsBankCol = await (async () => {
      try {
        const r = await queryOne<{ exists: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'bookings' AND column_name = 'bank_account_id') AS exists`
        );
        return r?.exists === true;
      } catch { return false; }
    })();
    if (hasBookingsBankCol) {
      const rows = await queryMany<{ bank_account_id: string; label: string | null; amount: number }>(
        `SELECT b.bank_account_id, a.label, b.amount_paid AS amount
         FROM bookings b LEFT JOIN vendor_bank_accounts a ON a.id = b.bank_account_id
         WHERE b.vendor_id = $1 AND b.payment_method = 'transferencia' AND b.bank_account_id IS NOT NULL
           AND b.created_at >= $2 AND COALESCE(b.payment_status,'')='paid'
           AND COALESCE(b.amount_paid,0) > 0 AND COALESCE(b.status,'') <> 'cancelled'`,
        [vendorId, since]
      );
      for (const r of rows || []) {
        const id = String(r.bank_account_id);
        const cur = transferByAccountMap.get(id) || { label: r.label || "Cuenta", count: 0, total: 0 };
        cur.count += 1;
        cur.total += Number(r.amount) || 0;
        if (r.label) cur.label = r.label;
        transferByAccountMap.set(id, cur);
      }
    }
  } catch { /* sin migración */ }
  const transferByAccount = Array.from(transferByAccountMap.entries()).map(([accountId, v]) => ({
    accountId,
    label: v.label,
    count: v.count,
    total: Math.round(v.total * 100) / 100,
  })).sort((a, b) => b.total - a.total);

  const topProducts = Object.values(productSales)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10);

  const lowStock = products.filter(
    (p) => p.stock_low_threshold != null && p.stock != null && p.stock <= p.stock_low_threshold
  );

  // ==== Avanzado: solo Gestión ====
  const isGest = analyticsDays >= 99999;
  const advanced: Record<string, any> = {};

  if (isGest) {
    // Ventas por hora (serie completa 0-23 con revenue, para el gráfico).
    const ordersByHour: Record<string, { count: number; revenue: number }> = {};
    for (let h = 0; h < 24; h++) {
      ordersByHour[String(h).padStart(2, "0")] = { count: 0, revenue: 0 };
    }
    for (const o of soldOrders) {
      const hour = hourKey(o.created_at);
      if (!ordersByHour[hour]) ordersByHour[hour] = { count: 0, revenue: 0 };
      ordersByHour[hour].count++;
      ordersByHour[hour].revenue += Number(o.total);
    }
    const hourly = Object.entries(ordersByHour)
      .map(([hour, d]) => ({ hour, count: d.count, revenue: Math.round(d.revenue) }))
      .sort((a, b) => a.hour.localeCompare(b.hour));
    advanced.hourly = hourly;
    advanced.topHours = [...hourly]
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
      .map(({ hour, count, revenue }) => ({ hour, count, revenue }));

    // Ventas por día de la semana (todo el rango, con revenue).
    const dowRevenue: Record<number, { count: number; revenue: number }> = {};
    for (const o of soldOrders) {
      const dow = new Date(o.created_at).getDay();
      if (!dowRevenue[dow]) dowRevenue[dow] = { count: 0, revenue: 0 };
      dowRevenue[dow].count++;
      dowRevenue[dow].revenue += Number(o.total);
    }
    advanced.byDayOfWeek = DAY_NAMES.map((name, idx) => ({
      day: name,
      count: dowRevenue[idx]?.count || 0,
      revenue: Math.round(dowRevenue[idx]?.revenue || 0),
    }));

    // Menú muerto: productos disponibles sin ninguna venta en el rango.
    const soldNames = new Set(Object.keys(productSales));
    advanced.deadProducts = products
      .filter((p) => p.available && !soldNames.has(p.name))
      .map((p) => ({ id: p.id, name: p.name, category: p.category || "Sin categoría" }));

    // Clientes recurrentes vs nuevos
    const customerCounts: Record<string, number> = {};
    let withCustomer = 0;
    for (const o of completedOrders) {
      if (o.customer_id) {
        withCustomer++;
        customerCounts[o.customer_id] = (customerCounts[o.customer_id] || 0) + 1;
      }
    }
    const recurringCustomers = Object.values(customerCounts).filter((c) => c > 1).length;
    const newCustomers = Object.keys(customerCounts).length - recurringCustomers;
    advanced.customers = { new: newCustomers, recurring: recurringCustomers, withAccount: withCustomer };

    // Ventas por categoría
    const productCategory: Record<string, string> = {};
    for (const p of products) productCategory[p.name] = p.category || "Sin categoría";
    const byCategory: Record<string, { count: number; revenue: number }> = {};
    for (const order of soldOrders) {
      for (const item of order.items || []) {
        const cat = productCategory[item.name] || "Sin categoría";
        if (!byCategory[cat]) byCategory[cat] = { count: 0, revenue: 0 };
        byCategory[cat].count += item.qty;
        byCategory[cat].revenue += itemRevenue(item);
      }
    }
    advanced.byCategory = Object.entries(byCategory)
      .map(([category, data]) => ({ category, ...data }))
      .sort((a, b) => b.revenue - a.revenue);
  }

  // Punta COBRADO + puente (fuente única compartida con la Caja): la plata que
  // efectivamente entró en el rango y la diferencia contra lo vendido.
  const totals = await salesTotals(vendorId, since);

  return NextResponse.json({
    ...responseBase,
    cobrado: {
      net: totals.collected.net,
      count: totals.collected.count,
      cash: totals.collected.cash,
      byMethod: totals.collected.byMethod,
      byAccount: totals.collected.byAccount,
      fromOrders: totals.collected.fromOrders,
      fromBookings: totals.collected.fromBookings,
      fromDeposits: totals.collected.fromDeposits,
      fromManualIncome: totals.collected.fromManualIncome,
    },
    bridge: totals.bridge,
    summary: {
      totalOrders: orders.length,
      activeOrders: activeOrders.length,
      newOrders: orders.filter((o) => o.status === "new").length,
      preparingOrders: orders.filter((o) => o.status === "preparing").length,
      readyOrders: orders.filter((o) => o.status === "ready").length,
      sentOrders: orders.filter((o) => o.status === "sent").length,
      completedOrders: completedOrders.length,
      cancelledOrders: cancelledOrders.length,
      totalRevenue,
      avgOrderValue,
      totalProducts: products.length,
      availableProducts: products.filter((p) => p.available).length,
      totalReviews: reviews.length,
      avgRating: Math.round(avgRating * 10) / 10,
    },
    topProducts,
    familySales: Object.values(familySales).map((f) => ({
      name: f.name,
      count: f.count,
      revenue: f.revenue,
      presentations: Object.entries(f.presentations).map(([name, data]) => ({ name, ...data })),
    })),
    ordersByDay: Object.entries(ordersByDay).map(([date, data]) => ({ date, ...data })),
    recentReviews: reviews.slice(0, 5),
    lowStock,
    activeOrders: activeOrders.map((o) => ({
      id: o.id,
      items: o.items,
      total: o.total,
      status: o.status,
      created_at: o.created_at,
    })),
    byChannel,
    byMethod,
    byPay,
    discounts: { cash: Math.round(cashDiscountTotal), volume: Math.round(volumeDiscountTotal), giftcard: Math.round(giftcardDiscountTotal), manual: Math.round(manualDiscountTotal) },
    realMargin,
    giftcardSales: { amount: giftcardSold, count: giftcardSoldCount },
    insights,
    ...advanced,
  });
}
