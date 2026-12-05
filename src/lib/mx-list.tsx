"use client";

/**
 * Lista informativa de MENU EXPERIENCE (carta sola, `mode: menu_only`).
 *
 * Es el "apunte para mostrárselo al mozo": el cliente arma qué quiere y se lo
 * muestra al personal del local. NO es un pedido: no llama a ningún endpoint,
 * no crea órdenes ni toca el estado de la mesa.
 *
 * Vive en su PROPIO almacenamiento (`portal659_mx_list_<vendorId>`), separado
 * a propósito del carrito del micrositio (`portal659_cart`): una lista de salon
 * nunca debe aparecer como pedido online en `/tienda/[slug]`. Los dos mundos
 * comparten la forma de los ítems y el cálculo de dinero (`cartLineTotal`),
 * nada más.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { cartLineTotal } from "@/lib/order-line";

export type MxListModifier = { group: string; label: string; price_mod: number; price_total?: number | null };

export type MxListItem = {
  offerId: string;
  /** Variante elegida (moda/estética): identifica la línea. */
  variantId?: string | null;
  name: string;
  /** Precio POR UNIDAD (con pack: el del paquete / pack_size, derivado). */
  price: number;
  qty: number;
  modifiers?: MxListModifier[];
  /** Pack (ej: 6): qty es múltiplo de esto y el stepper camina de a N. */
  packSize?: number | null;
  /** Precio del paquete completo (fuente del dinero con pack). */
  packPrice?: number | null;
  /** "kg" = fraccionado por peso (qty decimal). */
  unit?: string | null;
  image?: string | null;
};

export type MxListState = { items: MxListItem[]; notes: string };

type MxListApi = {
  items: MxListItem[];
  notes: string;
  setNotes: (notes: string) => void;
  /** Devuelve true si abrió una línea nueva (false = sumó a una existente). */
  addItem: (item: MxListItem) => boolean;
  setQty: (offerId: string, qty: number, modifiers?: MxListModifier[] | null, variantId?: string | null) => void;
  removeItem: (offerId: string, modifiers?: MxListModifier[] | null, variantId?: string | null) => void;
  clear: () => void;
  count: number;
  total: number;
};

const EMPTY: MxListState = { items: [], notes: "" };

function storageKey(vendorId: string): string {
  return `portal659_mx_list_${vendorId}`;
}

/** Firma de línea: mismo producto + variante + mismas opciones = misma línea. */
function signature(i: MxListItem): string {
  return JSON.stringify([
    String(i.offerId),
    i.variantId ?? null,
    (i.modifiers || []).map((m) => [m.group, m.label]),
    i.unit ?? null,
  ]);
}

function loadList(vendorId: string): MxListState {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(storageKey(vendorId));
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<MxListState>;
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    return {
      items: items
        .filter((i) => i && typeof i.offerId === "string" && Number(i.qty) > 0)
        .map((i) => ({ ...i, qty: Number(i.qty) || 1 })),
      notes: typeof parsed?.notes === "string" ? parsed.notes.slice(0, 500) : "",
    };
  } catch {
    return EMPTY;
  }
}

function saveList(vendorId: string, state: MxListState): void {
  if (typeof window === "undefined") return;
  try {
    if (!state.items.length && !state.notes) window.localStorage.removeItem(storageKey(vendorId));
    else window.localStorage.setItem(storageKey(vendorId), JSON.stringify(state));
  } catch {
    /* privado / sin cuota: la lista queda solo en memoria */
  }
}

const MxListContext = createContext<MxListApi | null>(null);

export function MxListProvider({ vendorId, children }: { vendorId: string; children: React.ReactNode }) {
  const [state, setState] = useState<MxListState>(() => loadList(vendorId));
  // Cambio de comercio: cada uno tiene su lista. Se ajusta durante el render
  // (sin effect) para no cascadear renders.
  const [loadedFor, setLoadedFor] = useState(vendorId);
  if (loadedFor !== vendorId) {
    setLoadedFor(vendorId);
    setState(loadList(vendorId));
  }
  useEffect(() => { saveList(vendorId, state); }, [vendorId, state]);

  const addItem = useCallback((item: MxListItem) => {
    const clean: MxListItem = { ...item, qty: Math.max(1, Number(item.qty) || 1) };
    let created = false;
    setState((prev) => {
      const sig = signature(clean);
      const idx = prev.items.findIndex((i) => signature(i) === sig);
      if (idx >= 0) {
        const next = [...prev.items];
        next[idx] = { ...next[idx], qty: next[idx].qty + clean.qty };
        return { ...prev, items: next };
      }
      created = true;
      return { ...prev, items: [...prev.items, clean] };
    });
    return created;
  }, []);

  const setQty = useCallback((offerId: string, qty: number, modifiers?: MxListModifier[] | null, variantId?: string | null) => {
    const sig = JSON.stringify([String(offerId), variantId ?? null, (modifiers || []).map((m) => [m.group, m.label])]);
    setState((prev) => ({
      ...prev,
      items: qty > 0
        ? prev.items.map((i) => (signature(i) === sig ? { ...i, qty } : i))
        : prev.items.filter((i) => signature(i) !== sig),
    }));
  }, []);

  const removeItem = useCallback((offerId: string, modifiers?: MxListModifier[] | null, variantId?: string | null) => {
    const sig = JSON.stringify([String(offerId), variantId ?? null, (modifiers || []).map((m) => [m.group, m.label])]);
    setState((prev) => ({ ...prev, items: prev.items.filter((i) => signature(i) !== sig) }));
  }, []);

  const clear = useCallback(() => setState((prev) => ({ ...prev, items: [] })), []);
  const setNotes = useCallback((notes: string) => setState((prev) => ({ ...prev, notes: notes.slice(0, 500) })), []);

  const value = useMemo<MxListApi>(() => {
    const count = state.items.reduce((n, i) => n + i.qty, 0);
    const total = state.items.reduce((s, i) => s + cartLineTotal(i as never), 0);
    return { items: state.items, notes: state.notes, setNotes, addItem, setQty, removeItem, clear, count, total };
  }, [state, addItem, setQty, removeItem, clear, setNotes]);

  return <MxListContext.Provider value={value}>{children}</MxListContext.Provider>;
}

/**
 * Fuera de la carta no hay lista: los botones compartidos con el micrositio
 * (`AddToCartButton`, `VariantSelector`) llaman a este hook siempre, así que
 * sin provider devuelve una lista vacía e inerte en vez de romper.
 */
export function useMxList(): MxListApi {
  const ctx = useContext(MxListContext);
  if (ctx) return ctx;
  return {
    items: [],
    notes: "",
    setNotes: () => {},
    addItem: () => false,
    setQty: () => {},
    removeItem: () => {},
    clear: () => {},
    count: 0,
    total: 0,
  };
}