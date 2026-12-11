"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X, Minus, Plus, ShoppingBag, Trash2, Eye } from "lucide-react";
import { useCart, type CartItem, type CartModifier } from "@/lib/cart";
import { cartLineTotal } from "@/lib/order-line";
import { toE164 } from "@/lib/phone";
import { mesaNameLabel } from "@/lib/menu-experience";
import { newClientKey } from "@/lib/offline-actions";
import { useMxList, type MxListModifier } from "@/lib/mx-list";
import { readWeightRules, nudgeWeight } from "@/lib/weight-rules";
import { MxConfirmation } from "./mx-confirmation";
import { MxWaiterList } from "./mx-waiter-list";

type VendorBrief = { id: string; slug: string; storeName: string; whatsapp?: string | null; vertical?: string | null; hours?: string | null; weightStepKg?: number | null; weightMinKg?: number | null };

type Props = {
  vendor: VendorBrief;
  methods: { pickup: boolean; delivery: boolean; mesa: boolean; mostrador?: boolean };
  mesaName?: string | null;
  tableId?: string | null;
  tableToken?: string | null;
  ordering: boolean;
  /** Carta sola (`menu_only`): la lista es informativa, para mostrársela al mozo. */
  informative?: boolean;
};

/** Línea tal como la dibuja el panel (carrito o lista MX: misma forma). */
type Line = {
  offerId: string;
  variantId?: string | null;
  name: string;
  qty: number;
  price: number;
  modifiers?: (CartModifier | MxListModifier)[];
  packSize?: number | null;
  unit?: string | null;
  comboMembers?: CartItem["comboMembers"];
};

/** Fuente de ítems según el modo: carrito (pedido real) o lista MX (informativa). */
type ItemsSource = {
  items: Line[];
  count: number;
  subtotal: number;
  setQty: (line: Line, qty: number) => void;
  removeItem: (line: Line) => void;
  clear: () => void;
  notes: string;
  setNotes: (notes: string) => void;
};

const money = (n: number) => `$${Number(n || 0).toLocaleString("es-AR")}`;

/** Pedido de mesa (QR) o lista informativa de la carta sola. */
export function MxOrderPanel({ vendor, mesaName, tableId, tableToken, ordering, informative = false }: Props) {
  const cart = useCart();
  const mxList = useMxList();
  const isMesa = !!tableId;

  // Fuente única de ítems según el modo: la lista informativa NO pasa por el
  // carrito (nunca debe aparecer como pedido en el micrositio).
  const source: ItemsSource = useMemo(() => {
    if (informative) {
      return {
        items: mxList.items as unknown as Line[],
        count: mxList.count,
        subtotal: mxList.total,
        setQty: (line, qty) =>
          mxList.setQty(
            {
              offerId: line.offerId,
              variantId: line.variantId ?? null,
              modifiers: (line.modifiers as MxListModifier[]) ?? [],
              unit: line.unit ?? null,
              comboMembers: line.comboMembers ?? undefined,
            },
            qty
          ),
        removeItem: (line) =>
          mxList.removeItem({
            offerId: line.offerId,
            variantId: line.variantId ?? null,
            modifiers: (line.modifiers as MxListModifier[]) ?? [],
            unit: line.unit ?? null,
            comboMembers: line.comboMembers ?? undefined,
          }),
        clear: mxList.clear,
        notes: mxList.notes,
        setNotes: mxList.setNotes,
      };
    }
    return {
      items: cart.items as unknown as Line[],
      count: cart.count,
      subtotal: cart.total,
      setQty: (line, qty) => cart.setQty(line.offerId, qty, (line.modifiers as CartModifier[]) ?? null, line.comboMembers),
      removeItem: (line) => cart.removeItem(line.offerId, (line.modifiers as CartModifier[]) ?? null, line.comboMembers),
      clear: cart.clear,
      notes: "",
      setNotes: () => {},
    };
  }, [informative, mxList, cart]);

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [payment, setPayment] = useState<"efectivo" | "transferencia" | "whatsapp">("efectivo");
  const [sending, setSending] = useState(false);
  const [showWaiterList, setShowWaiterList] = useState(false);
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

  // Foco al abrir el panel (al botón Cerrar) + Escape cierra + restaurar foco.
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prevFocus?.focus?.();
    };
  }, [open]);

  const lines = useMemo(() => source.items, [source.items]);
  const subtotal = source.subtotal;
  const itemsCount = source.count;
  function keyOf(i: Line) {
    return JSON.stringify([
      i.modifiers || [],
      (i.comboMembers || []).map((m) => [m.product_id, m.variant_id || "", m.qty]),
    ]);
  }
  const weightRules = useMemo(
    () => readWeightRules(vendor.weightStepKg, vendor.weightMinKg),
    [vendor.weightStepKg, vendor.weightMinKg]
  );
  const fmtQty = (i: Line) =>
    i.unit === "kg" ? `${Number(i.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg` : String(i.qty);

  async function submit() {
    setError("");
    // La lista informativa no necesita pedido habilitado: se muestra en pantalla.
    if (!ordering && !informative) { setError("Los pedidos no están habilitados."); return; }
    if (source.items.length === 0) { setError(informative ? "Tu lista está vacía." : "Tu pedido está vacío."); return; }

    // Lista informativa: se muestra en pantalla para el mozo. Nada se envía.
    if (informative) {
      setShowWaiterList(true);
      return;
    }

    setSending(true);
    if (!orderKeyRef.current) orderKeyRef.current = newClientKey();

    const orderItems = source.items.map((i) => ({
      offerId: i.offerId, variantId: (i as CartItem).variantId, qty: i.qty,
      modifiers: (i.modifiers || []).map((m) => ({ label: m.label, group: m.group })),
      unit: i.unit, package: (i as CartItem).package, combo_members: (i as CartItem).comboMembers,
    }));
    const e164 = toE164(phone);

    try {
      const res = await fetch("/api/menu-experience/order", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorSlug: vendor.slug,
          // La Carta QR es sólo mesas del salón (el panel sólo se monta con mesa).
          mode: "mesa",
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
        method: "mesa",
      });
      source.clear(); setOpen(false);
      orderKeyRef.current = null;
    } catch { setError("Sin conexión. Probá de nuevo."); }
    setSending(false);
  }

  // Sin pedido real y sin modo informativo no hay panel (la carta es visor puro).
  if (!ordering && !informative) return null;

  if (showWaiterList) {
    return (
      <MxWaiterList
        items={mxList.items}
        notes={source.notes}
        total={source.subtotal}
        mesaName={mesaName ?? null}
        storeName={vendor.storeName}
        onClose={() => setShowWaiterList(false)}
      />
    );
  }

  if (confirmed) {
    return <MxConfirmation vendor={vendor} order={confirmed} onClose={() => setConfirmed(null)} mesaName={mesaName ?? null} />;
  }

  return (
    <>
      {itemsCount > 0 && !open && (
        <button onClick={() => setOpen(true)} className="mx-bg-primary mx-add-pop mx-order-trigger"
          style={{ position: "fixed", left: 12, right: 12, bottom: 84, zIndex: 45, padding: "0.8rem 1rem", borderRadius: 14, fontWeight: 700, border: 0, display: "flex", justifyContent: "space-between", alignItems: "center", maxWidth: 640, marginInline: "auto", cursor: "pointer" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            {informative ? <Eye size={18} /> : <ShoppingBag size={18} />}
            {informative ? `Ver tu lista (${itemsCount})` : `Ver pedido (${itemsCount})`}
          </span>
          <span>{money(subtotal)}</span>
        </button>
      )}

      {open && (
        <div className="mx-root mx-order-modal" style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} role="dialog" aria-modal="true" aria-label={informative ? "Lista para el mozo" : "Pedido de mesa"}>
          <div style={{ position: "absolute", inset: 0 }} onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="mx-order-sheet" style={{ position: "relative", background: "var(--mx-background)", color: "var(--mx-text)", borderRadius: "20px 20px 0 0", maxWidth: 640, width: "100%", maxHeight: "92vh", overflowY: "auto", padding: "1rem 1.1rem 1.4rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <h2 style={{ fontWeight: 800, fontSize: 18, fontFamily: "var(--mx-font-display)" }}>
                {informative ? "Tu lista para mostrárselo al mozo" : "Tu pedido"}{!informative && mesaName ? ` · ${mesaNameLabel(mesaName)}` : ""}
              </h2>
              <button ref={closeBtnRef} onClick={() => setOpen(false)} aria-label="Cerrar" style={{ borderRadius: 999, width: 44, height: 44, background: "var(--mx-surface)", border: 0 }}><X size={18} /></button>
            </div>

            <p className="mx-muted" style={{ fontSize: 12, marginBottom: 8 }}>
              {informative
                ? "Armá lo que te gustaría pedir y mostráselo al mozo. Esto no es un pedido: no se envía a la cocina."
                : "Pedido para tu mesa. El local confirma precio y disponibilidad al recibirlo."}
            </p>

            {lines.length === 0 ? <p className="mx-muted" style={{ padding: "1rem 0" }}>Sin ítems.</p> : lines.map((i, idx) => (
              <div key={i.offerId + keyOf(i) + idx} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "8px 0", borderBottom: "1px solid color-mix(in srgb, var(--mx-text) 10%, transparent)" }}>
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontWeight: 600, fontSize: 14 }}>{i.name}</p>
                  {i.modifiers?.length ? <p className="mx-muted" style={{ fontSize: 12 }}>{i.modifiers.map((m) => m.label).join(", ")}</p> : null}
                  {i.comboMembers?.length ? (
                    <p className="mx-muted" style={{ fontSize: 12 }}>
                      🧩 {(i.comboMembers || []).map((m) => (m.qty > 1 ? `${m.qty}× ${m.name}` : m.name)).join(" + ")}
                    </p>
                  ) : null}
                  <p className="mx-muted" style={{ fontSize: 12 }}>{money(cartLineTotal(i as never))}</p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <button aria-label="Menos" onClick={() => source.setQty(i, i.unit === "kg" ? nudgeWeight(i.qty, -1, weightRules) : Math.max(0, i.qty - (i.packSize && i.packSize >= 2 ? i.packSize : 1)))} style={{ width: 44, height: 44, borderRadius: 8, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)" }}><Minus size={14} /></button>
                  <span style={{ minWidth: 28, textAlign: "center", fontWeight: 700 }}>{fmtQty(i)}</span>
                  <button aria-label="Más" onClick={() => source.setQty(i, i.unit === "kg" ? nudgeWeight(i.qty, 1, weightRules) : i.qty + (i.packSize && i.packSize >= 2 ? i.packSize : 1))} style={{ width: 44, height: 44, borderRadius: 8, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)" }}><Plus size={14} /></button>
                  <button aria-label="Quitar" onClick={() => source.removeItem(i)} style={{ width: 44, height: 44, borderRadius: 8, border: 0, background: "transparent", color: "var(--mx-muted)" }}><Trash2 size={14} /></button>
                </div>
              </div>
            ))}

            <div style={{ display: "flex", justifyContent: "space-between", margin: "10px 0", fontWeight: 800, fontSize: 17 }}><span>{informative ? "Total estimado" : "Total"}</span><span>{money(subtotal)}</span></div>

            {informative ? (
              <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                <textarea
                  value={source.notes}
                  onChange={(e) => source.setNotes(e.target.value)}
                  placeholder="Notas para el mozo (sin cebilla, para compartir, etc.)"
                  aria-label="Notas para el mozo"
                  rows={3}
                  style={{ padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)" }}
                />
              </div>
            ) : (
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
            )}

            {error && <p style={{ color: "#e11d48", fontSize: 13, marginTop: 8 }} role="alert">{error}</p>}

            <button onClick={submit} disabled={sending || source.items.length === 0} className="mx-bg-primary mx-order-trigger" style={{ marginTop: 12, width: "100%", padding: "0.9rem", borderRadius: 14, fontWeight: 700, border: 0, cursor: sending ? "wait" : "pointer", opacity: sending || source.items.length === 0 ? 0.6 : 1 }}>
              {sending ? "Enviando…" : informative ? "Mostrarle mi lista al mozo" : "Confirmar pedido a la mesa"}
            </button>
{}
          </div>
        </div>
      )}
    </>
  );
}
