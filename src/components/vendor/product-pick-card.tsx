"use client";

import { memo } from "react";
import { ProductImage } from "@/components/product-image";
import { isGiftProductRow } from "@/lib/gift-card-share";

export type PickProduct = {
  id: string;
  name: string;
  price: number;
  promo_price: number | null;
  available: boolean;
  image_url?: string | null;
  category?: string | null;
  vertical?: string | null;
  /** SKU (las giftcards van por sku GC-<monto> o categoría). */
  sku?: string | null;
  /** Venta en packs (ej: 6). El precio es del paquete. */
  pack_size?: number | null;
  /** Unidad de venta: "kg" = precio por kilo (balanza). */
  unit?: string | null;
  /** Presentaciones (hijas) de la familia. */
  presentations?: { id: string; presentation_label?: string | null; price: number; stock?: number | null }[];
};

/**
 * Ficha de producto para armar pedidos (Mostrador y Mesas comparten diseño).
 *
 * memoizada: con catálogos grandes (2000+ productos) el padre se re-renderiza
 * por cada tecla del buscador o cada cambio de medio de pago; sin memo todas
 * las tarjetas se volvían a dibujar y la pantalla perdía fluidez. El callback
 * `onAdd` recibe el producto para que el llamador pueda pasar uno ESTABLE
 * (useCallback) y que el memo sirva de verdad.
 */
export const ProductPickCard = memo(function ProductPickCard({
  product,
  hasModifiers,
  onAdd,
  isCombo = false,
  comboMembers,
  vertical,
  disabled = false,
  disabledLabel = "Sin precio",
}: {
  product: PickProduct;
  hasModifiers: boolean;
  onAdd: (product: PickProduct) => void;
  /** El producto es combo (badge + desglose "Incluye"). */
  isCombo?: boolean;
  /** Componentes del combo (del GET offers comboItemsByProduct). */
  comboMembers?: { name: string; qty: number }[];
  /** Vertical del comercio (para el placeholder branded fuera de gastro). */
  vertical?: string | null;
  /** Producto en borrador (precio 0): se ve grisado pero no se puede agregar. */
  disabled?: boolean;
  /** Texto del badge cuando está deshabilitado. */
  disabledLabel?: string;
}) {
  const p = product;
  const isGift = isGiftProductRow(p);
  return (
    <button
      type="button"
      onClick={disabled ? undefined : () => onAdd(p)}
      disabled={disabled}
      aria-disabled={disabled}
      className={`group text-left rounded-xl border border-border bg-card overflow-hidden transition-all min-w-0 ${
        disabled
          ? "opacity-55 grayscale cursor-not-allowed"
          : "hover:border-primary/50 hover:shadow-sm active:scale-[0.98]"
      }`}
    >
      <div className="relative aspect-square">
        <ProductImage
          src={p.image_url}
          name={p.name}
          category={p.category}
          vertical={vertical ?? p.vertical ?? undefined}
          alt={p.name}
          className="w-full h-full"
          iconClassName="h-10 w-10"
        />
        {isGift && (
          <span className="absolute bottom-2 left-2 rounded-full bg-violet-600 text-white text-[9px] font-bold px-2 py-0.5">
            🎁 Tarjeta
          </span>
        )}
        {isCombo && !isGift && (
          <span className="absolute bottom-2 left-2 rounded-full bg-violet-500 text-white text-[9px] font-bold px-2 py-0.5">
            🧩 Combo
          </span>
        )}
        {isCombo && comboMembers && comboMembers.length > 0 && (
          <span className="block text-[10px] text-violet-700 break-words mt-0.5">
            {(comboMembers.map((c) => (c.qty > 1 ? `${c.qty}× ${c.name}` : c.name)).join(" + ")).slice(0, 90)}
          </span>
        )}
        {disabled ? (
          <span className="absolute top-2 left-2 rounded-full bg-amber-600 text-white text-[9px] font-bold px-2 py-0.5">
            ⏸️ {disabledLabel}
          </span>
        ) : p.available === false ? (
          <span className="absolute top-2 left-2 rounded-full bg-red-500 text-white text-[9px] font-bold px-2 py-0.5">
            Agotado
          </span>
        ) : null}
        {Number(p.pack_size) >= 2 && (
          <span className="absolute top-2 right-2 rounded-full bg-emerald-600 text-white text-[9px] font-bold px-2 py-0.5">
            pack x{Math.floor(Number(p.pack_size))}
          </span>
        )}
        {Array.isArray(p.presentations) && p.presentations.length > 0 && (
          <span className="absolute top-2 left-2 rounded-full bg-primary text-primary-foreground text-[9px] font-bold px-2 py-0.5">
            {p.presentations.length} tamaños
          </span>
        )}
        {(p as any).unit === "kg" && (
          <span className="absolute top-2 right-2 rounded-full bg-sky-600 text-white text-[9px] font-bold px-2 py-0.5">
            $/kg
          </span>
        )}
      </div>
      <div className="p-2 min-w-0">
        <p className="text-xs font-medium line-clamp-2 break-words">{p.name}</p>
        <div className="flex items-baseline gap-1 mt-0.5 flex-wrap min-w-0">
          <span className={`text-sm font-semibold tabular-nums ${disabled ? "text-muted-foreground" : "text-primary"}`}>
            {disabled
              ? "Sin precio"
              : `$${Number(p.promo_price ?? p.price).toLocaleString("es-AR")}${(p as any).unit === "kg" ? "/kg" : ""}`}
          </span>
          {p.promo_price != null && (
            <span className="text-[10px] text-muted-foreground line-through">
              ${Number(p.price).toLocaleString("es-AR")}
            </span>
          )}
        </div>
        {hasModifiers && (
          <span className="inline-block mt-0.5 text-[9px] font-medium text-primary/70">+ opciones</span>
        )}
      </div>
    </button>
  );
});
