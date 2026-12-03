"use client";

import { Home, UtensilsCrossed, Search, ShoppingBag } from "lucide-react";

type Props = {
  view: "home" | "menu" | "search";
  onNavigate: (view: "home" | "menu" | "search") => void;
  ordering?: boolean;
  orderCount?: number;
  onOpenOrder?: () => void;
  mesa?: boolean;
};

/** Barra inferior moderna. Pedido solo si `ordering`. */
export function MxBottomNav({ view, onNavigate, ordering = false, orderCount = 0, onOpenOrder, mesa }: Props) {
  return (
    <nav className="mx-bottom-nav" aria-label="Navegación principal">
      <button className={view === "home" ? "is-active" : ""} aria-current={view === "home" ? "page" : undefined} onClick={() => onNavigate("home")}>
        <Home size={20} aria-hidden="true" />
        <span>Inicio</span>
      </button>
      <button className={view === "menu" ? "is-active" : ""} aria-current={view === "menu" ? "page" : undefined} onClick={() => onNavigate("menu")}>
        <UtensilsCrossed size={20} aria-hidden="true" />
        <span>Menú</span>
      </button>
      <button className={view === "search" ? "is-active" : ""} aria-current={view === "search" ? "page" : undefined} onClick={() => { onNavigate("search"); }}>
        <Search size={20} aria-hidden="true" />
        <span>Buscar</span>
      </button>
      {ordering ? (
        <button className="mx-bottom-order" onClick={onOpenOrder} aria-label={`Pedido ${orderCount} ítems`}>
          <ShoppingBag size={20} aria-hidden="true" />
          <span>Pedido{orderCount > 0 ? ` (${orderCount})` : ""}{mesa ? " · mesa" : ""}</span>
        </button>
      ) : (
        <button disabled aria-disabled="true" className="mx-bottom-order-disabled" title="Consulta de menú">
          <ShoppingBag size={20} aria-hidden="true" />
          <span>Pedido</span>
        </button>
      )}
    </nav>
  );
}
