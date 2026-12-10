"use client";

import { Home, UtensilsCrossed } from "lucide-react";

type Props = {
  view: "home" | "menu";
  onNavigate: (view: "home" | "menu") => void;
};

/**
 * Barra inferior discreta. Sin pestaña de pedido (la única entrada es la barra
 * flotante del panel) y sin pestaña Buscar falsa: el buscador vive siempre en
 * la vista Menú, visible. Respeta safe-area.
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
    </nav>
  );
}
