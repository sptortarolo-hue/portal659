"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Minus, Plus, Trash2 } from "lucide-react";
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

  // Pantalla completa: al abrir empuja estado en el historial para que el
  // botón ATRÁS del navegador Android cierre acá (y no salga del menú), como
  // la ficha de producto. Desde la vista del mozo, atrás vuelve al panel.
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const pushedRef = useRef(false);
  const showWaiterRef = useRef(false);
  showWaiterRef.current = showWaiterList;

  function closePanel() {
    const state = window.history.state as { mxOrder?: boolean } | null;
    if (pushedRef.current && state?.mxOrder) window.history.back();
    else setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    if (!pushedRef.current) {
      try { window.history.pushState({ mxOrder: true }, ""); pushedRef.current = true; } catch { /* modo privado */ }
    }
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || showWaiterRef.current) return; // en el mozo, Escape lo maneja esa vista
      closePanel();
    };
    const onPop = () => {
      if (showWaiterRef.current) {
        // Volvemos al panel: la entrada de historial se consumió, la repongo
        // para que el próximo atrás cierre el panel (y no salga del menú).
        setShowWaiterList(false);
        try { window.history.pushState({ mxOrder: true }, ""); } catch { /* modo privado */ }
        pushedRef.current = true;
      } else {
        pushedRef.current = false;
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onPop);
      prevFocus?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const lines = useMemo(() => source.items, [source.items]);
  const subtotal = source.subtotal;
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

  // Sin ítems y cerrado no hay nada que mostrar (el acceso vive en la barra
  // inferior de MxApp, que sólo aparece con ítems cargados).
  if (!open) return null;

  return (
        <div className="mx-root mx-order-modal" style={{ position: "fixed", inset: 0, zIndex: 60, height: "100dvh", background: "var(--mx-background)", color: "var(--mx-text)", display: "flex", flexDirection: "column" }} role="dialog" aria-modal="true" aria-label={informative ? "Lista para el mozo" : "Pedido de mesa"}>
          <div style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 10, padding: "calc(0.7rem + env(safe-area-inset-top)) 1rem 0.7rem", borderBottom: "1px solid color-mix(in srgb, var(--mx-text) 10%, transparent)" }}>
            <button ref={closeBtnRef} onClick={closePanel} aria-label="Volver" style={{ borderRadius: 999, width: 44, height: 44, background: "var(--mx-surface)", border: 0, display: "grid", placeItems: "center", color: "var(--mx-text)", cursor: "pointer", flexShrink: 0 }}><ArrowLeft size={20} /></button>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ fontWeight: 800, fontSize: 19, fontFamily: "var(--mx-font-display)", margin: 0 }}>
                {informative ? "Tu lista para el mozo" : "Tu pedido"}
              </h2>
              <p className="mx-muted" style={{ fontSize: 12, marginTop: 1 }}>
                {vendor.storeName}{mesaName ? ` · ${mesaNameLabel(mesaName)}` : ""}
              </p>
            </div>
          </div>

          <div className="mx-order-sheet" style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
            <div style={{ maxWidth: 720, width: "100%", margin: "0 auto", padding: "1rem 1.1rem 1.4rem" }}>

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

            </div>
          </div>

          <div style={{ flexShrink: 0, borderTop: "1px solid color-mix(in srgb, var(--mx-text) 10%, transparent)", background: "var(--mx-surface)", padding: "0.8rem 1rem calc(0.9rem + env(safe-area-inset-bottom))" }}>
            <div style={{ maxWidth: 720, margin: "0 auto", display: "grid", gap: 10 }}>
              {error && <p style={{ color: "#e11d48", fontSize: 13, margin: 0 }} role="alert">{error}</p>}
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800, fontSize: 18 }}>
                <span>{informative ? "Total estimado" : "Total"}</span>
                <span>{money(subtotal)}</span>
              </div>
              <button onClick={submit} disabled={sending || source.items.length === 0} className="mx-bg-primary mx-order-trigger" style={{ width: "100%", minHeight: 52, padding: "0.9rem", borderRadius: 14, fontWeight: 700, border: 0, cursor: sending ? "wait" : "pointer", opacity: sending || source.items.length === 0 ? 0.6 : 1 }}>
                {sending ? "Enviando…" : informative ? "Mostrarle mi lista al mozo" : "Confirmar pedido a la mesa"}
              </button>
            </div>
          </div>
        </div>
  );
}
