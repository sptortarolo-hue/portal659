/**
 * Estado de ausencia de fotografía, diseñado (no relleno aleatorio).
 * No es una imagen: un panel sobrio con la inicial del producto.
 */
export function MxNoPhoto({ name, className }: { name?: string | null; className?: string }) {
  const initial = (name ?? "").trim().charAt(0).toUpperCase();
  return (
    <div className={`mx-no-photo ${className ?? ""}`.trim()} aria-hidden="true" role="presentation">
      <span className="mx-no-photo-initial">{initial || ""}</span>
      <span className="mx-no-photo-label">Sin foto</span>
    </div>
  );
}
