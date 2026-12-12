import { queryMany, queryOne } from "@/lib/db";
import { isStoreOpen } from "@/lib/open-hours";
import { loadCartaData, variantRange } from "@/lib/carta-data";
import { catalogPublicFor } from "@/lib/plans";
import type { Plan } from "@/types/database";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { ProductImage } from "@/components/product-image";
import { ProductCard } from "@/components/store/product-card";
import { GastroProductRow } from "@/components/store/gastro-product-row";
import { PresentationPicker } from "@/components/store/presentation-picker";
import { CategoryNav } from "@/components/store/category-nav";
import { PromoSection } from "@/components/store/promo-section";
import { WeeklyHours } from "@/components/store/weekly-hours";
import { neighborhoodLabel, verticalSeoName } from "@/lib/json-ld";
import { servicePriceLabel } from "@/lib/service-price";
import { Clock } from "lucide-react";
import type { Metadata } from "next";
import { logArrival } from "@/lib/cookieless-metrics";

export const dynamic = "force-dynamic";

/**
 * Carta de mesa (/carta/[slug]): vista solo-lectura del menú/catálogo,
 * pensada para el QR impreso. Sin carrito (el pedido lo levanta el mesero),
 * sin galería/reseñas/packs/turnera.
 *
 * Visibilidad (`vendors.carta_visibility`, default `qr_only`):
 * - `qr_only`: sirve igual sin token, pero con robots noindex, fuera del
 *   sitemap y sin link desde el micrositio. Independiente de `visible`:
 *   funciona aunque el micrositio esté oculto.
 * - `public`: indexable, en sitemap y linkeada desde el micrositio.
 */
async function loadVendor(slug: string) {
  const vendor = await queryOne<any>(`SELECT * FROM vendors WHERE slug = $1 LIMIT 1`, [slug]);
  return vendor ?? null;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const vendor = await loadVendor(slug);
  if (!vendor) return {};
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar";
  const isPublic = (vendor as any).carta_visibility === "public";
  const catalog = vendor.vertical === "moda" || vendor.vertical === "comercio";
  const word = catalog ? "Catálogo" : "Carta";
  return {
    title: `${vendor.store_name} — ${word} | Portal 659`,
    description: `${word} de ${vendor.store_name} (${vendor.category || verticalSeoName(vendor.vertical)}). Escaneaste el QR: mirá ${catalog ? "los productos" : "el menú"}${catalog ? "" : " y el mesero te toma el pedido"}.`,
    ...(isPublic ? {} : { robots: { index: false, follow: false } }),
    alternates: { canonical: `/carta/${slug}` },
    openGraph: {
      title: `${vendor.store_name} — ${word} | Portal 659`,
      description: `${word} de ${vendor.store_name}.${catalog ? "" : " El mesero te toma el pedido."}`,
      url: `${siteUrl}/carta/${slug}`,
      ...(vendor.logo_url || vendor.image_url ? { images: [vendor.logo_url || vendor.image_url] } : {}),
    },
  };
}

export default async function CartaPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const vendor = await loadVendor(slug);
  if (!vendor) notFound();
  const spCarta = searchParams ? await searchParams.catch(() => undefined) : undefined;
  await logArrival({
    entry: "carta",
    vendorId: String(vendor.id ?? ""),
    vendorUserId: (vendor as any).user_id ?? null,
    src: typeof spCarta?.src === "string" ? spCarta.src : null,
    utmSource: typeof spCarta?.utm_source === "string" ? spCarta.utm_source : null,
  });
  const v = vendor as any;
  const isPublicCarta = v.carta_visibility === "public";

  const isModa = v.vertical === "moda";
  const isGastro = v.vertical === "gastronomia";
  const isComercio = v.vertical === "comercio";
  const isCatalog = isModa || isComercio;
  const isService = v.vertical === "servicio" || v.vertical === "estetica" || v.vertical === "salud" || v.vertical === "taller";

  // Gate de plan: el gratuito (y el vencido) solo publica la ficha, sin catálogo.
  const plans = await queryMany<Plan>(`SELECT * FROM plans`).catch(() => []);
  const isPublicListing =
    vendor.visibility === "public" ||
    (vendor.visibility == null && vendor.visible !== false);
  const catalogPublic = catalogPublicFor({ ...vendor, visible: isPublicListing } as any, plans || []);
  const data = await loadCartaData(v.id, isCatalog, catalogPublic);
  const { sections, promos, modifiersByProduct, variantsByProduct, imagesByProduct, services } = data;

  const open = isStoreOpen({ hours: v.hours ?? null, open_override: v.open_override ?? null });
  const waNumber = (v.whatsapp || "").replace(/[^0-9]/g, "");
  const waUrl = waNumber
    ? `https://wa.me/${waNumber}?text=${encodeURIComponent(`Hola ${v.store_name}! Te consulto por ${isCatalog ? "el catálogo" : "la carta"}. Vengo de Portal 659.`)}`
    : null;
  // Fallback si el local no cargó WhatsApp: volver al micrositio.
  const consultHref = waUrl ?? `/tienda/${v.slug}`;

  // Sin catálogo público (gratuito/vencido): solo la ficha + aviso de contacto.
  if (!catalogPublic) {
    return (
      <main className="pv2 min-h-screen bg-background pb-16" data-vendor-id={v.id}>
        <div className="max-w-2xl mx-auto px-4">
          <header className="flex items-center gap-3 pt-6 pb-4 border-b border-border">
            <ProductImage
              src={v.logo_url || v.image_url}
              name={v.store_name}
              alt={v.store_name}
              className="h-14 w-14 rounded-full flex-shrink-0"
              iconClassName="h-7 w-7"
              eager
            />
            <div className="min-w-0 flex-1">
              <p className="pv2-eyebrow">{v.category || verticalSeoName(v.vertical)}</p>
              <h1 className="pv2-title text-xl leading-tight truncate">{v.store_name}</h1>
              <div className="mt-1 flex items-center gap-2 flex-wrap">
                {open === true && <Badge className="bg-green-600 text-white hover:bg-green-600">Abierto ahora</Badge>}
                {open === false && <Badge variant="secondary">Cerrado ahora</Badge>}
                {v.visible === true && (
                  <a href={`/tienda/${v.slug}`} className="text-xs font-medium text-primary hover:underline">
                    Ver tienda
                  </a>
                )}
              </div>
            </div>
            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-shrink-0 rounded-xl bg-[#25D366] text-white px-3 py-2 text-sm font-semibold hover:brightness-95"
              >
                WhatsApp
              </a>
            )}
          </header>

          {v.hours && (
            <div className="mt-3">
              <WeeklyHours hours={v.hours} />
            </div>
          )}

          <div className="pv2-card mt-6 p-6 text-center">
            <p className="pv2-title text-lg">Este comercio todavía no publicó su catálogo.</p>
            <p className="pv2-subtitle mt-2 text-sm">Contactalo por WhatsApp para ver qué ofrece.</p>
            <a
              href={consultHref}
              {...(waUrl ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              className="pv2-btn pv2-btn-primary mt-4 inline-block px-4 py-2 text-sm"
            >
              {waUrl ? "Consultar por WhatsApp" : "Ver la tienda"}
            </a>
          </div>

          <footer className="mt-8 border-t border-border pt-4 text-center">
            <p className="pv2-subtitle text-[10px] mt-1">Portal 659 — El centro comercial de tu barrio</p>
          </footer>
        </div>
      </main>
    );
  }

  const vendorBrief = {
    id: v.id,
    slug: v.slug,
    storeName: v.store_name,
    whatsapp: v.whatsapp || "",
    vertical: v.vertical,
    deliveryFee: null,
    freeDeliveryMin: null,
    deliveryOptions: v.delivery_options || "ambos",
    paymentMethods: v.payment_methods || null,
    deliveryMode: "flat" as const,
    deliveryAreaText: null,
    deliveryZones: [],
    cashDiscountPct:
      String(v.payment_methods || "")
        .split(",")
        .map((s: string) => s.trim())
        .includes("Efectivo") && Number(v.cash_discount_pct) > 0
        ? Number(v.cash_discount_pct)
        : null,
    weightStepKg: Number((v as any).weight_step_kg) > 0 ? Number((v as any).weight_step_kg) : null,
    weightMinKg: Number((v as any).weight_min_kg) > 0 ? Number((v as any).weight_min_kg) : null,
    hours: (v as any).hours != null ? String((v as any).hours) : null,
    openOverride: (v as any).open_override === true ? true : (v as any).open_override === false ? false : null,
    acceptOrdersWhenClosed: (v as any).accept_orders_when_closed === true,
    volumeGroups: [],
  };

  // Vidriera (comercio): grilla visual estilo moda, solo con catálogo simple.
  const wantVidriera = isComercio && v.storefront_layout === "vidriera";
  const hasComplexCatalog = (data.offers || []).some(
    (o: any) =>
      Number(o.pack_size) >= 2 ||
      o.unit === "kg" ||
      (o.has_variants === true &&
        (variantsByProduct[o.id]?.length || 0) > 0 &&
        (modifiersByProduct[o.id]?.length || 0) > 0)
  );
  const useCards = isModa || (wantVidriera && !hasComplexCatalog);

  return (
    <main className="pv2 min-h-screen bg-background pb-16" data-vendor-id={v.id}>
      <div className="max-w-2xl mx-auto px-4">
        {/* Encabezado mínimo: logo + nombre + estado + WhatsApp */}
        <header className="flex items-center gap-3 pt-6 pb-4 border-b border-border">
          <ProductImage
            src={v.logo_url || v.image_url}
            name={v.store_name}
            alt={v.store_name}
            className="h-14 w-14 rounded-full flex-shrink-0"
            iconClassName="h-7 w-7"
            eager
          />
          <div className="min-w-0 flex-1">
            <p className="pv2-eyebrow">{isCatalog ? "Catálogo" : "Carta"}</p>
            <h1 className="pv2-title text-xl leading-tight truncate">{v.store_name}</h1>
            <div className="mt-1 flex items-center gap-2 flex-wrap">
              {open === true && <Badge className="bg-green-600 text-white hover:bg-green-600">Abierto ahora</Badge>}
              {open === false && <Badge variant="secondary">Cerrado ahora</Badge>}
              {v.visible === true && (
                <a href={`/tienda/${v.slug}`} className="text-xs font-medium text-primary hover:underline">
                  Ver tienda
                </a>
              )}
            </div>
          </div>
          {waUrl && (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-shrink-0 rounded-xl bg-[#25D366] text-white px-3 py-2 text-sm font-semibold hover:brightness-95"
            >
              WhatsApp
            </a>
          )}
        </header>

        {v.hours && (
          <div className="mt-3">
            <WeeklyHours hours={v.hours} />
          </div>
        )}

        {/* Servicios (verticales servicio/estética): lista simple de lectura */}
        {isService && services.length > 0 && (
          <section className="mt-6">
            <h2 className="pv2-title text-2xl mb-4">Servicios</h2>
            <ul className="space-y-3">
              {services.map((s) => (
                <li key={s.id} className="pv2-card p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold leading-tight">{s.name}</p>
                      {s.duration_min != null && (
                        <p className="pv2-subtitle mt-0.5 flex items-center gap-1 text-xs">
                          <Clock className="h-3 w-3 flex-shrink-0" /> {s.duration_min} min
                        </p>
                      )}
                      {s.description && (
                        <p className="pv2-subtitle mt-1 line-clamp-2 text-sm">{s.description}</p>
                      )}
                    </div>
                    {servicePriceLabel(s) && (
                      <p className="font-bold text-primary whitespace-nowrap">{servicePriceLabel(s)}</p>
                    )}
                    {s.featured_today === true && (
                      <span className="rounded-full bg-sun text-ink px-2 py-0.5 text-[10px] font-bold">Hoy</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Carta / catálogo (solo lectura: acceptsCart siempre false) */}
        <h2 id="menu" className="pv2-title text-2xl mt-6 mb-4 scroll-mt-16">
          {isCatalog ? "Catálogo" : "Menú"}
        </h2>
        {promos.length > 0 && (
          <PromoSection
            items={promos}
            vendor={vendorBrief}
            modifiersByProduct={modifiersByProduct}
            acceptsCart={false}
            consultHref={consultHref}
          />
        )}
        {sections.length === 0 && services.length === 0 ? (
          <p className="pv2-subtitle text-center py-12">
            Este local todavía no cargó {isCatalog ? "su catálogo" : "su menú"}.
          </p>
        ) : (
          <>
            {sections.length > 0 && <CategoryNav sections={sections} catalog={isCatalog} />}
            {sections.map((s, i) => (
              <section key={s.name} id={`seccion-${i}`} className="mb-10 scroll-mt-24">
                <h3 className="pv2-title text-xl mb-4 border-b border-border pb-2">{s.name}</h3>
                <div className={useCards ? "grid grid-cols-2 sm:grid-cols-3 gap-3" : "space-y-3"}>
                  {s.items.map((o: any) => {
                    if (useCards) {
                      if (Array.isArray((o as any).presentations) && (o as any).presentations.length > 0) {
                        return (
                          <div key={o.id} id={`product-${o.id}`} className="scroll-mt-24 col-span-2 sm:col-span-3">
                            <div className="pv2-card p-3 space-y-2">
                              <div className="flex items-start gap-3">
                                {o.image_url ? (
                                  <ProductImage src={o.image_url} name={o.name} alt={o.name} className="h-16 w-16 rounded-lg object-cover flex-shrink-0" />
                                ) : null}
                                <div className="min-w-0 flex-1">
                                  <p className="font-semibold leading-tight">{o.name}</p>
                                  {o.description && <p className="pv2-subtitle line-clamp-2 mt-0.5 text-xs">{o.description}</p>}
                                </div>
                              </div>
                              <PresentationPicker
                                root={o}
                                presentations={(o as any).presentations}
                                vendor={vendorBrief}
                                acceptsCart={false}
                                consultHref={consultHref}
                              />
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div key={o.id} id={`product-${o.id}`} className="scroll-mt-24">
                          <ProductCard
                            product={o}
                            variants={variantsByProduct[o.id] || []}
                            images={imagesByProduct[o.id] || []}
                            vendor={vendorBrief}
                            modifiers={modifiersByProduct[o.id]}
                            acceptsCart={false}
                            consultHref={consultHref}
                          />
                        </div>
                      );
                    }
                    const oVariants = variantsByProduct[o.id] || [];
                    const oImages = imagesByProduct[o.id] || [];
                    const seen = new Set<string>();
                    const oAllImages = [
                      ...(o.image_url ? [{ image_url: o.image_url }] : []),
                      ...oImages,
                    ].filter((im: any) => {
                      const u = im?.image_url;
                      if (!u || seen.has(u)) return false;
                      seen.add(u);
                      return true;
                    });
                    if (oVariants.length > 0) {
                      const range = variantRange(oVariants);
                      const stockControl = o.stock_control !== false;
                      const totalStock = oVariants.reduce((a, vv: any) => a + (vv.stock ?? 0), 0);
                      return (
                        <div
                          key={o.id}
                          id={`product-${o.id}`}
                          className="pv2-card p-4 space-y-3 scroll-mt-24"
                        >
                          <div className="flex items-start gap-3">
                            {oAllImages.length > 0 ? (
                              <div className="h-20 w-20 rounded-xl overflow-hidden flex-shrink-0">
                                <ProductImage src={oAllImages[0].image_url} name={o.name} category={o.category} vertical={v.vertical} alt={o.name} className="w-full h-full object-cover" />
                              </div>
                            ) : (
                              <div className="h-20 w-20 rounded-xl flex items-center justify-center flex-shrink-0 overflow-hidden">
                                <ProductImage src={null} name={o.name} category={o.category} vertical={v.vertical} alt={o.name} className="w-full h-full" iconClassName="h-8 w-8" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-semibold leading-tight">{o.name}</p>
                                {o.featured_today && (
                                  <Badge className="bg-sun text-ink hover:bg-sun">Hoy</Badge>
                                )}
                              </div>
                              <p className="font-bold text-primary mt-1">
                                {range.min === range.max
                                  ? `$${range.min.toLocaleString("es-AR")}`
                                  : `$${range.min.toLocaleString("es-AR")} – $${range.max.toLocaleString("es-AR")}`}
                              </p>
                              {o.description && (
                                <p className="pv2-subtitle mt-1 line-clamp-2 text-sm">{o.description}</p>
                              )}
                            </div>
                          </div>
                          <div className="border-t pt-3">
                            {stockControl && totalStock <= 0 ? (
                              <p className="text-sm font-medium text-red-600 text-center py-2">Sin stock por el momento</p>
                            ) : waUrl ? (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="pv2-btn pv2-btn-primary w-full px-3 py-2 text-sm"
                              >
                                Consultar por WhatsApp
                              </a>
                            ) : null}
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={o.id}>
                        <GastroProductRow
                          product={o}
                          vendor={vendorBrief}
                          modifiers={modifiersByProduct[o.id] || []}
                          acceptsCart={false}
                          consultHref={consultHref}
                          images={imagesByProduct[o.id] || []}
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </>
        )}

        <footer className="mt-8 border-t border-border pt-4 text-center">
          <p className="pv2-subtitle text-xs">{isCatalog ? "Catálogo digital" : "Carta digital · el mesero te toma el pedido"}</p>
          <p className="pv2-subtitle text-[10px] mt-1">Portal 659 — El centro comercial de tu barrio</p>
        </footer>
      </div>
    </main>
  );
}
