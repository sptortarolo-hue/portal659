/**
 * Variantes de imagen WebP/AVIF (aditivo). `saveUploadedFile` escribe
 * `name.webp` + `name.avif` además del original; `ProductImage` las usa vía
 * `<picture>`. Si no existen, el `<img>` original es fallback. `next/image`
 * sigue deshabilitado por decisión del proyecto.
 */
export type ImageVariantExt = "avif" | "webp";

export function imageVariant(src: string, ext: ImageVariantExt): string | null {
  const s = (src || "").trim();
  if (!s) return null;
  if (/^(data|blob):/i.test(s)) return null;
  // separa query/hash
  const m = s.match(/^([^?#]+)([?#].*)?$/);
  if (!m) return null;
  const path = m[1];
  const suffix = m[2] ?? "";
  const rest = path.match(/\.(jpe?g|png|webp|avif|gif)$/i);
  if (!rest) return null;
  const base = path.slice(0, path.length - rest[0].length);
  return `${base}.${ext}${suffix}`;
}
