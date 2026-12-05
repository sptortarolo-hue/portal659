"use client";

import { useState, useMemo, useEffect } from "react";
import { Check, Ruler, X } from "lucide-react";
import { useCart } from "@/lib/cart";
import type { CartModifier } from "@/lib/cart";
import { useMxList } from "@/lib/mx-list";
import { useToast } from "@/lib/toast";
import { CashPrice } from "@/components/store/cash-price";
import { cashAppliesToItem, normalizeCashPct } from "@/lib/cash-discount";
import { selectionHasPromo } from "@/lib/modifier-select";
import { ModifierPicker } from "@/components/offers/modifier-picker";
import { parseGuideLine } from "@/lib/size-guides";
import { variantMatches, dimSuffix } from "@/lib/variant-utils";
import type { ProductModifier, ProductVariant } from "@/types/database";

type Props = {
  productId: string;
  name: string;
  variants: ProductVariant[];
  vendor: {
    id: string;
    slug: string;
    storeName: string;
    whatsapp: string;
    vertical?: string | null;
    deliveryFee?: number | null;
    freeDeliveryMin?: number | null;
    cashDiscountPct?: number | null;
    /** Pesables: múltiplo de venta en kg (0/NULL = libre). */
    weightStepKg?: number | null;
    /** Pesables: peso mínimo de venta en kg (0/NULL = sin mínimo). */
    weightMinKg?: number | null;
    deliveryMode?: "flat" | "zones" | null;
    deliveryAreaText?: string | null;
    deliveryZones?: { id: string; name: string; description: string | null; fee: number }[];
  };
  stockControl?: boolean;
  /** La promo del producto está excluida del descuento en efectivo. */
  cashExcluded?: boolean;
  /** Foto miniatura para el carrito (moda). Opcional, no rompe gastro. */
  image?: string | null;
  /** Guía de talles (texto, "Talle: medidas" por línea). Muestra link + modal si viene. */
  sizeGuide?: string | null;
  /** Stepper de cantidad (moda). Gastro con variantes sigue agregando de a 1. */
  allowQty?: boolean;
  /** Opciones combinables (agregados del comercio): conviven con color/talle. */
  modifiers?: ProductModifier[];
  /** Al cambiar de color (la ficha cambia la foto principal a la de ese color). */
  onColorChange?: (color: string) => void;
  /** Callback tras agregar (la ficha de grilla se cierra y vuelve al catálogo). */
  onAdded?: () => void;
  /** Destino: carrito (default) o lista informativa de la carta sola. */
  target?: "cart" | "mx-list";
};

export function VariantSelector({ productId, name, variants, vendor, stockControl = true, cashExcluded = false, image, sizeGuide, allowQty = false, modifiers, onColorChange, onAdded, target = "cart" }: Props) {
  const { addItem } = useCart();
  const mxList = useMxList();
  const { addToast } = useToast();
  const [color, setColor] = useState<string | null>(null);
  const [talle, setTalle] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [showPicker, setShowPicker] = useState(false);

  const slowStock = stockControl && variants.some((v) => (v.stock ?? 0) > 0 && (v.stock ?? 0) <= 5);

  const colors = useMemo(() => Array.from(new Set(variants.map((v) => v.color).filter(Boolean))).sort(), [variants]);
  const talles = useMemo(() => Array.from(new Set(variants.map((v) => v.talle).filter(Boolean))).sort(), [variants]);

  const withColor = color ? variants.filter((v) => v.color === color) : variants;
  const availableTalles = Array.from(new Set(withColor.map((v) => v.talle).filter(Boolean))).sort();

  // Variantes de una sola dimensión (cartera sin talles, o talles sin color):
  // el valor ausente matchea "" (no null) — las filas guardan "" en DB.
  const current = variants.find((v) => variantMatches(v, color ?? "", talle ?? "")) || null;
  const outOfStock = stockControl && current != null && (current.stock ?? 0) <= 0;

  const price = current ? (current.promo != null ? current.promo : current.price) : null;
  const promo = current?.promo != null ? -Math.round((1 - current.promo / current.price) * 100) : null;
  const showCash =
    current != null && price != null &&
    normalizeCashPct(vendor.cashDiscountPct) > 0 &&
    cashAppliesToItem({ hasPromo: current.promo != null, excluded: cashExcluded });

  const totalStock = stockControl ? variants.reduce((acc, v) => acc + (v.stock ?? 0), 0) : 1;

  // Cantidad máxima: stock de la combinación elegida (sin control = sin tope).
  const maxQty = stockControl && current ? Math.max(1, current.stock ?? 0) : 99;

  // Al cambiar color/talle, la cantidad vuelve a 1 (puede no haber stock del anterior).
  useEffect(() => { setQty(1); }, [color, talle]);

  // Una sola dimensión (o un único valor): queda elegida al abrir la ficha.
  useEffect(() => {
    if (colors.length === 0 && talles.length === 1) setTalle(talles[0]);
    if (colors.length === 1 && talles.length === 0) setColor(colors[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talles, colors]);

  // Mods sintéticos de la variante (Color/Talle). price_mod 0: el precio ya
  // está definido en el producto según variante. Conviven con los agregados.
  function variantMods(c: ProductVariant): CartModifier[] {
    const mods: CartModifier[] = [];
    if (c.color) mods.push({ group: "Color", label: c.color, price_mod: 0 });
    if (c.talle) mods.push({ group: "Talle", label: c.talle, price_mod: 0 });
    return mods;
  }

  function doAdd(c: ProductVariant, mods: CartModifier[], n: number) {
    if (!c || outOfStock) return;
    // Promo de la línea: por variante o por opción en promo (igual que gastro).
    const promoLine = c.promo != null || selectionHasPromo(modifiers, mods);

    // Lista informativa de la carta sola: almacenamiento propio, sin carrito.
    if (target === "mx-list") {
      mxList.addItem({
        offerId: productId,
        variantId: c.id,
        name,
        price: price!,
        qty: n,
        modifiers: mods.map((m) => ({ group: m.group, label: m.label, price_mod: m.price_mod, price_total: m.price_total })),
        image: image ?? null,
      });
      addToast(n > 1 ? `${name}${dimSuffix(c.color, c.talle)} sumado × ${n} a tu lista` : `${name}${dimSuffix(c.color, c.talle)} sumado a tu lista`);
      setAdded(true);
      setTimeout(() => setAdded(false), 1500);
      onAdded?.();
      return;
    }

    const switched = addItem(
      { id: vendor.id, slug: vendor.slug, storeName: vendor.storeName, whatsapp: vendor.whatsapp, vertical: vendor.vertical, deliveryFee: vendor.deliveryFee ?? null, freeDeliveryMin: vendor.freeDeliveryMin ?? null, cashDiscountPct: vendor.cashDiscountPct ?? null, weightStepKg: vendor.weightStepKg ?? null, weightMinKg: vendor.weightMinKg ?? null, deliveryMode: vendor.deliveryMode ?? null, deliveryAreaText: vendor.deliveryAreaText ?? null, deliveryZones: vendor.deliveryZones },
      { offerId: productId, variantId: c.id, name, price: price!, qty: n, modifiers: mods, hasPromo: promoLine, cashExcluded: promoLine && cashExcluded, image: image ?? null }
    );
    addToast(n > 1 ? `${name}${dimSuffix(c.color, c.talle)} agregado × ${n} al carrito` : `${name}${dimSuffix(c.color, c.talle)} agregado al carrito`);
    setAdded(true);
    setTimeout(() => setAdded(false), 1500);
    onAdded?.();
    if (switched) addToast("Se limpió el carrito anterior (solo podés pedir de un local a la vez)");
  }

  function handleAdd() {
    if (!current || outOfStock) return;
    if (modifiers && modifiers.length > 0) {
      // Opciones combinables: el picker de agregados se abre sobre la variante
      // elegida y su confirm agrega todo junto (color/talle + opciones).
      setShowPicker(true);
      return;
    }
    doAdd(current, variantMods(current), allowQty ? Math.min(qty, maxQty) : 1);
  }

  const guideLines = sizeGuide
    ? sizeGuide.split("\n").map((l) => l.trim()).filter(Boolean).map(parseGuideLine)
    : [];

  return (
    <div className="space-y-3">
      {colors.length > 0 && (
        <div>
          <p className="text-xs font-medium text-muted-foreground mb-1.5">Color</p>
          <div className="flex flex-wrap gap-1.5">
            {colors.map((c) => {
              const cStock = variants.filter((v) => v.color === c).reduce((a, v) => a + (v.stock ?? 0), 0);
              const cOut = stockControl && cStock <= 0;
              return (
                <button
                  key={c}
                  type="button"
                  disabled={cOut}
                  onClick={() => { setColor(c); setTalle(null); onColorChange?.(c); }}
                  className={`pv2-pill px-3 py-1.5 text-xs font-semibold ${
                    color === c
                      ? "pv2-active"
                      : cOut
                        ? "pv2-chip-muted opacity-50 cursor-not-allowed"
                        : ""
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {talles.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-1.5 gap-2">
            <p className="text-xs font-medium text-muted-foreground">Talle</p>
            {guideLines.length > 0 && (
              <button
                type="button"
                onClick={() => setGuideOpen(true)}
                className="text-xs font-medium pv2-icon-accent hover:underline whitespace-nowrap inline-flex items-center gap-1"
              >
                <Ruler className="h-3.5 w-3.5" /> Guía de talles
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(color ? availableTalles : talles).map((t) => {
              const scope = color ? variants.filter((v) => v.color === color && v.talle === t) : variants.filter((v) => v.talle === t);
              const tStock = scope.reduce((a, v) => a + (v.stock ?? 0), 0);
              const tOut = stockControl && tStock <= 0;
              return (
                <button
                  key={t}
                  type="button"
                  disabled={tOut}
                  onClick={() => setTalle(t)}
                  className={`pv2-pill px-3 py-1.5 text-sm font-semibold ${
                    talle === t
                      ? "pv2-active"
                      : tOut
                        ? "pv2-chip-muted opacity-50 cursor-not-allowed"
                        : ""
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {current && (
        <div className="flex items-center justify-between border-t pt-3">
          <div>
            {promo != null && (
              <>
                <span className="pv2-chip">-{promo}%</span>
                <span className="ml-2 pv2-price-old">${current.price.toLocaleString("es-AR")}</span>
              </>
            )}
            <div className="pv2-price">
              {showCash ? (
                <CashPrice price={price!} hasPromo={current.promo != null} excluded={cashExcluded} cashPct={vendor.cashDiscountPct} size="md" plainClassName="pv2-price" />
              ) : (
                <>${price!.toLocaleString("es-AR")}</>
              )}
            </div>
          </div>
          <div className="text-right text-xs text-muted-foreground">
            {outOfStock ? (
              <span className="pv2-chip pv2-chip-muted">Sin stock</span>
            ) : (
              <span>{current.stock} disponibles</span>
            )}
          </div>
        </div>
      )}

      {totalStock > 0 && !current && (
        <p className="text-xs text-muted-foreground">Elegí una combinación para ver precio y stock.</p>
      )}

      {allowQty && current && !outOfStock && (
        <div className="flex items-center gap-3">
          <span className="text-xs font-medium text-muted-foreground">Cantidad</span>
          <div className="flex items-center rounded-lg border border-border overflow-hidden">
            <button
              type="button"
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              disabled={qty <= 1}
              className="h-8 w-8 flex items-center justify-center text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-30"
              aria-label="Menos cantidad"
            >
              −
            </button>
            <span className="w-9 text-center text-sm font-semibold tabular-nums">{qty}</span>
            <button
              type="button"
              onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
              disabled={qty >= maxQty}
              className="h-8 w-8 flex items-center justify-center text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-30"
              aria-label="Más cantidad"
            >
              +
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        disabled={!current || outOfStock}
        onClick={handleAdd}
        className={`pv2-btn w-full px-4 py-2 text-sm ${
          added
            ? "pv2-chip animate-pop-in"
            : "pv2-btn-primary disabled:opacity-40 disabled:cursor-not-allowed"
        }`}
      >
        {added ? <><Check className="h-4 w-4" /> Agregado</> : outOfStock || totalStock <= 0 ? "Sin stock" : allowQty && qty > 1 ? `Agregar ${qty} al carrito` : "Agregar al carrito"}
      </button>
      {slowStock && <p className="pv2-chip mt-1 w-fit">¡Quedan pocas unidades!</p>}

      {showPicker && current && modifiers && modifiers.length > 0 && (
        <ModifierPicker
          modifiers={modifiers}
          productName={name}
          basePrice={price!}
          showQty={allowQty}
          maxQty={maxQty}
          initialQty={qty}
          onConfirm={(selected, _finalPrice, pickerQty) => {
            doAdd(current, [...variantMods(current), ...selected], pickerQty ?? (allowQty ? Math.min(qty, maxQty) : 1));
            setShowPicker(false);
          }}
          onCancel={() => setShowPicker(false)}
        />
      )}

      {guideOpen && guideLines.length > 0 && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/60" onClick={() => setGuideOpen(false)} />
          <div
            className="pv2-card absolute inset-x-0 bottom-0 max-h-[80vh] overflow-y-auto rounded-t-2xl sm:inset-0 sm:m-auto sm:max-w-sm sm:h-fit sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 py-3 bg-card border-b border-border">
              <p className="font-display font-semibold">Guía de talles</p>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="pv2-pill h-8 w-8 shrink-0 flex items-center justify-center"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              <table className="w-full text-sm">
                <tbody>
                  {guideLines.map((g, i) =>
                    g ? (
                      <tr key={i} className="border-b border-border last:border-0">
                        <td className="py-2 pr-3 font-semibold whitespace-nowrap">{g.talle}</td>
                        <td className="py-2 text-muted-foreground">{g.rest}</td>
                      </tr>
                    ) : null
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}