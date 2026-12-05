"use client";

import { useEffect } from "react";
import { X, Eye } from "lucide-react";
import type { MxListItem } from "@/lib/mx-list";
import { cartLineTotal } from "@/lib/order-line";

type Props = {
  items: MxListItem[];
  notes: string;
  total: number;
  mesaName?: string | null;
  onClose: () => void;
};

const money = (n: number) => `$${Number(n || 0).toLocaleString("es-AR")}`;

/**
 * Pantalla "mostrarle al mozo": la lista informativa en grande, para que el
 * personal la lea de un vistazo. NO es un pedido: no se envía a ningún lado,
 * no cambia el estado de la mesa y no inventa confirmaciones.
 */
export function MxWaiterList({ items, notes, total, mesaName, onClose }: Props) {
  // Bloquea el scroll de fondo mientras se muestra (patrón de las demás fichas).
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div
      className="mx-root mx-waiter-list"
      role="dialog"
      aria-modal="true"
      aria-label="Tu lista para mostrárselo al mozo"
      style={{
        position: "fixed", inset: 0, zIndex: 80, background: "var(--mx-background)",
        color: "var(--mx-text)", display: "flex", flexDirection: "column",
        padding: "calc(1rem + env(safe-area-inset-top)) 1.1rem calc(1.2rem + env(safe-area-inset-bottom))",
        overflowY: "auto", textAlign: "left",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <p style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 800, fontSize: 17, fontFamily: "var(--mx-font-display)" }}>
          <Eye size={20} aria-hidden="true" /> Mostrarle al mozo
        </p>
        <button onClick={onClose} aria-label="Volver al menú" style={{ border: 0, background: "var(--mx-surface)", borderRadius: 999, width: 38, height: 38, display: "grid", placeItems: "center", color: "var(--mx-text)", cursor: "pointer" }}>
          <X size={19} />
        </button>
      </div>

      <p className="mx-muted" style={{ fontSize: 13, marginTop: 6 }}>
        {mesaName ? `Tu lista en esta mesa. ` : ""}Esto <strong>no es un pedido</strong>: el mozo lo toma cuando se lo mostrés.
      </p>

      <ul style={{ listStyle: "none", margin: "1rem 0 0", padding: 0, display: "grid", gap: 10 }}>
        {items.map((i) => (
          <li
            key={`${i.offerId}-${i.variantId ?? ""}-${(i.modifiers || []).map((m) => m.label).join("|")}`}
            style={{
              display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12,
              background: "var(--mx-surface)", border: "1px solid color-mix(in srgb, var(--mx-text) 12%, transparent)",
              borderRadius: 14, padding: "0.8rem 0.9rem",
            }}
          >
            <div style={{ minWidth: 0 }}>
              <p style={{ fontWeight: 700, fontSize: 17 }}>{i.qty} × {i.name}</p>
              {i.modifiers?.length ? (
                <p className="mx-muted" style={{ fontSize: 13, marginTop: 2 }}>{i.modifiers.map((m) => m.label).join(" · ")}</p>
              ) : null}
            </div>
            <strong style={{ fontSize: 16, whiteSpace: "nowrap" }}>{money(cartLineTotal(i as never))}</strong>
          </li>
        ))}
      </ul>

      {notes.trim() ? (
        <div style={{ marginTop: 14, background: "var(--mx-surface)", borderRadius: 14, padding: "0.8rem 0.9rem", border: "1px solid color-mix(in srgb, var(--mx-text) 12%, transparent)" }}>
          <p className="mx-muted" style={{ fontSize: 12 }}>Notas para el mozo</p>
          <p style={{ fontSize: 15, marginTop: 2, whiteSpace: "pre-wrap" }}>{notes}</p>
        </div>
      ) : null}

      <div style={{ marginTop: "auto", paddingTop: 18, display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span className="mx-muted" style={{ fontSize: 13 }}>Total estimado</span>
        <strong style={{ fontSize: 22 }}>{money(total)}</strong>
      </div>

      <button
        onClick={onClose}
        className="mx-bg-primary"
        style={{ marginTop: 12, width: "100%", padding: "0.95rem", borderRadius: 14, fontWeight: 700, border: 0, color: "var(--mx-on-primary, #fff)", cursor: "pointer" }}
      >
        Volver al menú
      </button>
    </div>
  );
}