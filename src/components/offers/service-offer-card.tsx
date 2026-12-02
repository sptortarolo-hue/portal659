import Link from "next/link";
import { CalendarCheck, Clock, Scissors, Wrench } from "lucide-react";
import { ProductImage } from "@/components/product-image";
import { servicePriceLabel } from "@/lib/service-price";

type ServiceOfferCardProps = {
  name: string;
  description: string | null;
  durationMin: number | null;
  price: number | null;
  priceFrom?: number | null;
  priceTo?: number | null;
  storeName: string;
  storeSlug: string;
  imageUrl?: string | null;
  /** Viene destacada como "oferta del día". */
  featured?: boolean;
  /** Vertical del comercio (fallback de ícono). */
  vertical?: string | null;
};

/**
 * Card de servicio para el carrusel "La oferta de hoy" del home. Mismo
 * patrón `pv2-tile` que OfferCard (foto, título, precio, comercio), con
 * duración y etiqueta de precio ("Desde $X").
 */
export function ServiceOfferCard({
  name,
  description,
  durationMin,
  price,
  priceFrom,
  priceTo,
  storeName,
  storeSlug,
  imageUrl,
  featured,
  vertical,
}: ServiceOfferCardProps) {
  const priceLabel = servicePriceLabel({ price, price_from: priceFrom, price_to: priceTo });
  const FallbackIcon = vertical === "taller" ? Wrench : Scissors;

  return (
    <Link href={`/tienda/${storeSlug}#reservar-turno`} className="group block h-full">
      <article className="pv2-tile">
        <div className="pv2-tile-media">
          {imageUrl ? (
            <ProductImage
              src={imageUrl}
              name={name}
              vertical={vertical === "taller" ? "taller" : "estetica"}
              alt={name}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-muted">
              <FallbackIcon className="h-12 w-12 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
            </div>
          )}
          {featured && (
            <span className="pv2-chip absolute left-3 top-3">Hoy</span>
          )}
        </div>

        <div className="pv2-tile-body">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="pv2-chip pv2-chip-muted">
              <CalendarCheck className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
              Servicio
            </span>
            {durationMin != null && durationMin > 0 && (
              <span className="pv2-chip pv2-chip-muted">
                <Clock className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                {durationMin} min
              </span>
            )}
          </div>

          <h3 className="pv2-title line-clamp-2 text-[0.95rem] leading-snug">{name}</h3>
          {description && (
            <p className="pv2-subtitle line-clamp-2 text-xs">{description}</p>
          )}

          <div className="pv2-tile-foot">
            <div className="flex items-baseline gap-2">
              <span className="pv2-price" style={{ fontSize: "1.15rem" }}>
                {priceLabel || "Consultar"}
              </span>
            </div>
            <p className="pv2-meta mt-1.5">
              <span className="truncate">{storeName}</span>
            </p>
          </div>
        </div>
      </article>
    </Link>
  );
}
