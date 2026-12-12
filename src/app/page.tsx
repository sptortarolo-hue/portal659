import Link from "next/link";
import { queryMany } from "@/lib/db";
import { VERTICALS } from "@/lib/config";
import { getZone } from "@/lib/zone";
import { vendorSellsOnline, resolveVendorPlan, catalogPublicFor } from "@/lib/plans";
import { HorizontalCarousel } from "@/components/ui/horizontal-carousel";
import { VendorCard } from "@/components/store/vendor-card";
import { MostOrderedSection } from "@/components/home/most-ordered-section";
import { OpenNowSection } from "@/components/home/open-now-section";
import { BackButtonGuard } from "@/components/home/back-button-guard";
import { SectionHeading } from "@/components/home/section-heading";
import { VerticalIcon, verticalIconComponent } from "@/components/home/vertical-icon";
import { SplitOffersSection, type FeaturedOfferItem } from "@/components/home/split-offers";
import { fetchRankStats, pickDiverseByGroup, rankVendors } from "@/lib/ranking";
import { ArrowRight, CalendarDays, ChevronDown, Compass, Flame, LayoutGrid, MapPin, Newspaper, PackageSearch, Sparkles, TrendingUp } from "lucide-react";
import { itemListJsonLd, organizationJsonLd, websiteJsonLd } from "@/lib/json-ld";
import { loadPromocionLists } from "@/lib/promocion-server";
import { KIND_SHORT, isPromoKind, promocionContentHash, type PromoKind } from "@/lib/promocion";
import { Section } from "@/components/public/section";
import { OfferCard } from "@/components/offers/offer-card";
import type { Metadata } from "next";
import type { Vendor, Plan, Product } from "@/types/database";
import { logArrival } from "@/lib/cookieless-metrics";

// Datos del comercio que trae el JOIN de ofertas/servicios destacados. Incluye
// los campos de plan (y `visible`, de forma tolerante) para poder aplicar el
// gate de catálogo público en JS sin otra query.
type FeaturedVendor = Pick<
  Vendor,
  "vertical" | "plan_id" | "plan_status" | "plan_expires_at" | "trial_ends_at" | "visible"
> & { id: string; slug: string; store_name: string };

type OfferWithVendor = Product & { vendors: FeaturedVendor | null };

type FeaturedService = {
  id: string;
  name: string;
  description: string | null;
  duration_min: number | null;
  price: number | null;
  price_from: number | null;
  price_to: number | null;
  image_url: string | null;
  vendors: FeaturedVendor | null;
};

export const dynamic = "force-dynamic";

/**
 * SEO de la home. El tráfico normal usa el título/description de siempre
 * (canonical "/").
 *
 * La variante `?p=<lista>` es el link que comparte el admin por WhatsApp
 * desde /admin/promocion: abre la TARJETA OG de esa lista (/og/promocion.jpg)
 * pero aterriza en la home con scroll a la sección, porque los tres listados
 * ya viven acá — /promocion se jubiló. El canonical sigue siendo SIEMPRE
 * "/" (Google no ve contenido duplicado) y las variantes no entran al
 * sitemap ni se linkean desde adentro.
 */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ p?: string }>;
}): Promise<Metadata> {
  const zone = await getZone();
  const sp = await searchParams;
  const promo = isPromoKind(sp?.p) ? (sp.p as PromoKind) : null;

  // Zona activa única (Sicardi y Garibaldi): el título menciona el barrio
  // explícito porque es la búsqueda objetivo ("comercios/kioscos en Sicardi").
  if (!promo) {
    return {
      title: "Portal 659 — Comercios, kioscos y delivery en Sicardi y Garibaldi",
      description:
        "Comercios de Sicardi y Garibaldi (La Plata) en una sola pantalla: kioscos, almacenes, gastronomía, moda y servicios. Pedí online o por WhatsApp directo, 0% comisión. Ofertas de hoy e info del barrio.",
      alternates: { canonical: "/" },
    };
  }

  // La tarjeta se versiona por huella de la lista: WhatsApp cachea la
  // preview POR URL, así que si cambia el contenido cambia el `?v=` y el
  // que recibe ve la nueva. El costo lo paga solo la variante.
  const { lists } = await loadPromocionLists(zone.slug, zone.neighborhoods).catch(() => ({
    zone: zone.slug,
    rows: [],
    lists: null,
  }));
  const items = lists?.[promo] ?? [];
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar").replace(/\/$/, "");
  const version = promocionContentHash(items.map((c) => ({ id: c.key })));
  const title = `${KIND_SHORT[promo]} en ${zone.name} | Portal 659`;
  const description = items.length
    ? `${items.length} productos elegidos en ${zone.name}: lo que más piden los vecinos y lo que recomendamos de cada comercio. Pedí directo por WhatsApp — 0% comisión.`
    : `Los productos que eligen y más piden los vecinos en ${zone.name}. Pedí directo al comercio por WhatsApp o delivery — 0% comisión.`;
  const ogImage = `${siteUrl}/og/promocion.jpg?tipo=${promo}&zona=${encodeURIComponent(zone.slug)}&v=${version}`;

  return {
    title,
    description,
    alternates: { canonical: "/" },
    openGraph: {
      title,
      description,
      url: `${siteUrl}/?p=${promo}`,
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

export default async function HomePage() {
  await logArrival({ entry: "home" });
  const zone = await getZone();
  const vendors = await queryMany<Vendor>(
    `SELECT * FROM vendors WHERE visibility = 'public' AND neighborhood = ANY($1) ORDER BY created_at DESC`,
    [zone.neighborhoods]
  );

  const offers = await queryMany<OfferWithVendor>(
    `SELECT p.*, json_build_object(
        'id', v.id, 'slug', v.slug, 'store_name', v.store_name, 'vertical', v.vertical,
        'plan_id', v.plan_id, 'plan_status', v.plan_status,
        'plan_expires_at', v.plan_expires_at, 'trial_ends_at', v.trial_ends_at,
        'visible', (to_jsonb(v)->>'visible')::boolean
     ) AS vendors
     FROM products p
     JOIN vendors v ON v.id = p.vendor_id
     WHERE p.neighborhood = ANY($1) AND p.available = true AND v.visibility = 'public'
        AND (COALESCE(to_jsonb(v)->>'carta_visibility', 'public') = 'public' OR p.featured_today = true)
     ORDER BY p.featured_today DESC, p.created_at DESC`,
    [zone.neighborhoods]
  );

  // Best-effort: sin planes (query fallida) catalogPublicFor cae al gratuito.
  let plans: Plan[] = [];
  try {
    plans = await queryMany<Plan>(`SELECT * FROM plans ORDER BY sort ASC`);
  } catch {
    plans = [];
  }

  // Servicios "oferta del día" (estética): igual que los productos, uno por
  // comercio (el server enforcea la exclusividad al marcar). Tolerante a la
  // migración sin aplicar (si falla, la sección sigue siendo sólo productos).
  let featuredServicesRaw: FeaturedService[] = [];
  try {
    featuredServicesRaw = await queryMany<FeaturedService>(
      `SELECT s.id, s.name, s.description, s.duration_min,
              s.price::numeric AS price, s.price_from::numeric AS price_from, s.price_to::numeric AS price_to,
              s.image_url,
              json_build_object(
                'id', v.id, 'slug', v.slug, 'store_name', v.store_name, 'vertical', v.vertical,
                'plan_id', v.plan_id, 'plan_status', v.plan_status,
                'plan_expires_at', v.plan_expires_at, 'trial_ends_at', v.trial_ends_at,
                'visible', (to_jsonb(v)->>'visible')::boolean
              ) AS vendors
         FROM services s
         JOIN vendors v ON v.id = s.vendor_id
        WHERE s.featured_today = true AND s.active = true
          AND v.visibility = 'public'
          AND COALESCE(to_jsonb(v)->>'carta_visibility', 'public') = 'public'
          AND v.neighborhood = ANY($1)
        ORDER BY s.id DESC`,
      [zone.neighborhoods]
    );
  } catch {
    featuredServicesRaw = [];
  }

  // Gate de catálogo público: el plan gratuito (y el vencido) es solo ficha,
  // así que sus ofertas/servicios nunca entra en "La oferta de hoy". Los
  // listados de comercios no se tocan (son datos del comercio).
  const catalogAllows = (v: FeaturedVendor | null | undefined): boolean =>
    !!v && catalogPublicFor(v, plans || []);

  // Todas las ofertas que los comercios marcaron como destacadas: sin slice
  // ni dedupe por comercio. Cada tarjeta usa su propia foto.
  const featuredProducts = (offers || []).filter(
    (o) => o.featured_today && o.vendors?.vertical !== "servicio" && catalogAllows(o.vendors)
  );
  const featuredServices = (featuredServicesRaw || []).filter((s) => catalogAllows(s.vendors));

  const offerSectionItems: FeaturedOfferItem[] = [
    ...featuredProducts.map((o) => ({
      kind: "product" as const,
      id: o.id,
      name: o.name,
      description: o.description,
      price: Number(o.price),
      promoPrice: o.promo_price != null ? Number(o.promo_price) : null,
      category: o.category,
      storeName: o.vendors?.store_name || "",
      storeSlug: o.vendors?.slug || "",
      imageUrl: o.image_url,
      vertical: o.vendors?.vertical || null,
    })),
    ...featuredServices.map((s) => ({
      kind: "service" as const,
      id: s.id,
      name: s.name,
      description: s.description,
      durationMin: s.duration_min != null ? Number(s.duration_min) : null,
      price: s.price != null ? Number(s.price) : null,
      priceFrom: s.price_from != null ? Number(s.price_from) : null,
      priceTo: s.price_to != null ? Number(s.price_to) : null,
      storeName: s.vendors?.store_name || "",
      storeSlug: s.vendors?.slug || "",
      imageUrl: s.image_url,
      vertical: s.vendors?.vertical || null,
    })),
  ];
  const destacados = (vendors || []).filter((v) => {
    if (v.featured) return true;
    // Prioridad del plan Oficios: servicios con plan vigente también destacan.
    if (v.vertical !== "servicio") return false;
    try {
      const eff = resolveVendorPlan(v, plans || []);
      return eff.slug === "oficios" && (eff.trialActive || eff.active);
    } catch {
      return false;
    }
  });

  const verticalSlug = (v: Vendor): string => {
    const valid: string[] = VERTICALS.map((v) => v.slug);
    return valid.includes(v.vertical as string) ? v.vertical : "gastronomia";
  };

  const vendorsByVertical: Record<string, Vendor[]> = {};
  for (const vert of VERTICALS) vendorsByVertical[vert.slug] = [];
  for (const v of vendors || []) {
    const s = verticalSlug(v);
    if (vendorsByVertical[s]) vendorsByVertical[s].push(v);
  }

  // Ranking por sección: Destacado > Abierto > Oferta hoy > Boost nuevo >
  // Rating > Pedidos > novedad (src/lib/ranking.ts). Best-effort: si falla,
  // queda el orden de la query.
  const rankStats = await fetchRankStats((vendors || []).map((v) => v.id));
  for (const vert of VERTICALS) {
    vendorsByVertical[vert.slug] = rankVendors(vendorsByVertical[vert.slug] || [], rankStats);
  }

  // Productos recomendados: productos reales del listado ya cargado, de TODOS
  // los comercios que publican catálogo (no solo los que más venden), sin
  // repetir los que ya aparecen en "Ofertas del día" y sin servicios.
  // Ranking por pedidos de los últimos 30 días (rankStats), pero diversificado
  // por comercio: 1 producto por comercio antes de repetir (nunca un solo
  // vendedor llena la sección); los comercios con 0 ventas entran al final.
  const featuredIds = new Set(featuredProducts.map((o) => o.id));
  const recomendadosScored = (offers || [])
    .filter(
      (o) =>
        !featuredIds.has(o.id) &&
        o.vendors?.vertical !== "servicio" &&
        catalogAllows(o.vendors)
    )
    .map((o) => ({ o, score: rankStats[o.vendors?.id || ""]?.orders30d ?? 0 }))
    .sort((a, b) => b.score - a.score);
  const recomendados = pickDiverseByGroup(recomendadosScored, {
    limit: 12,
    maxPerGroup: 1,
    keyFn: (x) => x.o.vendors?.id ?? "",
  }).map((x) => x.o);

  const onlineByVendor: Record<string, boolean> = {};
  for (const v of vendors || []) onlineByVendor[v.id] = vendorSellsOnline(v, plans || []);

  const serviceProfessionals = ["servicio", "estetica", "salud", "taller"].flatMap(
    (slug) => vendorsByVertical[slug] || []
  );

  // Verticales de venta (catálogo con carrito): los de servicio se muestran
  // todos juntos en "Servicios y profesionales" para no repetir tarjetas.
  const SERVICE_VERTICAL_SLUGS = new Set(["servicio", "estetica", "salud", "taller"]);
  const SALE_VERTICALS = VERTICALS.filter((v) => !SERVICE_VERTICAL_SLUGS.has(v.slug));

  const renderVendorCard = (v: Vendor, i: number) => (
    <div key={v.id} className="flex snap-start animate-fade-in-up" style={{ animationDelay: `${(i % 6) * 0.06}s` }}>
      <VendorCard
        id={v.id}
        slug={v.slug}
        store_name={v.store_name}
        image_url={v.image_url}
        logo_url={v.logo_url}
        description={v.description}
        vertical={v.vertical}
        hours={v.hours}
        open_override={v.open_override ?? null}
        acceptsCart={onlineByVendor[v.id] ?? null}
        address={v.address ?? null}
        neighborhood={v.neighborhood ?? null}
      />
    </div>
  );

  // Novedades del barrio: mismos info_items de /barrio, filtrados por zona.
  // Best-effort: si la tabla no está, la sección simplemente no se muestra.
  type InfoItem = {
    id: string;
    category: string;
    title: string;
    body: string | null;
    tags: string[] | null;
    sort: number;
    updated_at: string;
  };
  let barrioNews: InfoItem[] = [];
  try {
    barrioNews = await queryMany<InfoItem>(
      `SELECT id, category, title, body, tags, sort, updated_at
       FROM info_items
       WHERE active = true AND zone = ANY($1)
       ORDER BY sort ASC, created_at ASC
       LIMIT 4`,
      [[zone.slug, ...zone.neighborhoods.filter((n) => n !== zone.slug)]]
    );
  } catch {
    barrioNews = [];
  }

  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar").replace(/\/$/, "");
  const jsonLd = [
    websiteJsonLd(siteUrl),
    organizationJsonLd(siteUrl),
    itemListJsonLd(
      (vendors || []).slice(0, 30).map((v) => ({ name: v.store_name, url: `${siteUrl}/tienda/${v.slug}` }))
    ),
  ];

  return (
    <main className="pv2">
      <BackButtonGuard />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      {/* Hero corto: buscador + zona (solo cambia el diseño) */}
      <section className="pv2-hero relative overflow-hidden">
        <div className="container mx-auto px-4 pt-10 pb-6 sm:pt-14 sm:pb-8 relative">
          <p className="pv2-eyebrow mb-3 inline-flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            {zone.name} · 0% comisión
          </p>
          <h1 className="pv2-title text-3xl sm:text-4xl lg:text-5xl max-w-2xl">
            ¿Qué estás buscando hoy?
          </h1>
          <p className="pv2-subtitle mt-3 max-w-xl">
            Pediles directo a los comercios de tu barrio, sin vueltas.
          </p>

          {/* Buscador grande */}
          <form action="/buscar" method="GET" className="mt-7 max-w-2xl">
            <div className="pv2-search">
              <input
                type="search"
                name="q"
                placeholder="Buscá: pizza, farmacia, ropa, electricista..."
              />
              <button
                type="submit"
                className="pv2-btn pv2-btn-primary h-11 px-5 sm:px-7 text-sm flex-shrink-0"
              >
                Buscar
              </button>
            </div>
          </form>

          {/* Chips de acceso rápido */}
          <div className="mt-5 flex flex-wrap gap-2">
            <a href="#ofertas" className="pv2-pill inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold">
              <Flame className="h-3.5 w-3.5 pv2-icon-accent" strokeWidth={2} aria-hidden="true" />
              Oferta de hoy
            </a>
            <a href="#populares" className="pv2-pill inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold">
              <TrendingUp className="h-3.5 w-3.5 pv2-icon-accent" strokeWidth={2} aria-hidden="true" />
              Lo más pedido
            </a>
            <a href="#categorias" className="pv2-pill inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold">
              <LayoutGrid className="h-3.5 w-3.5 pv2-icon-accent" strokeWidth={2} aria-hidden="true" />
              Categorías
            </a>
            <Link href="/buscar" className="pv2-pill inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold">
              <Compass className="h-3.5 w-3.5 pv2-icon-accent" strokeWidth={2} aria-hidden="true" />
              Ver todo
            </Link>
          </div>

          {/* Pista de scroll: el contenido continúa justo debajo */}
          <a href="#categorias" className="pv2-scroll-cue mt-5 inline-flex items-center gap-3" aria-label="Explorar el contenido del inicio">
            <span className="pv2-scroll-cue-icon">
              <ChevronDown className="pv2-scroll-chevron h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
            </span>
            <span className="hidden sm:inline">Explorá todo lo que hay abajo</span>
            <span className="sm:hidden">Deslizá para descubrir</span>
          </a>
        </div>
      </section>

      {/* Categorías: carrusel de píldoras con íconos vectoriales */}
      <section className="container mx-auto scroll-mt-[112px] px-4 pt-6 pb-10 sm:scroll-mt-24 sm:pt-8 sm:pb-12" id="categorias">
        <div className="pv2-connector mb-5" aria-hidden="true" />
        <HorizontalCarousel>
          {VERTICALS.map((vert, i) => (
            <Link
              key={vert.slug}
              href={`/buscar?vertical=${vert.slug}`}
              className="pv2-card flex min-w-[180px] max-w-[210px] snap-start flex-col gap-3 p-4 animate-fade-in-up"
              style={{ animationDelay: `${i * 0.05}s` }}
            >
              <span className="pv2-section-icon h-11 w-11">
                <VerticalIcon slug={vert.slug} className="h-5 w-5" />
              </span>
              <span className="pv2-title text-sm leading-tight">{vert.name}</span>
              <span className="pv2-subtitle text-[11px]">
                {(vendorsByVertical[vert.slug] || []).length} comercios
              </span>
            </Link>
          ))}
        </HorizontalCarousel>
      </section>

      {/* Ofertas del día: una tarjeta por producto/servicio destacado */}
      <SplitOffersSection items={offerSectionItems} zoneName={zone.name} />

      {/* Abiertos ahora (cliente — zona horaria del usuario) */}
      <OpenNowSection vendors={rankVendors(vendors || [], rankStats)} onlineByVendor={onlineByVendor} />

      {/* Destacados del barrio */}
      {destacados.length > 0 && (
        <Section
          id="destacados"
          icon={Sparkles}
          title="Destacados del barrio"
          description={`Comercios que la comunidad elige en ${zone.name}`}
          count={destacados.length}
          band
        >
          <HorizontalCarousel>{destacados.map(renderVendorCard)}</HorizontalCarousel>
        </Section>
      )}

      {/* Productos recomendados: de todos los comercios, 1 por comercio */}
      {recomendados.length > 0 && (
        <Section
          id="recomendados"
          icon={PackageSearch}
          eyebrow="Para vos"
          title="Productos recomendados"
          description={`Elegidos de distintos comercios en ${zone.name}`}
          rightSlot={
            <Link href="/buscar" className="pv2-link-cta">
              Ver todo
              <ArrowRight className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            </Link>
          }
        >
          <HorizontalCarousel>
            {recomendados.map((o, i) => (
              <div
                key={o.id}
                className="flex min-w-[220px] max-w-[270px] snap-start animate-fade-in-up"
                style={{ animationDelay: `${(i % 6) * 0.06}s` }}
              >
                <OfferCard
                  name={o.name}
                  description={o.description}
                  price={Number(o.price)}
                  promoPrice={o.promo_price != null ? Number(o.promo_price) : null}
                  category={o.category}
                  storeName={o.vendors?.store_name || ""}
                  storeSlug={o.vendors?.slug || ""}
                  offerId={o.id}
                  featured={o.featured_today}
                  imageUrl={o.image_url}
                  vertical={o.vendors?.vertical || null}
                />
              </div>
            ))}
          </HorizontalCarousel>
        </Section>
      )}

      {/* Lo más pedido (ranking animado) */}
      <div id="populares" className="scroll-mt-[112px] sm:scroll-mt-24">
        <MostOrderedSection />
      </div>

      {/* Comercios por rubro: un carrusel por vertical de venta. Los rubros de
          servicio no se repiten acá (ya están en "Servicios y profesionales"). */}
      {SALE_VERTICALS.map((vert) => {
        const all = vendorsByVertical[vert.slug] || [];
        if (all.length === 0) return null;
        const list = all.slice(0, 10);
        return (
          <Section
            key={vert.slug}
            id={vert.slug}
            icon={verticalIconComponent(vert.slug)}
            title={vert.name}
            description={vert.description}
            rightSlot={
              all.length > list.length ? (
                <Link href={`/buscar?vertical=${vert.slug}`} className="pv2-link-cta">
                  Ver todos ({all.length})
                  <ArrowRight className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </Link>
              ) : (
                <span className="pv2-count">{all.length}</span>
              )
            }
          >
            <HorizontalCarousel>{list.map(renderVendorCard)}</HorizontalCarousel>
          </Section>
        );
      })}

      {/* Servicios y profesionales */}
      {serviceProfessionals.length > 0 && (
        <Section
          id="profesionales"
          icon={CalendarDays}
          title="Servicios y profesionales"
          description="Turnos, consultas y profesionales del barrio"
          count={serviceProfessionals.length}
          band
        >
          <HorizontalCarousel>
            {serviceProfessionals.map((v, i) => (
              <div
                key={v.id}
                className="flex snap-start animate-fade-in-up"
                style={{ animationDelay: `${(i % 6) * 0.06}s` }}
              >
                <VendorCard
                  id={v.id}
                  slug={v.slug}
                  store_name={v.store_name}
                  image_url={v.image_url}
                  logo_url={v.logo_url}
                  description={v.description}
                  vertical={v.vertical}
                  hours={v.hours}
                  open_override={v.open_override ?? null}
                  acceptsCart={onlineByVendor[v.id] ?? null}
                  address={v.address ?? null}
                  neighborhood={v.neighborhood ?? null}
                />
              </div>
            ))}
          </HorizontalCarousel>
        </Section>
      )}

      {/* Novedades del barrio */}
      {barrioNews.length > 0 && (
        <section className="container mx-auto px-4 py-10 sm:py-12" id="novedades">
          <SectionHeading
            icon={Newspaper}
            title="Novedades del barrio"
            description={`Lo que pasa en ${zone.name}`}
          />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {barrioNews.map((item) => (
              <article key={item.id} className="pv2-card flex h-full flex-col p-5">
                <h3 className="pv2-title text-sm">{item.title}</h3>
                {item.body && (
                  <p className="pv2-subtitle mt-2 line-clamp-3 text-xs">{item.body}</p>
                )}
                <div className="mt-auto flex flex-wrap gap-1.5 pt-4">
                  {(item.tags || []).slice(0, 3).map((tag) => (
                    <span key={tag} className="pv2-chip pv2-chip-muted">#{tag}</span>
                  ))}
                </div>
              </article>
            ))}
          </div>
          <Link
            href="/barrio"
            className="pv2-btn pv2-btn-outline mt-6 px-5 py-2.5 text-sm"
          >
            Ver toda la info del barrio
            <ArrowRight className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          </Link>
        </section>
      )}

      {/* Descargá la app */}
      <section className="container mx-auto px-4 py-10" id="descarga-app">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary to-primary/80 p-6 sm:p-10">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_30%,rgba(163,230,53,0.2),transparent_50%)]" />
          <div className="relative z-10 flex flex-col md:flex-row items-center gap-8 md:gap-12">
            {/* Texto + CTA */}
            <div className="flex-1 text-center md:text-left">
              <p className="text-xs font-semibold tracking-widest uppercase text-sun mb-3">
                Para tu celular
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white max-w-2xl mx-auto md:mx-0">
                Descargá la app de Portal 659
              </h2>
              <p className="mt-3 text-sm sm:text-base text-white/80 max-w-xl mx-auto md:mx-0">
                Todos los comercios de tu barrio en tu celular. Pedí, seguí tu pedido y más.
              </p>
              <div className="mt-6 flex flex-col sm:flex-row items-center gap-4 justify-center md:justify-start">
                {/* Official Google Play badge */}
                <a
                  href="https://play.google.com/store/apps/details?id=ar.portal659.app"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Descargar en Google Play"
                >
                  <img
                    src="https://play.google.com/intl/en_us/badges/static/images/badges/es-419_badge_web_generic.png"
                    alt="Disponible en Google Play"
                    width="180"
                    height="53"
                    className="h-[53px] w-auto"
                  />
                </a>
                {/* QR code for desktop visitors */}
                <div className="hidden md:flex flex-col items-center gap-1">
                  <img
                    src="https://api.qrserver.com/v1/create-qr-code/?size=96x96&data=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dar.portal659.app"
                    alt="QR para descargar la app"
                    width="96"
                    height="96"
                    className="rounded-lg bg-white p-1"
                  />
                  <span className="text-[10px] text-white/60">Escaneá con tu celular</span>
                </div>
              </div>
            </div>
            {/* Phone mockup with real screenshot */}
            <div className="flex-shrink-0 w-[180px] sm:w-[220px]">
              <div className="relative mx-auto w-full aspect-[9/19] rounded-[2.5rem] border-4 border-white/20 bg-white/10 backdrop-blur-sm shadow-2xl overflow-hidden">
                {/* Notch */}
                <div className="absolute top-0 left-1/2 -translate-x-1/2 w-20 h-6 bg-black rounded-b-2xl z-20" />
                {/* Status bar overlay */}
                <div className="absolute top-0 left-0 right-0 z-10 flex items-center justify-between px-6 pt-1.5 text-white text-[10px] font-medium">
                  <span>9:41</span>
                  <div className="flex items-center gap-1">
                    <svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M12 21l-12-18h24z" transform="rotate(180 12 12)" />
                    </svg>
                    <svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M1 9l2 2c4.97-4.97 13.03-4.97 18 0l2-2C16.93 2.93 7.08 2.93 1 9zm8 8l3 3 3-3c-1.65-1.66-4.34-1.66-6 0zm-4-4l2 2c2.76-2.76 7.24-2.76 10 0l2-2C15.14 9.14 8.87 9.14 5 13z" />
                    </svg>
                    <svg className="h-3 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <rect x="1" y="6" width="18" height="12" rx="2" ry="2" fill="none" stroke="currentColor" strokeWidth="2" />
                      <rect x="3" y="8" width="12" height="8" rx="1" />
                      <path d="M21 10v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  </div>
                </div>
                <img
                  src="/playstore-screenshots/app-home-phone.jpg"
                  alt="Portal 659 en tu celular"
                  className="w-full h-full object-cover object-top"
                  loading="lazy"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* CTA vendor al final */}
      <section className="container mx-auto px-4 py-12 sm:py-16">
        <div className="pv2-cta relative overflow-hidden px-6 py-10 sm:px-10 sm:py-14 text-center">
          <div className="relative z-10">
            <p className="pv2-eyebrow mb-3">Para comercios</p>
            <h2 className="pv2-title text-2xl sm:text-3xl max-w-2xl mx-auto">
              No es solo una vidriera. Es el sistema de tu comercio.
            </h2>
            <p className="pv2-cta-lead mt-3 text-sm sm:text-base max-w-xl mx-auto">
              Pedidos, mostrador, caja, clientes, turnos e inventario en un solo lugar, sin usar tres apps distintas. Y tus vecinos encontrándote en el barrio. Empezá gratis, 0% de comisión por venta.
            </p>
            <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
              <Link
                href="/register"
                className="pv2-btn pv2-btn-primary px-8 py-3 text-sm"
              >
                Creá tu comercio gratis
              </Link>
              <Link
                href="/comercios"
                className="pv2-btn pv2-btn-outline border-white/40 px-7 py-3 text-sm text-white"
              >
                Ver todo lo que hace →
              </Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
