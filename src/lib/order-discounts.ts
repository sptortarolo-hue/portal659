/**
 * Descuentos por concepto de una venta (client-safe: sin imports de servidor,
 * lo comparten el panel, la Caja y los totales).
 *
 * ANTES: cada vista calculaba su propia lista de conceptos (Estadísticas
 * cuatro, la Caja solo el de efectivo) y la promo no estaba en ninguna porque
 * se cocinaba dentro de `items[].price`. Ahora hay UNA definición: la misma
 * para `sales-totals.ts` (server), la Caja, Estadísticas y los reportes.
 *
 * Columnas (todas tolerantes a migración sin aplicar: ausente = 0):
 *  - `cash_discount`    → descuento por pagar en efectivo (% del comercio)
 *  - `volume_discount`  → precio por volumen/grupos ("docena surtida")
 *  - `giftcard_discount`→ canje de tarjeta de regalo
 *  - `manual_discount`  → descuento a mano del mostrador/mesa (% o $)
 *  - `promo_discount`   → promo de producto/variante/opciones (Fase 3:
 *                         migrate-promo-discount.sql; antes invisible)
 */

export type DiscountConceptKey = "cash" | "volume" | "giftcard" | "manual" | "promo";

export const DISCOUNT_LABELS: Record<DiscountConceptKey, string> = {
  cash: "En efectivo",
  volume: "Por volumen",
  giftcard: "🎁 Giftcards",
  manual: "🏷️ Manual",
  promo: "🏷️ Promo",
};

export type DiscountBreakdown = {
  cash: number;
  volume: number;
  giftcard: number;
  manual: number;
  promo: number;
  /** Suma de todos los conceptos. */
  total: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Descuentos por concepto de una fila de pedido (o del resumen del período). */
export function discountBreakdown(row: Record<string, unknown> | null | undefined): DiscountBreakdown {
  const r = row ?? {};
  const cash = round2(Number(r.cash_discount) || 0);
  const volume = round2(Number(r.volume_discount) || 0);
  const giftcard = round2(Number(r.giftcard_discount) || 0);
  const manual = round2(Number(r.manual_discount) || 0);
  const promo = round2(Number(r.promo_discount) || 0);
  return { cash, volume, giftcard, manual, promo, total: round2(cash + volume + giftcard + manual + promo) };
}

/** Los conceptos con monto > 0, en orden de display (para cards y reportes). */
export function activeDiscountConcepts(d: DiscountBreakdown): Array<{ key: DiscountConceptKey; label: string; amount: number }> {
  const order: DiscountConceptKey[] = ["cash", "volume", "giftcard", "manual", "promo"];
  return order
    .map((key) => ({ key, label: DISCOUNT_LABELS[key], amount: d[key] }))
    .filter((c) => c.amount > 0);
}