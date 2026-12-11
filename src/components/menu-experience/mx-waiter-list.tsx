"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import type { MxListItem } from "@/lib/mx-list";
import { cartLineTotal } from "@/lib/order-line";

type Props = {
  items: MxListItem[];
  notes: string;
  total: number;
  mesaName?: string | null;
  storeName?: string | null;
  onClose: () => void;
};

const money = (n: number) => `$${Number(n || 0).toLocaleString("es-AR")}`;

/**
 * Vista "mostrarle al mozo": la lista en grande para que el personal la lea.
 * Es la MISMA hoja visual que el panel de pedido (velo + sheet inferior con
 * radio y sombra), no una pantalla aparte: al cerrarla se vuelve al panel.
 * NO es un pedido: no se envía a ningún lado ni toca la mesa.
 */
export function MxWaiterList({ items, notes, total, mesaName, storeName, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  // Bloquea el scroll de fondo, foco inicial en Cerrar y Escape cierra.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const prevFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      prevFocus?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      className="mx-root mx-waiter-list"
      style={{ position: "fixed", inset: 0, zIndex: 80, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}
      role="dialog"
      aria-modal="true"
      aria-label="Tu lista para mostrárselo al mozo"
    >
      <div style={{ position: "absolute", inset: 0 }} onClick={onClose} aria-hidden="true" />
      <div
        className="mx-waiter-sheet"
        style={{
          position: "relative", background: "var(--mx-background)", color: "var(--mx-text)",
          borderRadius: "20px 20px 0 0", maxWidth: 640, width: "100%", maxHeight: "92vh",
          overflowY: "auto", padding: "1rem 1.1rem calc(1.2rem + env(safe-area-inset-bottom))",
          boxShadow: "var(--mx-shadow)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 8 }}>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ fontWeight: 800, fontSize: 18, fontFamily: "var(--mx-font-display)", margin: 0 }}>
              Tu lista{mesaName ? ` · ${mesaName}` : ""}
            </h2>
            {storeName ? <p className="mx-muted" style={{ fontSize: 12, marginTop: 2 }}>{storeName}</p> : null}
          </div>
          <button
            ref={closeRef}
            onClick={onClose}
            aria-label="Volver a mi lista"
            style={{ borderRadius: 999, width: 44, height: 44, background: "var(--mx-surface)", border: 0, display: "grid", placeItems: "center", color: "var(--mx-text)", cursor: "pointer", flexShrink: 0 }}
          >
            <X size={18} />
          </button>
        </div>

        <p className="mx-muted" style={{ fontSize: 12, marginBottom: 8 }}>
          Mostrásela al mozo, así toma tu pedido tal cual.
        </p>

        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {items.map((i) => (
            <li
              key={`${i.offerId}-${i.variantId ?? ""}-${i.unit ?? ""}-${(i.modifiers || []).map((m) => m.label).join("|")}-${(i.comboMembers || []).map((m) => `${m.product_id}:${m.variant_id ?? ""}:${m.qty}`).join("|")}`}
              style={{
                display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12,
                padding: "10px 0", borderBottom: "1px solid color-mix(in srgb, var(--mx-text) 10%, transparent)",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <p style={{ fontWeight: 700, fontSize: 17, margin: 0 }}>
                  {i.unit === "kg"
                    ? `${Number(i.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg de ${i.name}`
                    : `${i.qty} × ${i.name}`}
                </p>
                {i.modifiers?.length ? (
                  <p className="mx-muted" style={{ fontSize: 12, marginTop: 2 }}>{i.modifiers.map((m) => m.label).join(", ")}</p>
                ) : null}
                {i.comboMembers?.length ? (
                  <p className="mx-muted" style={{ fontSize: 12, marginTop: 2 }}>
                    🧩 {(i.comboMembers || []).map((m) => (m.qty > 1 ? `${m.qty}× ${m.name}` : m.name)).join(" + ")}
                  </p>
                ) : null}
              </div>
              <strong style={{ fontSize: 16, whiteSpace: "nowrap" }}>{money(cartLineTotal(i as never))}</strong>
            </li>
          ))}
        </ul>

        {notes.trim() ? (
          <div style={{ marginTop: 12, background: "var(--mx-surface)", borderRadius: 12, padding: "0.7rem 0.85rem", border: "1px solid color-mix(in srgb, var(--mx-text) 10%, transparent)" }}>
            <p className="mx-muted" style={{ fontSize: 12 }}>Notas para el mozo</p>
            <p style={{ fontSize: 14, marginTop: 2, whiteSpace: "pre-wrap" }}>{notes}</p>
          </div>
        ) : null}

        <div style={{ display: "flex", justifyContent: "space-between", margin: "12px 0 4px", fontWeight: 800, fontSize: 17 }}>
          <span>Total estimado</span>
          <span>{money(total)}</span>
        </div>

        <button
          onClick={onClose}
          className="mx-bg-primary"
          style={{ marginTop: 10, width: "100%", minHeight: 44, padding: "0.8rem 1rem", borderRadius: 14, fontWeight: 700, border: 0, cursor: "pointer" }}
        >
          Volver a mi lista
        </button>
      </div>
    </div>
  );
}
