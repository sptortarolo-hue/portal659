import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin-utils";
import { queryMany, queryOne } from "@/lib/db";
import { AR_DAY_SQL } from "@/lib/analytics-day";
import { NO_VENDOR } from "@/lib/cookieless-metrics";

export const dynamic = "force-dynamic";

async function hasTable(table: string): Promise<boolean> {
  try {
    const r = await queryOne<{ ok: boolean }>(
      `SELECT to_regclass($1) IS NOT NULL AS ok`,
      [`public.${table}`]
    );
    return r?.ok === true;
  } catch {
    return false;
  }
}

function clampDays(raw: string | null): number {
  const n = Number(raw ?? 30);
  return n === 7 || n === 90 ? n : 30;
}

/** Fila del embudo de consentimiento (números crudos del contador). */
function consentDay(r: Record<string, unknown>) {
  return {
    day: String(r.day ?? "").slice(0, 10),
    shown: Number(r.shown ?? 0),
    all: Number(r.all_accepted ?? 0),
    necessary: Number(r.only_necessary ?? 0),
  };
}

/**
 * Totales del período + las dos tasas que importan:
 *   rate      = aceptaron / decidieron (calidad de la decisión)
 *   decidedOf = decidieron / vieron el aviso (cuántos siquiera se pronuncian)
 */
function consentTotalsOf(rows: Array<Record<string, unknown>>) {
  const days = rows.map(consentDay);
  const shown = days.reduce((a, d) => a + d.shown, 0);
  const all = days.reduce((a, d) => a + d.all, 0);
  const necessary = days.reduce((a, d) => a + d.necessary, 0);
  const decided = all + necessary;
  return {
    shown,
    all,
    necessary,
    decided,
    rate: decided > 0 ? all / decided : 0,
    decidedOf: shown > 0 ? decided / shown : 0,
  };
}

/**
 * Tráfico e interacción del portal, en tres capas con sello (ver docs/metricas.md):
 *  - Capa B cookieless (portal_*_daily): llegadas, búsquedas con resultados,
 *    intención WhatsApp. Es el titular de llegada/demanda desde la migración.
 *  - Capa C consentida (portal_page_views / portal_events): piso histórico.
 *  - Consentimiento (portal_consent_stats): embudo shown/all/necessary.
 * `?days=7|30|90` (default 30). Todo tolerante a migración pendiente.
 */
export async function GET(request: Request) {
  try {
    if (!(await isAdmin(request))) {
      return NextResponse.json({ error: "No autorizado" }, { status: 403 });
    }
    const days = clampDays(new URL(request.url).searchParams.get("days"));
    const since = `${AR_DAY_SQL} - ${days - 1}`;

    // --- Consentimiento (independiente de las demás tablas) ---
    const consentReady = await hasTable("portal_consent_stats");
    const consentRows = consentReady
      ? await queryMany<Record<string, unknown>>(
          `SELECT to_char(ds.day, 'YYYY-MM-DD') AS day,
                  COALESCE(SUM(cs.n) FILTER (WHERE cs.kind = 'shown'), 0)      AS shown,
                  COALESCE(SUM(cs.n) FILTER (WHERE cs.kind = 'all'), 0)        AS all_accepted,
                  COALESCE(SUM(cs.n) FILTER (WHERE cs.kind = 'necessary'), 0) AS only_necessary
             FROM generate_series(${since}, ${AR_DAY_SQL}, interval '1 day') AS ds(day)
             LEFT JOIN portal_consent_stats cs ON cs.day = ds.day::date
            GROUP BY ds.day ORDER BY ds.day`,
          []
        )
      : [];
    const consentDaily = (consentRows as any[]).map(consentDay);
    const consentTotals = consentTotalsOf(consentRows as any[]);

    // --- Capa B: cookieless diaria ---
    const cookielessReady = await hasTable("portal_arrivals_daily");
    let cookieless: Record<string, unknown> = {
      arrivalsTotal: 0,
      arrivalsByEntry: [],
      arrivalsByChannel: [],
      arrivalsByDevice: [],
      dailyUniques: [],
      searches: { total: 0, zero: 0, zeroPct: 0, topTerms: [], topZeroTerms: [], byVertical: [] },
      wa: { total: 0, shareTotal: 0, portalTotal: 0, byPlacement: [], byVendor: [] },
      visitsByVendor: [],
      firstDay: null,
    };
    if (cookielessReady) {
      const [arrTotals, byEntry, byChannel, byDevice, dailyArr, dailyUniq, searchTotals, topTerms, topZero, byVertical, waTotals, waByPlacement, waByVendor, visitsByVendor, firstDayRows] =
        await Promise.all([
          queryMany<Record<string, unknown>>(
            `SELECT COALESCE(SUM(n),0) AS n FROM portal_arrivals_daily WHERE day >= ${since}`
          ),
          queryMany<Record<string, unknown>>(
            `SELECT entry_kind, COALESCE(SUM(n),0) AS n FROM portal_arrivals_daily
              WHERE day >= ${since} GROUP BY entry_kind ORDER BY n DESC`
          ),
          queryMany<Record<string, unknown>>(
            `SELECT channel, COALESCE(SUM(n),0) AS n FROM portal_arrivals_daily
              WHERE day >= ${since} GROUP BY channel ORDER BY n DESC`
          ),
          queryMany<Record<string, unknown>>(
            `SELECT device_class, COALESCE(SUM(n),0) AS n FROM portal_arrivals_daily
              WHERE day >= ${since} GROUP BY device_class ORDER BY n DESC`
          ),
          queryMany<Record<string, unknown>>(
            `SELECT to_char(ds.day,'YYYY-MM-DD') AS day, COALESCE(SUM(a.n),0) AS arrivals
               FROM generate_series(${since}, ${AR_DAY_SQL}, interval '1 day') AS ds(day)
               LEFT JOIN portal_arrivals_daily a ON a.day = ds.day::date
              GROUP BY ds.day ORDER BY ds.day`
          ),
          queryMany<Record<string, unknown>>(
            `SELECT to_char(ds.day,'YYYY-MM-DD') AS day, COUNT(DISTINCT v.day_hash) AS uniques
               FROM generate_series(${since}, ${AR_DAY_SQL}, interval '1 day') AS ds(day)
               LEFT JOIN portal_daily_visitors v ON v.day = ds.day::date
              GROUP BY ds.day ORDER BY ds.day`
          ).catch(() => [] as Record<string, unknown>[]),
          queryMany<Record<string, unknown>>(
            `SELECT COALESCE(SUM(n),0) AS total,
                    COALESCE(SUM(n) FILTER (WHERE results_bucket='0'),0) AS zero
               FROM portal_searches_daily WHERE day >= ${since} AND term_norm <> ''`
          ).catch(() => [{ total: 0, zero: 0 }]),
          queryMany<Record<string, unknown>>(
            `SELECT term_norm, COALESCE(SUM(n),0) AS n FROM portal_searches_daily
              WHERE day >= ${since} AND term_norm <> '' GROUP BY term_norm ORDER BY n DESC LIMIT 15`
          ).catch(() => []),
          queryMany<Record<string, unknown>>(
            `SELECT term_norm, COALESCE(SUM(n),0) AS n FROM portal_searches_daily
              WHERE day >= ${since} AND term_norm <> '' AND results_bucket='0'
              GROUP BY term_norm ORDER BY n DESC LIMIT 15`
          ).catch(() => []),
          queryMany<Record<string, unknown>>(
            `SELECT vertical, COALESCE(SUM(n),0) AS n FROM portal_searches_daily
              WHERE day >= ${since} AND vertical <> '' GROUP BY vertical ORDER BY n DESC LIMIT 12`
          ).catch(() => []),
          queryMany<Record<string, unknown>>(
            `SELECT COALESCE(SUM(n) FILTER (WHERE placement NOT IN ('share','portal')),0) AS total,
                    COALESCE(SUM(n) FILTER (WHERE placement='share'),0) AS share_total,
                    COALESCE(SUM(n) FILTER (WHERE placement='portal'),0) AS portal_total
               FROM portal_wa_daily WHERE day >= ${since}`
          ).catch(() => [{ total: 0, share_total: 0, portal_total: 0 }]),
          queryMany<Record<string, unknown>>(
            `SELECT placement, COALESCE(SUM(n),0) AS n FROM portal_wa_daily
              WHERE day >= ${since} GROUP BY placement ORDER BY n DESC`
          ).catch(() => []),
          queryMany<Record<string, unknown>>(
            `SELECT v.store_name, COALESCE(SUM(w.n),0) AS n
               FROM portal_wa_daily w JOIN vendors v ON v.id = w.vendor_id
              WHERE w.day >= ${since} AND w.placement NOT IN ('share','portal')
              GROUP BY v.store_name ORDER BY n DESC LIMIT 10`
          ).catch(() => []),
          queryMany<Record<string, unknown>>(
            `SELECT v.store_name, v.id AS vendor_id,
                    COALESCE(SUM(a.n),0) AS visits
               FROM portal_arrivals_daily a JOIN vendors v ON v.id = a.vendor_id
              WHERE a.day >= ${since} AND a.entry_kind IN ('tienda','carta','menu')
              GROUP BY v.store_name, v.id ORDER BY visits DESC LIMIT 30`
          ).catch(() => []),
          queryMany<Record<string, unknown>>(
            `SELECT to_char(MIN(day),'YYYY-MM-DD') AS first_day FROM portal_arrivals_daily`
          ).catch(() => []),
        ]);
      const st = (searchTotals[0] || {}) as Record<string, unknown>;
      const sTotal = Number(st.total ?? 0);
      const sZero = Number(st.zero ?? 0);
      const wt = (waTotals[0] || {}) as Record<string, unknown>;
      const uniqByDay = new Map(
        (dailyUniq as any[]).map((r) => [String(r.day).slice(0, 10), Number(r.uniques ?? 0)])
      );
      cookieless = {
        arrivalsTotal: Number((arrTotals[0] || {}).n ?? 0),
        arrivalsByEntry: (byEntry as any[]).map((r) => ({ entry: String(r.entry_kind), n: Number(r.n ?? 0) })),
        arrivalsByChannel: (byChannel as any[]).map((r) => ({ channel: String(r.channel), n: Number(r.n ?? 0) })),
        arrivalsByDevice: (byDevice as any[]).map((r) => ({ device: String(r.device_class), n: Number(r.n ?? 0) })),
        dailyUniques: (dailyArr as any[]).map((r) => ({
          day: String(r.day).slice(0, 10),
          arrivals: Number(r.arrivals ?? 0),
          uniques: uniqByDay.get(String(r.day).slice(0, 10)) ?? 0,
        })),
        searches: {
          total: sTotal,
          zero: sZero,
          zeroPct: sTotal > 0 ? Math.round((sZero / sTotal) * 1000) / 10 : 0,
          topTerms: (topTerms as any[]).map((r) => ({ value: String(r.term_norm ?? ""), n: Number(r.n ?? 0) })),
          topZeroTerms: (topZero as any[]).map((r) => ({ value: String(r.term_norm ?? ""), n: Number(r.n ?? 0) })),
          byVertical: (byVertical as any[]).map((r) => ({ vertical: String(r.vertical ?? ""), n: Number(r.n ?? 0) })),
        },
        wa: {
          total: Number(wt.total ?? 0),
          shareTotal: Number(wt.share_total ?? 0),
          portalTotal: Number(wt.portal_total ?? 0),
          byPlacement: (waByPlacement as any[]).map((r) => ({ placement: String(r.placement ?? ""), n: Number(r.n ?? 0) })),
          byVendor: (waByVendor as any[]).map((r) => ({ store_name: String(r.store_name ?? ""), n: Number(r.n ?? 0) })),
        },
        visitsByVendor: (visitsByVendor as any[]).map((r) => ({
          store_name: String(r.store_name ?? ""),
          vendor_id: String(r.vendor_id ?? ""),
          visits: Number(r.visits ?? 0),
        })),
        firstDay: (firstDayRows[0] as any)?.first_day ? String((firstDayRows[0] as any).first_day).slice(0, 10) : null,
      };
    }

    // --- Capa C: consentida (piso histórico) ---
    if (!(await hasTable("portal_page_views"))) {
      return NextResponse.json({
        ready: false,
        days,
        daily: [],
        topPaths: [],
        topSearches: [],
        waTotal: 0,
        storeOpenTotal: 0,
        waByVendor: [],
        cookielessReady,
        cookieless,
        consentReady,
        consentDaily,
        consentTotals,
      });
    }
    const [daily, topPaths, topSearches, totals, waByVendorRaw] = await Promise.all([
      queryMany<Record<string, unknown>>(
        `SELECT to_char(ds.day, 'YYYY-MM-DD') AS day,
                count(pv.id) AS views,
                count(DISTINCT pv.device_id) AS visitors
           FROM generate_series(${since}, ${AR_DAY_SQL}, interval '1 day') AS ds(day)
           LEFT JOIN portal_page_views pv ON pv.day = ds.day::date
          GROUP BY ds.day ORDER BY ds.day`,
        []
      ),
      queryMany<Record<string, unknown>>(
        `SELECT path, count(*) AS views, count(DISTINCT device_id) AS uniques
           FROM portal_page_views
          WHERE day >= ${since}
          GROUP BY path ORDER BY views DESC LIMIT 12`
      ),
      queryMany<Record<string, unknown>>(
        `SELECT COALESCE(value, '(sin término)') AS value, count(*) AS n
           FROM portal_events
          WHERE kind = 'search' AND day >= ${since}
          GROUP BY value ORDER BY n DESC LIMIT 12`
      ),
      queryMany<Record<string, unknown>>(
        `SELECT count(*) FILTER (WHERE kind = 'wa_click') AS wa_clicks,
                count(*) FILTER (WHERE kind = 'store_open') AS store_opens
           FROM portal_events WHERE day >= ${since}`
      ),
      queryMany<Record<string, unknown>>(
        `SELECT v.store_name, count(*) AS n
           FROM portal_events e
           JOIN vendors v ON v.id = e.vendor_id
          WHERE e.kind = 'wa_click' AND e.day >= ${since}
          GROUP BY v.store_name ORDER BY n DESC LIMIT 8`
      ),
    ]);

    const t = (totals[0] || {}) as Record<string, unknown>;
    return NextResponse.json({
      ready: true,
      days,
      daily: (daily as any[]).map((r) => ({
        day: String(r.day ?? "").slice(0, 10),
        views: Number(r.views ?? 0),
        visitors: Number(r.visitors ?? 0),
      })),
      topPaths: (topPaths as any[]).map((r) => ({
        path: String(r.path ?? "/"),
        views: Number(r.views ?? 0),
        uniques: Number(r.uniques ?? 0),
      })),
      topSearches: (topSearches as any[]).map((r) => ({
        value: String(r.value ?? ""),
        n: Number(r.n ?? 0),
      })),
      // wa_click histórico (capa consentida, piso). El titular es cookieless.wa.
      waTotal: Number(t.wa_clicks ?? 0),
      storeOpenTotal: Number(t.store_opens ?? 0),
      waByVendor: (waByVendorRaw as any[]).map((r) => ({ store_name: String(r.store_name ?? ""), n: Number(r.n ?? 0) })),
      cookielessReady,
      cookieless,
      consentReady,
      consentDaily,
      consentTotals,
    });
  } catch (e) {
    console.error("[api/admin/traffic] error:", e);
    return NextResponse.json({ error: "No se pudo cargar el tráfico" }, { status: 500 });
  }
}
