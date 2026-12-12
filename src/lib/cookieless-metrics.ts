/**
 * Capa B de métricas: agregados cookieless diarios (sin cookie, sin IP/UA
 * guardados, sin identificador entre días). Ver migración
 * `supabase/self-host/migrate-portal-cookieless-stats.sql` y `docs/metricas.md`.
 *
 * - `logArrival()` se llama desde Server Components públicos (home, buscar,
 *   tienda, carta, menu): cuenta la llegada por entrada/canal/dispositivo y
 *   deduplica únicos del día con un hash diario (incluye el día en la entrada:
 *   no vincula entre días) que se purga vencida la ventana de reporte (95d).
 * - `logSearchDaily()` se llama desde `/buscar` con el conteo REAL de
 *   resultados ya calculado por la página: habilita "búsquedas sin resultados".
 * - `logWaDaily()` lo llama `/api/track-wa` (ping del cliente, sin identidad).
 *
 * Todo es best-effort: sin tablas (migración pendiente) o ante cualquier
 * error devuelve sin romper la página. Nunca setea cookies.
 * Server-only: usa `next/headers` y `pg` vía `db.ts`; no importar desde cliente.
 */
import { createHash } from "node:crypto";
import { query } from "./db";
import { AR_DAY_SQL } from "./analytics-day";

export const NO_VENDOR = "00000000-0000-0000-0000-000000000000";

export type ArrivalEntry = "home" | "buscar" | "tienda" | "carta" | "menu";
export type ArrivalChannel =
  | "direct" | "qr" | "google" | "whatsapp" | "instagram" | "facebook" | "internal" | "other";

const BOT_RE =
  /bot|crawler|spider|slurp|bingpreview|facebookexternalhit|twitterbot|telegrambot|whatsapp|linkedinbot|googlebot|headless|pingdom|uptimerobot|statuscake|python-requests|curl\/|wget\/|okhttp|go-http-client/i;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isBotUserAgent(ua: string | null | undefined): boolean {
  if (!ua || !ua.trim()) return true;
  return BOT_RE.test(ua);
}

export function deviceClassOf(ua: string | null | undefined): string {
  const s = (ua || "").toLowerCase();
  if (/\bipad\b|tablet/.test(s)) return "tablet";
  if (/mobile|iphone|android.*mobile|windows phone/.test(s)) return "mobile";
  if (!s) return "unknown";
  return "desktop";
}

/**
 * Canal de llegada, derivado en el server (nunca se guarda el referrer crudo:
 * puede traer query con tokens). Prioridad: `src` de QR > `utm_source`
 * allowlisteado > referrer categorizado > directo.
 */
export function channelOf(opts: {
  src?: string | null;
  utmSource?: string | null;
  referrer?: string | null;
}): ArrivalChannel {
  const src = (opts.src || "").toLowerCase().trim();
  if (src.startsWith("qr")) return "qr";
  if (src === "whatsapp" || src === "wa" || src === "wa-share" || src === "compartido") return "whatsapp";
  const utm = (opts.utmSource || "").toLowerCase().trim();
  if (["qr", "whatsapp", "wa", "instagram", "facebook", "google"].includes(utm)) {
    return utm === "wa" ? "whatsapp" : (utm as ArrivalChannel);
  }
  const ref = (opts.referrer || "").toLowerCase();
  if (!ref) return "direct";
  if (ref.includes("google.")) return "google";
  if (ref.includes("whatsapp") || ref.includes("wa.me")) return "whatsapp";
  if (ref.includes("instagram")) return "instagram";
  if (ref.includes("facebook")) return "facebook";
  if (ref.includes("portal659.com.ar")) return "internal";
  return "other";
}

/** IP real tras Cloudflare/nginx (solo para el hash del día; nunca se guarda). */
export function clientIpFromHeadersLike(get: (name: string) => string | null): string | null {
  const cf = get("cf-connecting-ip");
  if (cf && cf.trim()) return cf.trim();
  const xff = get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return get("x-real-ip");
}

/** Hash del día: deduplica únicos dentro del día y no sirve entre días. */
export function dayHashOf(ip: string | null, ua: string | null, dayIso: string): string | null {
  if (!ip || !ua) return null;
  const secret = process.env.METRICS_HASH_SALT || process.env.JWT_SECRET || "portal659-dev";
  return createHash("sha256").update(`${ip}|${ua}|${dayIso}|${secret}`).digest("hex").slice(0, 32);
}

/**
 * Normaliza un término de búsqueda para el agregado: minúsculas, sin tildes,
 * espacios colapsados, capado a 60. Devuelve "" si parece dato personal
 * (patrón email o ≥7 dígitos seguidos) — en ese caso no se registra el término.
 */
export function sanitizeSearchTerm(raw: string | null | undefined): string {
  if (!raw) return "";
  let t = raw
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  if (!t || t.length < 2) return "";
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(t)) return "";
  if (/\d{7,}/.test(t.replace(/[\s-]/g, ""))) return "";
  return t;
}

export function resultsBucketOf(count: number): string {
  if (count <= 0) return "0";
  if (count <= 5) return "1-5";
  if (count <= 20) return "6-20";
  return "21+";
}

async function purgeVisitorsBestEffort(): Promise<void> {
  // Borrado probabilístico (~1% de las llegadas): acota sin cron nuevo.
  if (Math.random() > 0.01) return;
  await query(
    `DELETE FROM portal_daily_visitors
      WHERE day < (${AR_DAY_SQL})::date - 95`
  ).catch(() => {});
}

async function getHeaders() {
  const { headers } = await import("next/headers");
  return headers();
}

/** ¿Responde el actor autenticado (dueño/admin) para saltear su autovisita? */
async function isSelfOrAdmin(vendorUserId?: string | null): Promise<boolean> {
  try {
    const h = await getHeaders();
    const cookie = h.get("cookie") || "";
    if (!cookie.includes("sb-access-token")) return false;
    const { getAuthUser } = await import("./auth");
    const user = await getAuthUser(new Request("http://localhost", { headers: { cookie } })).catch(() => null);
    if (!user) return false;
    if (user.is_admin) return true;
    return !!(vendorUserId && user.id === vendorUserId);
  } catch {
    return false;
  }
}

/**
 * Registra una llegada (Server Component). `vendorUserId` permite excluir
 * autovisitas del dueño. Prefetch RSC no cuenta.
 */
export async function logArrival(opts: {
  entry: ArrivalEntry;
  vendorId?: string | null;
  vendorUserId?: string | null;
  src?: string | null;
  utmSource?: string | null;
}): Promise<void> {
  try {
    const h = await getHeaders();
    if (h.get("next-router-prefetch") === "1" || h.get("x-middleware-prefetch") === "1") return;
    const ua = h.get("user-agent");
    if (isBotUserAgent(ua)) return;
    if (opts.vendorId && !UUID_RE.test(opts.vendorId)) return;
    if (await isSelfOrAdmin(opts.vendorUserId)) return;

    const channel = channelOf({ src: opts.src, utmSource: opts.utmSource, referrer: h.get("referrer") });
    const device = deviceClassOf(ua);
    const vendorId = opts.vendorId && UUID_RE.test(opts.vendorId) ? opts.vendorId : NO_VENDOR;

    await query(
      `INSERT INTO portal_arrivals_daily (day, entry_kind, vendor_id, channel, device_class, n)
       VALUES (${AR_DAY_SQL}, $1, $2, $3, $4, 1)
       ON CONFLICT (day, entry_kind, vendor_id, channel, device_class)
       DO UPDATE SET n = portal_arrivals_daily.n + 1, updated_at = now()`,
      [opts.entry, vendorId, channel, device]
    );

    const dayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
    const hash = dayHashOf(clientIpFromHeadersLike((n) => h.get(n)), ua, dayIso);
    if (hash) {
      await query(
        `INSERT INTO portal_daily_visitors (day, day_hash, vendor_id)
         VALUES (${AR_DAY_SQL}, $1, $2)
         ON CONFLICT (day, day_hash, vendor_id) DO NOTHING`,
        [hash, vendorId]
      );
      await purgeVisitorsBestEffort();
    }
  } catch {
    // Sin migración o sin DB: no contar y no romper la página.
  }
}

/** Registra una búsqueda ya resuelta por `/buscar` (con su conteo real). */
export async function logSearchDaily(opts: {
  term?: string | null;
  vertical?: string | null;
  resultsCount: number;
}): Promise<void> {
  try {
    const h = await getHeaders();
    if (h.get("next-router-prefetch") === "1" || h.get("x-middleware-prefetch") === "1") return;
    if (isBotUserAgent(h.get("user-agent"))) return;
    const term = sanitizeSearchTerm(opts.term ?? "");
    // Búsqueda por texto con término descartado por privacidad: no se registra
    // (tampoco como fila vacía, para no inflar la navegación por rubro).
    if ((opts.term ?? "").trim() && !term) return;
    const vertical = (opts.vertical || "").trim().slice(0, 32);
    await query(
      `INSERT INTO portal_searches_daily (day, term_norm, vertical, results_bucket, n)
       VALUES (${AR_DAY_SQL}, $1, $2, $3, 1)
       ON CONFLICT (day, term_norm, vertical, results_bucket)
       DO UPDATE SET n = portal_searches_daily.n + 1, updated_at = now()`,
      [term, vertical, resultsBucketOf(opts.resultsCount)]
    );
  } catch {
    // Tolerante a migración pendiente.
  }
}

export const WA_PLACEMENTS = [
  "tienda", "carta", "menu", "buscar", "home", "checkout", "share", "portal", "header", "sticky", "producto", "otro",
] as const;
export type WaPlacement = (typeof WA_PLACEMENTS)[number];

export function isWaPlacement(v: unknown): v is WaPlacement {
  return typeof v === "string" && (WA_PLACEMENTS as readonly string[]).includes(v);
}

/** Suma 1 intención WhatsApp (lo llama `/api/track-wa`, sin identidad). */
export async function logWaDaily(vendorId: string | null, placement: WaPlacement): Promise<void> {
  const vid = vendorId && UUID_RE.test(vendorId) ? vendorId : NO_VENDOR;
  await query(
    `INSERT INTO portal_wa_daily (day, vendor_id, placement, n)
     VALUES (${AR_DAY_SQL}, $1, $2, 1)
     ON CONFLICT (day, vendor_id, placement)
     DO UPDATE SET n = portal_wa_daily.n + 1, updated_at = now()`,
    [vid, placement]
  );
}
