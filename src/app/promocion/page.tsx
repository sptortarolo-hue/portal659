import { permanentRedirect } from "next/navigation";

/**
 * /promocion se jubiló: los tres listados (Destacados / Más vendidos /
 * Recomendado del barrio) ya viven en la home, así que los links que el
 * admin comparte por WhatsApp apuntan a `/?p=<lista>#seccion` — la misma
 * tarjeta og de preview, pero aterrizando donde ya está todo.
 *
 * La ruta queda viva como redirección PERMANENTE para no romper ningún link
 * ya compartido, y no entra al sitemap (ver src/app/sitemap.ts).
 */
export default function PromocionPage() {
  permanentRedirect("/");
}