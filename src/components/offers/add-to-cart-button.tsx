"use client";

import { useState, useCallback } from "react";
import { useCart } from "@/lib/cart";
import type { CartModifier, CartVolumeGroup } from "@/lib/cart";
import { useMxList } from "@/lib/mx-list";
import type { ProductModifier } from "@/types/database";
import { ModifierPicker } from "./modifier-picker";
import { useToast } from "@/lib/toast";
import { selectionHasPromo } from "@/lib/modifier-select";
import { Check } from "lucide-react";

type AddToCartButtonProps = {
  offerId: string;
  name: string;
  price: number;
  vendor: {
    id: string;
    slug: string;
    storeName: string;
    whatsapp: string;
    vertical?: string | null;
    deliveryFee?: number | null;
    freeDeliveryMin?: number | null;
    cashDiscountPct?: number | null;
    volumeGroups?: CartVolumeGroup[];
    deliveryMode?: "flat" | "zones" | null;
    deliveryAreaText?: string | null;
    deliveryZones?: { id: string; name: string; description: string | null; fee: number }[];
  };
  modifiers?: ProductModifier[];
  /** La promo de este ítem está excluida del descuento en efectivo. */
  cashExcluded?: boolean;
  /** Precio de lista (si price trae promo, para espejo de volumen). */
  origPrice?: number;
  /** El price viene de una promo. */
  hasPromo?: boolean;
  /** Pack (ej: 6): el quick-add agrega un pack completo por click. */
  packSize?: number;
  /** Precio del paquete completo (fuente del dinero con pack). */
  packPrice?: number;
  /** Foto miniatura para el carrito (moda). Opcional, no rompe gastro. */
  image?: string | null;
  /** Tarjeta de regalo: el ítem viaja marcado para entrega digital. */
  isGift?: boolean;
  /** Cantidad a agregar (grilla/vidriera). Default 1. Con pack se ignora (manda el pack). */
  qty?: number;
  /** Callback tras agregar (la ficha de grilla se cierra y vuelve al catálogo). */
  onAdded?: () => void;
  /**
   * Destino del ítem: "cart" (default, micrositio / carta con pedido) o
   * "mx-list" (lista informativa de la carta sola, almacenamiento propio).
   */
  target?: "cart" | "mx-list";
  /** Muestra stepper de cantidad dentro del picker de opciones. */
  showPickerQty?: boolean;
  /** Tope del stepper del picker (stock si hay control). */
  pickerMaxQty?: number;
};

export function AddToCartButton({
  offerId,
  name,
  price,
  vendor,
  modifiers,
  cashExcluded,
  origPrice,
  hasPromo,
  packSize,
  packPrice,
  image,
  qty,
  isGift,
  onAdded,
  showPickerQty,
  pickerMaxQty,
  target = "cart",
}: AddToCartButtonProps) {
  const { addItem, items } = useCart();
  const mxList = useMxList();
  const { addToast } = useToast();
  const [added, setAdded] = useState(false);
  const [showPicker, setShowPicker] = useState(false);

  const doAdd = useCallback(
    (mods?: CartModifier[], n?: number) => {
      const hasPack = packSize != null && packSize >= 2;
      const count = hasPack ? packSize : Math.max(1, Math.floor(n ?? qty ?? 1));

      // Lista informativa de la carta sola: almacenamiento propio, sin carrito.
      if (target === "mx-list") {
        const created = mxList.addItem({
          offerId,
          name,
          price,
          qty: count,
          modifiers: mods?.map((m) => ({ group: m.group, label: m.label, price_mod: m.price_mod, price_total: m.price_total })),
          packSize: hasPack ? packSize : undefined,
          packPrice: packPrice && hasPack ? packPrice : undefined,
          image: image ?? null,
        });
        addToast(created ? `${name} sumado a tu lista` : `${count} × ${name} en tu lista`);
        setAdded(true);
        setTimeout(() => setAdded(false), 1500);
        onAdded?.();
        return;
      }

      const switched = addItem(vendor, {
        offerId,
        name,
        price,
        qty: count,
        modifiers: mods,
        // Una opción en promo marca el ítem en promo (sin cash), como el producto.
        cashExcluded: cashExcluded || selectionHasPromo(modifiers, mods),
        origPrice,
        hasPromo: hasPromo || selectionHasPromo(modifiers, mods),
        packSize: hasPack ? packSize : undefined,
        packPrice: packPrice && hasPack ? packPrice : undefined,
        image: image ?? null,
        isGift: isGift === true ? true : undefined,
      });
      if (switched) {
        addToast("Se limpió el carrito anterior (solo podés pedir de un local a la vez)");
      } else {
        addToast(count > 1 ? `${count} × ${name} agregados al carrito` : `${name} agregado al carrito`);
      }
      // Pack combinable: si el producto es miembro de un grupo multi y el pack
      // no estaba completo antes de este agregado, se abre el sheet (el host
      // decide modo armado o festejo según el carrito).
      const grp = (vendor.volumeGroups || []).find(
        (g) =>
          (g.productIds || []).length > 1 &&
          (g.productIds || []).map(String).includes(String(offerId))
      );
      if (grp) {
        const ids = new Set((grp.productIds || []).map(String));
        const before = switched
          ? 0
          : items.reduce((s, i) => (ids.has(String(i.offerId)) ? s + i.qty : s), 0);
        const top = [...(grp.tiers || [])].sort((a, b) => a.minQty - b.minQty).pop();
        if (top && before < top.minQty) {
          window.dispatchEvent(
            new CustomEvent("portal659:open-pack", { detail: { groupId: grp.id } })
          );
        }
      }
      setAdded(true);
      setTimeout(() => setAdded(false), 1500);
      onAdded?.();
    },
    [addItem, items, vendor, offerId, name, price, cashExcluded, origPrice, hasPromo, packSize, packPrice, image, qty, isGift, onAdded, addToast, modifiers, target, mxList]
  );

  const handleClick = useCallback(() => {
    if (modifiers && modifiers.length > 0) {
      setShowPicker(true);
    } else {
      doAdd();
    }
  }, [modifiers, doAdd]);

  // Pack: se agrega el paquete completo por click (el stepper del picker
  // confundiría "6 sandwiches" con "6 packs" — siempre manda 1 pack).
  const hasPack = packSize != null && packSize >= 2;

  return (
    <>
      <button
        onClick={handleClick}
        disabled={added}
        className={`pv2-add-btn rounded-md px-3 py-1.5 text-sm font-medium transition-all ${
          added
            ? "bg-green-500 text-white animate-pop-in"
            : "bg-primary text-primary-foreground hover:bg-primary/90 active:scale-95"
        }`}
      >
        {added ? (
          <span className="inline-flex items-center gap-1">
            <Check className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
            Agregado
          </span>
        ) : "Agregar"}
      </button>

      {showPicker && (
        <ModifierPicker
          modifiers={modifiers!}
          productName={name}
          basePrice={price}
          onConfirm={(selected, _finalPrice, pickerQty) => {
            doAdd(selected.length > 0 ? selected : undefined, pickerQty);
            setShowPicker(false);
          }}
          onCancel={() => setShowPicker(false)}
          showQty={showPickerQty && !hasPack}
          maxQty={pickerMaxQty}
        />
      )}
    </>
  );
}
