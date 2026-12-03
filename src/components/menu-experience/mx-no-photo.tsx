/**
 * Estado de ausencia de fotografía, diseñado (no relleno aleatorio).
 * No inventa una foto de otro producto: usa un icono sobrio por rubro.
 */
function iconFor(category?: string | null) {
  const c = (category || "").toLowerCase();
  if (/caf|express|latte|capuch|cold brew/.test(c)) return "cafe";
  if (/cerveza|beer|vino|aperitivo|bar/.test(c)) return "bebida";
  if (/bebida|gaseosa|agua|jugo|licuado|exprimido|sin alcohol/.test(c)) return "bebida";
  if (/pastel|dulce|postre|torta|budin|cookie|brownie|cheesecake/.test(c)) return "postre";
  if (/desayuno|merienda|panaderia|factura|medialuna|tostada|croissant/.test(c)) return "desayuno";
  if (/sandwich|empanada|pizza|picoteo|taco|burrito|hamburguesa|calzone/.test(c)) return "comida";
  if (/sopa|caldo|ensalada/.test(c)) return "sopa";
  return "general";
}

function Icon({ kind }: { kind: string }) {
  const common = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, className: "mx-no-photo-icon" };
  if (kind === "cafe") return <svg {...common}><path d="M4 9h11v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" /><path d="M15 10h1.5a2.5 2.5 0 0 1 0 5H15" /><path d="M8 3c-.8 1.2.8 1.8 0 3M12 3c-.8 1.2.8 1.8 0 3" /></svg>;
  if (kind === "bebida") return <svg {...common}><path d="M6 7h12l-1.5 13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1z" /><path d="M13 7l2-5h3M6.5 11h11" /></svg>;
  if (kind === "postre") return <svg {...common}><path d="M3 18l18-5v5z" /><path d="M3 18V14l18-5v4" /><path d="M14 7.5a1.5 1.5 0 1 1 3 0" /></svg>;
  if (kind === "desayuno") return <svg {...common}><circle cx="10" cy="13" r="7" /><circle cx="10" cy="13" r="2.5" /><path d="M17 8l4-4" /></svg>;
  if (kind === "comida") return <svg {...common}><path d="M4 11a8 5 0 0 1 16 0z" /><path d="M3 14h18M4 17h16v.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /></svg>;
  if (kind === "sopa") return <svg {...common}><path d="M3 12h18a9 7 0 0 1-18 0z" /><path d="M9 4c-1 1.5 1 2 0 4M13 4c-1 1.5 1 2 0 4" /></svg>;
  return <svg {...common}><circle cx="12" cy="13" r="7" /><circle cx="12" cy="13" r="4" /><path d="M3 4v5a1.5 1.5 0 0 0 3 0V4M4.5 9v11" /></svg>;
}

export function MxNoPhoto({ name, category, className }: { name?: string | null; category?: string | null; className?: string }) {
  const kind = iconFor(category ?? null);
  return (
    <div className={`mx-no-photo ${className ?? ""}`.trim()} aria-hidden="true" role="presentation">
      <Icon kind={kind} />
      <span className="mx-no-photo-label">Sin foto</span>
    </div>
  );
}