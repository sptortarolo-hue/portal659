"use client";

import { Home, UtensilsCrossed, Search, ShoppingBag, Eye } from "lucide-react";

type Props = {
  view: "home" | "menu" | "search";
  onNavigate: (view: "home" | "menu" | "search") => void;
  ordering?: boolean;
  orderCount?: number;
  onOpenOrder?: () => void;
  mesa?: boolean;
  /** Carta sola: la cuarta pestaña es la lista informativa, no el pedido. */
  informative?: boolean;
};

/** Barra inferior discreta. Pedido/lista según el modo. Respeta safe-area. */
export function MxBottomNav({ view, onNavigate, ordering = false, orderCount = 0, onOpenOrder, mesa, informative = false }: Props) {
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
      {ordering || informative ? (
        <button className="mx-bottom-order" onClick={onOpenOrder} aria-label={informative ? `Lista ${orderCount} ítems` : `Pedido ${orderCount} ítems`}>
          {informative ? <Eye size={20} aria-hidden="true" /> : <ShoppingBag size={20} aria-hidden="true" />}
          <span>
            {informative ? "Lista" : "Pedido"}{orderCount > 0 ? ` (${orderCount})` : ""}{mesa && !informative ? " · mesa" : ""}
          </span>
        </button>
      ) : null}
    </nav>
  );
}
