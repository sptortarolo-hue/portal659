"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, AreaChart, Area, CartesianGrid, Legend } from "recharts";

/**
 * Métricas del portal — rediseño por capas (ver docs/metricas.md).
 *  ● Exacto          = hechos transaccionales del server (pedidos/consultas/planes)
 *  ● Cookieless diario = agregados del día sin cookie ni identificador (Capa B)
 *  ● Muestra consentida (piso) = analítica opt-in histórica (Capa C)
 * El selector de período (7/30/90d) aplica a ambas APIs.
 */

type Metrics = {
  summary: {
    days?: number;
    cookielessReady?: boolean;
    totalOrders: number;
    last7: number;
    last30: number;
    totalRevenue: number;
    totalVendors: number;
    freeVendors: number;
    paidVendors: number;
    trialVendors: number;
    lapsedVendors: number;
    paidPct: number;
    whatsappPct: number;
    activeVendors30d: number;
    contactedVendors30d: number;
    contactedNoOrder30d: number;
    visits30d: number;
    visitors30d: number;
    orderRate: number;
    funnelRate: number;
    appOrdersWindow?: number;
    appCompletedWindow?: number;
  };
  perVendor: Array<{ store_name: string; vertical: string; neighborhood: string; orders_30d: number; orders_total: number; completed_total: number; completed_30d: number; app_completed_30d: number; revenue_total: number; quotes_total: number; wa_30d: number; opens_30d: number; visits_30d: number; visitors_30d: number; conv_rate: number }>;
  perVertical: Array<{ vertical: string; vendors: number; orders_total: number; completed_total: number; revenue_total: number }>;
  byPayment: Array<{ payment_method: string; n: number }>;
  byChannel: Array<{ channel: string; n: number }>;
  plans: Array<{ slug: string; name: string; price: number }>;
};

const VERTICAL_COLORS: Record<string, string> = {
  gastronomia: "#ff6b4a",
  comercio: "#10b981",
  servicio: "#0ea5e9",
  moda: "#8b5cf6",
  salud: "#ec4899",
  estetica: "#f472b6",
  taller: "#f97316",
  varios: "#f59e0b",
  mascotas: "#14b8a6",
};

type Cookieless = {
  arrivalsTotal: number;
  arrivalsByEntry: Array<{ entry: string; n: number }>;
  arrivalsByChannel: Array<{ channel: string; n: number }>;
  arrivalsByDevice: Array<{ device: string; n: number }>;
  dailyUniques: Array<{ day: string; arrivals: number; uniques: number }>;
  searches: {
    total: number;
    zero: number;
    zeroPct: number;
    topTerms: Array<{ value: string; n: number }>;
    topZeroTerms: Array<{ value: string; n: number }>;
    byVertical: Array<{ vertical: string; n: number }>;
  };
  wa: {
    total: number;
    shareTotal: number;
    portalTotal: number;
    byPlacement: Array<{ placement: string; n: number }>;
    byVendor: Array<{ store_name: string; n: number }>;
  };
  visitsByVendor: Array<{ store_name: string; vendor_id: string; visits: number }>;
  firstDay: string | null;
};

type Traffic = {
  ready: boolean;
  days?: number;
  daily: Array<{ day: string; views: number; visitors: number }>;
  topPaths: Array<{ path: string; views: number; uniques: number }>;
  topSearches: Array<{ value: string; n: number }>;
  waTotal: number;
  storeOpenTotal: number;
  waByVendor: Array<{ store_name: string; n: number }>;
  cookielessReady?: boolean;
  cookieless?: Cookieless;
  consentReady?: boolean;
  consentDaily?: Array<{ day: string; shown: number; all: number; necessary: number }>;
  consentTotals?: { shown: number; all: number; necessary: number; decided: number; rate: number; decidedOf: number };
};

function Seal({ kind }: { kind: "exact" | "cookieless" | "floor" }) {
  const label =
    kind === "exact" ? "● Exacto" : kind === "cookieless" ? "● Cookieless diario" : "● Muestra consentida (piso)";
  const cls =
    kind === "exact"
      ? "text-emerald-700 bg-emerald-50 border-emerald-200"
      : kind === "cookieless"
        ? "text-sky-700 bg-sky-50 border-sky-200"
        : "text-amber-700 bg-amber-50 border-amber-200";
  return (
    <span className={`inline-block rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${cls}`}>{label}</span>
  );
}

const ENTRY_LABELS: Record<string, string> = {
  home: "Home",
  buscar: "Buscador",
  tienda: "Micrositio",
  carta: "Carta QR",
  menu: "Menú",
};
const CHANNEL_LABELS: Record<string, string> = {
  direct: "Directa / sin fuente",
  qr: "QR impreso",
  google: "Google",
  whatsapp: "WhatsApp (link compartido)",
  instagram: "Instagram",
  facebook: "Facebook",
  internal: "Desde el portal",
  other: "Otro sitio",
};

export default function MetricasPage() {
  const [data, setData] = useState<Metrics | null>(null);
  const [traffic, setTraffic] = useState<Traffic | null>(null);
  const [error, setError] = useState("");
  const [days, setDays] = useState<7 | 30 | 90>(30);

  const load = useCallback(
    (d: number) => {
      setError("");
      fetch(`/api/admin/metrics?days=${d}`)
        .then(async (r) => {
          const j = await r.json().catch(() => null);
          if (!r.ok) throw new Error(j?.error || `Error ${r.status}`);
          if (!j || j.error) throw new Error(j?.error || "Respuesta inválida");
          setData({
            summary: j.summary,
            perVendor: Array.isArray(j.perVendor) ? j.perVendor : [],
            perVertical: Array.isArray(j.perVertical) ? j.perVertical : [],
            byPayment: Array.isArray(j.byPayment) ? j.byPayment : [],
            byChannel: Array.isArray(j.byChannel) ? j.byChannel : [],
            plans: Array.isArray(j.plans) ? j.plans : [],
          });
        })
        .catch(() => setError("No se pudieron cargar las métricas"));
      fetch(`/api/admin/traffic?days=${d}`)
        .then(async (r) => {
          const j = await r.json().catch(() => null);
          if (r.ok && j && !j.error) setTraffic(j);
        })
        .catch(() => {});
    },
    []
  );

  useEffect(() => {
    load(days);
  }, [load, days]);

  if (error)
    return (
      <div className="border border-red-200 bg-red-50 text-red-700 rounded-2xl px-4 py-3 text-sm flex items-center justify-between gap-3">
        <span>{error}</span>
        <button
          onClick={() => load(days)}
          className="shrink-0 rounded-full border border-red-300 bg-white px-4 py-1.5 text-xs font-semibold hover:bg-red-100 transition-colors"
        >
          Reintentar
        </button>
      </div>
    );
  if (!data) return <div className="bg-skeleton h-64 rounded-2xl" />;

  const s = data.summary;
  const ck = traffic?.cookieless;
  const ckReady = !!traffic?.cookielessReady && !!ck;
  const chartData = data.perVertical.map((v) => ({ name: v.vertical, pedidos: v.orders_total }));
  const contactedNoOrder = data.perVendor
    .filter((r) => r.wa_30d > 0 && r.orders_30d === 0)
    .sort((a, b) => b.wa_30d - a.wa_30d || b.opens_30d - a.opens_30d);

  const fmt = (n: number | string) => Number(n ?? 0).toLocaleString("es-AR");
  const money = (n: number | string) => `$${Math.round(Number(n ?? 0)).toLocaleString("es-AR")}`;
  const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

  const tiendaArrivals = ck?.arrivalsByEntry.find((e) => e.entry === "tienda")?.n ?? 0;
  const buscarArrivals = ck?.arrivalsByEntry.find((e) => e.entry === "buscar")?.n ?? 0;
  const funnel = ckReady
    ? [
        { label: "Búsquedas con término", n: ck!.searches.total },
        { label: "Llegadas a micrositios", n: tiendaArrivals },
        { label: "Contactos WhatsApp (intención)", n: ck!.wa.total },
        { label: "Pedidos app (ventana)", n: s.appOrdersWindow ?? 0 },
        { label: "Pedidos app completados", n: s.appCompletedWindow ?? 0 },
      ]
    : [];

  const card = (label: string, value: string, seal: "exact" | "cookieless" | "floor", hint?: string) => (
    <div key={label} className="bg-card border border-border rounded-2xl p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="text-xl font-bold tabular-nums">{value}</div>
        <Seal kind={seal} />
      </div>
      <p className="text-xs text-muted-foreground mt-1">{label}</p>
      {hint && <p className="text-[11px] text-muted-foreground mt-0.5">{hint}</p>}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">Métricas del portal</h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            Llegada, demanda y uso efectivo por capas. Solo comercios visibles (sin pruebas).
            Los agregados por día no identifican personas: un “único” es único dentro de su día.
          </p>
        </div>
        <div className="flex gap-1.5" role="group" aria-label="Período">
          {([7, 30, 90] as const).map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors ${
                days === d
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-card border-border hover:bg-accent"
              }`}
            >
              {d === 7 ? "7 días" : d === 30 ? "30 días" : "90 días"}
            </button>
          ))}
        </div>
      </div>

      {/* Resumen */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {card("Pedidos totales", fmt(s.totalOrders), "exact")}
        {card("Pedidos (ventana)", fmt(s.last30), "exact", `últimos ${days} días, todos los canales`)}
        {card("Ingresos (entregados)", money(s.totalRevenue), "exact")}
        {card("Comercios con pedidos (ventana)", fmt(s.activeVendors30d), "exact")}
        {ckReady && card("Llegadas al portal (ventana)", fmt(ck!.arrivalsTotal), "cookieless", "home + buscador + micrositios")}
        {ckReady && card("Contactos WhatsApp (ventana)", fmt(ck!.wa.total), "cookieless", "intención: tocó escribir, no venta cerrada")}
        {card("Comercios contactados (ventana)", fmt(s.contactedVendors30d), "cookieless", "da igual si compró en la app o por el chat")}
        {card("Contactados sin pedidos (ventana)", fmt(s.contactedNoOrder30d), "cookieless")}
        {card("Free → plan pago activo", `${s.paidPct}%`, "exact")}
        {card("Plan pago activo", `${s.paidVendors}`, "exact")}
        {card("En prueba (trial)", fmt(s.trialVendors ?? 0), "exact")}
        {card("Vencidos/cancelados con plan", fmt(s.lapsedVendors ?? 0), "exact")}
        {card(
          s.cookielessReady ? "Únicos del día sumados (comercios)" : "Únicos por comercio (histórico)",
          fmt(s.visitors30d),
          s.cookielessReady ? "cookieless" : "floor",
          s.cookielessReady ? "la misma persona en 2 días suma 2" : "fuente legacy store_visits"
        )}
        {card("Piden tras visitar (app)", `${s.orderRate}%`, "floor", "aprox: visitas de un día ≠ pedidos del período")}
        {card("Completan compra (app)", `${s.funnelRate}%`, "floor", "aprox sobre únicos del día sumados")}
        {card("Vía WhatsApp (% pedidos)", `${s.whatsappPct}%`, "exact", "medio de pago whatsapp en pedidos")}
      </div>

      {/* Funnel del portal */}
      <div className="bg-card border border-border rounded-2xl p-5">
        <div className="flex items-center gap-2 mb-1">
          <h2 className="font-display text-lg font-semibold">Funnel de llegada → contacto → pedido</h2>
          <Seal kind="cookieless" />
        </div>
        <p className="text-xs text-muted-foreground mb-4">
          Tasas por agregado del período (no se sigue a ninguna persona entre pantallas). Sirven para
          comparar etapas y comercios, no como cohorte individual.
        </p>
        {!ckReady ? (
          <p className="text-sm text-muted-foreground">
            Falta aplicar <code className="text-xs">migrate-portal-cookieless-stats.sql</code> para el funnel cookieless.
            Los pedidos de abajo (capa exacta) se siguen viendo en el resumen.
          </p>
        ) : (
          <div className="space-y-3">
            {funnel.map((f, i) => {
              const prev = i > 0 ? funnel[i - 1].n : 0;
              const rate = i > 0 ? pctOf(f.n, prev) : null;
              const w = funnel[0].n > 0 ? Math.max(4, Math.round((f.n / Math.max(1, Math.max(...funnel.map((x) => x.n)))) * 100)) : 4;
              return (
                <div key={f.label} className="flex items-center gap-3">
                  <div className="w-44 shrink-0 text-sm">{f.label}</div>
                  <div className="flex-1 h-6 rounded-lg bg-muted/60 overflow-hidden">
                    <div className="h-full bg-sky-500/70 rounded-lg" style={{ width: `${w}%` }} />
                  </div>
                  <div className="w-40 shrink-0 text-right tabular-nums text-sm">
                    <span className="font-semibold">{fmt(f.n)}</span>
                    {rate != null && <span className="text-xs text-muted-foreground"> · {rate}% de la etapa anterior</span>}
                  </div>
                </div>
              );
            })}
            <p className="text-xs text-muted-foreground pt-1">
              Contactos cada 100 visitas a micrositio:{" "}
              <strong>{pctOf(ck!.wa.total, tiendaArrivals).toFixed(1)}</strong> (intención WhatsApp, sin contar
              compartidos ni el flotante del portal). Búsquedas que terminan en micrositio (aprox.):
              {" "}<strong>{pctOf(tiendaArrivals, Math.max(buscarArrivals, ck!.searches.total))}%</strong>.
            </p>
          </div>
        )}
      </div>

      {/* Llegada y fuentes */}
      <div className="bg-card border border-border rounded-2xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <h2 className="font-display text-lg font-semibold">Llegada y fuentes</h2>
          <Seal kind="cookieless" />
          {ck?.firstDay && <span className="text-[11px] text-muted-foreground">datos desde {ck.firstDay}</span>}
        </div>
        {!ckReady ? (
          <p className="text-sm text-muted-foreground">
            Falta aplicar <code className="text-xs">migrate-portal-cookieless-stats.sql</code> en la base.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div>
              <p className="text-xs text-muted-foreground mb-1.5">Llegadas y únicos del día, por día</p>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={ck!.dailyUniques.map((d) => ({ ...d, label: d.day.slice(5) }))} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
                    <defs>
                      <linearGradient id="arr" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0ea5e9" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="#0ea5e9" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#8884" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" minTickGap={24} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Area type="monotone" dataKey="arrivals" stroke="#0ea5e9" fill="url(#arr)" name="Llegadas" />
                    <Area type="monotone" dataKey="uniques" stroke="#10b981" fill="none" name="Únicos del día" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1.5">Por dónde llegan</p>
              <table className="w-full text-sm">
                <tbody>
                  {ck!.arrivalsByChannel.map((r) => (
                    <tr key={r.channel} className="border-b border-border last:border-0">
                      <td className="py-1.5">{CHANNEL_LABELS[r.channel] || r.channel}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmt(r.n)}</td>
                      <td className="py-1.5 text-right tabular-nums text-xs text-muted-foreground">{pctOf(r.n, ck!.arrivalsTotal)}%</td>
                    </tr>
                  ))}
                  {ck!.arrivalsByChannel.length === 0 && <tr><td className="py-2 text-muted-foreground">Sin llegadas todavía</td></tr>}
                </tbody>
              </table>
              <p className="text-xs text-muted-foreground mt-3 mb-1.5">Dispositivo</p>
              <table className="w-full text-sm">
                <tbody>
                  {ck!.arrivalsByDevice.map((r) => (
                    <tr key={r.device} className="border-b border-border last:border-0">
                      <td className="py-1.5 capitalize">{r.device === "mobile" ? "Celular" : r.device === "desktop" ? "Computadora" : r.device === "tablet" ? "Tablet" : "Sin dato"}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmt(r.n)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1.5">Puerta de entrada</p>
              <table className="w-full text-sm">
                <tbody>
                  {ck!.arrivalsByEntry.map((r) => (
                    <tr key={r.entry} className="border-b border-border last:border-0">
                      <td className="py-1.5">{ENTRY_LABELS[r.entry] || r.entry}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmt(r.n)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] text-muted-foreground mt-3">
                QR impreso se reconoce por <code>?src=qr-*</code> en los carteles nuevos; los QR viejos
                cuentan como directa/sin fuente.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Demanda: qué se busca y qué no hay */}
      <div className="bg-card border border-border rounded-2xl p-5">
        <div className="flex items-center gap-2 mb-1">
          <h2 className="font-display text-lg font-semibold">Qué busca el barrio</h2>
          <Seal kind="cookieless" />
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Búsquedas reales del servidor (con su conteo de resultados). “Sin resultados” = oferta que falta
          captar o un nombre que el buscador no entiende.
        </p>
        {!ckReady ? (
          <p className="text-sm text-muted-foreground">Sin datos cookieless todavía.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <div>
              <p className="text-sm font-medium mb-1">
                {fmt(ck!.searches.total)} búsquedas · {ck!.searches.zeroPct}% sin resultados
              </p>
              <table className="w-full text-sm">
                <tbody>
                  {ck!.searches.topTerms.map((r) => (
                    <tr key={r.value} className="border-b border-border last:border-0">
                      <td className="py-1.5 truncate max-w-[12rem]">🔍 {r.value}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmt(r.n)}</td>
                    </tr>
                  ))}
                  {ck!.searches.topTerms.length === 0 && <tr><td className="py-2 text-muted-foreground">Sin búsquedas</td></tr>}
                </tbody>
              </table>
            </div>
            <div>
              <p className="text-sm font-medium text-red-600 mb-1">Sin resultados (a captar)</p>
              <table className="w-full text-sm">
                <tbody>
                  {ck!.searches.topZeroTerms.map((r) => (
                    <tr key={r.value} className="border-b border-border last:border-0">
                      <td className="py-1.5 truncate max-w-[12rem]">🔍 {r.value}</td>
                      <td className="py-1.5 text-right tabular-nums text-red-600 font-semibold">{fmt(r.n)}</td>
                    </tr>
                  ))}
                  {ck!.searches.topZeroTerms.length === 0 && <tr><td className="py-2 text-muted-foreground">Ninguna 🎉</td></tr>}
                </tbody>
              </table>
            </div>
            <div>
              <p className="text-sm font-medium mb-1">Por rubro (navegación + texto)</p>
              <table className="w-full text-sm">
                <tbody>
                  {ck!.searches.byVertical.map((r) => (
                    <tr key={r.vertical} className="border-b border-border last:border-0">
                      <td className="py-1.5 capitalize">🏷️ {r.vertical}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmt(r.n)}</td>
                    </tr>
                  ))}
                  {ck!.searches.byVertical.length === 0 && <tr><td className="py-2 text-muted-foreground">Sin datos</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Contactados sin pedidos */}
      <div className="bg-card border border-border rounded-2xl p-5">
        <div className="flex items-center gap-2 mb-1">
          <h2 className="font-display text-lg font-semibold">Contactados sin pedidos ({days}d)</h2>
          <Seal kind="cookieless" />
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Recibieron intenciones de WhatsApp en la ventana y no concretaron pedidos en la app.
          El cierre pudo haber pasado en el chat mismo (no lo vemos) — son los comercios para visitar.
        </p>
        {contactedNoOrder.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {s.contactedVendors30d > 0 ? "Todos los comercios contactados terminaron en pedido 🎉" : "Todavía no hay contactos registrados."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground text-xs uppercase">
                  <th className="py-2">Comercio</th>
                  <th className="py-2 text-right">Contactos</th>
                  <th className="py-2 text-right">Visitas tienda</th>
                  <th className="py-2 text-right">Pedidos totales</th>
                </tr>
              </thead>
              <tbody>
                {contactedNoOrder.slice(0, 12).map((v) => (
                  <tr key={v.store_name} className="border-t border-border">
                    <td className="py-2 font-medium">{v.store_name}</td>
                    <td className="py-2 text-right tabular-nums text-amber-600 font-semibold">{fmt(v.wa_30d)}</td>
                    <td className="py-2 text-right tabular-nums">{fmt(v.visits_30d)}</td>
                    <td className="py-2 text-right tabular-nums">{fmt(v.orders_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {contactedNoOrder.length > 12 && <p className="text-xs text-muted-foreground mt-2">y {contactedNoOrder.length - 12} comercios más.</p>}
          </div>
        )}
      </div>

      {/* Uso efectivo: verticales, pago, canal */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-card border border-border rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-3">
            <h2 className="font-display text-lg font-semibold">Pedidos por vertical</h2>
            <Seal kind="exact" />
          </div>
          {chartData.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay pedidos.</p>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="pedidos" radius={[6, 6, 0, 0]}>
                    {chartData.map((entry) => (
                      <Cell key={entry.name} fill={VERTICAL_COLORS[entry.name] || "#8884d8"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="bg-card border border-border rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <h2 className="font-display text-base font-semibold">Método de pago</h2>
              <Seal kind="exact" />
            </div>
            <table className="w-full text-sm">
              <tbody>
                {data.byPayment.map((r) => (
                  <tr key={r.payment_method || "sin dato"} className="border-b border-border last:border-0">
                    <td className="py-2 capitalize">{r.payment_method || "sin dato"}</td>
                    <td className="py-2 text-right font-medium tabular-nums">{fmt(r.n)}</td>
                  </tr>
                ))}
                {data.byPayment.length === 0 && <tr><td className="py-2 text-muted-foreground">Sin datos</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="bg-card border border-border rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <h2 className="font-display text-base font-semibold">Canal de pedido</h2>
              <Seal kind="exact" />
            </div>
            <table className="w-full text-sm">
              <tbody>
                {data.byChannel.map((r) => (
                  <tr key={r.channel} className="border-b border-border last:border-0">
                    <td className="py-2 capitalize">{r.channel}</td>
                    <td className="py-2 text-right font-medium tabular-nums">{fmt(r.n)}</td>
                  </tr>
                ))}
                {data.byChannel.length === 0 && <tr><td className="py-2 text-muted-foreground">Sin datos</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Capa consentida (piso) */}
      {traffic && (
        <div className="bg-card border border-border rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-1">
            <h2 className="font-display text-lg font-semibold">Detalle consentido (opt-in)</h2>
            <Seal kind="floor" />
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            Solo quien aceptó la analítica. Es un piso histórico útil para cotejar, no el total:
            WhatsApp ya se mide cookieless arriba (clicks consentidos: {fmt(traffic.waTotal)}).
          </p>
          {!traffic.ready ? (
            <p className="text-sm text-muted-foreground">
              Falta aplicar <code className="text-xs">migrate-portal-analytics.sql</code> en la base.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <p className="text-xs text-muted-foreground mb-1.5">Vistas consentidas por día (línea baja = únicos consentidos)</p>
                <div className="h-40">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={traffic.daily.map((d) => ({ ...d, label: d.day.slice(5) }))} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
                      <defs>
                        <linearGradient id="tv" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#6366f1" stopOpacity={0.35} />
                          <stop offset="100%" stopColor="#6366f1" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#8884" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" minTickGap={24} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Area type="monotone" dataKey="views" stroke="#6366f1" fill="url(#tv)" name="Vistas" />
                      <Area type="monotone" dataKey="visitors" stroke="#10b981" fill="none" name="Únicos" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1.5">Páginas más vistas (consentidos)</p>
                <table className="w-full text-sm">
                  <tbody>
                    {traffic.topPaths.map((r) => (
                      <tr key={r.path} className="border-b border-border last:border-0">
                        <td className="py-1.5 font-mono text-xs truncate max-w-[12rem]">{r.path}</td>
                        <td className="py-1.5 text-right tabular-nums">{fmt(r.views)}</td>
                        <td className="py-1.5 text-right text-muted-foreground tabular-nums text-xs">{fmt(r.uniques)} únicos</td>
                      </tr>
                    ))}
                    {traffic.topPaths.length === 0 && <tr><td className="py-2 text-muted-foreground">Sin datos</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Consentimiento (calidad de dato) */}
      {traffic && (
        <div className="bg-card border border-border rounded-2xl p-5">
          <div className="flex items-baseline justify-between gap-3 mb-3">
            <h2 className="font-display text-lg font-semibold">Consentimiento de cookies (calidad de dato)</h2>
            <span className="text-[11px] text-muted-foreground">
              {traffic.consentReady
                ? `Deciden ${Math.round((traffic.consentTotals?.decidedOf ?? 0) * 100)}% de los que ven el aviso`
                : "Sin migración"}
            </span>
          </div>
          {!traffic.consentReady ? (
            <p className="text-sm text-muted-foreground">
              Falta aplicar <code className="text-xs">migrate-portal-consent-stats.sql</code>.
            </p>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                Estos contadores no identifican a nadie. La llegada ya no depende de esta decisión
                (se mide cookieless arriba); esto explica por qué la capa consentida es solo un piso.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted-foreground">Vieron el aviso</p>
                  <p className="text-xl font-semibold tabular-nums">{fmt(traffic.consentTotals?.shown ?? 0)}</p>
                  <p className="text-[11px] text-muted-foreground">sesiones sin decidir</p>
                </div>
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted-foreground">Aceptaron todas</p>
                  <p className="text-xl font-semibold tabular-nums text-emerald-600">{fmt(traffic.consentTotals?.all ?? 0)}</p>
                  <p className="text-[11px] text-muted-foreground">alimentan la capa consentida</p>
                </div>
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted-foreground">Solo necesarias</p>
                  <p className="text-xl font-semibold tabular-nums">{fmt(traffic.consentTotals?.necessary ?? 0)}</p>
                  <p className="text-[11px] text-muted-foreground">solo visibles acá (agregado)</p>
                </div>
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted-foreground">Tasa de aceptación</p>
                  <p className="text-xl font-semibold tabular-nums">{Math.round((traffic.consentTotals?.rate ?? 0) * 100)}%</p>
                  <p className="text-[11px] text-muted-foreground">sobre quienes decidieron</p>
                </div>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1.5">Embudo por día</p>
                <div className="h-36">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={(traffic.consentDaily ?? []).map((d) => ({ ...d, label: d.day.slice(5) }))} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#8884" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" minTickGap={24} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="shown" fill="#94a3b8" name="Vieron el aviso" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="all" fill="#10b981" name="Aceptaron" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="necessary" fill="#f59e0b" name="Solo necesarias" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Por comercio */}
      <div className="bg-card border border-border rounded-2xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <h2 className="font-display text-lg font-semibold">Comercios en detalle</h2>
          <Seal kind="exact" />
          <span className="text-[11px] text-muted-foreground">
            visitas/WA cookieless si la migración está aplicada; “únicos” = suma de únicos del día
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground text-xs uppercase">
                <th className="py-2">Comercio</th>
                <th className="py-2">Vertical</th>
                <th className="py-2 text-right">Visitas</th>
                <th className="py-2 text-right">Únicos/día Σ</th>
                <th className="py-2 text-right">Contactos WA</th>
                <th className="py-2 text-right">Aperturas tienda</th>
                <th className="py-2 text-right">Pedidos (ventana)</th>
                <th className="py-2 text-right">Total</th>
                <th className="py-2 text-right">Entregados</th>
                <th className="py-2 text-right">WA/100 visitas</th>
                <th className="py-2 text-right">Ingresos</th>
                <th className="py-2 text-right">Consultas</th>
              </tr>
            </thead>
            <tbody>
              {data.perVendor.map((v) => (
                <tr key={v.store_name} className="border-t border-border">
                  <td className="py-2 font-medium">
                    {v.store_name}
                    {v.wa_30d > 0 && v.orders_30d === 0 && (
                      <span className="ml-1.5 rounded-full bg-amber-100 text-amber-700 text-[10px] font-bold px-1.5 py-0.5" title="Contactado por WhatsApp sin pedidos en la app (ventana)">
                        sin pedidos
                      </span>
                    )}
                  </td>
                  <td className="py-2 capitalize">{v.vertical}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(v.visits_30d)}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(v.visitors_30d)}</td>
                  <td className={`py-2 text-right tabular-nums ${v.wa_30d > 0 ? "font-semibold" : ""}`}>{fmt(v.wa_30d)}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(v.opens_30d)}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(v.orders_30d)}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(v.orders_total)}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(v.completed_total)}</td>
                  <td className="py-2 text-right tabular-nums">{v.visits_30d > 0 ? Math.round((v.wa_30d / v.visits_30d) * 1000) / 10 : 0}</td>
                  <td className="py-2 text-right tabular-nums">{money(v.revenue_total)}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(v.quotes_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
