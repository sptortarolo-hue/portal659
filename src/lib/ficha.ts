/** Ficha del comercio: mínimo para publicar en el gratuito. */
export function fichaComplete(v: any): boolean {
  const has = (s: any) => typeof s === "string" && s.trim().length > 0;
  return (
    has(v?.store_name) &&
    has(v?.category) &&
    has(v?.whatsapp) &&
    has(v?.neighborhood) &&
    has(v?.address) &&
    has(v?.hours)
  );
}

/** Campos que faltan para completar la ficha. */
export function fichaMissing(v: any): string[] {
  const has = (s: any) => typeof s === "string" && s.trim().length > 0;
  const missing: string[] = [];
  if (!has(v?.store_name)) missing.push("nombre");
  if (!has(v?.category)) missing.push("rubro");
  if (!has(v?.whatsapp)) missing.push("WhatsApp");
  if (!has(v?.neighborhood)) missing.push("barrio");
  if (!has(v?.address)) missing.push("dirección");
  if (!has(v?.hours)) missing.push("horarios");
  return missing;
}
