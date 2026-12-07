import { notFound } from "next/navigation";
import { getZone } from "@/lib/zone";
import type { Metadata } from "next";
import { Flame, Sparkles, ThumbsUp } from "lucide-react";
import { Section } from "@/components/public/section";
import { HorizontalCarousel } from "@/components/ui/horizontal-carousel";
import { OfferCard } from "@/components/offers/offer-card";
import { loadPromocionLists } from "@/lib/promocion-server";
import {
  KIND_ANCHORS,
  KIND_LABELS,
  KIND_SHORT,
  PROMO_CAP,
  PROMO_KINDS,
  promocionContentHash,
  type PromoKind,
} from "@/lib/promocion";

export const dynamic = "force-dynamic";

// ---------------------------------------------------------------------------
// Metadata (og:image = tarjeta compuesta de la lista con más productos)
// ---------------------------------------------------------------------------

export async function generateMetadata(): Promise<Metadata> {
  const zone = await getZone();
  const { rows, lists } = await loadPromocionLists(zone.slug, zone.neighborhoods);
  // Sin ninguna fila (fijada o automática) la página da 404: no se indexa.
  const total = PROMO_KINDS.reduce((n, k) => n + lists[k].length, 0);
  if (rows.length === 0 && total === 0) return {};

  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar").replace(/\/$/, "");
  // La lista con más productos: la tarjeta og dibuja exactamente esa.
  const best =
    ([...PROMO_KINDS].sort((a, b) => lists[b].length - lists[a].length)[0] as PromoKind) ?? "destacado";
  const version = promocionContentHash(lists[best].map((c) => ({ id: c.key })));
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
  const { rows, lists } = await loadPromocionLists(zone.slug, zone.neighborhoods);
  const total = PROMO_KINDS.reduce((n, k) => n + lists[k].length, 0);
  // Sin nada para mostrar (ni fijado ni automático) la página no existe.
  if (rows.length === 0 && total === 0) notFound();

  const sections = (PROMO_KINDS as readonly PromoKind[]).map((kind) => ({
    kind,
    icon: KIND_ICONS[kind],
    title: KIND_LABELS[kind],
    description: `${KIND_SHORT[kind]} · ${lists[kind].length} de ${PROMO_CAP}`,
    id: KIND_ANCHORS[kind],
    items: lists[kind],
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
                    name={c.product.name}
                    description={c.product.description}
                    price={c.product.price}
                    promoPrice={c.product.promo_price}
                    category={c.product.category}
                    storeName={c.vendor.store_name}
                    storeSlug={c.vendor.slug}
                    offerId={c.product.id}
                    featured={c.product.featured_today}
                    imageUrl={c.imageOverride || c.product.image_url}
                    vertical={c.vendor.vertical}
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