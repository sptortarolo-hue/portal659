"use client";

import { CheckCircle2 } from "lucide-react";
import { mesaNameLabel } from "@/lib/menu-experience";
import { statusLabel } from "@/lib/order-utils";
import type { OrderStatus } from "@/types/database";

type Props = {
  vendor: { id: string; slug: string; storeName: string; whatsapp?: string | null; vertical?: string | null; };
  order: { orderId: string; total: number; trackToken?: string | null; orderNumber?: string | null; pickupNumber?: number | null; status?: string | null; method?: string | null; channel?: string | null; };
  mesaName?: string | null;
  onClose: () => void;
};

const money = (n: number) => `$${Number(n || 0).toLocaleString("es-AR")}`;

/** Pasos visibles de un pedido de mesa (sin el paso de envío). */
const MESA_STEPS: { status: OrderStatus; label: string }[] = [
  { status: "new", label: "Recibido" },
  { status: "preparing", label: "En preparación" },
  { status: "ready", label: "Listo" },
  { status: "completed", label: "Entregado" },
];

/** Confirmación en lenguaje de salón: recibido, número, total y estado en español. */
export function MxConfirmation({ vendor, order, mesaName, onClose }: Props) {
  const num = order.orderNumber ?? (order.pickupNumber != null ? `#${order.pickupNumber}` : order.orderId.slice(0, 8));
  const status = ((order.status as OrderStatus | null) ?? "new") as OrderStatus;
  const isCancelled = status === "cancelled";
  const currentIdx = MESA_STEPS.findIndex((s) => s.status === status);
  const pct = isCancelled ? 0 : currentIdx < 0 ? 12 : Math.round(((currentIdx + 1) / MESA_STEPS.length) * 100);
  const estadoLabel = status === "new" ? "Recibido" : statusLabel(status, false);

  return (
    <div className="mx-root" style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(0,0,0,.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} role="dialog" aria-modal="true" aria-label="Confirmación del pedido">
      <div style={{ background: "var(--mx-background)", color: "var(--mx-text)", borderRadius: 18, maxWidth: 460, width: "100%", padding: "1.4rem", boxShadow: "var(--mx-shadow)", textAlign: "center" }}>
        <CheckCircle2 size={44} color="var(--mx-accent)" style={{ marginInline: "auto" }} />
        <h2 style={{ fontWeight: 800, fontSize: 20, marginTop: 8, fontFamily: "var(--mx-font-display)" }}>¡Recibimos tu pedido!</h2>
        <p className="mx-muted" style={{ marginTop: 4, fontSize: 14 }}>{vendor.storeName}{mesaName ? ` · ${mesaNameLabel(mesaName)}` : ""}</p>
        <div style={{ marginTop: 14, padding: 12, borderRadius: 12, background: "var(--mx-surface)", display: "grid", gap: 6, textAlign: "left", fontSize: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span className="mx-muted">Número</span><strong>{num}</strong></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span className="mx-muted">Total</span><strong>{money(order.total)}</strong></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span className="mx-muted">Estado</span><strong>{estadoLabel}</strong></div>
        </div>

        <div style={{ marginTop: 16, textAlign: "left" }} aria-label="Estado del pedido">
          <div style={{ height: 6, background: "color-mix(in srgb, var(--mx-text) 12%, transparent)", borderRadius: 999, overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${pct}%`, background: "var(--mx-accent)", borderRadius: 999, transition: "width 500ms ease" }} />
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
            {MESA_STEPS.map((step, i) => {
              const done = !isCancelled && i <= currentIdx;
              const active = !isCancelled && i === currentIdx;
              return (
                <span
                  key={step.status}
                  style={{
                    fontSize: 10,
                    fontWeight: active ? 800 : 500,
                    color: done ? "var(--mx-accent)" : "var(--mx-muted)",
                    opacity: done ? 1 : 0.55,
                    textAlign: "center",
                    flex: 1,
                  }}
                >
                  {step.label}
                </span>
              );
            })}
          </div>
          {isCancelled ? <p className="mx-muted" style={{ fontSize: 12, marginTop: 6 }}>Este pedido fue cancelado. Avisale al mozo si necesitás ayuda.</p> : null}
        </div>

        {order.trackToken && (
          <a href={`/seguimiento/${order.trackToken}`} style={{ display: "inline-block", marginTop: 14, padding: "0.6rem 1rem", borderRadius: 12, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", color: "var(--mx-primary)", fontWeight: 700 }}>Ver estado del pedido</a>
        )}
        <div style={{ marginTop: 14, display: "flex", gap: 8, justifyContent: "center" }}>
          <button autoFocus onClick={onClose} className="mx-bg-primary" style={{ padding: "0.7rem 1.1rem", borderRadius: 12, border: 0, fontWeight: 700, cursor: "pointer", minHeight: 44 }}>Seguir viendo la carta</button>
        </div>
      </div>
    </div>
  );
}
