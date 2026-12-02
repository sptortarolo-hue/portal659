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

/** Barra inferior: Inicio · Menú · Buscar · Pedido. Adapta a funciones habilitadas. */
export function MxBottomNav({ view, onNavigate, ordering = false, orderCount = 0, onOpenOrder, mesa }: Props) {
  return (
    <nav className="mx-bottom-nav" aria-label="Navegación principal">
      <button className={view === "home" ? "is-active" : ""} aria-current={view === "home" ? "page" : undefined} onClick={() => onNavigate("home")}>
        <Home size={20} /> Inicio
      </button>
      <button className={view === "menu" ? "is-active" : ""} aria-current={view === "menu" ? "page" : undefined} onClick={() => onNavigate("menu")}>
        <UtensilsCrossed size={20} /> Menú
      </button>
      <button className={view === "search" ? "is-active" : ""} aria-current={view === "search" ? "page" : undefined} onClick={() => onNavigate("search")}>
        <Search size={20} /> Buscar
      </button>
      {ordering ? (
        <button onClick={onOpenOrder} aria-label={`Pedido ${orderCount} ítems`}>
          <ShoppingBag size={20} />
          Pedido{orderCount > 0 ? ` (${orderCount})` : ""}
          {mesa ? " · mesa" : ""}
        </button>
      ) : (
        <button disabled aria-disabled="true" style={{ opacity: 0.4, cursor: "not-allowed" }} title="Consulta de menú">
          <ShoppingBag size={20} /> Pedido
        </button>
      )}
    </nav>
  );
}
