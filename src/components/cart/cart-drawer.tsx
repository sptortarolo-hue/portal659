"use client";

import Link from "next/link";
import { Fragment, useMemo } from "react";
import { usePathname } from "next/navigation";
import { useCart } from "@/lib/cart";
import { isImmersivePath } from "@/lib/immersive";
import {
  isValidWeight,
  nudgeWeight,
  readWeightRules,
  weightError,
  weightStepLabel,
} from "@/lib/weight-rules";
import { cartLineTotal } from "@/lib/order-line";
import { mirrorVolume } from "@/lib/volume-mirror";
import { ProductImage } from "@/components/product-image";
import { VolumeProgress } from "@/components/store/volume-progress";
import { CartSuggestions } from "@/components/cart/cart-suggestions";
import { Package, ShoppingBag, Snowflake } from "lucide-react";

export function CartDrawer() {
  const pathname = usePathname();
  const { open, setOpen, items, vendor, total, count, setQty, removeItem, clear } = useCart();
  const vol = useMemo(() => mirrorVolume(items, vendor?.volumeGroups), [items, vendor]);
  // Mismas reglas de peso que el micrositio (múltiplo + mínimo del comercio).
  const weightRules = readWeightRules(vendor?.weightStepKg, vendor?.weightMinKg);
  const netTotal = total - vol.volumeDiscount;

  // Pantalla TV: el carrito es del portal, no de la pantalla del local.
  if (isImmersivePath(pathname)) return null;
  if (!open) return null;

  return (
    <div
      className="pv2 fixed inset-0 z-[60] bg-black/40 transition-opacity animate-fade-in-up"
      onClick={() => setOpen(false)}
    >
      <div
        className="absolute right-0 top-0 h-full w-full max-w-md flex flex-col bg-card border border-border rounded-2xl shadow-xl animate-slide-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div>
            <h2 className="pv2-title font-display text-lg font-semibold">Tu pedido</h2>
            {vendor && (
              <p className="pv2-subtitle text-xs">{vendor.storeName}</p>
            )}
          </div>
          <button
            onClick={() => setOpen(false)}
            className="pv2-pill h-8 w-8 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            aria-label="Cerrar"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Items */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          {items.length === 0 ? (
            <div className="text-center py-16">
              <div className="pv2-section-icon mx-auto mb-3">
                <ShoppingBag className="h-6 w-6" />
              </div>
              <p className="pv2-title">Tu carrito está vacío</p>
              <p className="pv2-subtitle text-xs mt-1">
                Agregá productos de un local para empezar
              </p>
              <Link
                href="/buscar"
                onClick={() => setOpen(false)}
                className="pv2-btn pv2-btn-primary mt-5 inline-flex px-5 py-2.5 text-sm"
              >
                Explorar el barrio
              </Link>
            </div>
          ) : (
            (() => {
              // Una línea por pack: miembros del mismo pack juntos con encabezado.
              // Solo visual (totales intactos, el servidor recalcula y manda).
              const order = items.map((_, idx) => idx);
              const gkey = (idx: number) => vol.lines[idx]?.groupId || "";
              order.sort((a, b) => gkey(a).localeCompare(gkey(b)));
              let lastGroup = "\0";
              return order.map((idx) => {
              const item = items[idx];
              const gid = gkey(idx);
              const applied = gid ? vol.applied.find((a) => a.groupId === gid) : undefined;
              const header = applied && gid !== lastGroup ? (
                <p key={`gh-${gid}`} className="pv2-chip pt-1">
                  <Snowflake className="h-3 w-3" /> {applied.groupName} · {applied.label}
                </p>
              ) : null;
              lastGroup = gid;
              const key = `${item.offerId}-${JSON.stringify(item.modifiers || [])}`;
              const lineTotal = cartLineTotal(item);
              return (
                <Fragment key={key}>
                {header}
                <div
                  key={key}
                  className="pv2-card p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex gap-2.5 flex-1">
                      {item.image ? (
                        <div className="h-14 w-14 rounded-xl overflow-hidden flex-shrink-0 bg-muted">
                          <ProductImage src={item.image} name={item.name} vertical={vendor?.vertical} alt={item.name} className="w-full h-full object-cover" />
                        </div>
                      ) : null}
                      <div className="min-w-0 flex-1">
                      <p className="font-medium text-sm leading-tight">
                        {item.name}
                        {item.packSize ? (
                          <span className="pv2-chip ml-1.5 align-middle whitespace-nowrap">pack x{item.packSize}</span>
                        ) : null}
                        {(item as any).unit === "kg" ? (
                          <span className="pv2-chip ml-1.5 align-middle whitespace-nowrap">$/kg</span>
                        ) : null}
                      </p>
                      {item.modifiers && item.modifiers.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {item.modifiers.map((m, mi) => (
                            <span
                              key={mi}
                              className="pv2-chip pv2-chip-muted"
                            >
                              {m.group ? `${m.group}: ` : ""}{m.label}
                              {m.price_total != null
                                ? ` $${Number(m.price_total).toLocaleString("es-AR")}`
                                : m.price_mod > 0 && ` +$${m.price_mod.toLocaleString("es-AR")}`}
                            </span>
                          ))}
                        </div>
                      )}
                      </div>
                    </div>
                    <button
                      onClick={() => removeItem(item.offerId, item.modifiers)}
                      className="pv2-pill flex-shrink-0 p-1 text-muted-foreground hover:text-red-500 hover:bg-muted"
                      aria-label="Eliminar"
                    >
                      <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {(item as any).unit === "kg" ? (
                      <div className="flex-shrink-0 space-y-0.5">
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => setQty(item.offerId, nudgeWeight(item.qty, -1, weightRules), item.modifiers)}
                            className="pv2-pill h-8 w-8 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                            aria-label="Menos peso"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step={weightRules.step > 0 ? weightRules.step : 0.001}
                            value={item.qty}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const v = Number(raw.replace(",", "."));
                              if (isValidWeight(v, weightRules)) {
                                setQty(item.offerId, v, item.modifiers);
                              } else if (raw.trim() === "") {
                                // Borrón total: vuelve al piso (mínimo o paso).
                                setQty(item.offerId, nudgeWeight(0, 1, weightRules), item.modifiers);
                              }
                            }}
                            className="pv2-pill w-16 h-8 px-1 text-sm text-center tabular-nums"
                            aria-label={`Peso en kilos de ${item.name}`}
                          />
                          <span className="text-[11px] text-muted-foreground">kg</span>
                          <button
                            onClick={() => setQty(item.offerId, nudgeWeight(item.qty, 1, weightRules), item.modifiers)}
                            className="pv2-pill h-8 w-8 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                            aria-label="Más peso"
                          >
                            +
                          </button>
                        </div>
                        {!isValidWeight(item.qty, weightRules) && (
                          <p className="text-[10px] text-red-600">
                            {weightError(item.qty, weightRules, item.name)}
                          </p>
                        )}
                        {(weightRules.step > 0 || weightRules.min > 0) && isValidWeight(item.qty, weightRules) && (
                          <p className="text-[10px] text-muted-foreground">
                            {[
                              weightRules.step > 0 ? weightStepLabel(weightRules.step) : "",
                              weightRules.min > 0
                                ? `mínimo ${(weightRules.min * 1000).toLocaleString("es-AR", { maximumFractionDigits: 3 })} g`
                                : "",
                            ].filter(Boolean).join(" · ")}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="pv2-pill flex items-center flex-shrink-0">
                      <button
                        onClick={() =>
                          setQty(
                            item.offerId,
                            item.qty - (item.packSize || 1),
                            item.modifiers
                          )
                        }
                        className="pv2-pill h-8 w-8 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                      >
                        −
                      </button>
                      <span className="w-10 text-center text-sm font-medium tabular-nums">
                        {item.qty}
                      </span>
                      <button
                        onClick={() =>
                          setQty(
                            item.offerId,
                            item.qty + (item.packSize || 1),
                            item.modifiers
                          )
                        }
                        className="pv2-pill h-8 w-8 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                      >
                        +
                      </button>
                      </div>
                    )}
                    <span className="pv2-price">
                      ${lineTotal.toLocaleString("es-AR")}
                    </span>
                  </div>
                </div>
                </Fragment>
              );
              });
            })()
          )}
        </div>

        {/* Sugerencias */}
        {items.length > 0 && vendor && <CartSuggestions />}

        {/* Footer */}
        {items.length > 0 && vendor && (
          <div className="border-t border-border px-6 pt-4 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)] space-y-3 bg-card">
            {vendor.volumeGroups && vendor.volumeGroups.length > 0 && (
              <VolumeProgress groups={vendor.volumeGroups} showMembers />
            )}
            {vol.volumeDiscount > 0 && (
              <div className="flex items-center justify-between text-sm font-medium">
                <span className="pv2-chip">
                  <Package className="h-3 w-3" /> Desc. volumen{vol.applied.length > 0 ? ` (${vol.applied.map((a) => a.label).join(" · ")})` : ""}
                </span>
                <span className="tabular-nums">−${vol.volumeDiscount.toLocaleString("es-AR")}</span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">
                {count} producto{count !== 1 ? "s" : ""}
              </span>
              <span className="pv2-price">
                ${netTotal.toLocaleString("es-AR")}
              </span>
            </div>
            <Link
              href={`/checkout?tienda=${vendor.slug}`}
              onClick={() => setOpen(false)}
              className="pv2-btn pv2-btn-primary w-full py-3 text-sm"
            >
              Confirmar pedido
            </Link>
            <button
              onClick={clear}
              className="pv2-btn w-full text-center text-xs text-muted-foreground hover:text-red-500 hover:bg-muted transition-colors py-1"
            >
              Vaciar carrito
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
