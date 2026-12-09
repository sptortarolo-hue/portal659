/**
 * Compartir la promoción del barrio en Instagram (y cualquier otra red) CON
 * IMAGEN + texto. Client-safe (sin imports de node ni pg).
 *
 * Por qué no existe un "ig.me/share" como sí existe wa.me: Instagram no
 * tiene URL de share desde la web. Lo que sí hay, y es lo que se usa acá:
 *   1. Web Share API con un `File` encima (`navigator.canShare({files})`) →
 *      abre la hoja nativa del sistema, donde aparece Instagram (en el
 *      celular es el flujo natural para Historias/Posts).
 *   2. Fallback (desktop o navegador sin soporte): copia el texto al
 *      portapapeles y abre la imagen de la tarjeta en una pestaña nueva para
 *      Guardar como imagen / arrastrarla al post. Nunca deja al admin sin
 *      camino: sin texto copiado no se publica nada.
 *
 * La imagen es LA MISMA que ya se usa como preview de WhatsApp: la tarjeta
 * compuesta de la lista (/og/promocion.jpg) o la del producto
 * (/og/producto/<id>.jpg), versionada por huella para no servir una vieja.
 */

import { promocionContentHash, promoHashtags, type PromoKind } from "./promocion.ts";

// `promoHashtags` (tags de la zona) vive en promocion.ts: ÚNICA fuente para
// los captions de WhatsApp y de redes. Se re-exporta acá para que quien
// arme un caption social lo tenga a mano sin saber de dónde sale.
export { promoHashtags };

/**
 * Tarjeta de la LISTA (2x2 con fotos + precios). El `?v=` es la huella del
 * contenido: si cambia la selección, Instagram/WhatsApp baja la nueva.
 *
 * `formato: "ig"` pide la versión VERTICAL 1080x1350 (4:5), que es la que
 * sirve el feed de Instagram: la apaisada de 1200x630 se recorta a un
 * rectángulo chico y los productos quedan ilegibles. WhatsApp/og sigue
 * usando la apaisada por defecto.
 */
export function promoListCardUrl(opts: {
  kind: PromoKind;
  zone: string;
  items: { key: string }[];
  siteUrl: string;
  formato?: "ig";
}): string {
  const version = promocionContentHash(opts.items.map((c) => ({ id: c.key })));
  const ig = opts.formato === "ig" ? "&formato=ig" : "";
  return `${opts.siteUrl.replace(/\/$/, "")}/og/promocion.jpg?tipo=${opts.kind}&zona=${encodeURIComponent(
    opts.zone
  )}${ig}&v=${version}`;
}

/** Tarjeta de UN producto (la misma que abre la preview del deep-link). */
export function promoProductCardUrl(opts: { productId: string; siteUrl: string; formato?: "ig" }): string {
  const ig = opts.formato === "ig" ? "?formato=ig" : "";
  return `${opts.siteUrl.replace(/\/$/, "")}/og/producto/${encodeURIComponent(opts.productId)}.jpg${ig}`;
}

export type PromoShareResult = {
  ok: boolean;
  /** Cómo se resolvió, para mostrarle al admin qué pasó. */
  how: "nativo" | "portapapeles" | "cancelado" | "sin-soporte" | "error";
  message: string;
};

/** Comparte imagen + texto por la hoja nativa; si no se puede, portapapeles. */
export async function sharePromoCard(opts: {
  title: string;
  text: string;
  imageUrl: string;
  fileName?: string;
}): Promise<PromoShareResult> {
  const { title, text, imageUrl, fileName } = opts;
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return { ok: false, how: "sin-soporte", message: "Este navegador no permite compartir." };
  }

  // La tarjeta a un File: sin esto la hoja nativa solo lleva texto y en
  // Instagram no se puede publicar una imagen que no llegó como archivo.
  let file: File | null = null;
  try {
    const res = await fetch(imageUrl, { cache: "no-store" });
    if (res.ok) {
      const blob = await res.blob();
      if (blob.size > 0) file = new File([blob], fileName || "promo-portal659.jpg", { type: blob.type || "image/jpeg" });
    }
  } catch {
    file = null;
  }

  if (file && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ title, text, files: [file] });
      return { ok: true, how: "nativo", message: "Elegí Instagram en la hoja de compartir." };
    } catch (err) {
      // El admin cerró la hoja: no es un error, no insistas.
      if (err instanceof DOMException && err.name === "AbortError") {
        return { ok: true, how: "cancelado", message: "Compartir cancelado." };
      }
    }
  }

  // Fallback: texto al portapapeles + la imagen abierta para guardarla.
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    copied = false;
  }
  try {
    window.open(imageUrl, "_blank", "noopener");
  } catch {
    /* pop-up bloqueada: la URL sigue en el mensaje */
  }
  return {
    ok: copied,
    how: copied ? "portapapeles" : "error",
    message: copied
      ? "Texto copiado: pegalo en Instagram y guardá la imagen que se abrió."
      : "No se pudo copiar el texto: copialo a mano y guardá la imagen.",
  };
}