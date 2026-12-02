"use client";

import { useMemo, useState } from "react";
import { X, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { useCart, type CartItem } from "@/lib/cart";
import { cartLineTotal } from "@/lib/order-line";
import { toE164 } from "@/lib/phone";
import { MxConfirmation } from "./mx-confirmation";

type VendorBrief = { id: string; slug: string; storeName: string; whatsapp?: string | null; vertical?: string | null; hours?: string | null; };

type Props = {
  vendor: VendorBrief;
  methods: { pickup: boolean; delivery: boolean; mesa: boolean; mostrador?: boolean };
  mesaName?: string | null;
  tableId?: string | null;
  tableToken?: string | null;
  ordering: boolean;
};

const money = (n: number) => `$${Number(n || 0).toLocaleString("es-AR")}`;

export function MxOrderPanel({ vendor, methods, mesaName, tableId, tableToken, ordering }: Props) {
  const { items, total, count, setQty, removeItem, clear } = useCart();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [giftcardCode, setGiftcardCode] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [method, setMethod] = useState<"pickup" | "delivery" | "mesa" | "mostrador">(tableId && methods.mesa ? "mesa" : methods.delivery && !methods.pickup ? "delivery" : methods.mostrador && !methods.pickup ? "mostrador" : "pickup");
  const [payment, setPayment] = useState<"efectivo" | "transferencia" | "mercadopago" | "whatsapp">("efectivo");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState<null | { orderId: string; total: number; trackToken?: string | null; orderNumber?: string | null; pickupNumber?: number | null; status?: string | null; method?: string | null }>(null);

  const lines = useMemo(() => items, [items]);
  const subtotal = total;

  function keyOf(i: CartItem) { return JSON.stringify(i.modifiers || []); }

  async function submit() {
    setError("");
    if (!ordering) { setError("Este comercio no acepta pedidos online."); return; }
    const e164 = toE164(phone);
    // Mesa: no exigir celular; `customerPhone` opcional. `POST /api/menu-experience/order`.
    if (method !== "mesa" && method !== "mostrador" && (!name.trim() || !e164)) { setError("Ingresá tu nombre y un celular válido."); return; }
    if (method === "delivery" && !address.trim()) { setError("Ingresá la dirección de entrega."); return; }
    if (items.length === 0) { setError("Tu pedido está vacío."); return; }
    setSending(true);
    const orderItems = items.map((i) => ({
      offerId: i.offerId, variantId: i.variantId, qty: i.qty,
      modifiers: (i.modifiers || []).map((m) => ({ label: m.label, group: m.group })),
      unit: i.unit, package: i.package, combo_members: i.comboMembers,
    }));
    try {
      if (method === "mesa") {
        const res = await fetch("/api/menu-experience/order", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vendorSlug: vendor.slug, tableId, tableToken: tableToken ?? null, customerName: name.trim() || null, customerPhone: e164 ?? null,
            notes: notes.trim() || null, paymentMethod: "whatsapp", items: orderItems,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) { setError(data.error || "No se pudo crear el pedido."); setSending(false); return; }
        setConfirmed({ orderId: data.orderId, total: data.total ?? subtotal, trackToken: data.trackToken, orderNumber: data.orderNumber ?? null, pickupNumber: data.pickupNumber ?? null, status: "new", method });
        clear(); setOpen(false); setSending(false); return;
      }
      if (method === "mostrador") {
        const res = await fetch("/api/menu-experience/order", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vendorSlug: vendor.slug, mode: "mostrador", customerName: name.trim() || null, customerPhone: e164 ?? null,
            notes: notes.trim() || null, paymentMethod: payment === "mercadopago" ? "whatsapp" : payment, items: orderItems,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) { setError(data.error || "No se pudo crear el pedido."); setSending(false); return; }
        setConfirmed({ orderId: data.orderId, total: data.total ?? subtotal, trackToken: data.trackToken, orderNumber: data.orderNumber ?? null, pickupNumber: data.pickupNumber ?? null, status: "new", method });
        clear(); setOpen(false); setSending(false); return;
      }
      // MP: NO crear pedido antes; /api/payments + webhook MP crea el pedido server-side (como /checkout).
      if (payment === "mercadopago") {
        const mpRes = await fetch("/api/payments", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vendorId: vendor.id,
            items: items.map((i) => ({ offerId: i.offerId, variantId: i.variantId, name: i.name, price: i.price + (i.modifiers || []).reduce((s, m) => s + m.price_mod, 0), qty: i.qty, unit: i.unit, package: i.package, combo_members: i.comboMembers })),
            total: subtotal, customerName: name.trim(), customerPhone: e164, customerAddress: method === "delivery" ? address.trim() : null, method,
          }),
        }).catch(() => null);
        const mp = await mpRes?.json().catch(() => ({}));
        if (mp?.error) { setError(mp.error); setSending(false); return; }
        if (mp?.initPoint) { clear(); window.location.href = mp.initPoint; return; }
        setError("No se pudo iniciar el pago con Mercado Pago. Probá de nuevo."); setSending(false); return;
      }
      const res = await fetch("/api/orders", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorId: vendor.id, customerName: name.trim(), customerPhone: e164,
          customerAddress: method === "delivery" ? address.trim() : null,
          method, paymentMethod: payment, notes: notes.trim() || null, items: orderItems,
          giftcardCode: giftcardCode.trim() || null,
          cashAmount: payment === "efectivo" && cashAmount.trim() ? Number(cashAmount.replace(",", ".")) : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) { setError(data.error || "No se pudo crear el pedido."); setSending(false); return; }
      setConfirmed({ orderId: data.orderId, total: data.total ?? subtotal, trackToken: data.trackToken, orderNumber: data.orderNumber ?? null, pickupNumber: data.pickupNumber ?? null, status: "new", method });
      clear(); setOpen(false);
    } catch { setError("Sin conexión. Probá de nuevo."); }
    setSending(false);
  }

  if (!ordering) return null;

  if (confirmed) {
    return <MxConfirmation vendor={vendor} order={confirmed} onClose={() => setConfirmed(null)} mesaName={mesaName ?? null} />;
  }

  return (
    <>
      {/* Barra flotante de pedido */}
      {count > 0 && !open && (
        <button onClick={() => setOpen(true)} className="mx-bg-primary mx-add-pop" style={{ position: "fixed", left: 12, right: 12, bottom: 84, zIndex: 45, padding: "0.8rem 1rem", borderRadius: 14, fontWeight: 700, border: 0, display: "flex", justifyContent: "space-between", alignItems: "center", maxWidth: 640, marginInline: "auto", cursor: "pointer" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><ShoppingBag size={18} /> Ver pedido ({count})</span>
          <span>{money(subtotal)}</span>
        </button>
      )}

      {open && (
        <div className="mx-root" style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} role="dialog" aria-modal="true" aria-label="Pedido">
          <div style={{ position: "absolute", inset: 0 }} onClick={() => setOpen(false)} aria-hidden="true" />
          <div style={{ position: "relative", background: "var(--mx-background)", color: "var(--mx-text)", borderRadius: "20px 20px 0 0", maxWidth: 640, width: "100%", maxHeight: "92vh", overflowY: "auto", padding: "1rem 1.1rem 1.4rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <h2 style={{ fontWeight: 800, fontSize: 18, fontFamily: "var(--mx-font-display)" }}>Tu pedido{mesaName ? ` · Mesa ${mesaName}` : ""}</h2>
              <button onClick={() => setOpen(false)} aria-label="Cerrar" style={{ borderRadius: 999, width: 36, height: 36, background: "var(--mx-surface)", border: 0 }}><X size={18} /></button>
            </div>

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
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tu nombre" aria-label="Tu nombre" style={{ padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)" }} />
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Celular" inputMode="tel" aria-label="Celular" style={{ padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)" }} />
              {/* Modalidad */}
              {methods.pickup && methods.delivery && (
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={() => setMethod("pickup")} className={method === "pickup" ? "mx-bg-primary" : ""} style={{ flex: 1, padding: "0.5rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: method === "pickup" ? undefined : "var(--mx-surface)", color: method === "pickup" ? "#fff" : "var(--mx-text)" }}>Retiro</button>
                  <button onClick={() => setMethod("delivery")} className={method === "delivery" ? "mx-bg-primary" : ""} style={{ flex: 1, padding: "0.5rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: method === "delivery" ? undefined : "var(--mx-surface)", color: method === "delivery" ? "#fff" : "var(--mx-text)" }}>Envío</button>
                </div>
              )}
              {method === "delivery" && <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Dirección" aria-label="Dirección" style={{ padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)" }} />}
              <select value={payment} onChange={(e) => setPayment(e.target.value as typeof payment)} aria-label="Medio de pago" style={{ padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)" }}>
                <option value="efectivo">Efectivo</option>
                <option value="transferencia">Transferencia</option>
                <option value="mercadopago">Mercado Pago</option>
                <option value="whatsapp">Coordinar por WhatsApp</option>
              </select>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notas" aria-label="Notas" rows={2} style={{ padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)" }} />
            </div>

            {error && <p style={{ color: "#e11d48", fontSize: 13, marginTop: 8 }} role="alert">{error}</p>}

            <button onClick={submit} disabled={sending || items.length === 0} className="mx-bg-primary" style={{ marginTop: 12, width: "100%", padding: "0.9rem", borderRadius: 14, fontWeight: 700, border: 0, cursor: sending ? "wait" : "pointer", opacity: sending || items.length === 0 ? 0.6 : 1 }}>
              {sending ? "Enviando…" : "Confirmar pedido"}
            </button>
            <p className="mx-muted" style={{ fontSize: 11, marginTop: 8, textAlign: "center" }}>El precio y disponibilidad se revalidan en el servidor.{mesaName ? ` Mesa ${mesaName}.` : ""}</p>
          </div>
        </div>
      )}
    </>
  );
}

