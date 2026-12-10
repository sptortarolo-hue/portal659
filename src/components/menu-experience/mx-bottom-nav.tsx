"use client";

import { Home, UtensilsCrossed, Search } from "lucide-react";

type Props = {
  view: "home" | "menu" | "search";
  onNavigate: (view: "home" | "menu" | "search") => void;
};

/**
 * Barra inferior discreta. Sin pestaña de pedido a propósito: la única entrada
 * al pedido/lista es la barra flotante "Ver pedido (n) · $X" del panel (un solo
 * CTA, sin duplicar ni tapar tarjetas). Respeta safe-area.
 */
export function MxBottomNav({ view, onNavigate }: Props) {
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
    </nav>
  );
}
