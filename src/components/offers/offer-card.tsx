import Link from "next/link";
import { ProductImage } from "@/components/product-image";

type OfferCardProps = {
  name: string;
  description: string | null;
  price: number;
  /** Precio promo (si hay oferta válida se muestra tachado + descuento). */
  promoPrice?: number | null;
  category: string | null;
  storeName: string;
  storeSlug: string;
  offerId?: string;
  featured?: boolean;
  imageUrl?: string | null;
  vertical?: string | null;
  /**
   * Modo vista previa (panel admin): dibuja la MISMA tarjeta pero sin
   * link ni interacción, para que lo que se ve en /admin/promocion sea
   * exactamente lo que se ve en el portal.
   */
  preview?: boolean;
};

/**
 * Tile de producto del portal (patrón ecommerce único: foto, promo, título,
 * comercio y precio). Misma estructura que `pv2-tile` en el CSS público.
 * Solo presentación: la lógica de promo es la misma de siempre.
 */
export function OfferCard({
  name,
  description,
  price,
  promoPrice,
  category,
  storeName,
  storeSlug,
  offerId,
  featured,
  imageUrl,
  vertical,
  preview = false,
}: OfferCardProps) {
  // Misma regla de promo válida que el micrositio: menor que el normal y > 0.
  const promo =
    promoPrice != null && Number(promoPrice) > 0 && Number(promoPrice) < Number(price)
      ? Number(promoPrice)
      : null;
  const pct =
    promo != null && Number(price) > 0
      ? Math.round((1 - promo / Number(price)) * 100)
      : null;
  const href = offerId
    ? `/tienda/${storeSlug}?menu=1&oferta=${encodeURIComponent(offerId)}`
    : `/tienda/${storeSlug}?menu=1`;

  const body = (
      <article className="pv2-tile">
        <div className="pv2-tile-media">
          {imageUrl ? (
            <ProductImage
              src={imageUrl}
              name={name}
              category={category}
              vertical={vertical}
              alt={name}
              className="h-full w-full object-cover"
            />
          ) : (
            <ProductImage
              src={null}
              name={name}
              category={category}
              vertical={vertical}
              alt={name}
              className="h-full w-full"
              iconClassName="h-12 w-12"
            />
          )}
          <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
            {pct != null && <span className="pv2-discount static">-{pct}%</span>}
            {featured && pct == null && <span className="pv2-chip">Hoy</span>}
          </div>
        </div>

        <div className="pv2-tile-body">
          <div className="flex items-center gap-2">
            {category && (
              <span className="pv2-chip pv2-chip-muted capitalize">{category}</span>
            )}
          </div>
          <h3 className="pv2-title line-clamp-2 text-[0.95rem] leading-snug">{name}</h3>
          {description && (
            <p className="pv2-subtitle line-clamp-2 text-xs">{description}</p>
          )}

          <div className="pv2-tile-foot">
            <div className="flex items-baseline gap-2">
              {promo != null && (
                <span className="pv2-price-old">
                  ${Number(price).toLocaleString("es-AR")}
                </span>
              )}
              <span className="pv2-price" style={{ fontSize: "1.15rem" }}>
                ${(promo ?? Number(price)).toLocaleString("es-AR")}
              </span>
            </div>
            <p className="pv2-meta mt-1.5">
              <span className="truncate">{storeName}</span>
            </p>
          </div>
        </div>
      </article>
  );

  if (preview) {
    // Sin navegación: la tarjeta es de solo lectura (el link vive en el
    // portal público, no en el panel). OJO: SIN `h-full` — `.pv2-tile`
    // tiene `height: 100%` y dentro de una grilla/flex estirada (las
    // sugerencias y los resultados del buscador del panel) la tarjeta
    // crecía sobre el alto de toda la celda y TAPABA la fila de acciones
    // en mobile (bug reportado). El alto natural es el del contenido.
    return <div className="block">{body}</div>;
  }
  return (
    <Link href={href} className="group block h-full">
      {body}
    </Link>
  );
}
