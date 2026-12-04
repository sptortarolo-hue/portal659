"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { useCart, type CartItem } from "@/lib/cart";
import { cartLineTotal } from "@/lib/order-line";
import { toE164 } from "@/lib/phone";
import { mesaNameLabel } from "@/lib/menu-experience";
import { newClientKey } from "@/lib/offline-actions";
import { MxConfirmation } from "./mx-confirmation";

type VendorBrief = { id: string; slug: string; storeName: string; whatsapp?: string | null; vertical?: string | null; hours?: string | null };

type Props = {
  vendor: VendorBrief;
  methods: { pickup: boolean; delivery: boolean; mesa: boolean; mostrador?: boolean };
  mesaName?: string | null;
  tableId?: string | null;
  tableToken?: string | null;
  ordering: boolean;
};

const money = (n: number) => `$${Number(n || 0).toLocaleString("es-AR")}`;

/** Pedido de mesa (QR) o pedido sin mesero. El servidor revalida método, precio y disponibilidad. */
export function MxOrderPanel({ vendor, mesaName, tableId, tableToken, ordering }: Props) {
  const { items, total, count, setQty, removeItem, clear } = useCart();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [payment, setPayment] = useState<"efectivo" | "transferencia" | "whatsapp">("efectivo");
  const [sending, setSending] = useState(false);
  const isMesa = !!tableId;
  const [error, setError] = useState("");
  // Clave de idempotencia por intento: si la respuesta se pierde (red, timeout)
  // el reintento devuelve EL MISMO pedido en vez de duplicarlo. Se renueva recién
  // tras una confirmación OK, así que un fallo conserva la clave.
  const orderKeyRef = useRef<string | null>(null);
  const [confirmed, setConfirmed] = useState<null | {
    orderId: string; total: number; trackToken?: string | null;
    orderNumber?: string | null; pickupNumber?: number | null;
    status?: string | null; method?: string | null;
  }>(null);

  useEffect(() => {
    const openOrder = () => setOpen(true);
    window.addEventListener("portal659:open-mx-order", openOrder);
    return () => window.removeEventListener("portal659:open-mx-order", openOrder);
  }, []);

  const lines = useMemo(() => items, [items]);
  const subtotal = total;
  function keyOf(i: CartItem) { return JSON.stringify(i.modifiers || []); }

  async function submit() {
    setError("");
    if (!ordering) { setError("Los pedidos no están habilitados."); return; }
    // Sin mesa QR también se puede pedir sin mesero.
    if (items.length === 0) { setError("Tu pedido está vacío."); return; }
    setSending(true);
    if (!orderKeyRef.current) orderKeyRef.current = newClientKey();

    const orderItems = items.map((i) => ({
      offerId: i.offerId, variantId: i.variantId, qty: i.qty,
      modifiers: (i.modifiers || []).map((m) => ({ label: m.label, group: m.group })),
      unit: i.unit, package: i.package, combo_members: i.comboMembers,
    }));
    const e164 = toE164(phone);

    try {
      const res = await fetch("/api/menu-experience/order", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorSlug: vendor.slug,
          mode: isMesa ? "mesa" : "mostrador",
          tableId: isMesa ? tableId : null,
          tableToken: isMesa ? tableToken ?? null : null,
          customerName: name.trim() || null,
          customerPhone: e164 ?? null,
          notes: notes.trim() || null,
          paymentMethod: payment,
          items: orderItems,
          clientKey: orderKeyRef.current,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) { setError(data.error || "No se pudo crear el pedido."); setSending(false); return; }
      setConfirmed({
        orderId: data.orderId,
        total: data.total ?? subtotal,
        trackToken: data.trackToken,
        orderNumber: data.orderNumber ?? null,
        pickupNumber: data.pickupNumber ?? null,
        status: "new",
        method: isMesa ? "mesa" : "mostrador",
      });
      clear(); setOpen(false);
      orderKeyRef.current = null;
    } catch { setError("Sin conexión. Probá de nuevo."); }
    setSending(false);
  }

  if (!ordering) return null;

  if (confirmed) {
    return <MxConfirmation vendor={vendor} order={confirmed} onClose={() => setConfirmed(null)} mesaName={mesaName ?? null} />;
  }

  return (
    <>
      {count > 0 && !open && (
        <button onClick={() => setOpen(true)} className="mx-bg-primary mx-add-pop mx-order-trigger"
          style={{ position: "fixed", left: 12, right: 12, bottom: 84, zIndex: 45, padding: "0.8rem 1rem", borderRadius: 14, fontWeight: 700, border: 0, display: "flex", justifyContent: "space-between", alignItems: "center", maxWidth: 640, marginInline: "auto", cursor: "pointer" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><ShoppingBag size={18} /> Ver pedido ({count})</span>
          <span>{money(subtotal)}</span>
        </button>
      )}

      {open && (
        <div className="mx-root mx-order-modal" style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} role="dialog" aria-modal="true" aria-label={isMesa ? "Pedido de mesa" : "Pedido sin mesero"}>
          <div style={{ position: "absolute", inset: 0 }} onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="mx-order-sheet" style={{ position: "relative", background: "var(--mx-background)", color: "var(--mx-text)", borderRadius: "20px 20px 0 0", maxWidth: 640, width: "100%", maxHeight: "92vh", overflowY: "auto", padding: "1rem 1.1rem 1.4rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <h2 style={{ fontWeight: 800, fontSize: 18, fontFamily: "var(--mx-font-display)" }}>Tu pedido{mesaName ? ` · ${mesaNameLabel(mesaName)}` : ""}</h2>
              <button onClick={() => setOpen(false)} aria-label="Cerrar" style={{ borderRadius: 999, width: 36, height: 36, background: "var(--mx-surface)", border: 0 }}><X size={18} /></button>
            </div>

            <p className="mx-muted" style={{ fontSize: 12, marginBottom: 8 }}>{isMesa ? "Pedido para tu mesa." : "Pedido sin mesero; el local lo prepara para vos."} El precio y la disponibilidad se revalidan al confirmar.</p>

            {lines.length === 0 ? <p className="mx-muted" style={{ padding: "1rem 0" }}>Sin ítems.</p> : lines.map((i, idx) => (
              <div key={i.offerId + keyOf(i) + idx} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "8px 0", borderBottom: "1px solid color-mix(in srgb, var(--mx-text) 10%, transparent)" }}>
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontWeight: 600, fontSize: 14 }}>{i.name}</p>
                  {i.modifiers?.length ? <p className="mx-muted" style={{ fontSize: 12 }}>{i.modifiers.map((m) => m.label).join(", ")}</p> : null}
                  <p className="mx-muted" style={{ fontSize: 12 }}>{money(cartLineTotal(i as any))}</p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <button aria-label="Menos" onClick={() => setQty(i.offerId, Math.max(0, i.qty - (i.packSize && i.packSize >= 2 ? i.packSize : i.unit === "kg" ? 0.1 : 1)), i.modifiers)} style={{ width: 32, height: 32, borderRadius: 8, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)" }}><Minus size={14} /></button>
                  <span style={{ minWidth: 28, textAlign: "center", fontWeight: 700 }}>{i.unit === "kg" ? `${i.qty}kg` : i.qty}</span>
                  <button aria-label="Más" onClick={() => setQty(i.offerId, i.qty + (i.packSize && i.packSize >= 2 ? i.packSize : i.unit === "kg" ? 0.1 : 1), i.modifiers)} style={{ width: 32, height: 32, borderRadius: 8, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)" }}><Plus size={14} /></button>
                  <button aria-label="Quitar" onClick={() => removeItem(i.offerId, i.modifiers)} style={{ width: 32, height: 32, borderRadius: 8, border: 0, background: "transparent", color: "var(--mx-muted)" }}><Trash2 size={14} /></button>
                </div>
              </div>
            ))}

            <div style={{ display: "flex", justifyContent: "space-between", margin: "10px 0", fontWeight: 800, fontSize: 17 }}><span>Total</span><span>{money(subtotal)}</span></div>

            <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tu nombre (opcional)" aria-label="Tu nombre" style={{ padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)" }} />
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Celular (opcional)" inputMode="tel" aria-label="Celular" style={{ padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)" }} />
              <select value={payment} onChange={(e) => setPayment(e.target.value as typeof payment)} aria-label="Medio de pago" style={{ padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)" }}>
                <option value="efectivo">{isMesa ? "Efectivo en la mesa" : "Efectivo"}</option>
                <option value="transferencia">Transferencia</option>
                <option value="whatsapp">Coordinar por WhatsApp</option>
              </select>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notas para la cocina" aria-label="Notas" rows={2} style={{ padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)" }} />
            </div>

            {error && <p style={{ color: "#e11d48", fontSize: 13, marginTop: 8 }} role="alert">{error}</p>}

            <button onClick={submit} disabled={sending || items.length === 0} className="mx-bg-primary mx-order-trigger" style={{ marginTop: 12, width: "100%", padding: "0.9rem", borderRadius: 14, fontWeight: 700, border: 0, cursor: sending ? "wait" : "pointer", opacity: sending || items.length === 0 ? 0.6 : 1 }}>
              {sending ? "Enviando…" : isMesa ? "Confirmar pedido a la mesa" : "Confirmar pedido sin mesero"}
            </button>
            <p className="mx-muted" style={{ fontSize: 11, marginTop: 8, textAlign: "center" }}>El local revalida precio y disponibilidad.{mesaName ? ` ${mesaNameLabel(mesaName)}.` : ""}</p>
          </div>
        </div>
      )}
    </>
  );
}
