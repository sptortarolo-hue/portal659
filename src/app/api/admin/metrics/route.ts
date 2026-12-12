import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin-utils";
import { queryMany, queryOne } from "@/lib/db";
import { AR_DAY_SQL } from "@/lib/analytics-day";

const num = (v: unknown) => Number(v ?? 0);

async function hasColumn(table: string, column: string): Promise<boolean> {
  try {
    const r = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
       ) AS exists`,
      [table, column]
    );
    return r?.exists === true;
  } catch {
    return false;
  }
}

async function hasTable(table: string): Promise<boolean> {
  try {
    const r = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = $1
       ) AS exists`,
      [table]
    );
    return r?.exists === true;
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  try {
    if (!(await isAdmin(request))) {
      return NextResponse.json({ error: "No autorizado" }, { status: 403 });
    }
    // Ventana del panel (?days=7|30|90, default 30). Los campos *_30d conservan
    // el nombre histórico pero significan "en la ventana elegida".
    const daysRaw = Number(new URL(request.url).searchParams.get("days") ?? 30);
    const days = daysRaw === 7 || daysRaw === 90 ? daysRaw : 30;
    const SINCE = `${AR_DAY_SQL} - ${days - 1}`;
    const WIN = `interval '1 day' * ${days}`;

    // Solo comercios activos en la app (visibles en el portal): las pruebas
    // y borradores ocultos no entran en ninguna métrica.
    // Con visibility enum: solo 'public' cuenta para métricas del portal.
    const activeV = "v.visibility = 'public'";
    const activeW = "w.visibility = 'public'";
    // Visitas: tolerante a migración pendiente (sin tabla → ceros).
    const useVisits = await hasTable("store_visits");
    // Contactos (WhatsApp) y aperturas de micrositio: misma data que el panel
    // de tráfico, pero cruzada con los pedidos por comercio — la métrica de
    // "lo contactan aunque no compre" (tolerante a migración pendiente).
    const useEvents = await hasTable("portal_events");
    const useCookieless = await hasTable("portal_arrivals_daily");
    const NO_VENDOR = "00000000-0000-0000-0000-000000000000";
    const eventsJoin = useCookieless
      ? `LEFT JOIN (
           SELECT vendor_id, COALESCE(SUM(n),0) AS wa_30d
             FROM portal_wa_daily
            WHERE day >= ${SINCE} AND placement NOT IN ('share','portal') AND vendor_id <> '${NO_VENDOR}'
            GROUP BY vendor_id
         ) e ON e.vendor_id = v.id
         LEFT JOIN (
           SELECT vendor_id, COALESCE(SUM(n),0) AS opens_30d
             FROM portal_arrivals_daily
            WHERE day >= ${SINCE} AND entry_kind = 'tienda' AND vendor_id <> '${NO_VENDOR}'
            GROUP BY vendor_id
         ) op ON op.vendor_id = v.id`
      : useEvents
        ? `LEFT JOIN (
             SELECT vendor_id,
                    count(*) FILTER (WHERE kind = 'wa_click') AS wa_30d,
                    count(*) FILTER (WHERE kind = 'store_open') AS opens_30d
               FROM portal_events
              WHERE day >= ${SINCE}
              GROUP BY vendor_id
           ) e ON e.vendor_id = v.id`
        : "";
    const eventsSelect = useCookieless
      ? `COALESCE(e.wa_30d, 0) AS wa_30d,
         COALESCE(op.opens_30d, 0) AS opens_30d,`
      : useEvents
        ? `COALESCE(e.wa_30d, 0) AS wa_30d,
           COALESCE(e.opens_30d, 0) AS opens_30d,`
        : `0 AS wa_30d,
           0 AS opens_30d,`;
    // Consultas/tupera de servicios: tolerante a migración SIN aplicar (sin
    // tabla → vacías; con tabla → filtrarlas como los pedidos para que las
    // pruebas no cuenten). `quotes.is_preview` llegó en migrate-service-preview.
    const useQuotes = await hasTable("quotes");
    const quotePreviewFilter = useQuotes && (await hasColumn("quotes", "is_preview")) ? "is_preview = false" : "true";
    // Visitas por comercio: con la Capa B son llegadas cookieless (tienda/
    // carta/menu) y únicos = suma de únicos del día (el hash diario no
    // vincula entre días, así que NO es "personas únicas del período").
    // Sin migración se cae a store_visits legacy si existe.
    const visitsJoin = useCookieless
      ? `LEFT JOIN (
           SELECT vendor_id, COALESCE(SUM(n),0) AS visits_30d
             FROM portal_arrivals_daily
            WHERE day >= ${SINCE} AND entry_kind IN ('tienda','carta','menu') AND vendor_id <> '${NO_VENDOR}'
            GROUP BY vendor_id
         ) s ON s.vendor_id = v.id
         LEFT JOIN (
           SELECT vendor_id, COALESCE(SUM(uniq),0) AS visitors_30d
             FROM (SELECT vendor_id, day, COUNT(DISTINCT day_hash) AS uniq
                     FROM portal_daily_visitors
                    WHERE day >= ${SINCE} AND vendor_id <> '${NO_VENDOR}'
                    GROUP BY vendor_id, day) per_day
            GROUP BY vendor_id
         ) su ON su.vendor_id = v.id`
      : useVisits
        ? `LEFT JOIN (
             SELECT vendor_id,
                    count(*) AS visits_30d,
                    count(DISTINCT device_id) AS visitors_30d
             FROM store_visits
             WHERE created_at >= now() - ${WIN}
             GROUP BY vendor_id
           ) s ON s.vendor_id = v.id`
        : "";
    const visitsSelect = useCookieless
      ? `COALESCE(s.visits_30d, 0) AS visits_30d,
         COALESCE(su.visitors_30d, 0) AS visitors_30d`
      : useVisits
        ? `COALESCE(s.visits_30d, 0) AS visits_30d,
           COALESCE(s.visitors_30d, 0) AS visitors_30d`
        : `0 AS visits_30d,
           0 AS visitors_30d`;

    const [perVendorRaw, perVerticalRaw, byPaymentRaw, byChannelRaw, plansAgg, plansList, totals] =
      await Promise.all([
        // OJO: pedidos, consultas y visitas se agregan en subqueries separadas.
        // Un doble LEFT JOIN (orders × quotes) inflaba todos los conteos.
        queryMany<Record<string, unknown>>(
          `SELECT v.store_name, v.vertical, v.neighborhood,
                  COALESCE(o.orders_30d, 0) AS orders_30d,
                  COALESCE(o.orders_total, 0) AS orders_total,
                  COALESCE(o.completed_total, 0) AS completed_total,
                  COALESCE(o.completed_30d, 0) AS completed_30d,
                  COALESCE(o.app_completed_30d, 0) AS app_completed_30d,
                  COALESCE(o.revenue_total, 0) AS revenue_total,
                  COALESCE(q.quotes_total, 0) AS quotes_total,
                  ${eventsSelect}
                  ${visitsSelect}
           FROM vendors v
           LEFT JOIN (
             SELECT vendor_id,
                    count(*) FILTER (WHERE is_preview = false AND created_at >= now() - ${WIN}) AS orders_30d,
                    count(*) FILTER (WHERE is_preview = false) AS orders_total,
                    count(*) FILTER (WHERE is_preview = false AND status = 'completed') AS completed_total,
                    count(*) FILTER (WHERE is_preview = false AND status = 'completed' AND created_at >= now() - ${WIN}) AS completed_30d,
                    count(*) FILTER (WHERE is_preview = false AND status = 'completed' AND channel = 'app' AND created_at >= now() - ${WIN}) AS app_completed_30d,
                    COALESCE(sum(total) FILTER (WHERE is_preview = false AND status = 'completed'), 0) AS revenue_total
             FROM orders
             GROUP BY vendor_id
           ) o ON o.vendor_id = v.id
           ${useQuotes ? `LEFT JOIN (
             SELECT vendor_id, count(*) AS quotes_total
             FROM quotes
             WHERE ${quotePreviewFilter}
             GROUP BY vendor_id
           ) q ON q.vendor_id = v.id` : ""}
           ${eventsJoin}
           ${visitsJoin}
           WHERE ${activeV}
           ORDER BY orders_total DESC, revenue_total DESC`
        ),
        queryMany<Record<string, unknown>>(
          `SELECT v.vertical,
                  count(DISTINCT v.id) AS vendors,
                  count(o.id) FILTER (WHERE o.is_preview = false) AS orders_total,
                  count(o.id) FILTER (WHERE o.status = 'completed' AND o.is_preview = false) AS completed_total,
                  COALESCE(sum(o.total) FILTER (WHERE o.status = 'completed' AND o.is_preview = false), 0) AS revenue_total
           FROM vendors v
           LEFT JOIN orders o ON o.vendor_id = v.id
           WHERE ${activeV}
           GROUP BY v.vertical
           ORDER BY orders_total DESC`
        ),
        queryMany<Record<string, unknown>>(
          `SELECT o.payment_method, count(*) AS n
           FROM orders o JOIN vendors w ON w.id = o.vendor_id
           WHERE o.is_preview = false AND ${activeW}
           GROUP BY o.payment_method ORDER BY n DESC`
        ),
        queryMany<Record<string, unknown>>(
          `SELECT o.channel, count(*) AS n
           FROM orders o JOIN vendors w ON w.id = o.vendor_id
           WHERE o.is_preview = false AND ${activeW}
           GROUP BY o.channel ORDER BY n DESC`
        ),
        // Planes por estado real (schema: plan_status gratuito|trial|active|
        // expired|cancelled): "pagado hoy" = plan pago CON status active. Un
        // plan vencido/cancelado ya no cuenta como pago; trial va aparte.
        queryMany<Record<string, unknown>>(
          `SELECT
              count(*) FILTER (WHERE v.plan_id IS NULL
                OR v.plan_id IN (SELECT id FROM plans WHERE slug = 'gratuito')) AS free_vendors,
              count(*) FILTER (WHERE v.plan_status = 'trial'
                AND v.plan_id NOT IN (SELECT id FROM plans WHERE slug = 'gratuito')) AS trial_vendors,
              count(*) FILTER (WHERE v.plan_status = 'active'
                AND v.plan_id IS NOT NULL
                AND v.plan_id NOT IN (SELECT id FROM plans WHERE slug = 'gratuito')) AS paid_vendors,
              count(*) FILTER (WHERE v.plan_status IN ('expired', 'cancelled')
                AND v.plan_id IS NOT NULL
                AND v.plan_id NOT IN (SELECT id FROM plans WHERE slug = 'gratuito')) AS lapsed_vendors,
              count(*) AS total_vendors
            FROM vendors v
            WHERE ${activeV}`
        ),
        queryMany<Record<string, unknown>>(
          // La columna es price_monthly (no existe `price`): alias para el cliente.
          `SELECT slug, name, price_monthly AS price FROM plans ORDER BY price_monthly`
        ),
        queryMany<Record<string, unknown>>(
          `SELECT
              count(*) FILTER (WHERE o.is_preview = false) AS total,
              count(*) FILTER (WHERE o.is_preview = false AND o.created_at >= now() - interval '7 days') AS last7,
              count(*) FILTER (WHERE o.is_preview = false AND o.created_at >= now() - ${WIN}) AS last30,
              count(*) FILTER (WHERE o.is_preview = false AND o.channel = 'app' AND o.created_at >= now() - ${WIN}) AS app30,
              count(*) FILTER (WHERE o.is_preview = false AND o.status = 'completed' AND o.created_at >= now() - ${WIN}) AS completed30,
              count(*) FILTER (WHERE o.is_preview = false AND o.status = 'completed' AND o.channel = 'app' AND o.created_at >= now() - ${WIN}) AS app_completed30
            FROM orders o JOIN vendors w ON w.id = o.vendor_id
            WHERE ${activeW}`
        ),
      ]);

    // `pg` devuelve count()/sum() como string: normalizar a Number acá para
    // que el cliente pueda formatear sin guards.
    const perVendor = (perVendorRaw as any[]).map((r) => {
      const visitors = num(r.visitors_30d);
      // Conversión visita → compra: SOLO pedidos de la app (canal con
      // visitante real); mostrador/mesas/directas quedan fuera del funnel.
      const appCompleted30 = num(r.app_completed_30d);
      return {
        store_name: String(r.store_name ?? ""),
        vertical: String(r.vertical ?? ""),
        neighborhood: String(r.neighborhood ?? ""),
        orders_30d: num(r.orders_30d),
        orders_total: num(r.orders_total),
        completed_total: num(r.completed_total),
        completed_30d: num(r.completed_30d),
        app_completed_30d: appCompleted30,
        revenue_total: num(r.revenue_total),
        quotes_total: num(r.quotes_total),
        // Contactos por WhatsApp (30d) y aperturas del micrositio: la
        // interacción que NO pasa por el checkout — se cruza con los pedidos
        // en el panel para ver a quién contactan aunque no compre.
        wa_30d: num(r.wa_30d),
        opens_30d: num(r.opens_30d),
        visits_30d: num(r.visits_30d),
        visitors_30d: visitors,
        // % de visitantes únicos que completaron compra en la app (30d).
        conv_rate: visitors > 0 ? Math.round((appCompleted30 / visitors) * 1000) / 10 : 0,
      };
    });
    const perVertical = (perVerticalRaw as any[]).map((r) => ({
      vertical: String(r.vertical ?? ""),
      vendors: num(r.vendors),
      orders_total: num(r.orders_total),
      completed_total: num(r.completed_total),
      revenue_total: num(r.revenue_total),
    }));
    const byPayment = (byPaymentRaw as any[]).map((r) => ({
      payment_method: r.payment_method == null ? null : String(r.payment_method),
      n: num(r.n),
    }));
    const byChannel = (byChannelRaw as any[]).map((r) => ({
      channel: String(r.channel ?? ""),
      n: num(r.n),
    }));

    const paidRows = (plansAgg[0] || {}) as Record<string, unknown>;
    const totalVendors = num(paidRows.total_vendors);
    const freeVendors = num(paidRows.free_vendors);
    const trialVendors = num(paidRows.trial_vendors);
    const paidActiveVendors = num(paidRows.paid_vendors);
    const lapsedVendors = num(paidRows.lapsed_vendors);
    // Plan pago activo = status 'active' en franja pago (vencidos separados).
    const paidPct = totalVendors > 0 ? Math.round((paidActiveVendors / totalVendors) * 100) : 0;

    const t = (totals[0] || {}) as Record<string, unknown>;
    const totalOrders = num(t.total);
    const last30 = num(t.last30);
    const last30App = num(t.app30);
    const completed30 = num(t.completed30);
    const completed30App = num(t.app_completed30);
    const whatsappOrders = byPayment.find((r) => r.payment_method === "whatsapp")?.n || 0;
    const whatsappPct = totalOrders > 0 ? Math.round((whatsappOrders / totalOrders) * 100) : 0;

    const totalRevenue = perVendor.reduce((s, r) => s + r.revenue_total, 0);
    const activeVendors30d = perVendor.filter((r) => r.orders_30d > 0).length;
    // Contactos (30d): cuántos comercios recibieron al menos un contacto y
    // cuántos fueron contactados SIN pedidos en la ventana — la métrica de
    // "lo contactan aunque no compre" (eventos sin vendor_id quedan fuera:
    // mismos números que el panel de tráfico).
    const contactedVendors30d = perVendor.filter((r) => r.wa_30d > 0).length;
    const contactedNoOrder30d = perVendor.filter((r) => r.wa_30d > 0 && r.orders_30d === 0).length;
    const visits30d = perVendor.reduce((s, r) => s + r.visits_30d, 0);
    // Únicos por comercio: la misma persona que mira 3 tiendas suma 3 (es la
    // unidad de negocio; los únicos "global" no se pueden derivar sin la
    // tabla completa por device — queda clarito en el label del panel).
    const visitors30d = perVendor.reduce((s, r) => s + r.visitors_30d, 0);
    // Funnel global 30d con pedidos del canal app únicamente: el visitante
    // (persona real del micrositio) y la compra (check-out web / bot) viven
    // en el mismo canal; mostrador/mesas/directas no cuentan acá.
    const orderRate = visitors30d > 0 ? Math.round((last30App / visitors30d) * 1000) / 10 : 0;
    const funnelRate = visitors30d > 0 ? Math.round((completed30App / visitors30d) * 1000) / 10 : 0;

    return NextResponse.json({
      summary: {
        days,
        cookielessReady: useCookieless,
        totalOrders,
        last7: num(t.last7),
        last30,
        totalRevenue: Math.round(totalRevenue),
        totalVendors,
        freeVendors,
        paidVendors: paidActiveVendors,
        trialVendors,
        lapsedVendors,
        paidPct,
        whatsappPct,
        activeVendors30d,
        contactedVendors30d,
        contactedNoOrder30d,
        visits30d,
        visitors30d,
        orderRate,
        funnelRate,
        appOrdersWindow: last30App,
        appCompletedWindow: completed30App,
      },
      perVendor,
      perVertical,
      byPayment,
      byChannel,
      plans: plansList,
    });
  } catch (e) {
    console.error("[api/admin/metrics] error:", e);
    return NextResponse.json({ error: "No se pudieron cargar las métricas" }, { status: 500 });
  }
}
