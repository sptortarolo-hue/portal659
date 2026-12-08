/**
 * Promoción del barrio: tipos y constantes de las listas curadas por el
 * admin (Destacados / Más vendidos / Recomendado del barrio).
 *
 * Client-safe (sin imports de node ni pg): lo usa el panel admin, las
 * rutas og y el chequeo estático. La fuente de verdad de los `kind` es el
 * CHECK de `supabase/self-host/migrate-portal-promocion.sql` — si se agrega
 * uno nuevo hay que tocar los dos (el check script lo verifica).
 */

export const PROMO_KINDS = ["destacado", "mas_vendido", "recomendado"] as const;
export type PromoKind = (typeof PROMO_KINDS)[number];

/** Cuántos productos entran por lista y por zona (tope duro, server y UI). */
export const PROMO_CAP = 12;

/** Ventana de "lo más vendido del barrio" (días) para la lista automática. */
export const PROMO_MOST_ORDERED_DAYS = 7;

export const KIND_LABELS: Record<PromoKind, string> = {
  destacado: "Destacados",
  mas_vendido: "Más vendidos",
  recomendado: "Recomendado del barrio",
};

/** Copys cortos para tarjetas, títulos og y botones. */
export const KIND_SHORT: Record<PromoKind, string> = {
  destacado: "Destacados del barrio",
  mas_vendido: "Lo más vendido del barrio",
  recomendado: "Recomendado del barrio",
};

/** Ancla histórica de /promocion (la página quedó como redirect). */
export const KIND_ANCHORS: Record<PromoKind, string> = {
  destacado: "destacados",
  mas_vendido: "mas-vendidos",
  recomendado: "recomendados",
};

/**
 * Ancla de la HOME donde vive cada lista. /promocion se jubiló: los tres
 * listados ya están en la home, así que el link compartido aterriza ahí y
 * hace scroll a la sección en vez de abrir una página aparte con las mismas
 * tarjetas.
 *   - destacado    → #ofertas      "La oferta de hoy" (productos + servicios)
 *   - mas_vendido  → #populares    "Lo más pedido del barrio"
 *   - recomendado  → #recomendados "Productos recomendados"
 * El check script verifica que estos ids existan en src/app/page.tsx.
 */
export const KIND_HOME_ANCHORS: Record<PromoKind, string> = {
  destacado: "ofertas",
  mas_vendido: "populares",
  recomendado: "recomendados",
};

/**
 * Link compartible de una lista: la home con la sección como ancla. El
 * `?p=` es lo que lee WhatsApp para armar la preview (la tarjeta og de la
 * lista la declara la home para esa variante); el `#` es lo que hace
 * scroll al abrir.
 */
export function promoShareHref(kind: PromoKind): string {
  return `/?p=${kind}#${KIND_HOME_ANCHORS[kind]}`;
}

/**
 * Tags sugeridos para los captions de redes (Instagram/Facebook): la zona
 * primero (palabras de 4+ letras, sin tildes ni conectores), siempre la
 * marca y la ciudad. ÚNICA fuente: la usan los captions de WhatsApp/redes y
 * el check verifica que no haya otra igual copiada.
 */
export function promoHashtags(zoneName?: string | null): string {
  const words = (zoneName || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^A-Za-z]+/)
    .filter((w) => w.length >= 4)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  const tags = [...words, "Portal659", "LaPlata"];
  return [...new Set(tags)].map((t) => `#${t}`).join(" ");
}

export function isPromoKind(v: unknown): v is PromoKind {
  return typeof v === "string" && (PROMO_KINDS as readonly string[]).includes(v);
}

/**
 * Link al producto dentro de su micrositio: el mismo deep-link que usan
 * las tarjetas de la home (`?menu=1&oferta=<id>`), así el que recibe el
 * WhatsApp aterriza scrolleado al producto.
 */
export function promotedProductHref(storeSlug: string, productId: string): string {
  return `/tienda/${encodeURIComponent(storeSlug)}?menu=1&oferta=${encodeURIComponent(productId)}`;
}

/** Qué ve el panel de cada fila (row + datos del producto/comercio). */
export type PromotedItem = {
  id: string;
  kind: PromoKind;
  zone: string;
  product_id: string;
  vendor_id: string;
  position: number;
  active: boolean;
  note: string | null;
  share_text: string | null;
  image_url: string | null;
  created_at: string;
  product: {
    id: string;
    name: string;
    description: string | null;
    price: number;
    promo_price: number | null;
    promo_only: boolean | null;
    image_url: string | null;
    category: string | null;
    unit: string | null;
    available: boolean;
    featured_today: boolean;
  };
  vendor: {
    id: string;
    slug: string;
    store_name: string;
    vertical: string | null;
    neighborhood: string | null;
    visibility: string | null;
    logo_url: string | null;
  };
};

/** Sugerencia automática "lo más pedido del barrio" (RPC existente). */
export type MostOrderedSuggestion = {
  product_id: string;
  product_name: string;
  total_qty: number;
  store_name: string;
  store_slug: string;
  store_vertical: string;
  image_url?: string | null;
  category?: string | null;
  /** Precio vigente (para la vista previa del panel; el RPC no lo trae). */
  price?: number | null;
  promo_price?: number | null;
  /** Ya está promovido en alguna lista de la zona (para el badge del panel). */
  kinds?: PromoKind[];
};

/**
 * Huella del contenido de una selección (ids + precio + promo + foto +
 * updated_at). Versiona la URL de la tarjeta og (?v=): si cambia algo
 * visible, WhatsApp vuelve a bajar la imagen (cachea POR URL). djb2, NO
 * criptográfico — misma firma que promoContentHash/shareVersionFor.
 */
export function promocionContentHash(items: { id?: string; updated_at?: string | null }[]): string {
  const input = (items || [])
    .map((i) => [i.id ?? "", i.updated_at ?? ""].join("|"))
    .join("\n");
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = ((h << 5) + h + input.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36).padStart(6, "0");
}