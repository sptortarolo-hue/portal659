import { queryOne, queryMany } from "@/lib/db";
import { shareVersionFor } from "@/lib/share-version";
import { queryEffectiveModifiers } from "@/lib/modifier-rules";
import { getServiceQuota } from "@/lib/service-quota";
import { catalogPublicFor, resolveVendorPlan, vendorSellsOnline } from "@/lib/plans";
import { isStoreOpen } from "@/lib/open-hours";
import { DELIVERY_TZ, deliveryPauseClientMessage, isDeliveryOpen, isDeliveryPaused, nextDeliverySlots } from "@/lib/delivery-schedule";
import { notFound } from "next/navigation";
import { ProductImage } from "@/components/product-image";
import {
  AlertTriangle,
  CalendarDays,
  Camera,
  ChevronDown,
  ClipboardList,
  Gift,
  MapPin,
  MessageCircle,
  Package,
  ShoppingBag,
  Snowflake,
  Sparkles,
  Star,
  Ticket,
  Users,
} from "lucide-react";
import { AddToCartButton } from "@/components/offers/add-to-cart-button";
import { ReviewForm } from "@/components/reviews/review-form";
import { ReviewList } from "@/components/reviews/review-list";
import { FavoriteButton } from "@/components/favorites/favorite-button";
import { QuoteForm } from "@/components/services/quote-form";
import { BookingForm } from "@/components/services/booking-form";
import { PackBuyCard, GiftcardBuyCard } from "@/components/services/estetica-shop";
import { EsteticaServicesSection } from "@/components/services/service-booking-sheet";
import { StickyWhatsApp } from "@/components/store/sticky-whatsapp";
import { VariantSelector } from "@/components/store/variant-selector";
import { ProductCard } from "@/components/store/product-card";
import { PresentationPicker } from "@/components/store/presentation-picker";
import { GastroProductRow } from "@/components/store/gastro-product-row";
import { GiftCardPicker } from "@/components/store/giftcard-picker";
import { WhatsAppShareButton } from "@/components/store/whatsapp-share-button";
import { ScrollToMenu } from "@/components/store/scroll-to-menu";
import { ScrollToProduct } from "@/components/store/scroll-to-product";
import { IrAComprarButton } from "@/components/store/ir-a-comprar-button";
import { CategoryNav } from "@/components/store/category-nav";
import { VolumeProgress } from "@/components/store/volume-progress";
import { PackCard } from "@/components/store/pack-card";
import { PromoSection } from "@/components/store/promo-section";
import { ComboSection } from "@/components/store/combo-section";
import { PackSheetHost } from "@/components/store/pack-sheet";
import { StoreGallery } from "@/components/store/store-gallery";
import { WeeklyHours } from "@/components/store/weekly-hours";
import { StoreHeader } from "@/components/store/store-header";
import { StickyStoreBar } from "@/components/store/sticky-store-bar";
import { VendorShareButton } from "@/components/store/vendor-share-button";
import { PreviewBanner } from "@/components/store/preview-banner";
import { logArrival } from "@/lib/cookieless-metrics";
import { PreviewSessionSync } from "@/components/store/preview-session-sync";
import { canPreviewVendor, getPreviewActor, isServingPreview } from "@/lib/preview";
import { discountOf } from "@/lib/promo";
import { breadcrumbJsonLd, neighborhoodLabel, vendorJsonLd, verticalSeoName } from "@/lib/json-ld";
import { rubroLabel } from "@/lib/config";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

/**
 * Carga el comercio según su visibilidad:
 * - public:    siempre accesible
 * - private:   accesible para dueño/admin (sin token preview)
 * - hidden:    solo con preview token válido (dueño/admin/token)
 */
async function loadVendorForRequest(slug: string, previewParam: string | null) {
  // 1. Público: visible en portal y micrositio
  const pub = await queryOne<any>(
    `SELECT * FROM vendors WHERE slug = $1 AND visibility = 'public' LIMIT 1`,
    [slug]
  );
  if (pub) return { vendor: pub, preview: false };

  // 2. Private / Hidden: micrositio con control de acceso
  const vendor = await queryOne<any>(
    `SELECT * FROM vendors WHERE slug = $1 AND visibility IN ('private','hidden') LIMIT 1`,
    [slug]
  );
  if (!vendor) return { vendor: null, preview: false };

  const actor = await getPreviewActor();
  const vis = vendor.visibility ?? (vendor.visible ? "public" : "hidden");

  if (vis === "private") {
    // Private: dueño o admin pueden ver sin token preview
    if (actor?.isAdmin || (actor && vendor.user_id && actor.userId === vendor.user_id)) {
      return { vendor, preview: false };
    }
    return { vendor: null, preview: false };
  }

  // vis === "hidden": requiere preview token (dueño/admin/token)
  if (!canPreviewVendor({ vendor, actor, tokenParam: previewParam })) {
    return { vendor: null, preview: false };
  }
  return { vendor, preview: true };
}

/**
 * Texto de presentación cuando el comercio no cargó descripción: evita la
 * página "fina" (sin texto indexable) usando rubro + barrio, las keywords
 * objetivo ("kiosco Sicardi", "rotisería Garibaldi"). Se usa igual en el
 * meta description y en el cuerpo visible.
 */
function fallbackVendorBlurb(storeName: string, rubro: string, hood: string, catalogPublic = true): string {
  const base = `${storeName}: ${rubro.toLowerCase()} en ${hood}, La Plata.`;
  return catalogPublic
    ? `${base} Mirá el catálogo y pedí online o contactá directo por WhatsApp — 0% comisión.`
    : `${base} Contactá directo por WhatsApp — 0% comisión.`;
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ preview?: string; dataOnly?: string; oferta?: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const sp = await searchParams;
  const { vendor, preview } = await loadVendorForRequest(
    slug,
    typeof sp?.preview === "string" ? sp.preview : null
  );

  if (!vendor) return {};

  // El gratuito publica solo la ficha: el meta description no promete catálogo.
  const planRowsForMeta = await queryMany<any>(`SELECT * FROM plans ORDER BY sort ASC`).catch(() => []);
  const isPublicListing =
    vendor.visibility === "public" ||
    (vendor.visibility == null && vendor.visible !== false);
  const dataOnlyMeta =
    !catalogPublicFor({ ...vendor, visible: isPublicListing } as any, planRowsForMeta || []) ||
    (process.env.NODE_ENV === "development" && sp?.dataOnly === "1");

  // Título con keywords: "{Nombre} — Rubro en Barrio | Portal 659". El rubro
  // (category del vendor o nombre del vertical) y el barrio son las búsquedas
  // objetivo ("kiosco Sicardi", "rotisería Garibaldi").
  const hood = neighborhoodLabel(vendor.neighborhood) || "tu barrio";
  const rubro = vendor.category || verticalSeoName(vendor.vertical);
  const title = `${vendor.store_name} — ${rubro} en ${hood} | Portal 659`;
  const description =
    vendor.description?.slice(0, 155) ||
    fallbackVendorBlurb(vendor.store_name, rubro, hood, !dataOnlyMeta);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar";
  // Tarjeta generada (banner + logo + leyenda) para que WhatsApp la muestre al pegar el link.
  // En preview se propaga el token para que la imagen también salga.
  const previewToken =
    preview && typeof sp?.preview === "string" && sp.preview !== "1" ? sp.preview : "";
  // Versión de la imagen = huella de las fotos del local. Si el comercio cambia
  // la portada, la URL cambia: WhatsApp cachea la preview POR URL y seguía
  // mostrando la tarjeta vieja (la que se generó sin foto) para siempre.
  const shareVersion = shareVersionFor(vendor.image_url, vendor.logo_url);
  const shareQuery = new URLSearchParams({ v: shareVersion });
  if (previewToken) shareQuery.set("preview", previewToken);
  const shareImage = `${siteUrl}/og/tienda/${slug}.jpg?${shareQuery.toString()}`;

  // Link con producto (?oferta=<id>, el deep-link de la home y de la
  // Promoción del barrio): la preview de WhatsApp muestra la tarjeta del
  // PRODUCTO (/og/producto/<id>.jpg) en vez de la del local — con su foto,
  // precio y promo. Si el id no es de este comercio o no está disponible,
  // se queda la tarjeta de tienda (nunca se cae a una tarjeta vacía).
  const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
  const ofertaId = typeof sp?.oferta === "string" && UUID_RE.test(sp.oferta) ? sp.oferta : null;
  let ogImage = shareImage;
  let ogTitle = title;
  let ogDescription = description;
  if (ofertaId) {
    const p = await queryOne<{ id: string; name: string; price: number; promo_price: number | null; image_url: string | null }>(
      `SELECT id, name, (price)::float8 AS price, (promo_price)::float8 AS promo_price, image_url
         FROM products
        WHERE id = $1 AND vendor_id = $2 AND available = true
        LIMIT 1`,
      [ofertaId, vendor.id]
    ).catch(() => null);
    if (p) {
      // Huella de precio/promo/foto: si cambia algo, la URL cambia y
      // WhatsApp vuelve a bajar la tarjeta (cachea POR URL).
      const pv = shareVersionFor(p.image_url, `${p.price}|${p.promo_price ?? ""}`);
      const pq = new URLSearchParams({ v: pv });
      if (previewToken) pq.set("preview", previewToken);
      ogImage = `${siteUrl}/og/producto/${p.id}.jpg?${pq.toString()}`;
      ogTitle = `${p.name} — ${vendor.store_name} | Portal 659`;
      ogDescription = `Pedí ${p.name} en ${vendor.store_name} por Portal 659 · 0% comisión`;
    }
  }

  const vis = vendor.visibility ?? (vendor.visible ? "public" : "hidden");
  return {
    title,
    description,
    // Modo preview y private nunca se indexan.
    ...((preview || vis === "private") ? { robots: { index: false, follow: false } } : {}),
    // Canonical sin ?preview: consolida señales en la URL limpia.
    alternates: { canonical: `/tienda/${slug}` },
    openGraph: {
      title: ogTitle,
      description: ogDescription,
      url: `${siteUrl}/tienda/${slug}`,
      images: [{ url: ogImage, width: 1200, height: 630 }],
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: ogTitle,
      description: ogDescription,
      images: [ogImage],
    },
  };
}

export default async function TiendaPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ preview?: string; dataOnly?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const previewParam = typeof sp?.preview === "string" ? sp.preview : null;
  const { vendor, preview } = await loadVendorForRequest(slug, previewParam);
  if (!vendor) notFound();
  // Capa B (cookieless): la visita la registra el server, sin beacon cliente
  // ni cookie de dispositivo. En preview no cuenta.
  if (!preview) {
    const spAny = sp as unknown as Record<string, string | undefined>;
    await logArrival({
      entry: "tienda",
      vendorId: vendor.id,
      vendorUserId: (vendor as any).user_id ?? null,
      src: typeof spAny?.src === "string" ? spAny.src : null,
      utmSource: typeof spAny?.utm_source === "string" ? spAny.utm_source : null,
    });
  }
  // En preview con token compartible se propaga a sessionStorage para el checkout.
  const previewToken = preview && previewParam && previewParam !== "1" ? previewParam : null;

  const planRows = await queryMany<any>(
    `SELECT * FROM plans ORDER BY sort ASC`
  ).catch(() => []);
  // En dev todo está desbloqueado; ?dataOnly=1 permite probar la vista real
  // del gratuito sin levantar un build de producción.
  const dataOnlyOverride = process.env.NODE_ENV === "development" && sp?.dataOnly === "1";
  const isPublicListing =
    vendor.visibility === "public" ||
    (vendor.visibility == null && vendor.visible !== false);
  const catalogPublic =
    catalogPublicFor({ ...vendor, visible: isPublicListing } as any, planRows || []) && !dataOnlyOverride;

  /**
   * Gratuito (y plan vencido): publica SOLO los datos del comercio. No se
   * consulta catálogo — ni productos, servicios, promos, packs, giftcards ni
   * reseñas — para que "ocultar" sea real y no solo visual. Lo ya cargado
   * sigue en la DB y se publica automáticamente al contratar un plan.
   */
  if (!catalogPublic) {
    const gallery = await queryMany<any>(
      `SELECT * FROM vendor_gallery WHERE vendor_id = $1 ORDER BY position ASC`,
      [vendor.id]
    ).catch(() => []);
    const actor = await getPreviewActor();
    const isOwner = !!(
      actor && (actor.isAdmin || (vendor.user_id && actor.userId === vendor.user_id))
    );
    const waNumber = String(vendor.whatsapp || "").replace(/[^0-9]/g, "");
    const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(
      `Hola ${vendor.store_name}! Quiero consultar por tus productos y servicios. Vengo de Portal 659.`
    )}`;
    const hood = neighborhoodLabel(vendor.neighborhood);
    const rubro = vendor.category || verticalSeoName(vendor.vertical);
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar";
    const jsonLd = [
      vendorJsonLd({ siteUrl, vendor: vendor as any, avgRating: null, reviewCount: 0 }),
      breadcrumbJsonLd([
        { name: "Inicio", url: siteUrl },
        { name: hood ? `${verticalSeoName(vendor.vertical)} en ${hood}` : "Comercios", url: hood ? `${siteUrl}/buscar?vertical=${encodeURIComponent(vendor.vertical || "")}` : `${siteUrl}/buscar` },
        { name: vendor.store_name, url: `${siteUrl}/tienda/${vendor.slug}` },
      ]),
    ];

    return (
      <main className="pv2 pb-28 overflow-x-clip" data-vendor-id={vendor.id}>
        {preview && <PreviewBanner menuQrOnly={false} catalog={false} />}
          {preview && <PreviewSessionSync vendorId={vendor.id} token={previewToken} />}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />

        <header className="relative overflow-hidden rounded-b-[20px] bg-muted/40">
          {vendor.image_url && (
            <ProductImage
              src={vendor.image_url}
              name={vendor.store_name}
              alt=""
              className="h-40 w-full object-cover sm:h-56"
            />
          )}
          <div className="container mx-auto max-w-4xl px-4 pb-6 pt-5">
            <div className="flex items-center gap-3">
              {vendor.logo_url && (
                <ProductImage
                  src={vendor.logo_url}
                  name={vendor.store_name}
                  alt={vendor.store_name}
                  className="h-14 w-14 shrink-0 rounded-full object-cover"
                />
              )}
              <div className="min-w-0">
                <h1 className="pv2-title text-2xl break-words sm:text-3xl">{vendor.store_name}</h1>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="pv2-chip">
                    {rubro}
                    {hood ? ` · ${hood}` : ""}
                  </span>
                  {(() => {
                    // null = el comercio no cargó horarios: no se muestra estado.
                    const openNow = isStoreOpen(vendor as any);
                    if (openNow === null) return null;
                    return (
                      <span className={`pv2-status ${openNow ? "pv2-status-open" : "pv2-status-closed"}`}>
                        <span className="pv2-status-dot" aria-hidden="true" />
                        {openNow ? "Abierto ahora" : "Cerrado"}
                      </span>
                    );
                  })()}
                </div>
              </div>
            </div>
            {vendor.description && (
              <p className="pv2-subtitle mt-3 max-w-2xl text-sm leading-relaxed">{vendor.description}</p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {vendor.address && (
                <span className="pv2-chip pv2-chip-muted">
                  <MapPin className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                  {vendor.address}
                </span>
              )}
              {waNumber && (
                <a href={waUrl} target="_blank" rel="noopener noreferrer" className="pv2-chip">
                  <MessageCircle className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                  WhatsApp
                </a>
              )}
            </div>
            {vendor.hours && (
              <div className="mt-2">
                <WeeklyHours hours={vendor.hours} />
              </div>
            )}
          </div>
        </header>

        <div className="container mx-auto max-w-4xl px-4">
          {gallery && gallery.length > 0 && (
            <StoreGallery items={gallery} title="Fotos del local" />
          )}

          <section className="pv2-card mt-6 p-6">
            <h2 className="pv2-title text-xl mb-2">Todavía no hay catálogo publicado</h2>
            <p className="pv2-subtitle text-sm leading-relaxed">
              Este comercio todavía no publicó su catálogo. Contactalo por WhatsApp para consultar
              productos, precios o turnos.
            </p>
            {isOwner && (
              <p className="mt-4 text-sm">
                <a href="/planes" className="font-semibold text-primary underline underline-offset-2">
                  ¿Sos el dueño? Publicá tu catálogo con un plan →
                </a>
              </p>
            )}
          </section>
        </div>

        {waNumber && (
          <StickyWhatsApp
            url={waUrl}
            isService={["servicio", "estetica", "salud", "taller"].includes(vendor.vertical || "")}
            isRetail={!["servicio", "estetica", "salud", "taller"].includes(vendor.vertical || "")}
          />
        )}
      </main>
    );
  }

  const offersAllRaw = await queryMany<any>(
    `SELECT * FROM products WHERE vendor_id = $1 AND available = true ORDER BY featured_today DESC, name ASC`,
    [vendor.id]
  );
  // Venta online on/off (solo taller): ocultar productos con online_available=false.
  const offersAll = (vendor.vertical === "taller")
    ? (offersAllRaw || []).filter((p: any) => p?.online_available !== false)
    : (offersAllRaw || []);
  // Giftcards (comercio/moda): son productos reales pero NO van en el
  // catálogo — salen como una sola tarjeta en su propia sección.
  // Se detectan por sku GC-... o categoría "Giftcards".
  const isGiftProduct = (p: any) =>
    String(p?.sku || "").startsWith("GC-") ||
    String(p?.category || "").trim().toLowerCase() === "giftcards";
  const giftProducts = (offersAll || []).filter(isGiftProduct);
  const offers = (offersAll || []).filter((p: any) => !isGiftProduct(p));

  // Combos: filas de combo_items del local + datos de cada miembro para el
  // desglose "Incluye". Tolerante a migración sin aplicar (tabla inexistente).
  let comboRows: any[] = [];
  try {
    comboRows = await queryMany<any>(
      `SELECT ci.combo_product_id, ci.member_product_id, ci.qty,
              p.name AS member_name, p.price AS member_price, p.image_url AS member_image
         FROM combo_items ci
         JOIN products p ON p.id = ci.member_product_id
        WHERE ci.vendor_id = $1
        ORDER BY ci.combo_product_id, ci.position`,
      [vendor.id]
    );
  } catch {
    comboRows = [];
  }
  const comboMembersByCombo: Record<string, { product_id: string; qty: number; name: string; price: number }[]> = {};
  for (const r of comboRows || []) {
    if (!comboMembersByCombo[r.combo_product_id]) comboMembersByCombo[r.combo_product_id] = [];
    comboMembersByCombo[r.combo_product_id].push({
      product_id: r.member_product_id,
      qty: r.qty || 1,
      name: r.member_name,
      price: Number(r.member_price) || 0,
    });
  }
  const isComboOffer = (o: any) => (comboMembersByCombo?.[o.id] || []).length > 0;
  const comboOffers = (offers || []).filter((o: any) => isComboOffer(o));
  const offersNoCombos = (offers || []).filter((o: any) => !isComboOffer(o));
  /** IDs de productos que son componente de algún combo (para traer sus variantes). */
  const comboMemberIds = [...new Set((comboRows || []).map((r: any) => String(r.member_product_id)))];

  const effectivePlan = resolveVendorPlan(vendor as any, planRows || []);
  const acceptsCart = vendorSellsOnline(vendor as any, planRows || []);
  const planBadge = effectivePlan.plan?.badge ?? null;

  const cats = await queryMany<any>(
    `SELECT * FROM vendor_categories WHERE vendor_id = $1 ORDER BY position ASC`,
    [vendor.id]
  );

  const gallery = await queryMany<any>(
    `SELECT * FROM vendor_gallery WHERE vendor_id = $1 ORDER BY position ASC`,
    [vendor.id]
  );

  const productIds = offers?.map((o: any) => o.id) || [];
  let allModifiers: any[] = [];
  if (productIds.length > 0) {
    try {
      // Valores efectivos (override por link si existe) con fallback por nivel
      // de migración adentro del helper; legacy solo si no hay tablas nuevas.
      allModifiers = await queryEffectiveModifiers(queryMany, productIds);
    } catch {
      try {
        allModifiers = await queryMany<any>(
          `SELECT id, product_id, group_name, options, required, max_selections, position
           FROM product_modifiers
           WHERE product_id = ANY($1)
           ORDER BY position ASC`,
          [productIds]
        );
      } catch {
        allModifiers = [];
      }
    }
  }

  const modifiersByProduct: Record<string, any[]> = {};
  if (allModifiers) {
    for (const mod of allModifiers) {
      if (!modifiersByProduct[mod.product_id]) modifiersByProduct[mod.product_id] = [];
      modifiersByProduct[mod.product_id].push(mod);
    }
  }

  // Variantes (solo si algún producto las tiene — moda / indumentaria).
  // Combo: un componente puede venderse por variante (armo por unidad), así
  // que también se cargan las de los productos miembros de combos.
  const variantProductSet = new Set<string>(
    [...(offers?.filter((o: any) => o.has_variants).map((o: any) => o.id) || []), ...comboMemberIds]
  );
  const variantProductIds = [...variantProductSet];
  let allVariants: any[] = [];
  if (variantProductIds.length > 0) {
    try {
      allVariants = await queryMany<any>(
        `SELECT * FROM product_variants WHERE product_id = ANY($1) ORDER BY position ASC`,
        [variantProductIds]
      );
    } catch {
      allVariants = [];
    }
  }
  const variantsByProduct: Record<string, any[]> = {};
  if (allVariants) {
    for (const v of allVariants) {
      if (!variantsByProduct[v.product_id]) variantsByProduct[v.product_id] = [];
      variantsByProduct[v.product_id].push(v);
    }
  }

  let allProductImages: any[] = [];
  // Galería product_images: se carga para TODOS los productos del local
  // (antes solo para los que tenían variantes y los simples perdían su
  // galería aunque existiera). Solo moda la usa hoy; gastro sigue igual
  // porque su rama ya contempla oImages opcional.
  const galleryProductIds = productIds;
  if (galleryProductIds.length > 0) {
    try {
      allProductImages = await queryMany<any>(
        `SELECT * FROM product_images WHERE product_id = ANY($1) ORDER BY position ASC`,
        [galleryProductIds]
      );
    } catch {
      allProductImages = [];
    }
  }
  const imagesByProduct: Record<string, any[]> = {};
  if (allProductImages) {
    for (const img of allProductImages) {
      if (!imagesByProduct[img.product_id]) imagesByProduct[img.product_id] = [];
      imagesByProduct[img.product_id].push(img);
    }
  }

  // Helper: precio mínimo/máximo entre variantes (considerando promo), y mayor descuento
  function variantRange(vars: any[]) {
    const prices = vars.map((x) => (x.promo != null ? Number(x.promo) : Number(x.price)));
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const discounts = vars
      .filter((x) => x.promo != null && Number(x.price) > 0)
      .map((x) => Math.round((1 - Number(x.promo) / Number(x.price)) * 100));
    const best = discounts.length > 0 ? Math.max(...discounts) : null;
    return { min, max, best };
  }

  const v = vendor as any;
  const isModa = v.vertical === "moda";
  const isGastro = v.vertical === "gastronomia";
  const isComercio = v.vertical === "comercio";
  // Retail (moda/comercio): se habla de "catálogo" y productos, no de carta/menú.
  const isCatalog = isModa || isComercio;
  // Blurb visible cuando el comercio no cargó descripción (mismo texto del
  // meta description: rubro + barrio como keywords objetivo).
  const storeHood = neighborhoodLabel(v.neighborhood) || "tu barrio";
  const storeRubro = v.category || verticalSeoName(v.vertical);
  const rubroHeading = rubroLabel(v.category);
  const storeBlurb =
    (typeof v.description === "string" && v.description.trim()) ||
    fallbackVendorBlurb(v.store_name, storeRubro, storeHood);
  // Franjas de reparto (retail): el cliente ve cuándo le llega el pedido.
  // Tolerante a migración sin aplicar (delivery_hours llega undefined).
  let retailSlots: { id: string; label: string; range: string; isToday: boolean; isTomorrow: boolean }[] = [];
  let retailDeliveryOpen: boolean | null = null;
  let retailDeliveryPaused = false;
  let retailPauseMsg: string | null = null;
  if (isCatalog) {
    try {
      const sched = {
        hours: (v.hours as string | null) ?? null,
        delivery_hours: (v.delivery_hours as string | null) ?? null,
        open_override: (v.open_override as boolean | null) ?? null,
        delivery_override: (v.delivery_override as boolean | null) ?? null,
        delivery_paused_until: (v.delivery_paused_until as string | null) ?? null,
        delivery_pause_reason: (v.delivery_pause_reason as string | null) ?? null,
        delivery_extra_days: (v.delivery_extra_days as Record<string, { open?: string | null; close?: string | null }>) ?? null,
      };
      retailSlots = nextDeliverySlots(sched, { timeZone: DELIVERY_TZ, count: 3 });
      retailDeliveryOpen = isDeliveryOpen(sched, { timeZone: DELIVERY_TZ });
      retailDeliveryPaused = isDeliveryPaused(sched);
      retailPauseMsg = retailDeliveryPaused ? deliveryPauseClientMessage(sched.delivery_pause_reason) : null;
    } catch {
      retailSlots = [];
      retailDeliveryOpen = null;
    }
  }
  // Precios por volumen (packs combinables): gastronomía, comercios de
  // barrio y moda. El servidor los calcula sin gate vertical; acá se decide
  // si el micrositio los muestra (badges, PackCards, PackSheet).
  const showVolume = isGastro || isComercio || isModa;

  const norm = (s: string | null) => (s || "").toLowerCase().trim();
  type Section = { name: string; items: any[] };
  const sections: Section[] = [];
  // Solo-promo: sale en la sección Promo, no en el menú (tolerante a
  // migración sin aplicar: promo_only llega undefined y no excluye).
  // Los combos tienen su propia sección: no se duplican en el menú ni promo.
  // Presentaciones (hijas) no se muestran como cards sueltas: se agrupan bajo
  // la raíz (parent_id). Si la raíz no existe (huérfana), se muestra sola.
  const offerIsChild = (o: any) => o.parent_id != null && (offersNoCombos || []).some((r: any) => r.id === o.parent_id);
  const menuOffers = (offersNoCombos || []).filter((o: any) => o.promo_only !== true && !offerIsChild(o));
  // Adjuntar presentaciones (hijas) a la raíz para el picker del micrositio.
  const presentationsByRoot = new Map<string, any[]>();
  for (const o of offersNoCombos || []) {
    if (o.parent_id && (offersNoCombos || []).some((r: any) => r.id === o.parent_id)) {
      const arr = presentationsByRoot.get(String(o.parent_id)) || [];
      arr.push(o);
      presentationsByRoot.set(String(o.parent_id), arr);
    }
  }
  for (const o of menuOffers) {
    const pres = presentationsByRoot.get(String(o.id));
    if (pres && pres.length > 0) {
      (o as any).presentations = pres.sort((a, b) => (Number(a.presentation_qty) || 0) - (Number(b.presentation_qty) || 0));
    }
  }
  // Promo (criterio OR): precio promo o marcado promo_only. Descuentos
  // reales primero, promo_only sin descuento después.
  const promos = (offersNoCombos || [])
    .filter((o: any) => (o.promo_price != null || o.promo_only === true) && !offerIsChild(o))
    .sort((a: any, b: any) => discountOf(b) - discountOf(a));
  // Packs multi-producto (para CTA + sección). Se calcula tras volumeGroups.
  if (cats && cats.length > 0) {
    const used = new Set<string>();
    for (const c of cats as any[]) {
      const items = menuOffers?.filter((o: any) => norm(o.category) === norm(c.name)) || [];
      if (items.length) {
        sections.push({ name: c.name, items });
        used.add(norm(c.name));
      }
    }
    const leftovers = menuOffers?.filter((o: any) => !used.has(norm(o.category))) || [];
    if (leftovers.length) sections.push({ name: "Otros", items: leftovers });
  } else if (menuOffers?.length) {
    sections.push({ name: isCatalog ? "Catálogo" : "Menú", items: menuOffers });
  }
  // Carta solo-QR: el menú/catálogo solo se ve por QR (/carta). En el
  // micrositio público se ocultan secciones, promos y packs: queda info,
  // contacto y reseñas. En preview se muestra todo para verificar (con
  // aviso en el banner), porque el dueño arma la tienda ahí.
  // Tolerante a migración sin aplicar (undefined = público, como antes).
  const cartaQrOnly = (v.carta_visibility ?? "public") !== "public";
  const menuHidden = cartaQrOnly && !preview;
  if (menuHidden) {
    sections.length = 0;
    promos.length = 0;
  }

  // Precios por volumen (gastro + comercio): grupos + tramos para badges y espejo.
  // Tolerante a tabla sin migrar.
  let volumeGroups: any[] = [];
  // Nombres de productos para comunicar "se combina con" (Fase combinables).
  const nameById = new Map((offers || []).map((o: any) => [String(o.id), String(o.name)]));
  const unitById = new Map((offers || []).map((o: any) => [String(o.id), String(o.unit || "unidad")]));
  // Detalle para el cartel "Armá tu pack" (foto + precio para quick-add).
  const detailById = new Map(
    (offers || []).map((o: any) => [
      String(o.id),
      { id: String(o.id), name: String(o.name), image: o.image_url || null, price: Number(o.price) || 0 },
    ])
  );
  if (showVolume) {
    try {
      const gRows: any[] = await queryMany<any>(
        `SELECT id, name, product_ids, combine_promo, combine_cash, extras_mode
         FROM volume_groups WHERE vendor_id = $1 AND active = true ORDER BY position ASC, created_at ASC`,
        [vendor.id]
      );
      if (gRows && gRows.length > 0) {
        const tRows: any[] = await queryMany<any>(
          `SELECT group_id, min_qty, kind, value FROM volume_tiers WHERE group_id = ANY($1) ORDER BY min_qty ASC`,
          [gRows.map((g: any) => g.id)]
        );
        const tiersByGroup: Record<string, any[]> = {};
        for (const t of tRows || []) {
          if (t.kind !== "fixed_total" && t.kind !== "percent_off" && t.kind !== "unit_price") continue;
          (tiersByGroup[t.group_id] ||= []).push({
            minQty: Number(t.min_qty),
            kind: t.kind,
            value: Number(t.value),
          });
        }
        volumeGroups = gRows
          .map((g: any) => {
            const ids = Array.isArray(g.product_ids) ? g.product_ids.map(String) : [];
            return {
              id: g.id,
              name: g.name,
              productIds: ids,
              combinePromo: g.combine_promo === true,
              combineCash: g.combine_cash === true,
              extrasIncluded: g.extras_mode === "included",
              tiers: tiersByGroup[g.id] || [],
              scale: ids.length > 0 && ids.every((id: string) => unitById.get(id) === "kg") ? 1000 : 1,
              memberNames: ids.map((id: string) => nameById.get(id)).filter(Boolean),
              members: ids.map((id: string) => detailById.get(id)).filter(Boolean),
            };
          })
          .filter((g: any) => g.productIds.length > 0 && g.tiers.length > 0);
      }
    } catch {
      volumeGroups = [];
    }
  }
  // Packs multi-producto (para CTA + sección).
  const packGroups = (volumeGroups || []).filter(
    (g: any) => (g.productIds || []).length > 1 && (g.tiers || []).length > 0
  );
  // Zonas de reparto propias (modo zones). Tolerante a migración sin aplicar.
  let deliveryZones: { id: string; name: string; description: string | null; fee: number }[] = [];
  if ((v as any).delivery_mode === "zones") {
    try {
      const zrows = await queryMany<any>(
        `SELECT id, name, description, fee FROM delivery_zones
         WHERE vendor_id = $1 AND active = true
         ORDER BY position ASC, created_at ASC LIMIT 3`,
        [v.id]
      );
      deliveryZones = (zrows || []).map((z: any) => ({
        id: String(z.id),
        name: String(z.name ?? ""),
        description: z.description != null ? String(z.description) : null,
        fee: Number(z.fee) || 0,
      }));
    } catch {
      deliveryZones = [];
    }
  }

  // Zonas extendidas del catálogo del portal (Portal 659 Envíos). Tolerante
  // a migración sin aplicar: sin ellas, el checkout no las muestra.
  let shipZones: { id: string; name: string; description: string | null; price: number; etaDays: number; carrierName: string | null }[] = [];
  try {
    const srows = await queryMany<any>(
      `SELECT sz.id, sz.name, sz.description, sz.eta_days, c.name AS carrier_name,
              COALESCE(vsz.fee_override, sz.price) AS price
       FROM vendor_ship_zones vsz
       JOIN shipping_zones sz ON sz.id = vsz.shipping_zone_id
       LEFT JOIN carriers c ON c.id = sz.carrier_id
       WHERE vsz.vendor_id = $1 AND vsz.active = true AND sz.active = true
       ORDER BY sz.position ASC, sz.created_at ASC`,
      [v.id]
    );
    shipZones = (srows || []).map((z: any) => ({
      id: String(z.id),
      name: String(z.name ?? ""),
      description: z.description != null ? String(z.description) : null,
      price: Number(z.price) || 0,
      etaDays: Number(z.eta_days) || 0,
      carrierName: z.carrier_name != null ? String(z.carrier_name) : null,
    }));
  } catch {
    shipZones = [];
  }

  const isService = v.vertical === "servicio" || v.vertical === "estetica" || v.vertical === "salud" || v.vertical === "taller";
  const isEstetica = v.vertical === "estetica" || v.vertical === "salud";
  const isSalud = v.vertical === "salud";
  const isTaller = v.vertical === "taller";
  const isHybrid = isEstetica || isTaller;
  // Catálogo de servicios + profesionales (estética): turnera por servicio
  // con duración y agenda por profesional. Tolerante a migración sin aplicar.
  let esteticaServices: { id: string; name: string; deposit_amount: number | null; duration_min: number | null; price: number | null; price_from: number | null; price_to: number | null; featured_today?: boolean | null; require_deposit: boolean | null; deposit_hours: number | null; image_url: string | null; category: string | null; description: string | null }[] = [];
  let esteticaStaff: { id: string; name: string; photo_url: string | null; bio: string | null }[] = [];
  let esteticaLocations: { id: string; name: string; address: string | null }[] = [];
  let esteticaPacks: { id: string; name: string; sessions_total: number | null; price: number | null }[] = [];
  let esteticaMpConnected = false;
  // Giftcards retail (comercio/moda): montos fijos + MP conectado.
  const isRetailGift = v.vertical === "moda" || v.vertical === "comercio";
  let retailGiftCards: { id: string; name: string; price: number; image_url: string | null }[] = [];
  if (isRetailGift) {
    // Las giftcards son los productos marcados isGiftProduct (se excluyeron
    // del catálogo): cada uno = un monto de la tarjeta de regalo.
    retailGiftCards = giftProducts.map((g: any) => ({
      id: String(g.id),
      name: String(g.name),
      price: Number(g.price),
      promo_price: null,
      image_url: g.image_url != null ? String(g.image_url) : null,
    }));
  }
  // Gate de la sección Tarjeta de regalo (comercio/moda con menú visible).
  const showGiftSection = isRetailGift && !menuHidden && retailGiftCards.length > 0;
  if (isHybrid) {
    try {
      // Cascade tolerante a migraciones sin aplicar: se prueba de la query
      // más completa (destacado + precio "desde" + foto + categoría) a la
      // más básica; la primera que no falle gana.
      const sQueries = [
        `SELECT id, name, deposit_amount, duration_min, price, price_from, price_to, featured_today, require_deposit, deposit_hours, image_url, category, description FROM services WHERE vendor_id = $1 AND active = true ORDER BY featured_today DESC, position ASC, name ASC`,
        `SELECT id, name, deposit_amount, duration_min, price, price_from, price_to, require_deposit, deposit_hours, image_url, category, description FROM services WHERE vendor_id = $1 AND active = true ORDER BY position ASC, name ASC`,
        `SELECT id, name, deposit_amount, duration_min, price, require_deposit, deposit_hours, image_url, category FROM services WHERE vendor_id = $1 AND active = true ORDER BY position ASC, name ASC`,
        `SELECT id, name, deposit_amount, duration_min, price, require_deposit, deposit_hours FROM services WHERE vendor_id = $1 AND active = true ORDER BY position ASC, name ASC`,
        `SELECT id, name, deposit_amount, duration_min, price FROM services WHERE vendor_id = $1 AND active = true ORDER BY position ASC, name ASC`,
        `SELECT id, name, deposit_amount, duration_min FROM services WHERE vendor_id = $1 AND active = true ORDER BY position ASC, name ASC`,
      ];
      let srows: any[] | null = null;
      for (const sql of sQueries) {
        srows = await queryMany<any>(sql, [v.id]).catch(() => null);
        if (srows) break;
      }
      esteticaServices = (srows || []).map((s: any) => ({
        id: String(s.id),
        name: String(s.name ?? ""),
        deposit_amount: s.deposit_amount != null ? Number(s.deposit_amount) : null,
        duration_min: s.duration_min != null ? Number(s.duration_min) : null,
        price: s.price != null ? Number(s.price) : null,
        price_from: s.price_from != null ? Number(s.price_from) : null,
        price_to: s.price_to != null ? Number(s.price_to) : null,
        featured_today: s.featured_today === true,
        require_deposit: s.require_deposit === true,
        deposit_hours: s.deposit_hours != null ? Number(s.deposit_hours) : null,
        image_url: typeof s.image_url === "string" && s.image_url ? s.image_url : null,
        category: typeof s.category === "string" && s.category.trim() ? s.category.trim() : null,
        description: typeof s.description === "string" && s.description.trim() ? s.description.trim().slice(0, 2000) : null,
      }));
    } catch { esteticaServices = []; }
    try {
      const trows = await queryMany<any>(
        `SELECT id, name, photo_url, bio FROM estetica_staff WHERE vendor_id = $1 AND active = true ORDER BY position ASC, name ASC`,
        [v.id]
      ).catch(() =>
        queryMany<any>(
          `SELECT id, name FROM estetica_staff WHERE vendor_id = $1 AND active = true ORDER BY position ASC, name ASC`,
          [v.id]
        )
      );
      esteticaStaff = (trows || []).map((t: any) => ({
        id: String(t.id),
        name: String(t.name ?? ""),
        photo_url: typeof t.photo_url === "string" && t.photo_url ? t.photo_url : null,
        bio: typeof t.bio === "string" && t.bio.trim() ? t.bio.trim() : null,
      }));
    } catch { esteticaStaff = []; }
    try {
      const lrows = await queryMany<any>(
        `SELECT id, name, address FROM estetica_locations WHERE vendor_id = $1 AND active = true ORDER BY position ASC, name ASC`,
        [v.id]
      );
      esteticaLocations = (lrows || []).map((l: any) => ({ id: String(l.id), name: String(l.name ?? ""), address: l.address != null ? String(l.address) : null }));
    } catch { esteticaLocations = []; }
    try {
      const prows = await queryMany<any>(
        `SELECT id, name, sessions_total, price FROM service_packs WHERE vendor_id = $1 AND active = true ORDER BY name ASC`,
        [v.id]
      );
      esteticaPacks = (prows || []).map((p: any) => ({
        id: String(p.id),
        name: String(p.name ?? ""),
        sessions_total: p.sessions_total != null ? Number(p.sessions_total) : null,
        price: p.price != null ? Number(p.price) : null,
      }));
    } catch { esteticaPacks = []; }
    try {
      const { isMpEnabled } = await import("@/lib/mp-oauth");
      esteticaMpConnected = isMpEnabled() && (v as any).mp_user_id != null;
    } catch { esteticaMpConnected = false; }
  }
  // Tope de solicitudes alcanzado: no se muestran los formularios (el POST
  // devuelve 429 igual). Solo aplica si la migración de tope está aplicada.
  let serviceQuotaFull = false;
  if (isService) {
    try {
      const quota = await getServiceQuota(v.id);
      serviceQuotaFull = quota.limit != null && quota.used >= quota.limit;
    } catch { /* sin migración: se muestran igual */ }
  }
  // Recargo de urgencia (plan Oficios): se muestra solo si el plan lo habilita.
  const urgentSurcharge =
    isService && v.urgent_enabled && v.urgent_surcharge_pct != null && Number(v.urgent_surcharge_pct) > 0 && effectivePlan.can("urgent")
      ? Number(v.urgent_surcharge_pct)
      : null;
  // Venta online apagada (gastro/retail): la carta SIGUE visible pero sin
  // carrito — cada producto muestra "Consultar por WhatsApp". La tarjeta de
  // solo-contacto aparece únicamente cuando todavía no hay carta cargada.
  const noCart = !acceptsCart && (isGastro || isCatalog);
  // Vidriera (comercio): grilla visual estilo moda. Solo si el catálogo es
  // simple (sin packs, sin peso y sin variantes con modificadores — la
  // tarjeta no entiende esos casos); si no, se fuerza lista.
  const wantVidriera = isComercio && (v as any).storefront_layout === "vidriera";
  const hasComplexCatalog = (offers || []).some(
    (o: any) =>
      Number(o.pack_size) >= 2 ||
      o.unit === "kg" ||
      ((o.has_variants === true) &&
        (variantsByProduct[o.id]?.length || 0) > 0 &&
        (modifiersByProduct[o.id]?.length || 0) > 0)
  );
  const useCards = isModa || (wantVidriera && !hasComplexCatalog);
  const vendorBrief = {
    id: v.id,
    slug: v.slug,
    storeName: v.store_name,
    logoUrl: (v as any).logo_url != null ? String((v as any).logo_url) : null,
    whatsapp: v.whatsapp || "",
    vertical: v.vertical,
    deliveryFee: v.delivery_fee != null ? Number(v.delivery_fee) : null,
    freeDeliveryMin: v.free_delivery_min != null ? Number(v.free_delivery_min) : null,
    deliveryOptions: v.delivery_options || "ambos",
    paymentMethods: v.payment_methods || null,
    deliveryMode: ((v as any).delivery_mode === "zones" ? "zones" : "flat") as "flat" | "zones",
    deliveryAreaText: (v as any).delivery_area_text != null ? String((v as any).delivery_area_text) : null,
    deliveryZones,
    shipZones,
    cashDiscountPct:
      String(v.payment_methods || "")
        .split(",")
        .map((s: string) => s.trim())
        .includes("Efectivo") && Number(v.cash_discount_pct) > 0
        ? Number(v.cash_discount_pct)
        : null,
    hours: (v as any).hours != null ? String((v as any).hours) : null,
    openOverride: (v as any).open_override === true ? true : (v as any).open_override === false ? false : null,
    acceptOrdersWhenClosed: (v as any).accept_orders_when_closed === true,
    // Pesables: múltiplo de venta y peso mínimo (0/NULL = libre/sin mínimo).
    weightStepKg: Number((v as any).weight_step_kg) > 0 ? Number((v as any).weight_step_kg) : null,
    weightMinKg: Number((v as any).weight_min_kg) > 0 ? Number((v as any).weight_min_kg) : null,
    volumeGroups,
  };
  const waNumber = (v.whatsapp || "").replace(/[^0-9]/g, "");
  const waText = isService
    ? `Hola ${v.store_name}! Quiero consultar por tu servicio. Vengo de Portal 659.`
    : `Hola ${v.store_name}! Quiero hacer un pedido. Vengo de Portal 659.`;
  const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(waText)}`;

  const reviewsInfo = await queryMany<{ rating: number }>(
    `SELECT rating FROM reviews WHERE vendor_id = $1`,
    [v.id]
  );
  const reviewCount = reviewsInfo?.length || 0;
  const avgRating = reviewCount > 0
    ? reviewsInfo!.reduce((s: number, r: any) => s + Number(r.rating), 0) / reviewCount
    : null;

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar";
  const hood = neighborhoodLabel(v.neighborhood);
  const jsonLd = [
    // Negocio local: tipo por vertical, dirección real, geo, horarios, rating.
    vendorJsonLd({ siteUrl, vendor: v, avgRating, reviewCount }),
    // Migas de pan (Inicio › rubro › comercio) para el resultado en Google.
    breadcrumbJsonLd([
      { name: "Inicio", url: siteUrl },
      { name: hood ? `${verticalSeoName(v.vertical)} en ${hood}` : "Comercios", url: hood ? `${siteUrl}/buscar?vertical=${encodeURIComponent(v.vertical || "")}` : `${siteUrl}/buscar` },
      { name: v.store_name, url: `${siteUrl}/tienda/${v.slug}` },
    ]),
  ];

  return (
    <main className="pv2 pb-28 overflow-x-clip" data-vendor-id={vendor.id}>
      {preview && <PreviewBanner menuQrOnly={cartaQrOnly} catalog={isCatalog} />}
      {preview && <PreviewSessionSync vendorId={vendor.id} token={previewToken} />}
      <ScrollToMenu />
      <ScrollToProduct />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      {/* Store Header: hero con info superpuesta + grid de cards + tags */}
      <StoreHeader
        vendor={v}
        planBadge={planBadge}
        acceptsCart={acceptsCart}
        isService={isService}
        isModa={isModa}
        isCatalog={isCatalog}
        isGastro={isGastro}
        menuHidden={menuHidden}
        offersCount={offers?.length || 0}
        avgRating={avgRating}
        reviewCount={reviewCount}
        storeBlurb={storeBlurb}
        waUrl={waUrl}
        waNumber={waNumber}
          retailSlots={retailSlots}
          retailDeliveryOpen={retailDeliveryOpen}
          retailDeliveryPaused={retailDeliveryPaused}
          retailPauseMsg={retailPauseMsg}
          deliveryCoordinar={(v as any).delivery_coordinar === true}
        isEstetica={isHybrid}
        urgentSurcharge={urgentSurcharge}
      />

      {/* Barra de marca fija (solo mobile): aparece al scrollear más allá del header */}
      <StickyStoreBar logoUrl={v.logo_url} storeName={v.store_name} />

      <div className="container mx-auto px-4 max-w-4xl">

        {/* Gallery */}
        {gallery && gallery.length > 0 && (
          <StoreGallery items={gallery} title={isService ? "Trabajos realizados" : "Galería"} />
        )}

        {/* Service sections */}
        {isService ? (
          <>
            <div className="pv2-card p-8 text-center mb-6">
              <h2 className="pv2-title text-2xl mb-2">
                {rubroHeading || (isTaller ? "Taller del barrio" : isSalud ? "Bienestar del barrio" : isEstetica ? "Estética del barrio" : "Servicio del barrio")}
              </h2>
              {v.services_list && (
                <p className="pv2-subtitle max-w-md mx-auto mb-2">
                  {v.services_list}
                </p>
              )}
              {v.service_area && (
                <p className="pv2-subtitle text-sm max-w-md mx-auto mb-1">
                  Zona: {v.service_area}
                </p>
              )}
              {isHybrid && esteticaLocations.length > 0 && (
                <div className="flex flex-wrap justify-center gap-1.5 max-w-md mx-auto mb-2">
                  {esteticaLocations.map((l) => (
                    <span key={l.id} className="pv2-chip pv2-chip-muted">
                      <MapPin className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                      {l.name}{l.address ? ` · ${l.address}` : ""}
                    </span>
                  ))}
                </div>
              )}
              {!isHybrid && v.free_estimate && (
                <p className="pv2-chip mx-auto mb-4 w-fit">
                  Presupuesto sin compromiso
                </p>
              )}
              {!isHybrid && v.urgent_enabled && (
                <p className="pv2-chip mx-auto mb-4 w-fit">
                  <AlertTriangle className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                  Urgencias 24 h{urgentSurcharge != null ? ` (+${urgentSurcharge} %)` : ""}
                </p>
              )}
              {!isHybrid && !v.services_list && (
                <p className="pv2-subtitle max-w-md mx-auto">
                  Este comercio ofrece un servicio en el barrio. Completá el formulario o escribile por WhatsApp.
                </p>
              )}
            </div>

            {v.accepting_quotes && !serviceQuotaFull && !isHybrid && (
              <div className="pv2-card p-6 mb-6">
                <h3 className="pv2-title text-lg mb-4 flex items-center gap-2">
                  <ClipboardList className="h-5 w-5 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
                  Solicitar presupuesto
                </h3>
                <QuoteForm
                  vendorId={v.id}
                  vendorName={v.store_name}
                  servicesList={v.services_list}
                  estetica={false}
                  prefEnabled={v.quote_pref_enabled !== false}
                  prefDays={Array.isArray(v.quote_days) ? v.quote_days : undefined}
                  prefSlots={Array.isArray(v.quote_slots) ? v.quote_slots : undefined}
                />
              </div>
            )}

            {!serviceQuotaFull && v.bookings_enabled !== false && (
            <div id="reservar-turno" className="pv2-card p-6 mb-6 scroll-mt-24">
              <h3 className="pv2-title text-lg mb-4 flex items-center gap-2">
                <CalendarDays className="h-5 w-5 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
                Reservar turno
              </h3>
              {isHybrid && esteticaServices.length > 0 && (
                <EsteticaServicesSection
                  services={esteticaServices}
                  vendorId={v.id}
                  vendorName={v.store_name}
                  staffOptions={esteticaStaff.length > 0 ? esteticaStaff : undefined}
                  locationOptions={esteticaLocations.length > 0 ? esteticaLocations : undefined}
                  cancelPolicy={typeof v.cancel_policy_text === "string" && v.cancel_policy_text.trim() ? v.cancel_policy_text.trim() : null}
                  cancelRefundsDeposit={(v as any).cancel_refunds_deposit !== false}
                  cancelHours={(v as any).cancel_hours != null ? Number((v as any).cancel_hours) : 24}
                  equipment={isTaller}
                />
              )}
              {isHybrid && esteticaStaff.some((t) => t.photo_url || t.bio) && (
                <div className="mb-5">
                  <h4 className="pv2-title text-base mb-2 flex items-center justify-center gap-2">
                    <Users className="h-4 w-4 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
                    Nuestro equipo
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {esteticaStaff.map((t) => (
                      <div key={t.id} className="pv2-card p-3 text-center">
                        <div className="h-16 w-16 rounded-full overflow-hidden mx-auto bg-muted">
                          <ProductImage src={t.photo_url} name={t.name} vertical={isTaller ? "taller" : "estetica"} alt={t.name} className="w-full h-full object-cover" />
                        </div>
                        <p className="font-semibold text-sm mt-2 truncate">{t.name}</p>
                        {t.bio && <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{t.bio}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(!isHybrid || esteticaServices.length === 0) && (
                <BookingForm
                  vendorId={v.id}
                  vendorName={v.store_name}
                  services={isHybrid && esteticaServices.length > 0 ? undefined : offers?.map((o: any) => ({ id: o.id, name: o.name }))}
                  serviceOptions={isHybrid && esteticaServices.length > 0 ? esteticaServices : undefined}
                  staffOptions={isHybrid && esteticaStaff.length > 0 ? esteticaStaff : undefined}
                  locationOptions={isHybrid && esteticaLocations.length > 0 ? esteticaLocations : undefined}
                  cancelPolicy={typeof v.cancel_policy_text === "string" && v.cancel_policy_text.trim() ? v.cancel_policy_text.trim() : null}
                  cancelRefundsDeposit={(v as any).cancel_refunds_deposit !== false}
                  cancelHours={(v as any).cancel_hours != null ? Number((v as any).cancel_hours) : 24}
                  equipment={isTaller}
                />
              )}
            </div>
            )}

            {serviceQuotaFull && (
              <div className="pv2-card p-6 mb-6 text-center">
                <p className="pv2-title text-sm">Este profesional completó sus solicitudes online del mes.</p>
                <p className="pv2-subtitle text-sm mt-1">Escribile directo por WhatsApp</p>
              </div>
            )}

            {/* Productos del centro (estética): cosmética y accesorios con carrito */}
            {isEstetica && acceptsCart && sections.length > 0 && (
              <>
                <h2 className="pv2-title text-2xl mt-6 mb-4 flex items-center gap-2">
                  <ShoppingBag className="h-6 w-6 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
                  Productos
                </h2>
                {promos.length > 0 && (
                  <PromoSection
                    items={promos}
                    vendor={vendorBrief}
                    modifiersByProduct={modifiersByProduct}
                    variantsByProduct={variantsByProduct}
                    imagesByProduct={imagesByProduct}
                    acceptsCart={acceptsCart}
                    consultHref={waUrl}
                  />
                )}
                {comboOffers.length > 0 && (
                  <ComboSection
                    items={comboOffers}
                    membersByCombo={comboMembersByCombo}
                    vendor={vendorBrief}
                    modifiersByProduct={modifiersByProduct}
                    variantsByProduct={variantsByProduct}
                    imagesByProduct={imagesByProduct}
                    acceptsCart={acceptsCart}
                    consultHref={waUrl}
                  />
                )}
                {sections.map((s, i) => (
                  <section key={s.name} id={`seccion-${i}`} className="mb-10">
                    <h3 className="pv2-title text-xl mb-4 border-b border-border pb-2">
                      {s.name}
                    </h3>
                    <div className="space-y-3">
                      {s.items.map((o: any) => (
                        <div key={o.id} id={`product-${o.id}`} data-pname={String(o.name).toLowerCase()} className="scroll-mt-24">
                          <GastroProductRow
                            product={o}
                            vendor={vendorBrief}
                            modifiers={modifiersByProduct[o.id] || []}
                            acceptsCart={acceptsCart}
                            consultHref={waUrl}
                            images={imagesByProduct[o.id] || []}
                          />
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </>
            )}

            {/* Packs de sesiones y giftcards (estética): compra online con MP */}
            {isEstetica && !menuHidden && (
              <div className="mt-6 mb-6 space-y-4">
                {esteticaPacks.length > 0 && (
                  <>
                    <h2 className="pv2-title text-2xl flex items-center gap-2">
                      <Ticket className="h-6 w-6 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
                      Packs de sesiones
                    </h2>
                    <p className="pv2-subtitle text-sm -mt-2">
                      Los pagás online y las sesiones quedan a tu nombre para usar en tus turnos.
                    </p>
                    <div className="grid sm:grid-cols-2 gap-3">
                      {esteticaPacks.map((p) => (
                        <PackBuyCard
                          key={p.id}
                          vendorId={v.id}
                          pack={p}
                          mpConnected={esteticaMpConnected}
                          waUrl={`https://wa.me/${waNumber}?text=${encodeURIComponent(`Hola ${v.store_name}! Quiero el pack ${p.name}. Vengo de Portal 659.`)}`}
                        />
                      ))}
                    </div>
                  </>
                )}
                <h2 className="pv2-title text-2xl flex items-center gap-2">
                  <Gift className="h-6 w-6 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
                  Giftcards
                </h2>
                <div className="grid sm:grid-cols-2 gap-3">
                  <GiftcardBuyCard vendorId={v.id} mpConnected={esteticaMpConnected} waUrl={waUrl} />
                </div>
              </div>
            )}

            {/* Consultanos (estética): al final, colapsado salvo sin servicios */}
            {isHybrid && v.accepting_quotes && !serviceQuotaFull && (
              <details
                className="pv2-card mt-6 mb-6 group"
                open={esteticaServices.length === 0}
              >
                <summary className="cursor-pointer list-none p-6 pv2-title text-lg flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <MessageCircle className="h-5 w-5 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
                    Consultanos
                  </span>
                  <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" strokeWidth={2} aria-hidden="true" />
                </summary>
                <div className="px-6 pb-6">
                  <p className="pv2-subtitle text-sm mb-4">
                    ¿No encontrás lo que buscás? Escribinos y te asesoramos.
                  </p>
                  <QuoteForm
                    vendorId={v.id}
                    vendorName={v.store_name}
                    servicesList={v.services_list}
                    estetica={isEstetica}
                    prefEnabled={v.quote_pref_enabled !== false}
                    prefDays={Array.isArray(v.quote_days) ? v.quote_days : undefined}
                    prefSlots={Array.isArray(v.quote_slots) ? v.quote_slots : undefined}
                  />
                </div>
              </details>
            )}
          </>
        ) : (noCart || menuHidden) && sections.length === 0 ? (
          <>
            {/* Destacado hoy: se muestra aunque el menú esté oculto */}
            {((offers || []).filter((o: any) => o.featured_today) as any[]).length > 0 && (
              <section className="mt-6 mb-6">
                <h2 className="pv2-title text-2xl mb-3 flex items-center gap-2">
                  <Star className="h-6 w-6 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
                  La oferta de hoy
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {((offers || []).filter((o: any) => o.featured_today) as any[]).map((o: any) => (
                    <div key={o.id} className="pv2-card p-4 flex items-center gap-3">
                      <div className="h-16 w-16 rounded-xl overflow-hidden flex-shrink-0 bg-muted">
                        {o.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={o.image_url} alt={o.name} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <Star className="h-8 w-8 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="pv2-title text-sm leading-tight truncate">{o.name}</p>
                        {o.price != null && (
                          <p className="pv2-price text-base mt-1">
                            ${Number(o.price).toLocaleString("es-AR")}
                          </p>
                        )}
                        {waNumber && (
                          <a
                            href={`https://wa.me/${waNumber}?text=${encodeURIComponent(`Hola! Me interesa ${o.name}`)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-block mt-1 text-xs text-green-600 font-medium hover:underline"
                          >
                            Consultar por WhatsApp →
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {/* Solo contacto sin carta cargada: tarjeta de contacto directa */}
            <div className="pv2-card p-8 text-center mt-6 mb-6">
              <h2 className="pv2-title text-2xl mb-2">
                Contactanos directo
              </h2>
              <p className="pv2-subtitle max-w-md mx-auto mb-2">
                {v.description || "Este local atiende por WhatsApp. Escribinos y te respondemos a la brevedad."}
              </p>
              {v.hours && (
                <div className="mb-4">
                  <WeeklyHours hours={v.hours} openNow={isStoreOpen(v as any)} />
                </div>
              )}
              {v.address && (
                <p className="pv2-subtitle text-sm max-w-md mx-auto mb-4 flex items-center justify-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                  {v.address}
                </p>
              )}
              {waNumber ? (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-full bg-green-500 text-white px-6 py-3 text-sm font-bold hover:bg-green-600 transition-colors"
                >
                  <MessageCircle className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  Escribir por WhatsApp
                </a>
              ) : (
                <p className="text-sm text-muted-foreground">Tel: {v.phone || v.whatsapp || "—"}</p>
              )}
            </div>
          </>
        ) : (
          <>
            {/* Menu sections */}
            <h2 id="menu" className="pv2-title text-2xl mt-6 mb-4 scroll-mt-[152px] sm:scroll-mt-16">{isCatalog ? "Catálogo" : "Menú"}</h2>
            {showVolume && acceptsCart && packGroups.length > 0 && (
              <a
                href="#packs"
                className="pv2-card flex items-center justify-between gap-3 px-4 py-3 mb-4 active:scale-[0.99]"
              >
                <span className="min-w-0">
                  <span className="pv2-title block text-sm flex items-center gap-1.5">
                    {isModa ? (
                      <Package className="h-4 w-4 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
                    ) : (
                      <Snowflake className="h-4 w-4 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
                    )}
                    {isModa ? "Llevá más, pagá menos" : "Armá tu pack a precio conveniente"}
                  </span>
                  <span className="pv2-subtitle block text-xs mt-0.5">{isModa ? "Combinando prendas y accesorios del pack" : "Elegí tus gustos entre los combinables"}</span>
                </span>
                <span aria-hidden="true" className="pv2-icon-accent font-bold flex-shrink-0">↓</span>
              </a>
            )}
            {promos.length > 0 && (
              <PromoSection
                items={promos}
                vendor={vendorBrief}
                modifiersByProduct={modifiersByProduct}
                variantsByProduct={variantsByProduct}
                imagesByProduct={imagesByProduct}
                acceptsCart={acceptsCart}
                consultHref={waUrl}
              />
            )}
            {comboOffers.length > 0 && (
              <ComboSection
                items={comboOffers}
                membersByCombo={comboMembersByCombo}
                vendor={vendorBrief}
                modifiersByProduct={modifiersByProduct}
                variantsByProduct={variantsByProduct}
                imagesByProduct={imagesByProduct}
                acceptsCart={acceptsCart}
                consultHref={waUrl}
              />
            )}
            {sections.length === 0 ? (
              <p className="pv2-subtitle text-center py-12">
                Este local todavía no cargó {isCatalog ? "su catálogo" : "su menú"}.
              </p>
            ) : (
              <>
                {sections.length > 0 && <CategoryNav sections={sections} catalog={isCatalog} />}
                {sections.map((s, i) => (
                  <section key={s.name} id={`seccion-${i}`} className="mb-10 scroll-mt-[184px] sm:scroll-mt-24">
                    <h3 className="pv2-title text-xl mb-4 border-b border-border pb-2">
                      {s.name}
                    </h3>
                    <div className={useCards ? "grid grid-cols-2 sm:grid-cols-3 gap-3" : "space-y-3"}>
                      {s.items.map((o: any) => {
                        if (useCards) {
                          // Presentaciones: una card con selector de tamaño.
                          if (Array.isArray((o as any).presentations) && (o as any).presentations.length > 0) {
                            return (
                              <div key={o.id} id={`product-${o.id}`} data-pname={String(o.name).toLowerCase()} className="scroll-mt-16 sm:scroll-mt-24 col-span-2 sm:col-span-3">
                                <div className="pv2-card p-3 space-y-2">
                                  <div className="flex items-start gap-3">
                                    {o.image_url ? (
                                      <ProductImage src={o.image_url} name={o.name} alt={o.name} className="h-16 w-16 rounded-lg object-cover flex-shrink-0" />
                                    ) : null}
                                    <div className="min-w-0 flex-1">
                                      <p className="pv2-title text-sm leading-tight">{o.name}</p>
                                      {o.description && <p className="pv2-subtitle text-xs line-clamp-2 mt-0.5">{o.description}</p>}
                                    </div>
                                  </div>
                                  <PresentationPicker
                                    root={o}
                                    presentations={(o as any).presentations}
                                    vendor={vendorBrief}
                                    acceptsCart={acceptsCart}
                                    consultHref={waUrl}
                                  />
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div key={o.id} id={`product-${o.id}`} data-pname={String(o.name).toLowerCase()} className="scroll-mt-16 sm:scroll-mt-24">
                              <ProductCard
                                product={o}
                                variants={variantsByProduct[o.id] || []}
                                images={imagesByProduct[o.id] || []}
                                vendor={vendorBrief}
                                modifiers={modifiersByProduct[o.id]}
                                acceptsCart={acceptsCart}
                                consultHref={waUrl}
                              />
                            </div>
                          );
                        }
                        const oVariants = variantsByProduct[o.id] || [];
                        const oImages = imagesByProduct[o.id] || [];
                        // Galería = portada primero + extras (dedup): igual que ProductCard.
                        const _seen = new Set<string>();
                        const oAllImages = [
                          ...(o.image_url ? [{ image_url: o.image_url }] : []),
                          ...oImages,
                        ].filter((im: any) => {
                          const u = im?.image_url;
                          if (!u || _seen.has(u)) return false;
                          _seen.add(u);
                          return true;
                        });
                        if (oVariants.length > 0) {
                          const range = variantRange(oVariants);
                          const totalStock = oVariants.reduce((a, v: any) => a + (v.stock ?? 0), 0);
                          const stockControl = o.stock_control !== false;
                          return (
                            <div
                              key={o.id}
                              id={`product-${o.id}`}
                              data-pname={String(o.name).toLowerCase()}
                              className="pv2-card p-4 space-y-3 scroll-mt-16 sm:scroll-mt-24"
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
                                    <p className="pv2-title text-sm leading-tight">{o.name}</p>
                                    {o.featured_today && <span className="pv2-chip">Hoy</span>}
                                    {oAllImages.length > 1 && (
                                      <span className="pv2-chip pv2-chip-muted">
                                        <Camera className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                                        {oAllImages.length}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 mt-1">
                                    {range.best != null && (
                                      <span className="pv2-chip">
                                        -{range.best}%
                                      </span>
                                    )}
                                    <p className="pv2-price text-base">
                                      {range.min === range.max
                                        ? `$${range.min.toLocaleString("es-AR")}`
                                        : `$${range.min.toLocaleString("es-AR")} – $${range.max.toLocaleString("es-AR")}`}
                                    </p>
                                  </div>
                                  {o.description && (
                                    <p className="text-sm text-muted-foreground mt-1 line-clamp-2">{o.description}</p>
                                  )}
                                </div>
                              </div>
                              <div className="border-t pt-3">
                                {stockControl && totalStock <= 0 ? (
                                  <p className="pv2-chip pv2-chip-muted mx-auto w-fit">Sin stock por el momento</p>
                                ) : !acceptsCart ? (
                                  <a
                                    href={waUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="pv2-btn w-full px-3 py-2 text-sm"
                                  >
                                    Consultar por WhatsApp
                                  </a>
                                ) : (
                                  <VariantSelector
                                    productId={o.id}
                                    name={o.name}
                                    variants={oVariants}
                                    vendor={vendorBrief}
                                    stockControl={o.stock_control !== false}
                                  />
                                )}
                              </div>
                            </div>
                          );
                        }
                        if (Array.isArray((o as any).presentations) && (o as any).presentations.length > 0) {
                          const oAllImages = [
                            ...(o.image_url ? [{ image_url: o.image_url }] : []),
                            ...(imagesByProduct[o.id] || []),
                          ];
                          return (
                            <div key={o.id} id={`product-${o.id}`} data-pname={String(o.name).toLowerCase()} className="pv2-card scroll-mt-24 p-3 space-y-2">
                              <div className="flex items-start gap-3">
                                {oAllImages.length > 0 && (
                                  <div className="h-16 w-16 rounded-lg overflow-hidden flex-shrink-0">
                                    <ProductImage src={oAllImages[0].image_url} name={o.name} alt={o.name} className="w-full h-full object-cover" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="pv2-title text-sm leading-tight">{o.name}</p>
                                  {o.description && <p className="pv2-subtitle text-xs line-clamp-2 mt-0.5">{o.description}</p>}
                                </div>
                              </div>
                              <PresentationPicker
                                root={o}
                                presentations={(o as any).presentations}
                                vendor={vendorBrief}
                                acceptsCart={acceptsCart}
                                consultHref={waUrl}
                              />
                            </div>
                          );
                        }
                        return (
                        <div key={o.id} id={`product-${o.id}`} data-pname={String(o.name).toLowerCase()} className="scroll-mt-24">
                          <GastroProductRow
                            product={o}
                            vendor={vendorBrief}
                            modifiers={modifiersByProduct[o.id] || []}
                            acceptsCart={acceptsCart}
                            consultHref={waUrl}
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
          </>
        )}

        {/* Tarjeta de regalo (comercio/moda): una sola, se elige el monto.
            Fuera del ternario de servicio: vale para todos los verticales
            con venta (el gate filtra por vertical y menú visible). */}
        {showGiftSection && (
          <div className="mt-6 mb-6">
            <h2 className="pv2-title text-2xl mb-1 flex items-center gap-2">
              <Gift className="h-6 w-6 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
              Tarjeta de regalo
            </h2>
            <p className="pv2-subtitle text-sm mb-3">
              Regalá saldo para usar en el local. Elegís el monto y se agrega al pedido como cualquier producto.
            </p>
            <GiftCardPicker
              cards={retailGiftCards}
              vendor={vendorBrief}
              acceptsCart={acceptsCart}
              waUrl={waUrl}
            />
          </div>
        )}

        {/* Packs para armar: un punto de entrada por pack (multi-producto) */}
        {showVolume && acceptsCart && !menuHidden && packGroups.length > 0 && (
          <section id="packs" className="mt-6 mb-10 scroll-mt-[184px] sm:scroll-mt-24">
            <h3 className="pv2-title text-xl mb-3 flex items-center gap-2">
              {isModa ? (
                <Package className="h-5 w-5 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <Snowflake className="h-5 w-5 pv2-icon-accent" strokeWidth={1.8} aria-hidden="true" />
              )}
              {isModa ? "Packs combinables" : "Armá tu pack"}
            </h3>
            <div className="space-y-2">
              {packGroups.map((g: any) => (
                <PackCard key={g.id} group={g} />
              ))}
            </div>
          </section>
        )}
        {showVolume && acceptsCart && volumeGroups.length > 0 && <PackSheetHost groups={volumeGroups} vendor={vendorBrief} modifiersByProduct={modifiersByProduct} />}

        {/* Reviews */}
        <ReviewList vendorId={v.id} />
        <div className="pv2-card p-6 mt-6">
          <ReviewForm vendorId={v.id} vendorName={v.store_name} />
        </div>
      </div>

      {/* Sticky WhatsApp CTA: solo sin carrito (gratis) o para servicios */}
      {waNumber && (!acceptsCart || isService) && (
        <StickyWhatsApp
          url={`https://wa.me/${waNumber}?text=${encodeURIComponent(waText)}`}
          isService={isService}
          isRetail={isCatalog}
          isUrgent={!isEstetica && isService && v.urgent_enabled}
          urgentUrl={`https://wa.me/${waNumber}?text=${encodeURIComponent(`URGENTE - Necesito ${v.store_name} lo antes posible.`)}`}
          urgentLabel={urgentSurcharge != null ? `Urgente +${urgentSurcharge}%` : undefined}
        />
      )}
    </main>
  );
}
