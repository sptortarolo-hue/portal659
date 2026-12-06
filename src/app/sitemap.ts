import type { MetadataRoute } from "next";
import { queryMany, queryOne } from "@/lib/db";
import { catalogPublicFor } from "@/lib/plans";
import type { Plan, Vendor } from "@/types/database";

export const dynamic = "force-dynamic";

type PlanGateFields = Pick<
  Vendor,
  "vertical" | "plan_id" | "plan_status" | "plan_expires_at" | "trial_ends_at" | "visible"
>;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar").replace(/\/$/, "");

  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${base}/`, changeFrequency: "daily", priority: 1 },
    { url: `${base}/buscar`, changeFrequency: "daily", priority: 0.8 },
    { url: `${base}/comercios`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${base}/logisticas`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${base}/barrio`, changeFrequency: "weekly", priority: 0.7 },
    { url: `${base}/mapa`, changeFrequency: "weekly", priority: 0.6 },
    { url: `${base}/planes`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${base}/manuales`, changeFrequency: "monthly", priority: 0.4 },
    // Legales: indexables a propósito (información al consumidor y aviso de
    // privacidad tienen que ser encontrables sin entrar al footer).
    { url: `${base}/terminos`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/privacidad`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/cookies`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/arrepentimiento`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/baja-servicio`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/defensa-al-consumidor`, changeFrequency: "yearly", priority: 0.3 },
  ];

  // lastModified real: alta del comercio o su producto más reciente (los
  // vendors no tienen updated_at propio; el catálogo es lo que más cambia).
  const vendors = await queryMany<{ slug: string; last_mod: string }>(
    `SELECT v.slug,
            GREATEST(v.created_at, COALESCE((
              SELECT MAX(p.created_at) FROM products p WHERE p.vendor_id = v.id
            ), v.created_at)) AS last_mod
     FROM vendors v
     WHERE v.visibility = 'public'
     ORDER BY last_mod DESC`
  ).catch(() => [] as { slug: string; last_mod: string }[]);

  // Una sola carga de planes para el gate de catálogo público.
  const plans = await queryMany<Plan>(`SELECT * FROM plans`).catch(() => [] as Plan[]);

  const storeRoutes: MetadataRoute.Sitemap = (vendors || []).map((v) => ({
    url: `${base}/tienda/${v.slug}`,
    lastModified: v.last_mod,
    changeFrequency: "daily",
    priority: 0.9,
  }));

  // Cartas públicas (/carta/[slug] con carta_visibility='public').
  // Tolerante a migración sin aplicar (columna inexistente → sin cartas).
  let cartaRoutes: MetadataRoute.Sitemap = [];
  try {
    const cartas = await queryMany<PlanGateFields & { slug: string; last_mod: string }>(
      `SELECT v.slug, v.vertical, v.plan_id, v.plan_status, v.plan_expires_at, v.trial_ends_at, v.visible,
              GREATEST(v.created_at, COALESCE((
                SELECT MAX(p.created_at) FROM products p WHERE p.vendor_id = v.id
              ), v.created_at)) AS last_mod
       FROM vendors v
       WHERE v.visibility = 'public' AND v.carta_visibility = 'public'
       ORDER BY last_mod DESC`
    );
    // El plan gratuito/vencido no indexa su carta (solo la ficha /tienda).
    cartaRoutes = (cartas || [])
      .filter((v) => catalogPublicFor(v, plans || []))
      .map((v) => ({
        url: `${base}/carta/${v.slug}`,
        lastModified: v.last_mod,
        changeFrequency: "daily",
        priority: 0.7,
      }));
  } catch {
    cartaRoutes = [];
  }

  // Promoción del barrio: solo si hay listas activas (si no, /promocion
  // responde 404 y una URL 404 en el sitemap es ruido para Google).
  // Tolerante a migración sin aplicar (tabla inexistente → no se agrega).
  let promoRoutes: MetadataRoute.Sitemap = [];
  try {
    const promo = await queryOne<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM portal_promoted_products WHERE active = true`
    ).catch(() => null);
    if (promo && Number(promo.n) > 0) {
      promoRoutes = [{ url: `${base}/promocion`, changeFrequency: "daily", priority: 0.8 }];
    }
  } catch {
    promoRoutes = [];
  }

  return [...staticRoutes, ...storeRoutes, ...cartaRoutes, ...promoRoutes];
}
