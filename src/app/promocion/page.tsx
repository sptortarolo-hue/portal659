import { notFound } from "next/navigation";
import { queryMany } from "@/lib/db";
import { getZone } from "@/lib/zone";
import type { Metadata } from "next";
import { Flame, Sparkles, ThumbsUp } from "lucide-react";
import { Section } from "@/components/public/section";
import { HorizontalCarousel } from "@/components/ui/horizontal-carousel";
import { OfferCard } from "@/components/offers/offer-card";
import { catalogPublicFor } from "@/lib/plans";
import {
  KIND_ANCHORS,
  KIND_LABELS,
  KIND_SHORT,
  PROMO_CAP,
  PROMO_KINDS,
  PROMO_MOST_ORDERED_DAYS,
  promocionContentHash,
  type PromoKind,
} from "@/lib/promocion";
import type { Plan } from "@/types/database";

export const dynamic = "force-dynamic";

// ---------------------------------------------------------------------------
// Datos
// ---------------------------------------------------------------------------

type PromotedRow = {
  id: string;
  kind: string;
  position: number;
  updated_at: string;
  p_id: string;
  name: string;
  description: string | null;
  price: number;
  promo_price: number | null;
  image_url: string | null;
  category: string | null;
  unit: string | null;
  available: boolean;
  featured_today: boolean;
  store_slug: string | null;
  store_name: string;
  vertical: string | null;
  visibility: string | null;
  visible: boolean | null;
  plan_id: string | null;
  plan_status: string | null;
  plan_expires_at: string | null;
  trial_ends_at: string | null;
};

type AutoRow = {
  product_id: string;
  product_name: string;
  total_qty: number;
  store_name: string;
  store_slug: string | null;
  store_vertical: string | null;
};

/** Lo que ve cada tarjeta: mismos campos que usa OfferCard. */
type Card = {
  key: string;
  name: string;
  description: string | null;
  price: number;
  promoPrice: number | null;
  category: string | null;
  storeName: string;
  storeSlug: string;
  offerId: string;
  featured: boolean;
  imageUrl: string | null;
  vertical: string | null;
};

async function loadPlans(): Promise<Plan[]> {
  return queryMany<Plan>(`SELECT * FROM plans`).catch(() => [] as Plan[]);
}

/**
 * Listas de la zona: las curadas desde /admin/promocion. "Más vendidos"
 * arranca con las fijadas y se completa con el top vivo de ventas de la
 * semana (sin cron: se calcula en cada render).
 *
 * Gate de publicación igual que la home: producto disponible, comercio
 * público y catálogo público (el gratuito vidriera no publica catálogo).
 */
async function loadData(zoneSlug: string, zoneHoods: string[]) {
  let pinned: PromotedRow[] = [];
  try {
    pinned = await queryMany<PromotedRow>(
      `SELECT pp.id, pp.kind, pp.position, pp.updated_at,
              p.id AS p_id, p.name, p.description,
              (p.price)::float8 AS price, (p.promo_price)::float8 AS promo_price,
              p.image_url, p.category, p.unit, p.available, p.featured_today,
              v.slug AS store_slug, v.store_name, v.vertical, v.visibility, v.visible,
              v.plan_id, v.plan_status, v.plan_expires_at, v.trial_ends_at
         FROM portal_promoted_products pp
         JOIN products p ON p.id = pp.product_id
         JOIN vendors v ON v.id = pp.vendor_id
        WHERE pp.zone = $1 AND pp.active = true
        ORDER BY pp.kind, pp.position ASC, pp.created_at ASC`,
      [zoneSlug]
    );
  } catch {
    // Migración sin aplicar: la página queda vacía (notFound más abajo).
    pinned = [];
  }
  const plans = await loadPlans();

  const publishable = (r: PromotedRow) =>
    r.available &&
    !!r.store_slug &&
    (r.visibility === "public" || (r.visibility == null && r.visible !== false)) &&
    catalogPublicFor(
      {
        vertical: r.vertical as any,
        plan_id: r.plan_id,
        plan_status: r.plan_status as any,
        plan_expires_at: r.plan_expires_at,
        trial_ends_at: r.trial_ends_at,
        visible: true,
      },
      plans || []
    );

  const byKind: Record<PromoKind, PromotedRow[]> = { destacado: [], mas_vendido: [], recomendado: [] };
  for (const r of pinned || []) {
    if ((PROMO_KINDS as readonly string[]).includes(r.kind) && publishable(r)) {
      byKind[r.kind as PromoKind].push(r);
    }
  }

  const toCard = (r: PromotedRow): Card => ({
    // key = producto (las filas del relleno automático no tienen id de promo).
    key: r.p_id,
    name: r.name,
    description: r.description,
    price: Number(r.price) || 0,
    promoPrice: r.promo_price != null ? Number(r.promo_price) : null,
    category: r.category,
    storeName: r.store_name,
    storeSlug: r.store_slug as string,
    offerId: r.p_id,
    featured: r.featured_today,
    imageUrl: r.image_url,
    vertical: r.vertical,
  });

  // --- Más vendidos: fijados + relleno con el top vivo de la semana ---
  const masVendido: Card[] = byKind.mas_vendido.map(toCard);
  const takenIds = new Set(Object.values(byKind).flat().map((r) => r.p_id));
  const remaining = Math.max(0, PROMO_CAP - masVendido.length);
  if (remaining > 0) {
    try {
      const auto = await queryMany<AutoRow>(`SELECT * FROM get_most_ordered_products($1, $2, $3)`, [
        PROMO_MOST_ORDERED_DAYS,
        remaining * 2,
        zoneHoods,
      ]);
      const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
      const ids = [...new Set((auto || []).map((a) => String(a.product_id || "")))]
        .filter((id) => UUID_RE.test(id) && !takenIds.has(id))
        .slice(0, remaining * 2);
      if (ids.length > 0) {
        const prods = await queryMany<PromotedRow>(
          `SELECT p.id AS p_id, p.name, p.description,
                  (p.price)::float8 AS price, (p.promo_price)::float8 AS promo_price,
                  p.image_url, p.category, p.unit, p.available, p.featured_today,
                  v.slug AS store_slug, v.store_name, v.vertical, v.visibility, v.visible,
                  v.plan_id, v.plan_status, v.plan_expires_at, v.trial_ends_at
             FROM products p JOIN vendors v ON v.id = p.vendor_id
            WHERE p.id = ANY($1)`,
          [ids]
        );
        const byId = new Map((prods || []).map((p) => [p.p_id, p]));
        // Orden real de ventas (el RPC ya viene ordenado por cantidad).
        for (const id of ids) {
          if (masVendido.length >= PROMO_CAP) break;
          const p = byId.get(id);
          if (p && publishable(p)) masVendido.push(toCard(p));
        }
      }
    } catch {
      /* RPC caída: quedan solo las fijadas */
    }
  }

  return {
    pinned,
    cards: {
      destacado: byKind.destacado.map(toCard),
      mas_vendido: masVendido,
      recomendado: byKind.recomendado.map(toCard),
    } as Record<PromoKind, Card[]>,
  };
}

// ---------------------------------------------------------------------------
// Metadata (og:image = tarjeta compuesta de la lista con más productos)
// ---------------------------------------------------------------------------

export async function generateMetadata(): Promise<Metadata> {
  const zone = await getZone();
  const { pinned } = await loadData(zone.slug, zone.neighborhoods);
  if (pinned.length === 0) return {};

  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar").replace(/\/$/, "");
  // La lista con más productos FIJADOS: es exactamente el criterio que usa
  // /api/share/promocion para elegir qué dibuja (no cuenta el relleno
  // automático de "Más vendidos", que esa ruta no ve).
  const pinnedCount = (kind: PromoKind) => pinned.filter((r) => r.kind === kind).length;
  const best =
    ([...PROMO_KINDS].sort((a, b) => pinnedCount(b) - pinnedCount(a))[0] as PromoKind) ?? "destacado";
  const version = promocionContentHash(pinned);
  const ogImage = `${siteUrl}/og/promocion.jpg?tipo=${best}&zona=${encodeURIComponent(zone.slug)}&v=${version}`;

  const title = `Promociones del barrio en ${zone.name} — destacados, más vendidos y recomendados | Portal 659`;
  const description = `Los productos que eligen y más piden los vecinos en ${zone.name}. Pedí directo al comercio por WhatsApp o delivery — 0% comisión.`;

  return {
    title,
    description,
    alternates: { canonical: "/promocion" },
    openGraph: {
      title,
      description,
      url: `${siteUrl}/promocion`,
      images: [{ url: ogImage, width: 1200, height: 630 }],
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage],
    },
  };
}

// ---------------------------------------------------------------------------
// Página
// ---------------------------------------------------------------------------

const KIND_ICONS = {
  destacado: Sparkles,
  mas_vendido: Flame,
  recomendado: ThumbsUp,
} as const;

export default async function PromocionPage() {
  const zone = await getZone();
  const { cards, pinned } = await loadData(zone.slug, zone.neighborhoods);
  if (pinned.length === 0) notFound();

  const sections = (PROMO_KINDS as readonly PromoKind[]).map((kind) => ({
    kind,
    icon: KIND_ICONS[kind],
    title: KIND_LABELS[kind],
    description: KIND_SHORT[kind],
    id: KIND_ANCHORS[kind],
    items: cards[kind] || [],
  }));

  return (
    <main className="pv2 min-h-screen">
      <section className="pv2-hero relative overflow-hidden">
        <div className="container mx-auto px-4 pt-10 pb-6 sm:pt-14 sm:pb-8 relative">
          <p className="pv2-eyebrow mb-3 inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            {zone.name} · elegidos por Portal 659
          </p>
          <h1 className="pv2-title text-3xl sm:text-4xl lg:text-5xl max-w-2xl">
            Promociones del barrio
          </h1>
          <p className="pv2-subtitle mt-3 max-w-xl">
            Lo que el equipo de Portal 659 destaca, lo que más piden los vecinos y lo que recomendamos de
            cada comercio. Pedí directo — 0% comisión.
          </p>
        </div>
      </section>

      {sections.map((s) =>
        s.items.length === 0 ? null : (
          <Section key={s.kind} id={s.id} icon={s.icon} eyebrow="Promoción" title={s.title} description={s.description} count={s.items.length} band>
            <HorizontalCarousel>
              {s.items.map((c, i) => (
                <div
                  key={c.key}
                  className="flex min-w-[220px] max-w-[270px] snap-start animate-fade-in-up"
                  style={{ animationDelay: `${(i % 6) * 0.06}s` }}
                >
                  <OfferCard
                    name={c.name}
                    description={c.description}
                    price={c.price}
                    promoPrice={c.promoPrice}
                    category={c.category}
                    storeName={c.storeName}
                    storeSlug={c.storeSlug}
                    offerId={c.offerId}
                    featured={c.featured}
                    imageUrl={c.imageUrl}
                    vertical={c.vertical}
                  />
                </div>
              ))}
            </HorizontalCarousel>
          </Section>
        )
      )}

      <div className="container mx-auto px-4 pb-14">
        <p className="pv2-meta text-center">
          Si tenés un comercio en {zone.name},{" "}
          <a href="/registro" className="pv2-link">
            sumalo gratis
          </a>
          .
        </p>
      </div>
    </main>
  );
}