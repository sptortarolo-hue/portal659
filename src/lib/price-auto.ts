/**
 * Cálculo automático de precio (modo 'auto' del comercio).
 *
 * La ÚNICA fórmula sigue siendo priceFromCost: acá solo se le pasa el costo
 * efectivo (producto + empaque) y la regla de la lista. Cliente-servidor,
 * sin imports de base de datos.
 */
import { priceFromCost, clampPrice } from "./cost-reprice.ts";
import { effectiveCostFromDb } from "./product-packaging.ts";
import type { Rounding } from "./price-rounding.ts";

export type AutoPriceInput = {
  cost_last?: number | null;
  packaging_cost?: number | null;
  rule: "markup" | "margin";
  pct: number;
  rounding?: Rounding;
};

/** Precio resultante, o null si no hay costo o la regla es inválida. */
export function computeAutoPrice(p: AutoPriceInput): number | null {
  const cost = effectiveCostFromDb({ cost_last: p.cost_last, packaging_cost: p.packaging_cost });
  if (cost == null) return null;
  const raw = priceFromCost(cost, p.rule, p.pct, p.rounding);
  if (raw == null) return null;
  return clampPrice(raw, p.rounding);
}
