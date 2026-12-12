"use client";

import { Home, UtensilsCrossed, ShoppingBag, Eye } from "lucide-react";

type Props = {
  view: "home" | "menu";
  onNavigate: (view: "home" | "menu") => void;
  /**
   * Acceso al pedido/lista: vive DENTRO de la barra (nada flotante sobre el
   * catálogo). Sólo aparece con ítems cargados, con cantidad y total.
   */
  order?: { count: number; totalLabel: string; informative: boolean } | null;
  onOrder?: () => void;
};

/**
 * Barra inferior discreta. Sin pestaña Buscar falsa: el buscador vive siempre
 * en la vista Menú, visible. El pedido/lista es un tercer segmento que sólo
 * aparece cuando hay ítems (antes era una barra flotante que tapaba la carta).
 * Respeta safe-area.
 */
export function MxBottomNav({ view, onNavigate, order, onOrder }: Props) {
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
      {order && order.count > 0 ? (
        <button
          className="mx-bottom-order mx-add-pop"
          onClick={onOrder}
          aria-label={`${order.informative ? "Ver tu lista" : "Ver pedido"} (${order.count}), ${order.totalLabel}`}
        >
          <span style={{ position: "relative", display: "inline-flex" }}>
            {order.informative ? <Eye size={20} aria-hidden="true" /> : <ShoppingBag size={20} aria-hidden="true" />}
            <span className="mx-bg-primary mx-bottom-order-badge" aria-hidden="true">{order.count}</span>
          </span>
          <span>{order.informative ? "Tu lista" : "Pedido"}</span>
          <span className="mx-bottom-order-total">{order.totalLabel}</span>
        </button>
      ) : null}
    </nav>
  );
}
