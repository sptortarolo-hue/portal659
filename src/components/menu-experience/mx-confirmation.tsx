"use client";

import { CheckCircle2 } from "lucide-react";
import { OrderTimeline } from "@/components/orders/order-timeline";
import { mesaNameLabel } from "@/lib/menu-experience";
import type { OrderStatus } from "@/types/database";

type Props = {
  vendor: { id: string; slug: string; storeName: string; whatsapp?: string | null; vertical?: string | null; };
  order: { orderId: string; total: number; trackToken?: string | null; orderNumber?: string | null; pickupNumber?: number | null; status?: string | null; method?: string | null; channel?: string | null; };
  mesaName?: string | null;
  onClose: () => void;
};

const money = (n: number) => `$${Number(n || 0).toLocaleString("es-AR")}`;

/** Confirmación: recepción + N° + comercio + estado + seguimiento + timeline. */
export function MxConfirmation({ vendor, order, mesaName, onClose }: Props) {
  const num = order.orderNumber ?? (order.pickupNumber != null ? `#${order.pickupNumber}` : order.orderId.slice(0, 8));
  const status = (order.status as OrderStatus) ?? "new";
  const method = order.method === "delivery" ? "delivery" : "pickup";
  return (
    <div className="mx-root" style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(0,0,0,.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} role="dialog" aria-modal="true" aria-label="Confirmación">
      <div style={{ background: "var(--mx-background)", color: "var(--mx-text)", borderRadius: 18, maxWidth: 460, width: "100%", padding: "1.4rem", boxShadow: "var(--mx-shadow)", textAlign: "center" }}>
        <CheckCircle2 size={44} color="#16a34a" style={{ marginInline: "auto" }} />
        <h2 style={{ fontWeight: 800, fontSize: 20, marginTop: 8, fontFamily: "var(--mx-font-display)" }}>¡Recibimos tu pedido!</h2>
        <p className="mx-muted" style={{ marginTop: 4, fontSize: 14 }}>{vendor.storeName}{mesaName ? ` · ${mesaNameLabel(mesaName)}` : ""}</p>
        <div style={{ marginTop: 14, padding: 12, borderRadius: 12, background: "var(--mx-surface)", display: "grid", gap: 6, textAlign: "left", fontSize: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span className="mx-muted">Número</span><strong>{num}</strong></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span className="mx-muted">Total</span><strong>{money(order.total)}</strong></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span className="mx-muted">Estado</span><strong>{order.status ?? "recibido"}</strong></div>
        </div>
        <div style={{ marginTop: 10, textAlign: "left" }}><OrderTimeline status={status} method={method} /></div>
        {order.trackToken && (
          <a href={`/seguimiento/${order.trackToken}`} target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", marginTop: 12, padding: "0.6rem 1rem", borderRadius: 12, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", color: "var(--mx-primary)", fontWeight: 700 }}>Ver estado del pedido</a>
        )}
        <div style={{ marginTop: 14, display: "flex", gap: 8, justifyContent: "center" }}>
          <button onClick={onClose} className="mx-bg-primary" style={{ padding: "0.7rem 1.1rem", borderRadius: 12, border: 0, fontWeight: 700, cursor: "pointer" }}>Volver al menú</button>
        </div>
      </div>
    </div>
  );
}
