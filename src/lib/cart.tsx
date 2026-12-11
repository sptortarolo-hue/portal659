"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { cartLineTotal } from "@/lib/order-line";

export type CartModifier = {
  group: string;
  label: string;
  /** Aporte al total del ítem (regla canónica). En modo total = total_opción − base. */
  price_mod: number;
  /** Precio final de la opción (modo "total" del grupo). Solo display. */
  price_total?: number | null;
};

export type CartItem = {
  offerId: string;
  /** Variante elegida (moda): se usa para reservar/reponer stock. */
  variantId?: string;
  name: string;
  /** Foto miniatura (moda: portada del producto). Opcional: carritos viejos no la traen. */
  image?: string | null;
  /** Precio POR UNIDAD (con pack: price del paquete / pack_size — derivado para display). */
  price: number;
  qty: number;
  modifiers?: CartModifier[];
  /** La promo de este ítem está excluida del descuento en efectivo. */
  cashExcluded?: boolean;
  /** Precio de lista POR UNIDAD al agregar (si price trae promo, para espejo de volumen). */
  origPrice?: number;
  /** El price viene de una promo. */
  hasPromo?: boolean;
  /** Pack (ej: 6): qty es siempre múltiplo de esto y el stepper va de a N. */
  packSize?: number;
  /** Tarjeta de regalo: compra 100% digital, se entrega por WhatsApp. */
  isGift?: boolean;
  /** Unidad de venta: "kg" = fraccionado por peso (qty decimal). */
  unit?: string;
  /** true = línea de paquete online (precio fijo package_price). */
  package?: boolean;
  /**
   * Precio del PAQUETE completo (sin mods). Con pack, es la fuente del dinero:
   * línea = packPrice × (qty/packSize) + mods×qty. Nunca sumar unidades
   * redondeadas (11500/6=1916,67 → 6×1916,67 = 11500,02 ≠ 11500).
   */
  packPrice?: number;
  /** Componentes elegidos si el ítem es un combo (armado por unidad). */
  comboMembers?: { product_id: string; name: string; qty: number; variant_id?: string | null; color?: string | null; talle?: string | null }[];
};

/** Firma de las piezas del combo: dos armados distintos del mismo combo NO se fusionan. */
function comboMembersKey(m?: { product_id: string; variant_id?: string | null; qty: number }[] | null): string {
  if (!m || !Array.isArray(m) || m.length === 0) return "";
  return JSON.stringify(m.map((x) => [String(x.product_id), String(x.variant_id || ""), Number(x.qty) || 1]));
}

/** Grupo de volumen (espejo visual; el servidor recalcula y manda). */
export type CartVolumeGroup = {
  id: string;
  name: string;
  productIds: string[];
  combinePromo: boolean;
  combineCash: boolean;
  extrasIncluded: boolean;
  tiers: { minQty: number; kind: "fixed_total" | "percent_off" | "unit_price"; value: number }[];
  /** Escala interna: 1 unidades, 1000 kg (gramos). */
  scale?: number;
  /** Nombres de los miembros (lo arma el server para mostrar "se combina con"). */
  memberNames?: string[];
};

export type CartVendor = {
  id: string;
  slug: string;
  storeName: string;
  whatsapp: string;
  vertical?: string | null;
  deliveryFee?: number | null;
  freeDeliveryMin?: number | null;
  /** "ambos" | "retiro" | "domicilio" — el checkout solo ofrece lo habilitado. */
  deliveryOptions?: string | null;
  /** Medios de pago configurados por el comercio (string comma-separated). */
  paymentMethods?: string | null;
  /** "flat" (default) | "zones" (hasta 3 tarifas por zona). */
  deliveryMode?: "flat" | "zones" | null;
  /** Área habitual en lenguaje barrial ("¿estás dentro de …?"). */
  deliveryAreaText?: string | null;
  /** Zonas activas (modo zones). */
  deliveryZones?: { id: string; name: string; description: string | null; fee: number }[];
  /** % de descuento en efectivo del comercio (visual en checkout). */
  cashDiscountPct?: number | null;
  hours?: string | null;
  openOverride?: boolean | null;
  acceptOrdersWhenClosed?: boolean;
  /** Pesables: múltiplo de venta en kg (0/NULL = libre). */
  weightStepKg?: number | null;
  /** Pesables: peso mínimo de venta en kg (0/NULL = sin mínimo). */
  weightMinKg?: number | null;
  /** Reglas de volumen (espejo visual). */
  volumeGroups?: CartVolumeGroup[];
};

type CartState = {
  vendor: CartVendor | null;
  items: CartItem[];
};

type CartContextValue = {
  vendor: CartVendor | null;
  items: CartItem[];
  addItem: (vendor: CartVendor, item: CartItem) => boolean;
  removeItem: (offerId: string, modifiers?: CartModifier[], comboMembers?: CartItem["comboMembers"]) => void;
  setQty: (offerId: string, qty: number, modifiers?: CartModifier[], comboMembers?: CartItem["comboMembers"]) => void;
  loadOrder: (vendor: CartVendor, items: CartItem[]) => void;
  clear: () => void;
  total: number;
  count: number;
  open: boolean;
  setOpen: (open: boolean) => void;
};

const CartContext = createContext<CartContextValue | null>(null);

const STORAGE_KEY = "portal659_cart";

function loadCart(): CartState {
  if (typeof window === "undefined") return { vendor: null, items: [] };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { vendor: null, items: [] };
    const parsed = JSON.parse(raw) as CartState;
    if (parsed && Array.isArray(parsed.items)) {
      return {
        vendor: parsed.vendor
          ? {
              id: parsed.vendor.id,
              slug: parsed.vendor.slug || "",
              storeName: parsed.vendor.storeName || "",
              whatsapp: parsed.vendor.whatsapp || "",
              vertical: parsed.vendor.vertical || null,
              deliveryFee: parsed.vendor.deliveryFee ?? null,
              freeDeliveryMin: parsed.vendor.freeDeliveryMin ?? null,
              deliveryOptions: parsed.vendor.deliveryOptions ?? null,
              paymentMethods: parsed.vendor.paymentMethods ?? null,
              deliveryMode: parsed.vendor.deliveryMode ?? null,
              deliveryAreaText: parsed.vendor.deliveryAreaText ?? null,
              deliveryZones: Array.isArray(parsed.vendor.deliveryZones) ? parsed.vendor.deliveryZones : undefined,
              cashDiscountPct: parsed.vendor.cashDiscountPct ?? null,
              weightStepKg: parsed.vendor.weightStepKg ?? null,
              weightMinKg: parsed.vendor.weightMinKg ?? null,
              volumeGroups: Array.isArray(parsed.vendor.volumeGroups) ? parsed.vendor.volumeGroups : undefined,
            }
          : null,
        items: parsed.items,
      };
    }
  } catch { /* noop */ }
  return { vendor: null, items: [] };
}

function saveCart(state: CartState) {
  if (typeof window === "undefined") return;
  try {
    if (state.items.length === 0) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch { /* noop */ }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<CartState>(EMPTY);
  const [open, setOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setState(loadCart());
    setHydrated(true);
  }, []);

  // Si el usuario navega para atrás (botón/gesto del navegador o Android),
  // cerramos el carrito abierto. NO se toca history.pushState/history.back:
  // mutar el historial confunde al App Router de Next y dejaba la app tildada.
  useEffect(() => {
    if (!open) return;
    const onPop = () => setOpen(false);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [open, setOpen]);

  const addItem = useCallback((newVendor: CartVendor, item: CartItem): boolean => {
    let switched = false;
    setState((prev) => {
      const reset = prev.vendor && prev.vendor.id !== newVendor.id;
      if (reset) switched = true;
      const base = reset ? [] : prev.items;
      const modifierKey = JSON.stringify(item.modifiers || []);
      const membersKey = comboMembersKey(item.comboMembers);
      const sameLine = (i: CartItem) =>
        i.offerId === item.offerId &&
        JSON.stringify(i.modifiers || []) === modifierKey &&
        comboMembersKey(i.comboMembers) === membersKey;
      const existing = base.find(sameLine);
      const items = existing
        ? base.map((i) => (sameLine(i) ? { ...i, qty: i.qty + (Number(item.qty) || 1) } : i))
        : [...base, item];
      // Mismo comercio: merge para no perder campos que un botón parcial no
      // conoce (ej: deliveryZones). Lo nuevo gana, lo viejo sobrevive.
      const next = { vendor: reset || !prev.vendor ? newVendor : { ...prev.vendor, ...newVendor }, items };
      saveCart(next);
      return next;
    });
    return switched;
  }, []);

  const removeItem = useCallback((offerId: string, modifiers?: CartModifier[], comboMembers?: CartItem["comboMembers"]) => {
    setState((prev) => {
      const modifierKey = JSON.stringify(modifiers || []);
      const membersKey = comboMembers === undefined ? null : comboMembersKey(comboMembers);
      const next = {
        vendor: prev.vendor,
        items: prev.items.filter(
          (i) => !(i.offerId === offerId && JSON.stringify(i.modifiers || []) === modifierKey
            && (membersKey === null || comboMembersKey(i.comboMembers) === membersKey))
        ),
      };
      saveCart(next);
      return next;
    });
  }, []);

  const setQty = useCallback((offerId: string, qty: number, modifiers?: CartModifier[], comboMembers?: CartItem["comboMembers"]) => {
    setState((prev) => {
      const modifierKey = JSON.stringify(modifiers || []);
      const membersKey = comboMembers === undefined ? null : comboMembersKey(comboMembers);
      const matches = (i: CartItem) =>
        i.offerId === offerId && JSON.stringify(i.modifiers || []) === modifierKey
        && (membersKey === null || comboMembersKey(i.comboMembers) === membersKey);
      const items = qty <= 0
        ? prev.items.filter((i) => !matches(i))
        : prev.items.map((i) => (matches(i) ? { ...i, qty } : i));
      const next = { vendor: prev.vendor, items };
      saveCart(next);
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    setState(EMPTY);
    saveCart(EMPTY);
  }, []);

  const loadOrder = useCallback((vendor: CartVendor, items: CartItem[]) => {
    const next = { vendor, items };
    setState(next);
    saveCart(next);
  }, []);

  const total = useMemo(
    // Pack-aware: con pack, la fuente es packPrice × N packs + mods × qty
    // (nunca la unidad redondeada).
    () => state.items.reduce((sum, i) => sum + cartLineTotal(i as any), 0),
    [state.items]
  );

  const count = useMemo(
    () => state.items.reduce((sum, i) => sum + i.qty, 0),
    [state.items]
  );

  const value = useMemo(
    () => ({
      vendor: state.vendor,
      items: state.items,
      addItem,
      removeItem,
      setQty,
      loadOrder,
      clear,
      total,
      count,
      open,
      setOpen,
    }),
    [state, addItem, removeItem, setQty, loadOrder, clear, total, count, open]
  );

  if (!hydrated) return <CartContext.Provider value={{ ...value, items: [], vendor: null, total: 0, count: 0 }}>{children}</CartContext.Provider>;

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

const EMPTY: CartState = { vendor: null, items: [] };

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart debe usarse dentro de CartProvider");
  return ctx;
}
