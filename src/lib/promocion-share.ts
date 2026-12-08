/**
 * Textos de WhatsApp de la Promoción del barrio (client-safe: sin imports
 * de node). El envío viaja por wa.me, igual que las giftcards: el admin lo
 * manda desde su propio WhatsApp, cero costo y cero riesgo de ban.
 *
 * Dos niveles:
 *  - por producto: link al deep-link del micrositio (la preview la abre la
 *    tarjeta og de producto, /og/producto/<id>.jpg);
 *  - por lista: link a la HOME con el ancla de la sección (la preview la
 *    abre la tarjeta compuesta, /og/promocion.jpg, que la home declara
 *    como og:image de la variante ?p=<lista>). /promocion se jubiló.
 */

import {
  KIND_HOME_ANCHORS,
  KIND_LABELS,
  KIND_SHORT,
  promotedProductHref,
  promoHashtags,
  type PromoKind,
  type PromotedItem,
} from "./promocion.ts";

const money = (n: number) => `$${Number(n || 0).toLocaleString("es-AR")}`;

/** Precio "visible" del producto: promo si hay descuento real, si no el de lista. */
function priceLine(item: PromotedItem): string {
  const price = Number(item.product.price) || 0;
  const promo = item.product.promo_price != null ? Number(item.product.promo_price) : null;
  const hasOff = promo != null && promo > 0 && promo < price;
  const unit = item.product.unit === "kg" ? " / kg" : "";
  return hasOff ? `${money(promo)}${unit} (antes ${money(price)})` : `${money(price)}${unit}`;
}

/** Link wa.me con el texto prearmado ("" = selector de chat genérico). */
export function promocionWaLink(phoneDigits: string | null | undefined, text: string): string {
  const digits = String(phoneDigits || "").replace(/^\+/, "").replace(/[^0-9]/g, "");
  const base = digits ? `https://wa.me/${digits}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(text)}`;
}

/** Texto para compartir UN producto promovido. */
export function promotedItemText(opts: {
  item: PromotedItem;
  siteUrl: string;
  zoneName?: string;
}): string {
  const { item, siteUrl, zoneName } = opts;
  const url = siteUrl.replace(/\/$/, "");
  const hood = zoneName ? ` en ${zoneName}` : "";
  return [
    `🛍️ *${item.product.name}* — ${priceLine(item)}`,
    `🏪 ${item.vendor.store_name}${hood}`,
    "",
    `Ver y pedir: ${url}${promotedProductHref(item.vendor.slug, item.product.id)}`,
    "",
    "Portal 659 — pedí directo al comercio, 0% comisión.",
  ].join("\n");
}

/** Texto para compartir una LISTA entera (máx `limit` productos). */
export function promotedRailText(opts: {
  kind: PromoKind;
  items: PromotedItem[];
  siteUrl: string;
  zoneName?: string;
  limit?: number;
}): string {
  const { kind, items, siteUrl, zoneName, limit = 8 } = opts;
  const url = siteUrl.replace(/\/$/, "");
  const hood = zoneName ? ` de ${zoneName}` : "";
  const list = items.slice(0, limit);
  const lines = [
    `✨ *${KIND_LABELS[kind]}${hood}* en Portal 659`,
    "",
    ...list.map((it) => `• ${it.product.name} — ${priceLine(it)} (${it.vendor.store_name})`),
  ];
  if (items.length > list.length) lines.push(`• y ${items.length - list.length} más…`);
  lines.push(
    "",
    `Ver todo acá: ${url}/?p=${kind}#${KIND_HOME_ANCHORS[kind]}`,
    "",
    "Pedí directo a los comercios del barrio — 0% comisión."
  );
  return lines.join("\n");
}

/** Título corto compartido por las tarjetas og y los botones. */
export function kindShareTitle(kind: PromoKind): string {
  return KIND_SHORT[kind];
}

/**
 * Caption para redes (Instagram / Facebook): mismo contenido que el texto de
 * WhatsApp pero SIN markdown (`*negrita*` no se renderiza afuera de
 * WhatsApp) y con hashtags de la zona. El link va igual: en Instagram no es
 * cliqueable, pero se copia y queda para el bio/Historias con link.
 */

/** Caption de UN producto para redes. */
export function promotedItemCaption(opts: {
  item: PromotedItem;
  siteUrl: string;
  zoneName?: string;
}): string {
  const { item, siteUrl, zoneName } = opts;
  const url = siteUrl.replace(/\/$/, "");
  const hood = zoneName ? ` en ${zoneName}` : "";
  return [
    `🛍️ ${item.product.name} — ${priceLine(item)}`,
    `🏪 ${item.vendor.store_name}${hood}`,
    "",
    `Mirá el producto: ${url}${promotedProductHref(item.vendor.slug, item.product.id)}`,
    "",
    promoHashtags(zoneName),
  ].join("\n");
}

/** Caption de una LISTA entera para redes (máx `limit` productos). */
export function promotedRailCaption(opts: {
  kind: PromoKind;
  items: PromotedItem[];
  siteUrl: string;
  zoneName?: string;
  limit?: number;
}): string {
  const { kind, items, siteUrl, zoneName, limit = 8 } = opts;
  const url = siteUrl.replace(/\/$/, "");
  const hood = zoneName ? ` de ${zoneName}` : "";
  const list = items.slice(0, limit);
  const lines = [`✨ ${KIND_LABELS[kind]}${hood} en Portal 659`, "", ...list.map((it) => `• ${it.product.name} — ${priceLine(it)} (${it.vendor.store_name})`)];
  if (items.length > list.length) lines.push(`• y ${items.length - list.length} más…`);
  lines.push("", `Ver todo: ${url}/?p=${kind}#${KIND_HOME_ANCHORS[kind]}`, "", promoHashtags(zoneName));
  return lines.join("\n");
}