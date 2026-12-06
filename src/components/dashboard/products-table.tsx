"use client";

import { useState } from "react";
import { ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { ProductImage } from "@/components/product-image";
import { isGiftProductRow } from "@/lib/gift-card-share";
import { gainFromPriceCost } from "@/lib/price-rounding";
import { effectiveCostFromDb } from "@/lib/product-packaging";
import { GiftcardManageButton } from "@/components/dashboard/giftcard-manage-button";
import { getPricingStatus } from "@/lib/pricing-status";

type Offer = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  category: string | null;
  available: boolean;
  featured_today: boolean;
  suggestible?: boolean;
  image_url: string | null;
  stock: number | null;
  stock_low_threshold: number | null;
  stock_control?: boolean;
  /** Costo de compra (inventario): distinto del food-cost de preparación. */
  cost_last?: number | null;
  /** Empaque por producto (se suma al costo para margen y precio sugerido). */
  packaging_cost?: number | null;
  packaging_mode?: string | null;
  promo_price: number | null;
  requires_prep?: boolean;
  cash_discount_excluded?: boolean;
  /** Solo sale en la sección Promo (no figura en el menú). */
  promo_only?: boolean;
  /** SKU (las giftcards van por sku GC-<monto> o categoría). */
  sku?: string | null;
  margin_list_id?: string | null;
  price_source?: string | null;
  pricing_skipped?: unknown;
};

type CostInfo = { cost: number | null; pct: number | null; status: "ok" | "warn" | "bad" | "none" };

/**
 * Tabla densa de productos para escritorio (≥ lg). La vista mobile queda en
 * `OfferList` (cards accordeón) — este componente NO la reemplaza en < lg.
 */
export function ProductsTable({
  offers,
  allOffers,
  costByProduct,
  showBuyCost = false,
  selected,
  onToggleSelect,
  onToggleAll,
  onEdit,
  onToggleFeatured,
  onToggleAvailable,
  onDelete,
  onTogglePromoOnly,
  onToggleSuggestible,
  autoMode = false,
}: {
  offers: Offer[];
  /** Catálogo filtrado completo (para «seleccionar todos» con paginación). */
  allOffers?: Offer[];
  costByProduct?: Record<string, CostInfo>;
  /** Muestra el costo de compra cuando no hay food-cost de preparación. */
  showBuyCost?: boolean;
  selected: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleAll: (ids: string[]) => void;
  onEdit: (offer: Offer) => void;
  onToggleFeatured: (offer: Offer) => void;
  onToggleAvailable: (offer: Offer) => void;
  onDelete: (offer: Offer) => void;
  /** Solo-promo (no figura en el menú). Opcional: solo gastro lo pasa. */
  onTogglePromoOnly?: (offer: Offer) => void;
  /** Toggle producto sugerible en el carrito. */
  onToggleSuggestible?: (offer: Offer) => void;
  /** Modo auto del comercio: chip 🤖 Auto en precios calculados por lista. */
  autoMode?: boolean;
}) {
  const [sortCol, setSortCol] = useState<"name" | "category" | "stock" | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const toggleSort = (col: "name" | "category" | "stock") => {
    if (sortCol === col) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortCol(col);
      setSortDir("asc");
    }
  };

  const sortedOffers = [...offers].sort((a, b) => {
    if (!sortCol) return 0;
    let cmp = 0;
    if (sortCol === "name") {
      cmp = a.name.localeCompare(b.name, "es");
    } else if (sortCol === "category") {
      cmp = (a.category || "").localeCompare(b.category || "", "es");
    } else if (sortCol === "stock") {
      const aStock = a.stock ?? -1;
      const bStock = b.stock ?? -1;
      cmp = aStock - bStock;
    }
    return sortDir === "asc" ? cmp : -cmp;
  });

  // El «seleccionar todos» abarca TODO lo filtrado, no solo la página visible.
  const allIds = (allOffers ?? sortedOffers).filter((o) => !isGiftProductRow(o)).map((o) => o.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));

  const SortIcon = ({ col }: { col: "name" | "category" | "stock" }) =>
    sortCol !== col ? (
      <ArrowUpDown className="inline h-3 w-3 ml-1 opacity-40" />
    ) : sortDir === "asc" ? (
      <ArrowUp className="inline h-3 w-3 ml-1" />
    ) : (
      <ArrowDown className="inline h-3 w-3 ml-1" />
    );

  return (
    <div className="hidden lg:block overflow-hidden rounded-xl border border-border bg-card">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th className="w-10 px-3 py-2.5">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary align-middle"
                checked={allSelected}
                onChange={() => onToggleAll(allIds)}
                aria-label="Seleccionar todos"
              />
            </th>
            <th
              className="px-3 py-2.5 font-medium cursor-pointer select-none hover:text-foreground transition-colors"
              onClick={() => toggleSort("name")}
            >
              Producto <SortIcon col="name" />
            </th>
            <th
              className="w-36 px-3 py-2.5 font-medium cursor-pointer select-none hover:text-foreground transition-colors"
              onClick={() => toggleSort("category")}
            >
              Categoría <SortIcon col="category" />
            </th>
            <th className="w-32 px-3 py-2.5 font-medium">Precio</th>
            <th
              className="w-28 px-3 py-2.5 font-medium cursor-pointer select-none hover:text-foreground transition-colors"
              onClick={() => toggleSort("stock")}
            >
              Stock <SortIcon col="stock" />
            </th>
            <th className="w-24 px-3 py-2.5 font-medium">Costo</th>
            <th className="w-20 px-3 py-2.5 font-medium">Activo</th>
            <th className="w-12 px-3 py-2.5"></th>
          </tr>
        </thead>
        <tbody>
          {sortedOffers.map((offer) => {
            const cost = costByProduct?.[offer.id];
            const lowStock =
              offer.stock_control && offer.stock !== null && offer.stock <= (offer.stock_low_threshold ?? 5);
            // Tarjetas de regalo: fila informativa, se gestionan en la
            // pestaña Tarjetas (sin edición ni acciones de catálogo).
            const isGift = isGiftProductRow(offer);
            if (isGift) {
              return (
                <tr key={offer.id} className="border-b border-border last:border-0 bg-violet-50/40">
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ProductImage
                        src={offer.image_url}
                        name={offer.name}
                        alt={offer.name}
                        className="h-10 w-10 rounded-lg flex-shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium truncate">{offer.name}</span>
                          <Badge className="bg-violet-100 text-violet-700 text-[10px] px-1.5 py-0">🎁 Tarjeta</Badge>
                          {!offer.available && (
                            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                              Pausada
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground truncate">{offer.category || "—"}</td>
                  <td className="px-3 py-2 tabular-nums whitespace-nowrap">
                    ${Number(offer.price).toLocaleString("es-AR")}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">—</td>
                  <td className="px-3 py-2 text-muted-foreground">—</td>
                  <td className="px-3 py-2 text-muted-foreground text-xs">
                    {offer.available ? "En venta" : "Pausada"}
                  </td>
                  <td className="px-3 py-2">
                    <GiftcardManageButton label="Tarjetas" />
                  </td>
                </tr>
              );
            }
            return (
              <tr
                key={offer.id}
                onClick={() => onEdit(offer)}
                className="border-b border-border last:border-0 hover:bg-muted/40 cursor-pointer transition-colors"
              >
                <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary align-middle"
                    checked={selected.has(offer.id)}
                    onChange={() => onToggleSelect(offer.id)}
                    aria-label={`Seleccionar ${offer.name}`}
                  />
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ProductImage
                      src={offer.image_url}
                      name={offer.name}
                      alt={offer.name}
                      className="h-10 w-10 rounded-lg flex-shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-medium truncate">{offer.name}</span>
                        {offer.featured_today && (
                          <Badge className="bg-sun/15 text-[var(--ts-accent-strong)] text-[10px] px-1.5 py-0">Hoy</Badge>
                        )}
                        {offer.promo_only && (
                          <Badge className="bg-violet-100 text-violet-700 text-[10px] px-1.5 py-0">Solo promo</Badge>
                        )}
                        {!offer.available && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                            Pausado
                          </Badge>
                        )}
                        {(() => {
                          const st = getPricingStatus(offer);
                          if (st.stage === "listo" && st.priceSource !== "manual") return null;
                          return (
                            <Badge
                              variant="secondary"
                              className={`text-[10px] px-1.5 py-0 ${st.tone === "warning" ? "bg-amber-100 text-amber-800" : "bg-muted text-muted-foreground"}`}
                              title={st.missing.length ? `Falta: ${st.missing.join(", ")}` : "Precio cargado a mano"}
                            >
                              {st.label}
                            </Badge>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-2 text-muted-foreground truncate">{offer.category || "—"}</td>
                <td className="px-3 py-2 tabular-nums whitespace-nowrap">
                  {offer.promo_price ? (
                    <>
                      <span className="line-through text-muted-foreground">
                        ${Number(offer.price).toLocaleString("es-AR")}
                      </span>{" "}
                      <span className="text-primary font-medium">
                        ${Number(offer.promo_price).toLocaleString("es-AR")}
                      </span>
                    </>
                  ) : (
                    <>${Number(offer.price).toLocaleString("es-AR")}</>
                  )}
                  {autoMode && offer.price_source === "lista" && Number(offer.price) > 0 && (
                    <span
                      className="ml-1.5 text-[10px] rounded-full border border-border px-1.5 py-0.5 whitespace-nowrap align-middle"
                      title="Precio calculado con costo + empaque + lista"
                    >
                      🤖 Auto
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 tabular-nums">
                  {!offer.stock_control || offer.stock === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : offer.stock === 0 ? (
                    <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                      Sin stock
                    </Badge>
                  ) : (
                    <span className={lowStock ? "text-red-700 font-medium" : ""}>
                      {offer.stock}
                      {lowStock ? " ⚠️" : ""}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">
                  {cost && cost.cost !== null && cost.cost !== undefined ? (
                    <Badge
                      className={`text-[10px] px-1.5 py-0 tabular-nums ${
                        cost.status === "ok"
                          ? "bg-green-100 text-green-700"
                          : cost.status === "warn"
                            ? "bg-amber-100 text-amber-700"
                            : cost.status === "bad"
                              ? "bg-red-100 text-red-700"
                              : "bg-gray-100 text-gray-500"
                      }`}
                      title={`Costo ${cost.cost !== null ? `$${Number(cost.cost).toLocaleString("es-AR")}` : "—"}`}
                    >
                      {cost.pct !== null && cost.pct !== undefined
                        ? `${Number(cost.pct).toLocaleString("es-AR")}%`
                        : "Costo"}
                    </Badge>
                  ) : showBuyCost && offer.cost_last != null ? (
                    <span
                      className="tabular-nums"
                      title={Number(offer.packaging_cost || 0) > 0
                        ? `Costo ${Number(offer.cost_last).toLocaleString("es-AR")} + empaque ${Number(offer.packaging_cost).toLocaleString("es-AR")}`
                        : "Costo de compra (último)"}
                    >
                      ${Number(effectiveCostFromDb(offer)).toLocaleString("es-AR")}
                      {Number(offer.packaging_cost || 0) > 0 && (
                        <span className="ml-0.5 text-[10px] text-muted-foreground" title="Incluye empaque">📦</span>
                      )}
                      {(() => {
                        const g = gainFromPriceCost(
                          Number(offer.promo_price ?? offer.price),
                          effectiveCostFromDb(offer) ?? Number(offer.cost_last)
                        );
                        if (!g) return null;
                        return (
                          <span className="ml-1 text-[10px] text-muted-foreground">
                            · {g.margin.toFixed(0)}% margen
                          </span>
                        );
                      })()}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                  {Number(offer.price) === 0 ? (
                    <Badge
                      variant="outline"
                      className="text-[10px] px-1.5 py-0 whitespace-nowrap"
                      title="Calculá el precio con costo + lista para publicar"
                    >
                      ⏸️ Sin precio
                    </Badge>
                  ) : (
                    <Switch checked={offer.available} onCheckedChange={() => onToggleAvailable(offer)} />
                  )}
                </td>
                <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                  <DropdownMenu
                    trigger={<span className="text-xl leading-none">⋯</span>}
                    items={[
                      { label: "Editar", icon: "✏️", onClick: () => onEdit(offer) },
                      {
                        label: offer.featured_today ? "Quitar de Hoy" : "Oferta del día",
                        icon: "⭐",
                        onClick: () => onToggleFeatured(offer),
                      },
                      ...(onToggleSuggestible
                        ? [
                            {
                              label: offer.suggestible ? "Quitar de sugeridos" : "Sugerir en carrito",
                              icon: "🛒",
                              onClick: () => onToggleSuggestible(offer),
                            },
                          ]
                        : []),
                      ...(onTogglePromoOnly
                        ? [
                            {
                              label: offer.promo_only ? "Volver al menú" : "Solo promo",
                              icon: "🏷️",
                              onClick: () => onTogglePromoOnly(offer),
                            },
                          ]
                        : []),
                      {
                        label: "Eliminar",
                        icon: "🗑️",
                        onClick: () => onDelete(offer),
                        destructive: true,
                      },
                    ]}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
