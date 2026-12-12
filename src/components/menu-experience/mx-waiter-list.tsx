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
 * Vista "mostrarle al mozo": pantalla completa de lectura (nada flotando
 * encima), con la identidad del comercio y tipografía grande para que el
 * personal la lea de un vistazo. Al cerrarla se vuelve al panel de la lista.
 * NO es un pedido: no se envía a ningún lado ni toca la mesa.
 */
export function MxWaiterList({ items, notes, total, mesaName, storeName, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  // Bloquea el scroll de fondo, foco inicial en Cerrar y Escape vuelve al panel.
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
      style={{ position: "fixed", inset: 0, zIndex: 80, height: "100dvh", background: "var(--mx-background)", color: "var(--mx-text)", display: "flex", flexDirection: "column" }}
      role="dialog"
      aria-modal="true"
      aria-label="Tu lista para mostrárselo al mozo"
    >
      <div style={{ flexShrink: 0, display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, padding: "calc(0.9rem + env(safe-area-inset-top)) 1.1rem 0.8rem", borderBottom: "1px solid color-mix(in srgb, var(--mx-text) 10%, transparent)" }}>
        <div style={{ minWidth: 0 }}>
          {storeName ? (
            <p className="mx-muted" style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", margin: 0 }}>{storeName}</p>
          ) : null}
          <h2 style={{ fontWeight: 800, fontSize: 24, fontFamily: "var(--mx-font-display)", margin: "2px 0 0", lineHeight: 1.15 }}>
            Tu lista{mesaName ? ` · ${mesaName}` : ""}
          </h2>
          <p className="mx-muted" style={{ fontSize: 13, marginTop: 3 }}>
            Mostrásela al mozo, así toma tu pedido tal cual.
          </p>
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

      <div className="mx-waiter-sheet" style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
        <div style={{ maxWidth: 720, width: "100%", margin: "0 auto", padding: "1rem 1.1rem 1.4rem" }}>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {items.map((i) => (
              <li
                key={`${i.offerId}-${i.variantId ?? ""}-${i.unit ?? ""}-${(i.modifiers || []).map((m) => m.label).join("|")}-${(i.comboMembers || []).map((m) => `${m.product_id}:${m.variant_id ?? ""}:${m.qty}`).join("|")}`}
                style={{
                  display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12,
                  padding: "13px 0", borderBottom: "1px solid color-mix(in srgb, var(--mx-text) 10%, transparent)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontWeight: 800, fontSize: 19, margin: 0, lineHeight: 1.25 }}>
                    {i.unit === "kg"
                      ? `${Number(i.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg de ${i.name}`
                      : `${i.qty} × ${i.name}`}
                  </p>
                  {i.modifiers?.length ? (
                    <p className="mx-muted" style={{ fontSize: 13, marginTop: 3 }}>{i.modifiers.map((m) => m.label).join(", ")}</p>
                  ) : null}
                  {i.comboMembers?.length ? (
                    <p className="mx-muted" style={{ fontSize: 13, marginTop: 3 }}>
                      🧩 {(i.comboMembers || []).map((m) => (m.qty > 1 ? `${m.qty}× ${m.name}` : m.name)).join(" + ")}
                    </p>
                  ) : null}
                </div>
                <strong style={{ fontSize: 18, whiteSpace: "nowrap" }}>{money(cartLineTotal(i as never))}</strong>
              </li>
            ))}
          </ul>

          {notes.trim() ? (
            <div style={{ marginTop: 14, background: "var(--mx-surface)", borderRadius: 14, padding: "0.85rem 1rem", border: "1px solid color-mix(in srgb, var(--mx-text) 10%, transparent)" }}>
              <p className="mx-muted" style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" }}>Notas para el mozo</p>
              <p style={{ fontSize: 16, marginTop: 4, whiteSpace: "pre-wrap" }}>{notes}</p>
            </div>
          ) : null}
        </div>
      </div>

      <div style={{ flexShrink: 0, borderTop: "1px solid color-mix(in srgb, var(--mx-text) 10%, transparent)", background: "var(--mx-surface)", padding: "0.8rem 1rem calc(0.9rem + env(safe-area-inset-bottom))" }}>
        <div style={{ maxWidth: 720, margin: "0 auto", display: "grid", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800, fontSize: 20 }}>
            <span>Total estimado</span>
            <span>{money(total)}</span>
          </div>
          <button
            onClick={onClose}
            className="mx-bg-primary"
            style={{ width: "100%", minHeight: 52, padding: "0.9rem", borderRadius: 14, fontWeight: 700, border: 0, cursor: "pointer", fontSize: 16 }}
          >
            Volver a mi lista
          </button>
        </div>
      </div>
    </div>
  );
}
