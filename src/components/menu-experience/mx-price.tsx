/** MENU EXPERIENCE — precio (espejo; server recalcula). */
import { orderLineTotal } from "@/lib/order-line";
import { cashPrice, normalizeCashPct, cashAppliesToItem } from "@/lib/cash-discount";
import { isValidPromo } from "@/lib/promo";

const money = (n: number | string | null | undefined) => `$${Number(n ?? 0).toLocaleString("es-AR")}`;

export function MxPrice({
  price, promo, unit, packSize, packPrice, cashDiscountPct, hasPromo, excluded, size = "md",
}: {
  price: number | string | null;
  promo?: number | string | null;
  unit?: string | null;
  packSize?: number | null;
  packPrice?: number | string | null;
  cashDiscountPct?: number | null;
  hasPromo?: boolean;
  excluded?: boolean | null;
  size?: "sm" | "md" | "lg";
}) {
  const base = Number(packPrice ?? price ?? 0);
  const hasPack = Number(packSize) >= 2;
  const effPrice = hasPack ? base : (promo != null ? Number(promo) : Number(price ?? 0));
  const listPrice = Number(price ?? 0);
  const showPromo = !hasPack && isValidPromo({ price: listPrice, promo_price: promo });
  const pct = normalizeCashPct(cashDiscountPct);
  const showCash = pct > 0 && cashAppliesToItem({ hasPromo: hasPromo ?? promo != null, excluded });
  const cash = showCash ? cashPrice(effPrice, pct) : effPrice;
  const perUnit = hasPack ? money(Number(packPrice ?? 0) / Number(packSize)) : null;
  const lineUnitLabel = unit === "kg" ? "/kg" : hasPack ? ` / pack x${packSize}` : "";
  const sizeCls = size === "lg" ? "text-xl" : size === "sm" ? "text-sm" : "text-base";
  return (
    <span className={`inline-flex flex-wrap items-baseline gap-1.5 ${sizeCls}`}>
      {showPromo && <s className="mx-muted text-sm">{money(listPrice)}</s>}
      <span className="font-bold mx-text">{money(effPrice)}{lineUnitLabel}</span>
      {hasPack && perUnit && <span className="text-xs mx-muted">({perUnit} c/u)</span>}
      {showCash && <span className="mx-chip mx-chip-primary">Efectivo {money(cash)} (−{pct}%)</span>}
    </span>
  );
}

export { orderLineTotal };
