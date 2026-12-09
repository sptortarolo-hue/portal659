"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { saveDraft, loadDraft, clearDraft } from "@/lib/draft";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { ModifierPicker } from "@/components/offers/modifier-picker";
import { ProductImage } from "@/components/product-image";
import { ProductPickCard } from "@/components/vendor/product-pick-card";
import { cashAppliesToItem, normalizeCashPct } from "@/lib/cash-discount";
import { parseIvaRate } from "@/lib/iva";
import { tenderState } from "@/lib/cash-tender";
import { mirrorVolume } from "@/lib/volume-mirror";
import { cartLineTotal } from "@/lib/order-line";
import type { CartItem, CartVolumeGroup } from "@/lib/cart";
import type { VolumeResult } from "@/lib/volume-pricing";
import { getCatalogSnapshot, getTablesSnapshot, saveCatalogSnapshot, saveTablesSnapshot, outboxList } from "@/lib/offline-db";
import { enqueueOfflineAction, isNetworkError, newClientKey, nextProvisionalNumber } from "@/lib/offline-actions";
import { checkOfflineAllowed, offlineDeniedMsg } from "@/lib/offline-plan";
import { describePrintError, dispatchOfflinePrint, markPrintsDone } from "@/lib/local-print";

import { SYNC_COMPLETED_EVENT } from "@/lib/sync-engine";
import { useCashShift } from "@/lib/use-cash-shift";
import { CashTender } from "@/components/vendor/cash-tender";
import { bankAccountLabel, needsAccountPicker, pickDefaultAccount } from "@/lib/bank-accounts";
import { BankAccountPickerModal } from "@/components/vendor/bank-account-picker";
import {
  PaymentSplit,
  splitCoversTotal,
  splitNeedsAccount,
  splitPayload,
  type SplitRow,
} from "@/components/vendor/payment-split";
import { FiscalSaleFields } from "@/components/vendor/fiscal-receptor";
import { FloorPlan, type FloorDecor, type FloorTable } from "@/components/vendor/floor-plan";
import {
  DEFAULT_DURATION_MIN,
  reservationTimeState,
  type ReservationConfig,
} from "@/lib/reservations";
type Table = {
  id: string;
  name: string;
  capacity: number;
  status: "libre" | "ocupada" | "reservada";
  x: number;
  y: number;
  width: number;
  height: number;
  shape: "square" | "round" | "rectangle";
  rotation: number;
};

type ModifierOption = { label: string; price_mod: number };
type ProductModifier = {
  id: string;
  product_id: string;
  group_name: string;
  options: ModifierOption[];
  required: boolean;
  max_selections: number;
  position: number;
  created_at: string;
};
type CartModifier = { group: string; label: string; price_mod: number };

type Product = {
  id: string;
  name: string;
  price: number;
  promo_price: number | null;
  available: boolean;
  image_url?: string | null;
  category?: string | null;
  requires_prep?: boolean;
  cash_discount_excluded?: boolean | null;
  /** Alícuota de IVA incluida en el precio (21 | 10.5 | 0). */
  iva_rate?: number | null;
  /** Venta en packs (ej: 6). El precio es del paquete; la unidad se deriva. */
  pack_size?: number | null;
  /** SKU (búsqueda por lector). */
  sku?: string | null;
  modifiers?: ProductModifier[];
};

/**
 * Productos dibujados por página en el catálogo de Mesas. Con catálogos
 * grandes (7000+) dibujar todas las tarjetas —en la grilla desktop Y en el
 * sheet del celular— volvía lenta la pantalla. La búsqueda y el filtro por
 * categoría operan sobre el catálogo COMPLETO; el slice es solo de dibujo.
 */
const CATALOG_PAGE = 60;

/** Items al formato del ticket de contingencia (modificadores como labels). */
function toContingencyItems(list: any[]): { qty: number; name: string; price?: number; modifiers: string[]; iva_rate?: number }[] {
  return (list || []).map((i) => ({
    qty: Number(i?.qty) || 1,
    name: String(i?.name || ""),
    price: Number(i?.price ?? i?.unit_price ?? 0) || 0,
    iva_rate: parseIvaRate(i?.iva_rate) ?? undefined,
    modifiers: Array.isArray(i?.modifiers)
      ? i.modifiers.map((m: any) => (typeof m === "string" ? m : String(m?.label || ""))).filter(Boolean)
      : [],
  }));
}

/** Tamaño del pack (1 = venta por unidad). */
function packOf(p: Product): number {
  return Number.isInteger(Number(p.pack_size)) && Number(p.pack_size) >= 2 ? Math.floor(Number(p.pack_size)) : 1;
}
/** Precio por unidad a FULL PRECISION (nunca sumar unidades redondeadas:
 *  11500/6 = 1916.66… → ×6 = 11500 exacto tras redondear el total). */
function unitPriceOf(p: Product): number {
  const base = Number(p.promo_price ?? p.price);
  const pk = packOf(p);
  return pk > 1 ? base / pk : base;
}

type Order = {
  id: string;
  table_id: string | null;
  items: { name: string; price: number; qty: number; modifiers?: string[] }[];
  total: number;
  status: string;
  created_at: string;
  paid_at?: string | null;
  closed_at?: string | null;
  pickup_number?: number | null;
};

/** Consumición guardada offline (pendiente de sync). Items = formato carrito. */
type LocalAdd = {
  localId: string;
  clientKey: string;
  tableId: string;
  items: { product_id: string; name: string; price: number; qty: number; requires_prep: boolean; modifiers?: CartModifier[]; packSize?: number }[];
  total: number;
  payment: string;
  createdAt: number;
  provisional: number;
};

/** Cierre de mesa guardado offline (pendiente de sync). */
type LocalClose = {
  localId: string;
  clientKey: string;
  tableId: string;
  tableName: string;
  total: number;
  estimated: boolean;
  createdAt: number;
  provisional: number;
};

const PAYMENT_OPTIONS = [
  { key: "efectivo", label: "💵 Efectivo" },
  { key: "transferencia", label: "🏦 Transferencia" },
  { key: "tarjeta", label: "💳 Tarjeta" },
  { key: "mixto", label: "🪙 Combinado" },
];

const PAYMENT_LABELS: Record<string, string> = {
  efectivo: "Efectivo",
  transferencia: "Transferencia",
  tarjeta: "Tarjeta",
  mixto: "Mixto",
};

export function Mesas({ vendorId, liveOrders }: { vendorId?: string | null; liveOrders?: Order[] }) {
  const [tables, setTables] = useState<Table[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  // Unión: snapshot propio (completitud al montar) + pedidos vivos del padre
  // (SSE del dashboard). Los vivos pisan por id: modificar/cancelar desde
  // Pedidos/Comanda se refleja en la cuenta sin recargar.
  const allOrders = useMemo(() => {
    if (!liveOrders || liveOrders.length === 0) return orders;
    const map = new Map<string, Order>();
    for (const o of orders) map.set(o.id, o);
    for (const o of liveOrders) map.set(o.id, o as Order);
    return Array.from(map.values());
  }, [orders, liveOrders]);
  const [products, setProducts] = useState<Product[]>([]);
  const [vendorVertical, setVendorVertical] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [msg, setMsg] = useState("");
  const [query, setQuery] = useState("");
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const [newTable, setNewTable] = useState("");
  // Vista de la pantalla de mesas: plano visual o grilla clásica.
  const [planView, setPlanView] = useState<"plano" | "grilla">("plano");
  useEffect(() => {
    if (!vendorId) return;
    try {
      const v = localStorage.getItem(`portal659-mesas-view-${vendorId}`);
      if (v === "plano" || v === "grilla") setPlanView(v);
    } catch { /* sin localStorage */ }
  }, [vendorId]);
  function changePlanView(v: "plano" | "grilla") {
    setPlanView(v);
    try {
      if (vendorId) localStorage.setItem(`portal659-mesas-view-${vendorId}`, v);
    } catch { /* sin localStorage */ }
  }
  function selectTable(t: Table) {
    selectedAtRef.current = Date.now();
    setSelected(t);
    setMobileView("catalog");
  }
  const tableSubtotal = (id: string) =>
    allOrders
      .filter((o) => o.table_id === id && o.status !== "cancelled" && !o.closed_at)
      .reduce((s, o) => s + Number(o.total), 0);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [selected, setSelected] = useState<Table | null>(null);
  // Reservas (estilo Fudo): modal por mesa con datos del cliente + fecha/hora.
  // La mesa reservada queda bloqueada hasta sentar o cancelar.
  type Reservation = {
    id: string;
    table_id: string | null;
    customer_name: string;
    customer_phone: string;
    customer_email?: string | null;
    party_size: number;
    reserved_at: string;
    duration_min?: number | null;
    status: string;
    notes?: string | null;
    table_name?: string | null;
  };
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [resConfig, setResConfig] = useState<ReservationConfig>({});
  const [resLeadInput, setResLeadInput] = useState("15");
  const [resTolInput, setResTolInput] = useState("15");
  const [resCfgSaving, setResCfgSaving] = useState(false);
  async function saveResConfig() {
    if (resCfgSaving) return;
    setResCfgSaving(true);
    try {
      const res = await fetch("/api/vendor/me", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reservation_lead_min: Number(resLeadInput),
          reservation_tolerance_min: Number(resTolInput),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.vendor) {
        setResConfig({
          lead_min: (data.vendor as any).reservation_lead_min ?? 15,
          tolerance_min: (data.vendor as any).reservation_tolerance_min ?? 15,
        });
        setMsg("⚙️ Ventana de reservas guardada");
      } else setMsg(data.error || "No se pudo guardar");
    } catch {
      setMsg("No se pudo guardar");
    } finally {
      setResCfgSaving(false);
      setTimeout(() => setMsg(""), 2500);
    }
  }
  const [resModal, setResModal] = useState<{
    name: string; phone: string; email: string; party: string; datetime: string; duration: string; notes: string;
    tableId: string | null; lockTable: boolean;
  } | null>(null);
  const [resSaving, setResSaving] = useState(false);
  const [resActing, setResActing] = useState(false);
  // Overlay de reservas por ventana (estilo Fudo): bloqueada solo dentro de
  // [reserved_at - lead, reserved_at + tolerancia]; futura fuera de eso.
  const resOverlays = useMemo(() => {
    const now = Date.now();
    const blocked: string[] = [];
    const upcoming: string[] = [];
    for (const r of reservations) {
      if (!r.table_id || r.status !== "pendiente") continue;
      const st = reservationTimeState(r, resConfig, now);
      if (st === "blocked") blocked.push(r.table_id);
      else if (st === "upcoming" && !blocked.includes(r.table_id)) upcoming.push(r.table_id);
    }
    return { blocked, upcoming };
  }, [reservations, resConfig]);
  // Reserva a mostrar en el detalle: la bloqueada primero, si no la próxima,
  // si no la última vencida.
  const selectedReservation = useMemo(() => {
    if (!selected) return null;
    const mine = reservations.filter((r) => r.table_id === selected.id && r.status === "pendiente");
    if (mine.length === 0) return null;
    const now = Date.now();
    const rank = (r: Reservation) => {
      const st = reservationTimeState(r, resConfig, now);
      return st === "blocked" ? 0 : st === "upcoming" ? 1 : 2;
    };
    return [...mine].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return new Date(a.reserved_at).getTime() - new Date(b.reserved_at).getTime();
    })[0] ?? null;
  }, [reservations, selected, resConfig]);
  const selectedResState = selectedReservation
    ? reservationTimeState(selectedReservation, resConfig)
    : null;
  const resBanner = selectedReservation
    ? {
        title:
          selectedResState === "blocked"
            ? `📅 Reservada · ${selectedReservation.customer_name}`
            : selectedResState === "upcoming"
              ? `🕒 Próxima reserva · ${selectedReservation.customer_name}`
              : `⏰ Reserva vencida · ${selectedReservation.customer_name}`,
        cls:
          selectedResState === "upcoming"
            ? "border-sky-300 bg-sky-50/70 dark:bg-sky-950/20"
            : "border-amber-300 bg-amber-50/70 dark:bg-amber-950/20",
      }
    : null;
  // Bloqueo operativo real: solo dentro de la ventana (no por estado guardado).
  const resBlocked = selected ? resOverlays.blocked.includes(selected.id) : false;
  function defaultResDatetime(): string {
    const d = new Date();
    d.setHours(21, 0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function openResModal(tableId?: string | null, lockTable = true) {
    const fallback = tables.find((t) => t.status === "libre") ?? tables[0];
    const id = tableId ?? selected?.id ?? fallback?.id ?? null;
    if (!id) {
      setMsg("Creá primero una mesa en el plano");
      setTimeout(() => setMsg(""), 2500);
      return;
    }
    const t = tables.find((x) => x.id === id);
    setResModal({
      name: "",
      phone: "",
      email: "",
      party: String(t?.capacity || 2),
      datetime: defaultResDatetime(),
      duration: String(DEFAULT_DURATION_MIN),
      notes: "",
      tableId: id,
      lockTable,
    });
  }
  async function createReservation() {
    if (!resModal || resSaving) return;
    const table = tables.find((t) => t.id === resModal.tableId);
    if (!table) {
      setMsg("Elegí una mesa válida");
      setTimeout(() => setMsg(""), 2500);
      return;
    }
    setResSaving(true);
    try {
      const res = await fetch("/api/vendor/reservations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableId: table.id,
          customer_name: resModal.name,
          customer_phone: resModal.phone,
          customer_email: resModal.email || undefined,
          party_size: Number(resModal.party) || 2,
          reserved_at: new Date(resModal.datetime).toISOString(),
          duration_min: Math.max(15, Math.min(720, Math.round(Number(resModal.duration) || DEFAULT_DURATION_MIN))),
          notes: resModal.notes || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.reservation) {
        setReservations((prev) => [...prev, data.reservation]);
        setResModal(null);
        const when = new Date(data.reservation.reserved_at).toLocaleString("es-AR", {
          day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
        });
        setMsg(`📅 ${table.name} reservada para ${data.reservation.customer_name} (${when})`);
      } else {
        setMsg(data.code === "migration_pending"
          ? "Falta aplicar la migración de reservas en el servidor"
          : data.error || "No se pudo crear la reserva");
      }
    } catch {
      setMsg("No se pudo crear la reserva");
    } finally {
      setResSaving(false);
      setTimeout(() => setMsg(""), 3000);
    }
  }
  // La mesa abierta sigue a la lista fresca (evita estado rancio tras
  // sentar/cancelar/recargar).
  useEffect(() => {
    setSelected((prev) => {
      if (!prev) return prev;
      const fresh = tables.find((t) => t.id === prev.id);
      return fresh ? { ...fresh } : null;
    });
  }, [tables]);

  async function reservationAction(id: string, action: "seat" | "cancel" | "absent", tableId?: string | null) {
    if (resActing) return;
    if (action === "cancel" && !confirm("¿Cancelar esta reserva?")) return;
    if (action === "absent" && !confirm("¿Marcar como ausente (no vino)? Se libera la mesa.")) return;
    setResActing(true);
    try {
      const res = await fetch(`/api/vendor/reservations/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.reservation) {
        // Al sentar se abre la mesa en el detalle (el sync con la lista
        // fresca la deja con el estado correcto).
        if (action === "seat" && tableId) {
          const t = tables.find((x) => x.id === tableId);
          if (t) {
            selectedAtRef.current = Date.now();
            setSelected(t);
            setMobileView("catalog");
          }
        }
        await load();
        setMsg(
          action === "seat"
            ? "🪑 Comensales sentados: la mesa está ocupada"
            : action === "absent"
              ? "Reserva marcada como ausente"
              : "Reserva cancelada"
        );
      } else setMsg(data.error || "No se pudo actualizar la reserva");
    } catch {
      setMsg("No se pudo actualizar la reserva");
    } finally {
      setResActing(false);
      setTimeout(() => setMsg(""), 3000);
    }
  }
  // Switch "exigir caja abierta": sin turno no se cobra la mesa (cargar
  // consumiciones sigue permitido; el servidor lo valida igual: 409).
  const { shift: cashShift, requireOpenShift, loading: cashShiftLoading, cashBoxId, selectedCashBoxId, boxes: cashBoxes } = useCashShift(true, 30000, vendorId);
  const activeCashBoxName = cashShift?.cash_box_name || cashBoxes.find((b) => b.id === (cashBoxId ?? selectedCashBoxId))?.name || null;
  const shiftBlocked = requireOpenShift && !cashShiftLoading && !cashShift;
  const [cart, setCart] = useState<{ product_id: string; name: string; price: number; qty: number; requires_prep: boolean; modifiers?: CartModifier[]; packSize?: number; manual?: boolean }[]>([]);
  // Cargo manual ("Varios"): línea sin producto (igual que en Mostrador).
  const [manualName, setManualName] = useState("");
   const [manualChargeOpen, setManualChargeOpen] = useState(false);
  const [manualPrice, setManualPrice] = useState("");
  // Descuento manual por cuenta ($ o % con motivo). Vive en la UI hasta
  // cargarse/cobrarse (el servidor lo persiste y recalcula); al cambiar de
  // mesa se limpia.
  const [discountKind, setDiscountKind] = useState<"amount" | "percent">("amount");
  const [discountValue, setDiscountValue] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [discountOpen, setDiscountOpen] = useState(false);
  function clearTableDiscount() {
    setDiscountValue("");
    setDiscountReason("");
    setDiscountKind("amount");
  }
  function addManualLine() {
    const name = manualName.trim() || "Varios";
    const price = Math.round(Number(manualPrice) * 100) / 100;
    if (!Number.isFinite(price) || price <= 0) {
      setMsg("Ingresá un monto mayor a $0");
      return;
    }
    const pid = `manual:${name}`;
    setCart((prev) => {
      const found = prev.find((i) => i.product_id === pid);
      if (found) return prev.map((i) => (i === found ? { ...i, qty: i.qty + 1 } : i));
      return [{ product_id: pid, name, price, qty: 1, requires_prep: false, manual: true }, ...prev];
    });
    setManualName("");
    setManualPrice("");
    setMsg("");
  }
  const manualChargeRow = (
    <div className="flex items-center gap-1.5">
      <input
        type="text"
        value={manualName}
        onChange={(e) => setManualName(e.target.value)}
        placeholder="Monto manual (ej: Varios)"
        className="flex-1 min-w-0 h-9 px-3 text-xs rounded-lg border border-input bg-background"
      />
      <input
        type="number"
        inputMode="decimal"
        min="0"
        value={manualPrice}
        onChange={(e) => setManualPrice(e.target.value)}
        placeholder="$"
        className="w-20 h-9 px-2 text-xs rounded-lg border border-input bg-background"
      />
      <Button type="button" size="sm" variant="outline" onClick={addManualLine}>
        ＋ Monto
      </Button>
    </div>
  );
  const [modifiersMap, setModifiersMap] = useState<Record<string, ProductModifier[]>>({});
  const [pickerProduct, setPickerProduct] = useState<Product | null>(null);
  const [payment, setPayment] = useState("transferencia");
  // "¿Con cuánto paga?" (efectivo, opcional): muestra el vuelto antes de
  // cerrar y viaja al cierre (y al ticket fiscal). Vacío = no se manda nada.
  const [cashAmount, setCashAmount] = useState("");
  // Pago combinado (split): líneas medio + monto contra el SALDO de la mesa.
  const [splitPayments, setSplitPayments] = useState<SplitRow[]>([]);
  const [bankAccounts, setBankAccounts] = useState<any[] | null>(null);
  const [transferAccountId, setTransferAccountId] = useState<string | null>(null);
  const [partialTransferAccountId, setPartialTransferAccountId] = useState<string | null>(null);
  const [accountPickerOpen, setAccountPickerOpen] = useState<"close" | "partial" | null>(null);
  useEffect(() => {
    const active = (bankAccounts || []).filter((a: any) => a.active !== false);
    if (active.length === 1) {
      setTransferAccountId(active[0].id);
      setPartialTransferAccountId(active[0].id);
    }
  }, [bankAccounts]);
  // Mobile: la mesa se divide en 2 pantallas — "catalog" (sticky buscador +
  // pastillas + grilla) y "detail" (cuenta: consumiciones, precuenta, cobro).
  const [mobileView, setMobileView] = useState<"catalog" | "detail">("catalog");
  // Botón físico "volver" del celular: al abrir la cuenta (detail) se agrega
  // una entrada al historial. Al presionar volver, en vez de salir de la
  // página se cierra la cuenta y se vuelve al catálogo.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (mobileView === "detail") {
      // Empuja una entrada al historial para interceptar el "volver".
      window.history.pushState({ mesaView: "detail" }, "", window.location.href);
    }
    const onPopState = () => {
      if (mobileView === "detail") {
        setMobileView("catalog");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [mobileView]);
  // Borrador de mesa (24h): mesa + carrito no enviado + pago.
  const [mesaRestored, setMesaRestored] = useState(false);
  const mesaDraftReady = useRef(false);
  type MesaDraft = {
    selectedId: string | null;
    cart: { product_id: string; name: string; price: number; qty: number; requires_prep: boolean; modifiers?: CartModifier[]; packSize?: number; manual?: boolean }[];
    payment: string;
    mobileView: "catalog" | "detail";
    /** "¿Con cuánto paga?" (efectivo): sobrevive al borrador de la mesa. */
    cashAmount: string;
    /** Pago combinado: líneas medio + monto (sobreviven al borrador). */
    splitPayments: SplitRow[];
  };
  useEffect(() => {
    if (mesaDraftReady.current || !vendorId || tables.length === 0) return;
    mesaDraftReady.current = true;
    try {
      const d = loadDraft<MesaDraft>(vendorId, "mesa");
      if (!d) return;
      if (d.payment) setPayment(d.payment);
      if (d.mobileView === "catalog" || d.mobileView === "detail") setMobileView(d.mobileView);
      if (Array.isArray(d.cart) && d.cart.length > 0) setCart(d.cart);
      if (d.selectedId) {
        const match = tables.find((t) => t.id === d.selectedId);
        if (match) setSelected(match);
      }
      setCashAmount(d.cashAmount || "");
      setSplitPayments(Array.isArray(d.splitPayments) ? d.splitPayments : []);
      if ((d.cart || []).length > 0 || d.selectedId) setMesaRestored(true);
    } catch { /* borrador corrupto: se ignora */ }
  }, [vendorId, tables]);
  useEffect(() => {
    if (!mesaDraftReady.current || !vendorId) return;
    const t = setTimeout(() => {
      if (cart.length === 0 && !selected) {
        clearDraft(vendorId, "mesa");
        return;
      }
      saveDraft(vendorId, "mesa", {
        selectedId: selected?.id || null,
        cart, payment, mobileView, cashAmount, splitPayments,
      } satisfies MesaDraft);
    }, 400);
    return () => clearTimeout(t);
  }, [cart, selected, payment, mobileView, cashAmount, splitPayments, vendorId]);
  const [printingTicket, setPrintingTicket] = useState(false);
  // Cobro parcial de la cuenta de la mesa.
  const [partialPayOpen, setPartialPayOpen] = useState(false);
  const [partialPayMode, setPartialPayMode] = useState<"amount" | "items">("amount");
  const [partialPayAmount, setPartialPayAmount] = useState("");
  const [partialPayMethod, setPartialPayMethod] = useState("efectivo");
  const [partialPayBusy, setPartialPayBusy] = useState(false);
  const [partialPaid, setPartialPaid] = useState(0);
  const [partialPending, setPartialPending] = useState<number | null>(null);
  // Checklist de ítems para cobro por consumición (id de línea -> cantidad a cobrar).
  const [partialItemQty, setPartialItemQty] = useState<Record<string, number>>({});
  // Cantidad ya pagada por cada línea (orderId__lineIndex -> qty cobrada en parciales).
  const [paidQtyByKey, setPaidQtyByKey] = useState<Record<string, number>>({});
  // Refresca el saldo parcial cuando cambia la mesa seleccionada.
  useEffect(() => {
    if (!selected?.id) {
      setPartialPaid(0);
      setPartialPending(null);
      setPaidQtyByKey({});
      return;
    }
    fetch(`/api/vendor/tables/${selected.id}/partial-payment`)
      .then((r) => r.json())
      .then((d) => {
        setPartialPaid(Number(d?.paid) || 0);
        setPartialPending(d?.pending != null ? Number(d.pending) : null);
        const acc: Record<string, number> = {};
        (d?.payments || []).forEach((p: any) => {
          if (p.kind === "items" && Array.isArray(p.items)) {
            p.items.forEach((it: any) => {
              const key = `${it.orderId}__${it.lineIndex}`;
              acc[key] = (acc[key] || 0) + (Number(it.qty) || 0);
            });
          }
        });
        setPaidQtyByKey(acc);
      })
      .catch(() => {});
  }, [selected?.id]);

  // Si una mesa ocupada no tiene consumiciones cargadas en memoria (p. ej.
  // al volver de otra pestaña), re-sincroniza las órdenes para no perder
  // el saldo abierto.
  useEffect(() => {
    if (!selected?.id || selected.status !== "ocupada") return;
    const hasOpen = allOrders.some((o: any) => o.table_id === selected.id && o.status !== "cancelled" && !o.closed_at);
    if (hasOpen) return;
    // Re-fetch orders una sola vez.
    fetch("/api/vendor/orders")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.orders)) setOrders(d.orders);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);
  // % descuento en efectivo del comercio (0 = sin descuento).
  const [cashPct, setCashPct] = useState(0);
  // Fiscal ARCA (plan Gestión + config completa): check por cierre de mesa.
  // Una sola Factura C por la cuenta (total de la mesa), igual que Mostrador.
  const [fiscalReady, setFiscalReady] = useState(false);
  const [withFiscal, setWithFiscal] = useState(false);
  const [fiscalReceptorTipo, setFiscalReceptorTipo] = useState<"cf" | "dni" | "cuit">("cf");
  const [fiscalReceptorNro, setFiscalReceptorNro] = useState("");
  const [fiscalReceptorNombre, setFiscalReceptorNombre] = useState("");
  const [fiscalReceptorCond, setFiscalReceptorCond] = useState("6");

  // La fiscal se configura en Config (otro tab, mismo árbol montado): el
  // check se rechequea al abrir la cuenta, sin recargar la página.
  useEffect(() => {
    if (!selected?.id) return;
    fetch("/api/vendor/fiscal/config")
      .then((r) => r.json())
      .then((d) => setFiscalReady(d?.ready === true))
      .catch(() => {});
  }, [selected?.id]);
  // Ledger offline (F2): consumiciones y cierres guardados sin red,
  // pendientes de sync. Se rehidratan del outbox al montar.
  const [localAdds, setLocalAdds] = useState<LocalAdd[]>([]);
  const [localCloses, setLocalCloses] = useState<LocalClose[]>([]);

  const load = useCallback(async () => {
    // Snapshot local primero (stale-while-revalidate, Track Ventas F1):
    // pinta mesas y catálogo de inmediato; la red refresca después.
    if (vendorId) {
      try {
        const [cat, tab] = await Promise.all([
          getCatalogSnapshot(vendorId),
          getTablesSnapshot(vendorId),
        ]);
        if (cat) {
          setCashPct(cat.cashPct);
          setModifiersMap((cat.modifiersByProduct || {}) as any);
          setProducts(((cat.products || []) as any[])
            .filter((x: any) => x.available !== false)
            .map((x: any) => ({ ...x })));
        }
        if (tab) {
          if (Array.isArray(tab.tables)) setTables(applyLayoutFallback(tab.tables as any, vendorId));
          if (Array.isArray(tab.orders)) setOrders(tab.orders as any);
          if (typeof tab.cashPct === "number") setCashPct(tab.cashPct);
        }
      } catch { /* sin snapshot: espera a la red */ }
    }
    // Timeout: si la red queda colgada (p. ej. conexión móvil suspendida),
    // mostramos error con reintento en lugar de un spinner/"Cargando" eterno.
    const ac = new AbortController();
    const timeout = setTimeout(() => ac.abort(), 8000);
    try {
      const [tRes, oRes, pRes, mRes, rRes, dRes] = await Promise.all([
        fetch("/api/vendor/tables", { signal: ac.signal }),
        fetch("/api/vendor/orders", { signal: ac.signal }),
        fetch("/api/vendor/offers", { signal: ac.signal }),
        fetch("/api/vendor/me", { signal: ac.signal }),
        fetch("/api/vendor/reservations?status=pendiente", { signal: ac.signal }).catch(() => null),
        fetch("/api/vendor/floor-decor", { signal: ac.signal }).catch(() => null),
      ]);
      // Grupos de volumen (espejo visual del descuento por pack; tolerante,
      // fuera del Promise.all para no frenar la carga si falla).
      fetch("/api/vendor/volume-groups")
        .then((r) => r.json().catch(() => ({})))
        .then((gdata: any) => {
          if (!Array.isArray(gdata?.groups)) return;
          setVolumeGroups(
            (gdata.groups as any[])
              .filter((g) => g && g.active !== false)
              .map((g) => ({
                id: String(g.id),
                name: String(g.name ?? ""),
                productIds: Array.isArray(g.product_ids) ? g.product_ids.map(String) : [],
                combinePromo: g.combine_promo === true,
                combineCash: g.combine_cash === true,
                extrasIncluded: g.extras_mode === "included",
                tiers: (Array.isArray(g.tiers) ? g.tiers : [])
                  .filter((t: any) => t && (t.kind === "fixed_total" || t.kind === "percent_off" || t.kind === "unit_price"))
                  .map((t: any) => ({ minQty: Number(t.min_qty), kind: t.kind, value: Number(t.value) })),
              }))
              .filter((g) => g.productIds.length > 0 && g.tiers.length > 0)
          );
        })
        .catch(() => {});
      const t = await tRes.json();
      const o = await oRes.json();
      const p = await pRes.json();
      const me = await mRes.json().catch(() => null);
      const r = rRes ? await rRes.json().catch(() => null) : null;
      const d = dRes ? await dRes.json().catch(() => null) : null;
      if (r && Array.isArray(r.reservations)) setReservations(r.reservations);
      if (d && Array.isArray(d.decor)) setDecor(d.decor);
      if (me?.vendor && typeof (me.vendor as any).floor_bg_url !== "undefined") {
        setFloorBg((me.vendor as any).floor_bg_url ?? null);
      }
      setVendorVertical((me?.vendor?.vertical as string | null) ?? null);
      setBankAccounts(Array.isArray(me?.bank_accounts) ? me.bank_accounts : []);
      if (r && r.config) {
        setResConfig(r.config);
        if (r.config.lead_min != null) setResLeadInput(String(r.config.lead_min));
        if (r.config.tolerance_min != null) setResTolInput(String(r.config.tolerance_min));
      }
      const pct = normalizeCashPct(me?.vendor?.cash_discount_pct);
      if (me?.vendor) setCashPct(pct);
      if (t.tables) setTables(applyLayoutFallback(t.tables, (me?.vendor?.id as string | undefined) ?? vendorId));
      if (o.orders) setOrders(o.orders);
      let modsMap: Record<string, ProductModifier[]> = {};
      let mapped: Product[] = [];
      if (p.offers) {
        modsMap = p.modifiersByProduct || {};
        setModifiersMap(modsMap);
        mapped = (p.offers || [])
          .filter((x: any) => x.available !== false)
          .map((x: any) => ({ ...x, modifiers: modsMap[x.id] || [] }));
        setProducts(mapped);
      }
      // Snapshots para operar offline (fire-and-forget).
      const vid = vendorId || (me?.vendor?.id as string | undefined) || null;
      if (vid) {
        saveCatalogSnapshot(vid, {
          products: mapped,
          categories: [],
          modifiersByProduct: modsMap,
          cashPct: pct,
          vertical: (me?.vendor?.vertical as string | undefined) ?? null,
        }).catch(() => {});
        if (t.tables || o.orders) {
          saveTablesSnapshot(vid, {
            tables: t.tables || [],
            orders: o.orders || [],
            cashPct: pct,
          }).catch(() => {});
        }
      }
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      clearTimeout(timeout);
      setLoading(false);
    }
  }, [vendorId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || resSaving) return;
      if (resModal) setResModal(null);
      else if (selected) setSelected(null);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selected, resModal, resSaving]);

  // Al sincronizar (F3): se descartan las consumiciones/cierres ya enviados
  // y se refresca la cuenta real del servidor (con Nros. y totales finales).
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent)?.detail as { syncedLocalIds?: string[] } | undefined;
      const ids = detail?.syncedLocalIds;
      if (!ids || ids.length === 0) return;
      const set = new Set(ids);
      setLocalAdds((prev) => prev.filter((a) => !set.has(a.localId)));
      setLocalCloses((prev) => prev.filter((c) => !set.has(c.localId)));
      load().catch(() => {});
    };
    window.addEventListener(SYNC_COMPLETED_EVENT, handler);
    return () => window.removeEventListener(SYNC_COMPLETED_EVENT, handler);
  }, [load]);

  // Rehidratar ledger offline desde el outbox (sobrevive reload sin red).
  useEffect(() => {
    if (!vendorId) return;
    outboxList(vendorId, "mesas")
      .then((actions) => {
        const adds: LocalAdd[] = [];
        const closes: LocalClose[] = [];
        for (const a of actions) {
          if (!a.localId) continue;
          if (a.type === "consumicion") {
            adds.push({
              localId: a.localId,
              clientKey: String(a.payload.client_key || ""),
              tableId: String(a.payload.tableId || ""),
              items: Array.isArray(a.payload.items) ? a.payload.items : [],
              total: Number(a.payload.total) || 0,
              payment: String(a.payload.paymentMethod || "efectivo"),
              createdAt: a.createdAt,
              provisional: Number((a.payload as any).__provisional) || 0,
            });
          } else if (a.type === "table_close") {
            closes.push({
              localId: a.localId,
              clientKey: String(a.payload.client_key || ""),
              tableId: String(a.payload.tableId || ""),
              tableName: String((a.payload as any).tableName || "Mesa"),
              total: Number((a.payload as any).__closeTotal) || 0,
              estimated: true,
              createdAt: a.createdAt,
              provisional: Number((a.payload as any).__provisional) || 0,
            });
          }
        }
        if (adds.length > 0) setLocalAdds(adds);
        if (closes.length > 0) setLocalCloses(closes);
      })
      .catch(() => {});
  }, [vendorId]);

  // Cuenta activa: solo consumiciones en curso (no liquidadas ni canceladas).
  // Al cerrar la mesa esas pasan a 'completed' (comprobante histórico) y dejan
  // de sumar al reabrir: reabrir siempre arranca en cero (modelo "cuenta abierta").
  const openOrders = useMemo(
    () =>
      selected
        ? allOrders.filter(
            (o) => o.table_id === selected.id && o.status !== "cancelled" && !o.closed_at
          )
        : [],
    [allOrders, selected]
  );
  const closedOrders = useMemo(
    () =>
      selected
        ? allOrders.filter((o) => o.table_id === selected.id && !!o.closed_at)
        : [],
    [allOrders, selected]
  );

  // Ledger offline de la mesa seleccionada (F2).
  const tableAdds = useMemo(
    () => (selected ? localAdds.filter((a) => a.tableId === selected.id) : []),
    [localAdds, selected]
  );
  const tableCloses = useMemo(
    () => (selected ? localCloses.filter((c) => c.tableId === selected.id) : []),
    [localCloses, selected]
  );
  /** La mesa tiene cuenta (servidor o pendiente offline). */
  const hasAccount = openOrders.length > 0 || cart.length > 0 || tableAdds.length > 0;

  // Grupos de volumen del comercio (espejo visual; el servidor recalcula y
  // manda al cargar consumición y al cerrar). Sin grupos no hay nada que espejar.
  const [volumeGroups, setVolumeGroups] = useState<CartVolumeGroup[]>([]);

  // Todas las líneas de la cuenta en formato carrito para el espejo de
  // volumen: consumiciones abiertas (precio pack-level de DB) + carrito +
  // pendientes offline. price EXCLUYE mods (van en `modifiers`) para que
  // cartLineTotal no los duplique; los labels de DB recuperan su price_mod
  // desde el catálogo.
  const mesaCartItems: CartItem[] = useMemo(() => {
    const modsUnitFor = (productId: string | undefined, labels: string[]): number => {
      if (!productId || labels.length === 0) return 0;
      let sum = 0;
      for (const g of modifiersMap[productId] || []) {
        for (const o of g.options || []) {
          if (labels.includes(String(o.label))) sum += Number(o.price_mod) || 0;
        }
      }
      return sum;
    };
    const mapLine = (i: any, fromDb: boolean): CartItem => {
      const labels: string[] = Array.isArray(i?.modifiers)
        ? i.modifiers.map((m: any) => (typeof m === "string" ? m : String(m?.label || ""))).filter(Boolean)
        : [];
      const p = products.find((pp) => pp.id === i?.product_id);
      const pkRaw = Math.floor(Number(fromDb ? (i?.pack_size ?? p?.pack_size) : (i?.packSize ?? p?.pack_size)) || 0);
      const pk = pkRaw >= 2 ? pkRaw : 1;
      const modsWithPrice = labels.map((label) => {
        let price_mod = 0;
        if (!fromDb && Array.isArray(i?.modifiers)) {
          const hit = (i.modifiers as any[]).find((m: any) => typeof m !== "string" && String(m?.label || "") === label);
          if (hit) price_mod = Number(hit.price_mod) || 0;
        }
        if (!price_mod) {
          for (const g of modifiersMap[i?.product_id] || []) {
            const o = (g.options || []).find((oo) => String(oo.label) === label);
            if (o) { price_mod = Number(o.price_mod) || 0; break; }
          }
        }
        return { group: "", label, price_mod };
      });
      const modsUnit = modsWithPrice.reduce((s, m) => s + (Number(m.price_mod) || 0), 0);
      // DB con pack: price = precio del paquete (mods baked) → unidad.
      // Carrito/offline: price ya es por unidad.
      const unitIncl = fromDb && pk > 1 ? Number(i?.price) / pk : Number(i?.price);
      // El espejo espera precios PACK-level cuando hay pack (igual que el
      // micro: origPrice = lista del paquete, packPrice = promo o lista).
      let listPack = unitIncl - modsUnit;
      let promoPack: number | null = null;
      if (p) {
        listPack = Number(p.price);
        promoPack = p.promo_price != null ? Number(p.promo_price) : null;
      }
      const hasPromo = p ? p.promo_price != null : false;
      return {
        offerId: String(i?.product_id || ""),
        name: String(i?.name || ""),
        price: unitIncl - modsUnit,
        qty: Number(i?.qty) || 0,
        modifiers: modsWithPrice,
        cashExcluded: p ? p.cash_discount_excluded === true : undefined,
        origPrice: listPack,
        hasPromo,
        packSize: pk > 1 ? pk : undefined,
        packPrice: pk > 1 ? (promoPack != null ? promoPack : listPack) : undefined,
      };
    };
    return [
      ...openOrders.flatMap((o) => o.items || []).map((i: any) => mapLine(i, true)),
      ...cart.map((i: any) => mapLine(i, false)),
      ...tableAdds.flatMap((a) => a.items || []).map((i: any) => mapLine(i, false)),
    ];
  }, [openOrders, cart, tableAdds, products, modifiersMap]);
  const mesaVol: VolumeResult = useMemo(() => mirrorVolume(mesaCartItems, volumeGroups), [mesaCartItems, volumeGroups]);
  const mesaVolumeDiscount = Math.round(mesaVol.volumeDiscount * 100) / 100;
  const mesaVolumeLabel =
    mesaVol.applied.length > 0 ? mesaVol.applied.map((a) => `${a.groupName} (${a.label})`).join(" · ") : "";
  // Bruto reconstruido desde las líneas (base del espejo; matchea al server).
  const mesaGross = Math.round(mesaCartItems.reduce((s, ci) => s + cartLineTotal(ci), 0) * 100) / 100;

  // Descuento en efectivo de la mesa (misma fórmula que el servidor): % sobre
  // la NETA DE LA LÍNEA. Con volumen sin combine, la línea no recibe cash.
  const mesaCash = useMemo(() => {
    if (!(payment === "efectivo" && cashPct > 0)) return { cashDiscount: 0, cashPct };
    let cashDiscount = 0;
    mesaCartItems.forEach((ci, idx) => {
      const vline = mesaVol.lines[idx];
      if (vline && !vline.cashEligible) return;
      if (!cashAppliesToItem({ hasPromo: vline?.hasPromo ?? !!ci.hasPromo, excluded: ci.cashExcluded })) return;
      const lineNet = vline ? vline.netTotal : cartLineTotal(ci);
      cashDiscount += lineNet - Math.round(lineNet * (1 - cashPct / 100) * 100) / 100;
    });
    return { cashDiscount: Math.round(cashDiscount * 100) / 100, cashPct };
  }, [mesaCartItems, mesaVol, payment, cashPct]);

  // Índice de búsqueda precalculado una vez por carga (no por tecla): con
  // catálogos grandes, `p.name.toLowerCase()` por producto por pulsación
  // costaba ~7000 armados de string por tecla.
  const searchIndex = useMemo(
    () => new Map(products.map((p) => [p.id, `${p.name} ${p.sku || ""}`.toLowerCase()])),
    [products]
  );
  const hayOf = (p: Product) => searchIndex.get(p.id) ?? p.name.toLowerCase();

  // Chips de categoría agrupados por clave normalizada (trim+lowercase):
  // "Pizzas", "pizzas" o " Pizzas" forman un solo chip (igual que el micrositio).
  const normCat = (s: string | null | undefined) => (s || "").trim().toLowerCase();

  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return products.filter(
      (p) =>
        (!q || hayOf(p).includes(q)) &&
        (!activeCat || normCat(p.category) === activeCat)
    );
  }, [products, query, activeCat, searchIndex]);

  // Paginación del catálogo: se dibuja una página (desktop y sheet mobile),
  // la búsqueda/filtros operan sobre el catálogo completo. El reset a la
  // página 1 es estado derivado del render (sin effect extra).
  const [visibleCount, setVisibleCount] = useState(CATALOG_PAGE);
  const [lastCatFilter, setLastCatFilter] = useState({ query, activeCat });
  if (lastCatFilter.query !== query || lastCatFilter.activeCat !== activeCat) {
    setLastCatFilter({ query, activeCat });
    setVisibleCount(CATALOG_PAGE);
  }
  const visibleProducts = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount]
  );

  const categories = useMemo(() => {
    const map = new Map<string, string>();
    products.forEach((p) => {
      if (p.category && p.category.trim()) {
        const key = normCat(p.category);
        if (!map.has(key)) map.set(key, p.category.trim());
      }
    });
    return Array.from(map.entries())
      .sort((a, b) => a[1].localeCompare(b[1], "es"))
      .map(([key, label]) => ({ key, label }));
  }, [products]);

  async function addTable() {
    if (!newTable.trim()) return;
    const res = await fetch("/api/vendor/tables", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newTable.trim() }),
    });
    const data = await res.json();
    if (data.table) {
      setTables((prev) => [...prev, data.table]);
      setNewTable("");
      setMsg(`Mesa ${data.table.name} creada`);
    } else setMsg(data.error || "No se pudo crear la mesa");
    setTimeout(() => setMsg(""), 2500);
  }

  async function renameTable(t: Table) {
    const name = renameValue.trim();
    if (!name) return;
    const res = await fetch(`/api/vendor/tables/${t.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await res.json();
    if (data.table) setTables((prev) => prev.map((x) => (x.id === t.id ? data.table : x)));
    setRenaming(null);
  }

  async function deleteTable(t: Table) {
    if (!confirm(`¿Eliminar la mesa ${t.name}?`)) return;
    const res = await fetch(`/api/vendor/tables/${t.id}`, { method: "DELETE" });
    const data = await res.json();
    if (data.ok) {
      setTables((prev) => prev.filter((x) => x.id !== t.id));
      setMsg(`Mesa ${t.name} eliminada`);
    } else setMsg(data.error || "No se pudo eliminar");
    setTimeout(() => setMsg(""), 2500);
  }

  function saveLayoutFallback(id: string, patch: Record<string, number | string>) {
    try {
      const key = `portal659-floorplan-${vendorId}`;
      const raw = localStorage.getItem(key);
      const all = raw ? JSON.parse(raw) : {};
      all[id] = { ...all[id], ...patch };
      localStorage.setItem(key, JSON.stringify(all));
    } catch { /* localStorage no disponible */ }
  }

  function loadLayoutFallback(vid?: string | null): Record<string, { x?: number; y?: number; width?: number; height?: number; shape?: string; capacity?: number }> {
    try {
      const key = `portal659-floorplan-${vid || vendorId}`;
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  }

  // Si la migración del plano aún no está aplicada, el servidor devuelve las
  // mesas sin x/y/width/height/shape: se completa con el fallback local para
  // no perder la disposición editada.
  function applyLayoutFallback(list: Table[], vid?: string | null): Table[] {
    const fb = loadLayoutFallback(vid);
    if (Object.keys(fb).length === 0) return list;
    return list.map((t) => {
      const f = fb[t.id];
      if (!f) return t;
      return {
        ...t,
        x: (t as any).x ?? f.x ?? 0,
        y: (t as any).y ?? f.y ?? 0,
        width: (t as any).width ?? f.width ?? 60,
        height: (t as any).height ?? f.height ?? 60,
        shape: (t as any).shape ?? (f.shape as any) ?? "square",
        capacity: f.capacity ?? t.capacity,
      };
    });
  }

  async function moveTable(id: string, x: number, y: number) {
    setTables((prev) => prev.map((t) => (t.id === id ? { ...t, x, y } : t)));
    const res = await fetch(`/api/vendor/tables/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ x, y }),
    }).catch(() => null);
    if (!res || !res.ok) saveLayoutFallback(id, { x, y });
  }

  async function resizeTable(id: string, width: number, height: number) {
    setTables((prev) => prev.map((t) => (t.id === id ? { ...t, width, height } : t)));
    const res = await fetch(`/api/vendor/tables/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ width, height }),
    }).catch(() => null);
    if (!res || !res.ok) saveLayoutFallback(id, { width, height });
  }

  async function changeTableShape(id: string, shape: "square" | "round" | "rectangle") {
    setTables((prev) => prev.map((t) => (t.id === id ? { ...t, shape } : t)));
    const res = await fetch(`/api/vendor/tables/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shape }),
    }).catch(() => null);
    if (!res || !res.ok) saveLayoutFallback(id, { shape });
  }

  // Decoración del salón (paredes, etiquetas, zonas): dibujan el local
  // debajo de las mesas. El fondo es una foto/croquis opcional.
  const [decor, setDecor] = useState<FloorDecor[]>([]);
  const [floorBg, setFloorBg] = useState<string | null>(null);
  const [bgUploading, setBgUploading] = useState(false);
  async function decorAdd(kind: FloorDecor["kind"], partial: Partial<FloorDecor>) {
    const tempId = `tmp-${Date.now()}`;
    const optimistic: FloorDecor = {
      id: tempId,
      kind,
      x: partial.x ?? 0,
      y: partial.y ?? 0,
      w: partial.w ?? 60,
      h: partial.h ?? 60,
      rotation: partial.rotation ?? 0,
      text: partial.text ?? null,
    };
    setDecor((prev) => [...prev, optimistic]);
    try {
      const res = await fetch("/api/vendor/floor-decor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, ...partial }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.decor?.id) {
        setDecor((prev) => prev.map((d) => (d.id === tempId ? data.decor : d)));
      } else {
        setDecor((prev) => prev.filter((d) => d.id !== tempId));
        setMsg(data.code === "migration_pending"
          ? "Falta aplicar la migración de decoración en el servidor"
          : data.error || "No se pudo agregar");
        setTimeout(() => setMsg(""), 2500);
      }
    } catch {
      setDecor((prev) => prev.filter((d) => d.id !== tempId));
    }
  }
  async function decorPatch(id: string, patch: Record<string, number | string | null>) {
    setDecor((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } as FloorDecor : d)));
    try {
      await fetch(`/api/vendor/floor-decor/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }).catch(() => null);
    } catch { /* best-effort: el estado local ya se movió */ }
  }
  const decorMove = (id: string, x: number, y: number) => decorPatch(id, { x, y });
  const decorResize = (id: string, w: number, h: number) => decorPatch(id, { w, h });
  const decorText = (id: string, text: string) => decorPatch(id, { text });
  async function decorDelete(id: string) {
    if (!id.startsWith("tmp-") && !confirm("¿Eliminar este elemento del plano?")) return;
    setDecor((prev) => prev.filter((d) => d.id !== id));
    try {
      await fetch(`/api/vendor/floor-decor/${id}`, { method: "DELETE" }).catch(() => null);
    } catch { /* best-effort */ }
  }
  async function uploadFloorBg(file: File) {
    if (bgUploading) return;
    setBgUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("folder", "floor");
      const up = await fetch("/api/vendor/upload", { method: "POST", body: fd });
      const upData = await up.json().catch(() => ({}));
      if (!upData.url) {
        setMsg(upData.error || "No se pudo subir la imagen");
        return;
      }
      const res = await fetch("/api/vendor/me", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ floor_bg_url: upData.url }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.vendor) {
        setFloorBg((data.vendor as any).floor_bg_url ?? null);
        setMsg("🖼 Fondo del plano guardado");
      } else setMsg(data.error || "No se pudo guardar el fondo");
    } catch {
      setMsg("No se pudo subir la imagen");
    } finally {
      setBgUploading(false);
      setTimeout(() => setMsg(""), 2500);
    }
  }
  async function clearFloorBg() {
    try {
      const res = await fetch("/api/vendor/me", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ floor_bg_url: null }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.vendor) {
        setFloorBg(null);
        setMsg("Fondo del plano quitado");
      } else setMsg(data.error || "No se pudo quitar el fondo");
    } catch {
      setMsg("No se pudo quitar el fondo");
    } finally {
      setTimeout(() => setMsg(""), 2500);
    }
  }

  async function changeTableCapacity(id: string, capacity: number) {
    const cap = Math.max(1, Math.min(30, Math.round(capacity) || 4));
    setTables((prev) => prev.map((t) => (t.id === id ? { ...t, capacity: cap } : t)));
    const res = await fetch(`/api/vendor/tables/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ capacity: cap }),
    }).catch(() => null);
    if (!res || !res.ok) saveLayoutFallback(id, { capacity: cap });
  }

  // Guardia anti tap-through (mobile): al abrir la mesa con un tap, el
  // click sintético al soltar el dedo puede caer sobre un producto del modal
  // recién abierto. Se ignoran agregados en los primeros 400ms tras abrir.
  const selectedAtRef = useRef(0);
  // `addProduct` ESTABLE (useCallback + refs Frescos): ProductPickCard está
  // memoizada y con un arrow por render la cambiaba de referencia, así que
  // las ~7000 tarjetas se volvían a dibujar por cada tecla del buscador o
  // cada cambio de medio de pago.
  const addLineRef = useRef(addLine);
  addLineRef.current = addLine;
  const modifiersMapRef = useRef(modifiersMap);
  modifiersMapRef.current = modifiersMap;
  const addProduct = useCallback((p: Product) => {
    if (Date.now() - selectedAtRef.current < 400) return;
    const mods = modifiersMapRef.current[p.id] || [];
    if (mods.length > 0) {
      setPickerProduct(p);
      return;
    }
    addLineRef.current(p, unitPriceOf(p), []);
  }, []);

  function addLine(p: Product, unitPrice: number, modifiers?: CartModifier[]) {
    const pk = packOf(p);
    setCart((prev) => {
      const key = `${p.id}|${(modifiers || []).map((m) => m.label).sort().join(",")}`;
      const found = prev.find((i) => `${i.product_id}|${(i.modifiers || []).map((m) => m.label).sort().join(",")}` === key);
      if (found) return prev.map((i) => (i === found ? { ...i, qty: i.qty + pk } : i));
      return [{ product_id: p.id, name: p.name, price: unitPrice, qty: pk, requires_prep: p.requires_prep !== false, modifiers, packSize: pk > 1 ? pk : undefined, iva_rate: parseIvaRate(p.iva_rate) ?? undefined }, ...prev];
    });
  }

  function handleModConfirm(selected: CartModifier[], finalPrice: number) {
    if (pickerProduct) addLine(pickerProduct, finalPrice, selected);
    setPickerProduct(null);
  }

  // +/- en la lista del pedido de la mesa; llegar a 0 elimina la línea.
  // Con pack, el paso es de a N (i.packSize).
  function changeQty(productId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((i) => (i.product_id === productId ? { ...i, qty: i.qty + delta * (i.packSize || 1) } : i))
        .filter((i) => i.qty > 0)
    );
  }

  const cartLine = (i: (typeof cart)[number]) => {
    // Pack-aware: i.price es unidad full-precision → la línea cierra en el
    // precio del paquete (round2 final; nunca suma de unidades redondeadas).
    const pk = i.packSize && i.packSize >= 2 ? i.packSize : 1;
    const lineTotal = Math.round(i.price * i.qty * 100) / 100;
    const modLabels = (i.modifiers || []).map((m) => m.label).filter(Boolean);
    return (
      <div key={`${i.product_id}|${modLabels.join(",")}`} className="flex items-center gap-2 text-xs">
        <span className="flex-1 min-w-0">
          <span className="line-clamp-2 break-words">
            {i.name}
            {pk > 1 && <span className="ml-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-1.5 py-0 text-[9px] font-semibold text-emerald-700 whitespace-nowrap">pack x{pk}</span>}
          </span>
          {modLabels.length > 0 && (
            <span className="block text-[10px] text-muted-foreground truncate">({modLabels.join(", ")})</span>
          )}
        </span>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => changeQty(i.product_id, -1)} className="h-6 w-6 rounded-md bg-muted hover:bg-accent">−</button>
          <span className="w-5 text-center tabular-nums">{i.qty}</span>
          <button type="button" onClick={() => changeQty(i.product_id, 1)} className="h-6 w-6 rounded-md bg-muted hover:bg-accent">+</button>
        </div>
        <span className="w-14 text-right tabular-nums">${lineTotal.toLocaleString("es-AR")}</span>
      </div>
    );
  };

  async function addConsumicion() {
    if (!selected || cart.length === 0) return;
    // El client_key viaja SIEMPRE (Fase 0): un timeout con reintento no
    // duplica gracias a la idempotencia del servidor.
    const payload = {
      tableId: selected.id,
      items: cart.map((i) => ({ ...i, modifiers: (i.modifiers || []).map((m) => m.label) })),
      total: cart.reduce((s, i) => s + i.price * i.qty, 0),
      paymentMethod: payment,
      cashBoxId: cashBoxId || selectedCashBoxId || undefined,
      manualDiscount: tableManualPayload,
      client_key: newClientKey(),
      occurred_at: new Date().toISOString(),
    };

    const goOfflineAdd = async () => {
      if (!vendorId || !selected) {
        setMsg("Sin conexión y sin contexto del comercio: no se puede guardar");
        return;
      }
      // Gate F4: operar offline exige plan verificado dentro del grace period.
      const gateAdd = await checkOfflineAllowed(vendorId);
      if (!gateAdd.allowed) {
        setMsg(offlineDeniedMsg(gateAdd));
        return;
      }
      const tableId = selected.id;
      const tableName = selected.name;
      const needsKitchen = cart.some((i) => i.requires_prep !== false);
      const prov = nextProvisionalNumber(vendorId);
      (payload as any).__provisional = prov;
      const localId = await enqueueOfflineAction({
        vendorId,
        scope: "mesas",
        type: "consumicion",
        payload,
        print: needsKitchen
          ? {
              doc: "comanda",
              payload: { items: payload.items, tableName },
            }
          : undefined,
      });
      // Comanda local inmediata (F1 impresión): si hay listener en este
      // equipo sale ya; si no, queda en cola para reimpresión manual.
      if (needsKitchen) {
        const r = await dispatchOfflinePrint(vendorId, {
          kind: "COMANDA",
          provisional: prov,
          tableName,
          items: toContingencyItems(payload.items as any[]),
          total: Number(payload.total) || 0,
          createdAt: Date.now(),
        }).catch(() => ({ printed: false as const }));
        if (r.printed) await markPrintsDone(vendorId, localId).catch(() => {});
      }
      setLocalAdds((prev) => [
        ...prev,
        {
          localId,
          clientKey: payload.client_key,
          tableId,
          items: cart.map((i) => ({ ...i })),
          total: payload.total,
          payment,
          createdAt: Date.now(),
          provisional: prov,
        },
      ]);
      setTables((prev) => prev.map((x) => (x.id === tableId ? { ...x, status: "ocupada" } : x)));
      setCart([]);
      clearTableDiscount();
      setMsg(`📡 Consumición P-${prov} guardada en ${tableName}, se envía al reconectar`);
      setTimeout(() => setMsg(""), 2500);
    };

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      await goOfflineAdd();
      return;
    }
    let res: Response;
    try {
      res = await fetch("/api/vendor/pos/consumicion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      if (isNetworkError(e)) {
        await goOfflineAdd();
        return;
      }
      setMsg("No se pudo cargar");
      setTimeout(() => setMsg(""), 2500);
      return;
    }
    const data = await res.json();
    if (data.ok) {
      if (data.table?.status === "ocupada") {
        setTables((prev) => prev.map((x) => (x.id === selected.id ? { ...x, status: "ocupada" } : x)));
      }
      setCart([]);
      clearTableDiscount();
      await load();
      setMsg(`Consumición cargada en ${selected.name}`);
    } else setMsg(data.error || "No se pudo cargar");
    setTimeout(() => setMsg(""), 2500);
  }

  async function closeTable() {
    if (!selected) return;
    if (payment === "transferencia" && needsAccountPicker(bankAccounts) && !transferAccountId) {
      setAccountPickerOpen("close");
      return;
    }
    const tableId = selected.id;
    const tableName = selected.name;
    const adds = localAdds.filter((a) => a.tableId === tableId);
    // Si hay carrito sin cargar, primero se encola como consumición (el sync
    // FIFO la aplica antes del cierre). Online el carrito no entra al cierre
    // (comportamiento actual, no se toca).
    const cartPayload =
      cart.length > 0
        ? {
            tableId,
            items: cart.map((i) => ({ ...i, modifiers: (i.modifiers || []).map((m) => m.label) })),
            total: cart.reduce((s, i) => s + i.price * i.qty, 0),
            paymentMethod: payment,
            manualDiscount: tableManualPayload,
            client_key: newClientKey(),
            occurred_at: new Date().toISOString(),
          }
        : null;
    const expected_keys = [
      ...adds.map((a) => a.clientKey),
      ...(cartPayload ? [cartPayload.client_key as string] : []),
    ];
    const payload = {
      paymentMethod: payment,
      manualDiscount: tableManualPayload,
      client_key: newClientKey(),
      occurred_at: new Date().toISOString(),
      expected_keys,
      payments: splitToSend,
      cashBoxId: cashBoxId || selectedCashBoxId || undefined,
      bankAccountId: payment === "transferencia" ? transferAccountId : undefined,
      // "¿Con cuánto paga?" (efectivo, opcional): validado por el servidor
      // contra el total real de la cuenta.
      cashAmount: cashToSend,
      // Meta solo-cliente (el servidor la ignora): permite rehidratar el
      // ledger tras un reload sin red.
      tableId,
      tableName,
    };

    const goOfflineClose = async () => {
      if (!vendorId) {
        setMsg("Sin conexión y sin contexto del comercio: no se puede guardar");
        return;
      }
      // Gate F4: operar offline exige plan verificado dentro del grace period.
      const gateClose = await checkOfflineAllowed(vendorId);
      if (!gateClose.allowed) {
        setMsg(offlineDeniedMsg(gateClose));
        return;
      }
      const prov = nextProvisionalNumber(vendorId);
      (payload as any).__provisional = prov;
      (payload as any).__closeTotal = Math.max(
        0,
        Math.round(mesaPayTotal * 100) / 100
      );
      if (cartPayload) {
        const cartProv = nextProvisionalNumber(vendorId);
        (cartPayload as any).__provisional = cartProv;
        const cartLocalId = await enqueueOfflineAction({
          vendorId,
          scope: "mesas",
          type: "consumicion",
          payload: cartPayload,
        });
        setLocalAdds((prev) => [
          ...prev,
          {
            localId: cartLocalId,
            clientKey: cartPayload.client_key as string,
            tableId,
            items: cart.map((i) => ({ ...i })),
            total: cartPayload.total as number,
            payment,
            createdAt: Date.now(),
            provisional: cartProv,
          },
        ]);
      }
      const localId = await enqueueOfflineAction({
        vendorId,
        scope: "mesas",
        type: "table_close",
        payload,
      });
      const closeTotal = (payload as any).__closeTotal as number;
      // Efecto local: la mesa queda libre y su cuenta como cerrada pendiente.
      // Al sincronizar, el servidor valida expected_keys (Fase 0) y cierra.
      setTables((prev) => prev.map((x) => (x.id === tableId ? { ...x, status: "libre" } : x)));
      setLocalAdds((prev) => prev.filter((a) => a.tableId !== tableId));
      setLocalCloses((prev) => [
        ...prev,
        {
          localId,
          clientKey: payload.client_key as string,
          tableId,
          tableName,
          total: closeTotal,
          estimated: true,
          createdAt: Date.now(),
          provisional: prov,
        },
      ]);
      setSelected(null);
      setCart([]);
      setWithFiscal(false);
      setFiscalReceptorTipo("cf");
      setFiscalReceptorNro("");
      setFiscalReceptorNombre("");
      setFiscalReceptorCond("6");
      setMsg(
        `📡 ${tableName} cobrada ($${closeTotal.toLocaleString("es-AR")}, estimado) — se sincroniza al reconectar` +
        (splitToSend
          ? ` · ${splitToSend.map((p) => `${p.method} $${Number(p.amount).toLocaleString("es-AR")}`).join(" + ")}`
          : cashToSend
            ? ` · abona $${cashToSend.toLocaleString("es-AR")} (vuelto $${Math.max(0, Math.round((cashToSend - closeTotal) * 100) / 100).toLocaleString("es-AR")})`
            : "") +
        (fiscalReady && withFiscal ? " · 🧾 sin factura (offline)" : "")
      );
      setTimeout(() => setMsg(""), 4000);
    };

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      await goOfflineClose();
      return;
    }
    // Con consumiciones pendientes offline, el cierre online directo las
    // dejaría afuera (el servidor solo ve lo suyo) y al sincronizar
    // reabrirían la mesa como cuenta fantasma. Se encola el cierre con
    // expected_keys: online se sincroniza al instante por el trigger.
    if (adds.length > 0) {
      await goOfflineClose();
      return;
    }
    // La factura viaja con el cierre: la emite el servidor (offline no factura).
    const useFiscal = fiscalReady && withFiscal && typeof navigator !== "undefined" && navigator.onLine;
    let res: Response;
    try {
      res = await fetch(`/api/vendor/tables/${tableId}/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentMethod: payment,
          manualDiscount: tableManualPayload,
          cashAmount: cashToSend,
          payments: splitToSend,
          cashBoxId: cashBoxId || selectedCashBoxId || undefined,
          bankAccountId: payment === "transferencia" ? transferAccountId : undefined,
          ...(useFiscal
            ? {
                fiscal:
                  fiscalReceptorTipo === "cf"
                    ? {}
                    : {
                        receptorDocTipo: fiscalReceptorTipo === "cuit" ? 80 : 96,
                        receptorDocNro: fiscalReceptorNro.replace(/\D/g, ""),
                        receptorNombre: fiscalReceptorNombre.trim() || undefined,
                        receptorCondIva:
                          fiscalReceptorTipo === "cuit" ? Number(fiscalReceptorCond) || 6 : 5,
                      },
              }
            : {}),
        }),
      });
    } catch (e) {
      if (isNetworkError(e)) {
        await goOfflineClose();
        return;
      }
      setMsg("No se pudo cerrar la mesa");
      setTimeout(() => setMsg(""), 3000);
      return;
    }
    const data = await res.json();
    if (data.ok) {
      setTables((prev) => prev.map((x) => (x.id === tableId ? { ...x, status: "libre" } : x)));
      setSelected(null);
      setCart([]);
      await load();
      const baseMsg =
        `Mesa cobrada: $${Number(data.total).toLocaleString("es-AR")}` +
        (Number(data.volumeDiscount) > 0
          ? ` (desc. pack −$${Number(data.volumeDiscount).toLocaleString("es-AR")})`
          : "") +
        (Number(data.manualDiscount) > 0
          ? ` (desc. manual −$${Number(data.manualDiscount).toLocaleString("es-AR")})`
          : "") +
        (Number(data.cashDiscount) > 0
          ? ` (desc. efectivo −$${Number(data.cashDiscount).toLocaleString("es-AR")})`
          : "") +
        // "¿Con cuánto paga?": el servidor devuelve el monto validado contra
        // el total real de la cuenta (null si no se cargó o no alcanzaba).
        (Number(data.cashAmount) > 0
          ? ` · abona $${Number(data.cashAmount).toLocaleString("es-AR")} (vuelto $${Number(data.change ?? 0).toLocaleString("es-AR")})`
          : "") +
        // Pago combinado: una línea por medio contra el total real.
        (Array.isArray((data as any)?.payments) && (data as any).payments.length > 0
          ? ` · ${((data as any).payments as { method: string; amount: number }[])
              .map((p) => `${p.method} $${Number(p.amount).toLocaleString("es-AR")}`)
              .join(" + ")} (vuelto $${Number(data.change ?? 0).toLocaleString("es-AR")})`
          : "");
      // El vuelto no se arrastra a la próxima mesa.
      setCashAmount("");
      setSplitPayments([]);
      // Reset fiscal por venta (no se arrastra a la próxima mesa).
      setWithFiscal(false);
      setFiscalReceptorTipo("cf");
      setFiscalReceptorNro("");
      setFiscalReceptorNombre("");
      setFiscalReceptorCond("6");

      // La Factura C la emitió el servidor junto con el cierre: acá solo
      // mostramos el CAE e imprimimos el ticket con el bloque fiscal.
      const fiscalOrderIds: string[] = Array.isArray(data.orderIds) ? data.orderIds.map(String) : [];
      if (useFiscal && fiscalOrderIds.length > 0 && data.principalOrderId) {
        const checkPrintRes = async (p: Promise<Response>, docName: string): Promise<string | null> => {
          try {
            const r = await p;
            const d = await r.json().catch(() => ({} as any));
            if (d && (d.ok || d.skipped)) return null;
            return `${docName} no salió: ${describePrintError(d?.error || "error de impresión")}`;
          } catch {
            return `${docName} no salió: ${describePrintError("Failed to fetch")}`;
          }
        };
        const fdata = (data as any)?.fiscal;
        if (fdata?.ok && fdata.invoice) {
          const inv = fdata.invoice;
          const fiscalMsg =
            `${baseMsg} · 🧾 Factura C ${String(inv.punto_venta).padStart(4, "0")}-${String(inv.cbte_nro).padStart(8, "0")} (CAE …${String(inv.cae).slice(-4)})`;
          const ticketErr = await checkPrintRes(
            fetch("/api/print", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                orderId: String(data.principalOrderId || inv.order_id || ""),
                type: "ticket",
                tableName,
                items: Array.isArray(data.fiscalItems) ? data.fiscalItems : [],
                total: Number(data.total),
                // "¿Con cuánto paga?" (efectivo): el ticket imprime el vuelto
                // de la CUENTA (el pedido portador tiene otro total).
                cashAmount: Number(data.cashAmount) > 0 ? Number(data.cashAmount) : undefined,
                // Pago combinado: una línea por medio con su monto (y el
                // tender de la parte en efectivo para el vuelto).
                payments: Array.isArray((data as any)?.payments) ? (data as any).payments : undefined,
              }),
            }),
            "El ticket fiscal"
          );
          setMsg(!ticketErr ? `${fiscalMsg} · 🖨️ Impreso ✓` : `${fiscalMsg} · ⚠️ ${ticketErr}`);
          setTimeout(() => setMsg(""), 10000);
        } else {
          const detail = fdata?.error
            ? ` ${fdata.error}${fdata.hint ? ` 💡 ${fdata.hint}` : ""}`
            : " ARCA tardó demasiado";
          setMsg(`${baseMsg} · ⚠️ Cobrado sin fiscal:${detail} (reintentá desde Facturación)`);
          setTimeout(() => setMsg(""), 10000);
        }
      } else {
        setMsg(baseMsg);
        setTimeout(() => setMsg(""), 3000);
      }
    } else setMsg(data.error || "No se pudo cerrar la mesa");
    if (!data.ok) setTimeout(() => setMsg(""), 3000);
  }

  async function doPartialPayment() {
    if (!selected) return;
    if (partialPayMethod === "transferencia" && needsAccountPicker(bankAccounts) && !partialTransferAccountId) {
      setAccountPickerOpen("partial");
      return;
    }
    let amount = Number(partialPayAmount);
    if (partialPayMode === "items") {
      amount = openOrders
        .flatMap((o: any) => (o.items || []).map((it: any, ii: number) => ({ it, ii, o })))
        .reduce((s, { it, ii, o }) => {
          const key = `${o.id}__${ii}`;
          const q = partialItemQty[key] ?? 0;
          return s + (Number(it.price) || 0) * q;
        }, 0);
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setMsg("Indicá un monto mayor a 0");
      setTimeout(() => setMsg(""), 3000);
      return;
    }
    setPartialPayBusy(true);
    try {
      // Cobro por ítem: si hay cantidades seleccionadas, se envían como items.
      let items: { orderId: string; lineIndex: number; qty: number }[] = [];
      if (partialPayMode === "items") {
        Object.entries(partialItemQty).forEach(([key, qty]) => {
          if (qty > 0) {
            const [orderId, idx] = key.split("__");
            items.push({ orderId, lineIndex: Number(idx), qty });
          }
        });
      }
      const res = await fetch(`/api/vendor/tables/${selected.id}/partial-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: partialPayMode,
          amount,
          paymentMethod: partialPayMethod,
          items,
          cashBoxId: cashBoxId || selectedCashBoxId || undefined,
          bankAccountId: partialPayMethod === "transferencia" ? partialTransferAccountId : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.error) {
        setMsg(`❌ ${data.error}`);
        setTimeout(() => setMsg(""), 4000);
        return;
      }
      setPartialPaid(Number(data.paid) || 0);
      setPartialPending(data.pending != null ? Number(data.pending) : null);
      setPartialPayAmount("");
      setPartialItemQty({});
      // Refresh inline: acumular los ítems pagados en paidQtyByKey para que se vean bloqueados
      // inmediatamente sin cerrar y volver a abrir el modal.
      if (partialPayMode === "items" && items.length > 0) {
        setPaidQtyByKey((prev) => {
          const acc = { ...prev };
          items.forEach((it) => {
            const key = `${it.orderId}__${it.lineIndex}`;
            acc[key] = (acc[key] || 0) + (Number(it.qty) || 0);
          });
          return acc;
        });
      }
      setMsg(`✅ Cobro parcial registrado ($${Number(data.payment?.amount || amount).toLocaleString("es-AR")})`);
      setTimeout(() => setMsg(""), 3000);
    } catch {
      setMsg("❌ Error de conexión");
      setTimeout(() => setMsg(""), 3000);
    } finally {
      setPartialPayBusy(false);
    }
  }

  const cartCount = cart.reduce((s, i) => s + i.qty, 0);
  // Descuento manual ya guardado en las cuentas abiertas (la cuenta lo trae
  // en su total; acá se resta del bruto reconstruido para no duplicar).
  const storedManualTotal = useMemo(
    () => openOrders.reduce((s, o) => s + (Number((o as any).manual_discount) || 0), 0),
    [openOrders]
  );
  const storedManualReason = useMemo(() => {
    const rs = [...new Set(openOrders.map((o) => String((o as any).manual_discount_reason || "")).filter(Boolean))];
    return rs.length === 1 ? rs[0] : "";
  }, [openOrders]);
  // Neto con volumen y manual guardado (el espejo matchea lo que el servidor
  // cobra al cerrar).
  const mesaNet = Math.max(0, Math.round((mesaGross - mesaVolumeDiscount - storedManualTotal) * 100) / 100);
  // Descuento manual nuevo en vivo (espejo; el servidor recalcula y manda):
  // $ o % sobre el neto, capado a la base.
  const uiDiscountVal = Number(discountValue) || 0;
  const uiManualAmount =
    uiDiscountVal > 0
      ? discountKind === "percent"
        ? Math.min(mesaNet, Math.round(mesaNet * Math.min(uiDiscountVal, 100)) / 100)
        : Math.min(mesaNet, Math.round(uiDiscountVal * 100) / 100)
      : 0;
  // Con efectivo se cobra el neto con descuento; con otros medios, el neto.
  const mesaPayTotal = Math.max(0, Math.round((mesaNet - uiManualAmount - (payment === "efectivo" ? mesaCash.cashDiscount : 0)) * 100) / 100);
  // "¿Con cuánto paga?" (efectivo): `ok` = el monto escrito alcanza el total
  // y por lo tanto se manda al cierre (si no, se ignora: nunca bloquea).
  const cashTender = tenderState(cashAmount, mesaPayTotal);
  const cashToSend = cashTender.ok && payment === "efectivo" ? cashTender.amount : undefined;
  // Saldo real a cubrir: total de la mesa menos lo ya cobrado en parciales.
  // El cierre del server arma el desglose contra este mismo saldo.
  const mesaPendiente = Math.max(0, Math.round((mesaPayTotal - partialPaid) * 100) / 100);
  // Pago combinado (split): se habilita el cierre solo cuando el desglose
  // cubre el saldo pendiente.
  const splitOk = payment === "mixto" && splitCoversTotal(splitPayments, mesaPendiente) && !splitNeedsAccount(splitPayments, bankAccounts);
  const splitToSend = splitOk ? splitPayload(splitPayments) : undefined;
  const paymentBlocked = payment === "mixto" && !splitOk;
  /** Payload de descuento manual para consumición/cierre (undefined = sin descuento). */
  const tableManualPayload = uiManualAmount > 0
    ? { kind: discountKind, value: Number(discountValue), reason: discountReason.trim() || undefined }
    : undefined;

  // Al cambiar de mesa se limpia el descuento tipeado (cada cuenta tiene el suyo).
  useEffect(() => {
    clearTableDiscount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // Editor de descuento manual (se renderiza en desktop y mobile).
  const discountEditor = (
    <div>
      <button
        type="button"
        onClick={() => setDiscountOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-[11px] font-medium text-orange-700 dark:text-orange-400"
      >
        🏷️ Descuento
        <span className="text-muted-foreground text-[10px]">{discountOpen ? "▲" : "▼"}</span>
      </button>
      {discountOpen && (
        <div className="mt-1.5 space-y-1.5">
          <div className="flex gap-1.5">
            <div className="flex rounded-lg border border-input overflow-hidden flex-shrink-0">
              {(["amount", "percent"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDiscountKind(k)}
                  className={`h-8 px-2.5 text-[11px] font-semibold ${discountKind === k ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
                >
                  {k === "amount" ? "$" : "%"}
                </button>
              ))}
            </div>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              value={discountValue}
              onChange={(e) => setDiscountValue(e.target.value)}
              placeholder={discountKind === "percent" ? "%" : "$"}
              className="flex-1 min-w-0 h-8 px-2 text-[11px] rounded-lg border border-input bg-background tabular-nums"
            />
            {(discountValue || discountReason) && (
              <button
                type="button"
                onClick={clearTableDiscount}
                title="Quitar descuento"
                className="h-8 px-2 rounded-lg bg-muted hover:bg-accent text-[11px] font-medium text-muted-foreground flex-shrink-0"
              >
                ✕
              </button>
            )}
          </div>
          <input
            type="text"
            value={discountReason}
            onChange={(e) => setDiscountReason(e.target.value)}
            placeholder="Motivo (ej: cliente frecuente)"
            maxLength={120}
            className="w-full h-8 px-2 text-[11px] rounded-lg border border-input bg-background"
          />
        </div>
      )}
    </div>
  );

  // Líneas de descuento manual (guardado + nuevo). Se renderizan en desktop y mobile.
  const discountLines = (
    <>
      {storedManualTotal > 0 && (
        <p className="text-[11px] font-medium text-orange-700 dark:text-orange-400 flex-shrink-0">
          🏷️ Desc. manual{storedManualReason ? ` · ${storedManualReason}` : ""}: −${storedManualTotal.toLocaleString("es-AR")}
        </p>
      )}
      {uiManualAmount > 0 && (
        <p className="text-[11px] font-medium text-orange-700 dark:text-orange-400 flex-shrink-0">
          🏷️ Desc. manual{discountReason.trim() ? ` · ${discountReason.trim()}` : ""}: −${uiManualAmount.toLocaleString("es-AR")}
        </p>
      )}
    </>
  );

  // Precuenta de la mesa (ticket térmico, sin cerrar): incluye lo ya cargado
  // más el carrito pendiente. No cierra ni cobra.
  async function printPrecuenta() {
    if (!selected || !hasAccount) return;
    // Offline (F1 impresión): precuenta de contingencia por listener local
    // (agente PC / app Android en este equipo). No se encola: es reimprimible.
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (!vendorId) {
        setMsg("Sin contexto del comercio para imprimir");
        return;
      }
      const tableName = selected.name;
      setPrintingTicket(true);
      try {
        const contItems = [
          ...toContingencyItems(openOrders.flatMap((o) => (o.items || []))),
          ...toContingencyItems(tableAdds.flatMap((a) => (a.items || []))),
          ...toContingencyItems(cart),
        ];
        const r = await dispatchOfflinePrint(vendorId, {
          kind: "PRECUENTA",
          tableName,
          items: contItems,
          total: Math.max(0, mesaNet - uiManualAmount),
          paymentLabel: PAYMENT_LABELS[payment] ?? payment,
          cashPct: mesaCash.cashDiscount > 0 ? mesaCash.cashPct : 0,
          cashTotal:
            mesaCash.cashDiscount > 0 ? mesaPayTotal : 0,
          volumeDiscount: mesaVolumeDiscount,
          manualDiscount: storedManualTotal + uiManualAmount,
          createdAt: Date.now(),
        });
        setMsg(
          r.printed
            ? "🖨️ Precuenta provisoria impresa local"
            : `No se pudo imprimir local (${r.error || "sin listener"}): la cuenta sigue en pantalla`
        );
      } catch {
        setMsg("No se pudo imprimir la precuenta sin conexión");
      } finally {
        setPrintingTicket(false);
        setTimeout(() => setMsg(""), 3000);
      }
      return;
    }
    const items = [
      ...openOrders.flatMap((o) => (o.items || [])),
      // Consumiciones offline: normalizar modificadores a labels (vienen
      // como objetos del carrito; el motor térmico espera strings).
      ...tableAdds.flatMap((a) =>
        (a.items || []).map((i: any) => ({
          name: i.name,
          price: i.price,
          qty: i.qty,
          modifiers: Array.isArray(i.modifiers)
            ? i.modifiers.map((m: any) => (typeof m === "string" ? m : String(m?.label || ""))).filter(Boolean)
            : [],
        }))
      ),
      ...cart.map((i) => ({
        name: i.name,
        price: i.price,
        qty: i.qty,
        modifiers: (i.modifiers || []).map((m) => m.label),
      })),
    ];
    setPrintingTicket(true);
    try {
    const res = await fetch("/api/print", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "precuenta",
        tableName: selected.name,
        items,
        total: Math.max(0, mesaNet - uiManualAmount),
        // Info de efectivo para el ticket: "Efectivo (-X%): $Y".
        cashPct: mesaCash.cashDiscount > 0 ? mesaCash.cashPct : 0,
        cashTotal: mesaCash.cashDiscount > 0 ? mesaPayTotal : 0,
        volumeDiscount: mesaVolumeDiscount,
        manualDiscount: storedManualTotal + uiManualAmount,
      }),
    });
      const data = await res.json().catch(() => ({}));
      if (data.ok) setMsg("🖨️ Precuenta enviada a la impresora");
      else setMsg(`⚠️ ${describePrintError(data.reason || data.error || "No se pudo imprimir la precuenta")}`);
    } catch {
      setMsg("Error de conexión al imprimir");
    } finally {
      setPrintingTicket(false);
      setTimeout(() => setMsg(""), 3000);
    }
  }

  if (loading) return <p className="text-sm text-muted-foreground">Cargando mesas...</p>;

  if (loadError) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
        <p className="text-sm text-muted-foreground">No se pudieron cargar las mesas. Revisá tu conexión.</p>
        <Button variant="outline" size="sm" onClick={() => { setLoading(true); load(); }}>
          Reintentar
        </Button>
      </div>
    );
  }

  // Catálogo compartido: buscador + pastillas + grilla de productos.
  // Desktop: mismo patrón que Mostrador (grilla en flujo de página, scrollea la página).
  const catalogBlock = (gridClass: string) => (
    <div className="min-w-0 space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar y agregar producto..."
          className="flex-1 h-10 px-3 text-sm rounded-xl border border-input bg-background"
        />
        {cartCount > 0 && (
          <Badge className="h-10 px-3 text-xs tabular-nums">🛒 {cartCount}</Badge>
        )}
      </div>
      {categories.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
          <button
            onClick={() => setActiveCat(null)}
            className={`flex-shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              activeCat === null ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
            }`}
          >
            Todos
          </button>
          {categories.map((c) => (
            <button
              key={c.key}
              onClick={() => setActiveCat(activeCat === c.key ? null : c.key)}
              className={`flex-shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                activeCat === c.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
      <div className={`grid grid-cols-2 sm:grid-cols-3 gap-2 ${gridClass}`}>
        {visibleProducts.map((p) => (
          <ProductPickCard
            key={p.id}
            product={p}
            hasModifiers={(modifiersMap[p.id] || []).length > 0}
            vertical={vendorVertical}
            onAdd={addProduct}
          />
        ))}
        {filtered.length === 0 && (
          <p className="text-[11px] text-muted-foreground col-span-full text-center py-4">Sin productos</p>
        )}
      </div>
      {filtered.length > 0 && (
        <div className="flex flex-col items-center gap-1.5 pt-2">
          <p className="text-[11px] text-muted-foreground tabular-nums">
            Mostrando {Math.min(visibleCount, filtered.length)} de {filtered.length}
          </p>
          {visibleCount < filtered.length && (
            <button
              type="button"
              onClick={() => setVisibleCount((n) => n + CATALOG_PAGE)}
              className="rounded-lg border border-border bg-card px-3 py-1.5 text-[11px] font-medium text-primary hover:bg-muted/50"
            >
              Ver {Math.min(CATALOG_PAGE, filtered.length - visibleCount)} más
            </button>
          )}
        </div>
      )}
    </div>
  );

  const consumicionesBlock = (compact: boolean) => (
    <div className={`space-y-2 ${compact ? "" : ""}`}>
      {openOrders.map((o) => (
        <div key={o.id} className="rounded-xl bg-muted/50 p-3">
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-muted-foreground">
              {new Date(o.created_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })} · {o.pickup_number != null ? `Nro. ${o.pickup_number}` : `#${o.id.slice(0, 6)}`}
            </span>
            <div className="flex items-center gap-2">
              <span className="font-semibold tabular-nums">${Number(o.total).toLocaleString("es-AR")}</span>
                            <button
                type="button"
                onClick={async () => {
                  if (!window.confirm("¿Cancelar esta consumición? Se repone el stock.")) return;
                  setCancellingId(o.id);
                  try {
                    const res = await fetch(`/api/vendor/orders/${o.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ status: "cancelled" }),
                    });
                    const data = await res.json();
                    if (data?.error) {
                      setMsg(String(data.error));
                    } else {
                      await load();
                    }
                  } catch {
                    setMsg("No se pudo cancelar la consumición");
                  } finally {
                    setCancellingId(null);
                  }
                }}
                disabled={cancellingId === o.id}
                className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-red-100 text-red-700 hover:bg-red-200 disabled:opacity-50 dark:bg-red-950 dark:text-red-400"
                title="Cancelar consumición"
              >
                {cancellingId === o.id ? "…" : "✕ Cancelar"}
              </button>
            </div>
          </div>
          <div className="text-xs space-y-0.5">
            {(o.items || []).map((i, idx) => (
              <p key={idx} className="text-muted-foreground">
                {i.qty}x {i.name}
                {i.modifiers && i.modifiers.length > 0 && <span className="text-red-500"> ({i.modifiers.join(", ")})</span>}
              </p>
            ))}
          </div>
        </div>
      ))}
      {openOrders.length === 0 && selected?.status === "ocupada" && tableAdds.length === 0 && (
        <p className="text-xs text-muted-foreground">Mesa ocupada sin consumiciones registradas.</p>
      )}
      {/* Consumiciones offline pendientes de sync (F2). */}
      {tableAdds.map((a) => (
        <div key={a.localId} className="rounded-xl border border-amber-300 bg-amber-50/60 p-3 dark:bg-amber-950/20">
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-muted-foreground">
              {new Date(a.createdAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })} · P-{a.provisional} · 📡 pendiente
            </span>
            <span className="font-semibold tabular-nums">${Number(a.total).toLocaleString("es-AR")}</span>
          </div>
          <div className="text-xs space-y-0.5">
            {(a.items || []).map((i, idx) => (
              <p key={idx} className="text-muted-foreground">
                {i.qty}x {i.name}
                {(i.modifiers || []).length > 0 && (
                  <span className="text-red-500"> ({(i.modifiers || []).map((m) => m.label).join(", ")})</span>
                )}
              </p>
            ))}
          </div>
        </div>
      ))}
      {/* Cierres offline pendientes de sync (F2). */}
      {tableCloses.map((c) => (
        <div key={c.localId} className="flex items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50/60 px-3 py-2 text-xs dark:bg-amber-950/20">
          <span className="text-muted-foreground">📡 Cierre P-{c.provisional} de {c.tableName} · pendiente de sync</span>
          <span className="font-semibold tabular-nums shrink-0">${Number(c.total).toLocaleString("es-AR")} (est.)</span>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-4">
      {mesaRestored && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
          <p className="text-xs font-medium text-primary">Recuperamos la mesa en curso</p>
          <button
            type="button"
            onClick={() => {
              clearDraft(vendorId, "mesa");
              setCart([]);
              setSelected(null);
              setMesaRestored(false);
            }}
            className="text-xs font-medium text-muted-foreground hover:text-foreground underline flex-shrink-0"
          >
            Descartar
          </button>
        </div>
      )}
      {msg && <p className="text-sm text-green-600 bg-green-50 rounded-lg px-3 py-2">{msg}</p>}

      {!selected ? (
        <>
          {/* ============ Pantalla plano / grilla ============ */}
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newTable}
              onChange={(e) => setNewTable(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addTable()}
              placeholder="Nombre de mesa nueva (ej: Mesa 1)..."
              className="flex-1 h-10 px-3 text-sm rounded-xl border border-input bg-background"
            />
            <Button onClick={addTable}>Agregar</Button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex rounded-full bg-muted p-0.5 text-xs font-medium">
              {(["plano", "grilla"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => changePlanView(v)}
                  className={`rounded-full px-3 py-1.5 transition-colors ${
                    planView === v ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                  }`}
                >
                  {v === "plano" ? "🗺️ Plano" : "🔲 Grilla"}
                </button>
              ))}
            </div>
            {planView === "grilla" && (
              <Button size="sm" variant="outline" onClick={() => openResModal(null, false)}>
                📅 Reservar
              </Button>
            )}
          </div>

          {planView === "plano" ? (
          <FloorPlan
            tables={tables as FloorTable[]}
            selectedId={null}
            onSelect={(t) => { selectedAtRef.current = Date.now(); setSelected(t as Table); setMobileView("catalog"); }}
        onMove={moveTable}
        onResize={resizeTable}
        onShapeChange={changeTableShape}
        onCapacityChange={changeTableCapacity}
        blockedIds={resOverlays.blocked}
        upcomingIds={resOverlays.upcoming}
        decor={decor}
        bgUrl={floorBg}
        onDecorAdd={decorAdd}
        onDecorMove={decorMove}
        onDecorResize={decorResize}
        onDecorText={decorText}
        onDecorDelete={decorDelete}
        onReserve={() => openResModal(null, false)}
        onDeleteTable={(id) => {
          const t = tables.find((x) => x.id === id);
          if (t) deleteTable(t);
        }}
      />
          ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
            {tables.map((t) => {
              const blocked = resOverlays.blocked.includes(t.id);
              const upcoming = !blocked && resOverlays.upcoming.includes(t.id);
              const occupied = t.status === "ocupada";
              return (
                <div
                  key={t.id}
                  onClick={() => selectTable(t)}
                  className={`rounded-2xl border-2 p-3 cursor-pointer transition-all active:scale-[0.98] ${
                    occupied || blocked ? "border-primary bg-primary/5" : "border-border bg-card"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <p className="font-display font-semibold text-sm truncate">{t.name}</p>
                    <Badge className={`text-[9px] shrink-0 ${occupied || blocked ? "bg-status-new/15 text-status-new" : "bg-muted text-muted-foreground"}`}>
                      {blocked ? "Reservada" : occupied ? "Ocupada" : "Libre"}{upcoming ? " 🕒" : ""}
                    </Badge>
                  </div>
                  {occupied ? (
                    <p className="text-xs font-semibold tabular-nums">${tableSubtotal(t.id).toLocaleString("es-AR")}</p>
                  ) : blocked ? (
                    <p className="text-[11px] text-muted-foreground">Reservada en este turno</p>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">hasta {t.capacity} personas{upcoming ? " · 🕒" : ""}</p>
                  )}
                </div>
              );
            })}
            {tables.length === 0 && (
              <p className="text-xs text-muted-foreground col-span-full text-center py-6">
                Todavía no creaste mesas. Agregá la primera arriba.
              </p>
            )}
          </div>
          )}

          <div className="rounded-2xl border border-border bg-card p-3 space-y-2">
            <h3 className="font-display font-semibold text-sm">
              📅 Reservas {reservations.length > 0 && <span className="text-muted-foreground">({reservations.length})</span>}
            </h3>
            {reservations.length === 0 ? (
              <p className="text-xs text-muted-foreground">Sin reservas pendientes.</p>
            ) : (
              <div className="space-y-1.5">
                {[...reservations]
                  .sort((a, b) => new Date(a.reserved_at).getTime() - new Date(b.reserved_at).getTime())
                  .map((r) => {
                    const st = reservationTimeState(r, resConfig);
                    const t = r.table_id ? tables.find((x) => x.id === r.table_id) : undefined;
                    return (
                      <div
                        key={r.id}
                        onClick={() => {
                          if (!t) return;
                          selectedAtRef.current = Date.now();
                          setSelected(t);
                          setMobileView("catalog");
                        }}
                        className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-border bg-background px-3 py-2 ${t ? "cursor-pointer" : ""}`}
                      >
                        <span className={`text-[10px] font-semibold rounded-full px-2 py-0.5 ${
                          st === "blocked"
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                            : st === "upcoming"
                              ? "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200"
                              : "bg-muted text-muted-foreground"
                        }`}>
                          {st === "blocked" ? "En turno" : st === "upcoming" ? "Próxima" : "Vencida"}
                        </span>
                        <div className="text-xs min-w-0 flex-1">
                          <p className="font-semibold truncate">
                            {new Date(r.reserved_at).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                            {" · "}{r.table_name || t?.name || "mesa eliminada"}
                          </p>
                          <p className="text-muted-foreground truncate">
                            {r.customer_name} · {r.party_size} pers. · 📞 {r.customer_phone}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {t && (
                            <Button size="sm" variant="outline" disabled={resActing} onClick={() => reservationAction(r.id, "seat", r.table_id)}>
                              🪑
                            </Button>
                          )}
                          <Button size="sm" variant="outline" disabled={resActing} onClick={() => reservationAction(r.id, "absent", r.table_id)}>
                            No vino
                          </Button>
                          <Button size="sm" variant="ghost" disabled={resActing} onClick={() => reservationAction(r.id, "cancel", r.table_id)}>
                            ✕
                          </Button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          <CollapsibleSection icon="🖼️" title="Fondo del plano" defaultOpen={false}>
            <div className="flex flex-wrap items-center gap-2">
              {floorBg ? (
                <>
                  <ProductImage src={floorBg} name="fondo" alt="Fondo del salón" className="h-16 w-24 rounded-lg border border-border" />
                  <Button size="sm" variant="outline" onClick={clearFloorBg}>Quitar fondo</Button>
                </>
              ) : (
                <label className="text-xs">
                  <span className="inline-block rounded-lg border border-input bg-background px-3 py-2 cursor-pointer hover:bg-accent">
                    {bgUploading ? "Subiendo…" : "📤 Subir foto/croquis del salón"}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={bgUploading}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) uploadFloorBg(f);
                      e.target.value = "";
                    }}
                  />
                </label>
              )}
              <p className="w-full text-[11px] text-muted-foreground">
                Opcional, estilo Lightspeed: la foto queda de fondo y las mesas se ubican encima.
              </p>
            </div>
          </CollapsibleSection>

          <CollapsibleSection icon="⚙️" title="Ventana de bloqueo de reservas" defaultOpen={false}>
            <div className="flex flex-wrap items-end gap-2.5">
              <div>
                <label className="text-xs font-medium">Bloquear desde (min antes)</label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={180}
                  value={resLeadInput}
                  onChange={(e) => setResLeadInput(e.target.value)}
                  className="mt-1 w-24 h-9 px-3 text-sm rounded-xl border border-input bg-background"
                />
              </div>
              <div>
                <label className="text-xs font-medium">Tolerancia llegada (min)</label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={180}
                  value={resTolInput}
                  onChange={(e) => setResTolInput(e.target.value)}
                  className="mt-1 w-24 h-9 px-3 text-sm rounded-xl border border-input bg-background"
                />
              </div>
              <Button size="sm" disabled={resCfgSaving} onClick={saveResConfig}>
                {resCfgSaving ? "Guardando…" : "Guardar"}
              </Button>
              <p className="w-full text-[11px] text-muted-foreground">
                La mesa se bloquea desde esos minutos antes del turno hasta que pasa la tolerancia. Fuera de ese turno opera normal.
              </p>
            </div>
          </CollapsibleSection>
        </>
      ) : (
        <>
          {/* ============ Pantalla detalle de la mesa ============ */}
          {/* Desktop (sm+): catálogo en flujo + cuenta sticky (igual que Mostrador) */}
          <div className="hidden sm:block">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 min-w-0">
                <Button variant="outline" size="sm" onClick={() => setSelected(null)}>← Plano</Button>
                <h3 className="font-display font-semibold truncate">{selected.name}</h3>
              </div>
              <div className="flex items-center gap-2">
                {renaming === selected.id ? (
                  <input
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && renameTable(selected)}
                    onBlur={() => setRenaming(null)}
                    className="h-8 px-2 text-xs rounded-lg border border-input bg-background w-32"
                  />
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => { setRenaming(selected.id); setRenameValue(selected.name); }}
                  >
                    Renombrar
                  </Button>
                )}
                {selected.status === "libre" && (
                  <Button variant="outline" size="sm" onClick={() => openResModal(selected.id)}>📅 Reservar</Button>
                )}
              </div>
            </div>

            {resBanner && selectedReservation && (
              <div className={`rounded-xl border ${resBanner.cls} px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2`}>
                <div className="text-xs min-w-0">
                  <p className="font-semibold">{resBanner.title}</p>
                  <p className="text-muted-foreground">
                    {new Date(selectedReservation.reserved_at).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                    {" · "}{selectedReservation.party_size} pers.
                    {" · 📞 "}{selectedReservation.customer_phone}
                    {selectedReservation.notes ? ` · ${selectedReservation.notes}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 ml-auto">
                  <Button size="sm" disabled={resActing} onClick={() => reservationAction(selectedReservation.id, "seat", selectedReservation.table_id)}>
                    🪑 Sentar
                  </Button>
                  <Button size="sm" variant="outline" disabled={resActing} onClick={() => reservationAction(selectedReservation.id, "absent", selectedReservation.table_id)}>
                    No vino
                  </Button>
                  <Button size="sm" variant="outline" disabled={resActing} onClick={() => reservationAction(selectedReservation.id, "cancel", selectedReservation.table_id)}>
                    Cancelar
                  </Button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
              <div className="min-w-0">
                {closedOrders.length > 0 && (
                  <div className="mb-3">
                    <CollapsibleSection icon="🧾" title={`Cuentas cerradas (${closedOrders.length})`} defaultOpen={false}>
                      <div className="space-y-1.5 opacity-70">
                        {closedOrders.map((o) => (
                          <div key={o.id} className="flex items-center justify-between text-xs">
                            <span className="text-muted-foreground">
                              {o.paid_at ? new Date(o.paid_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" }) : new Date(o.created_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })} · {o.pickup_number != null ? `Nro. ${o.pickup_number}` : `#${o.id.slice(0, 6)}`}
                            </span>
                            <span className="font-semibold tabular-nums">${Number(o.total).toLocaleString("es-AR")}</span>
                          </div>
                        ))}
                      </div>
                    </CollapsibleSection>
                  </div>
                )}
                {catalogBlock("xl:grid-cols-4")}
              </div>
              {/* Cuenta sticky con scroll interno */}
              <div className="flex rounded-2xl border border-border bg-card p-4 flex-col gap-2 lg:sticky lg:top-24 lg:h-[calc(100vh-12rem)] lg:max-h-none">
                <h3 className="font-display font-semibold text-sm mb-2 flex-shrink-0">Cuenta · {selected.name}</h3>
                <div className="flex-1 space-y-3 min-h-0">
                  {consumicionesBlock(false)}
                  {cart.length > 0 && (
                    <div className="space-y-1">
                      {cart.map(cartLine)}
                    </div>
                  )}


                </div>
                {/* Total mesa - prominente */}
                <div className="flex items-center justify-between text-sm flex-shrink-0 mb-2">
                  <span>Total mesa</span>
                  <b className="tabular-nums">${mesaPayTotal.toLocaleString("es-AR")}</b>
                </div>
                {/* Forma de pago - chips */}
                <div className="flex gap-1 pt-2 flex-shrink-0 overflow-x-auto">
                  {PAYMENT_OPTIONS.map((o) => (
                    <button
                      key={o.key}
                      onClick={() => setPayment(o.key)}
                      className={`flex-1 rounded-full px-1 py-1 text-[10px] font-medium ${payment === o.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                {/* "¿Con cuánto paga?" (efectivo): el vuelto antes de cerrar. */}
                {payment === "efectivo" && (
                  <CashTender
                    total={mesaPayTotal}
                    value={cashAmount}
                    onChange={setCashAmount}
                    compact
                    className="flex-shrink-0"
                  />
                )}
                {/* Pago combinado: desglose por medio contra el saldo. */}
                {payment === "mixto" && (
                  <PaymentSplit
                    total={mesaPendiente}
                    rows={splitPayments}
                    onChange={setSplitPayments}
                    subject="la mesa"
                    compact
                    accounts={bankAccounts}
                    className="flex-shrink-0"
                  />
                )}
                {mesaCash.cashDiscount > 0 && (
                  <p className="text-[11px] leading-snug text-green-600 dark:text-green-400 flex-shrink-0">
                    {payment === "efectivo"
                      ? `💵 Desc. efectivo (${mesaCash.cashPct}%) aplicado: −$${mesaCash.cashDiscount.toLocaleString("es-AR")}`
                      : `💵 Pagando en efectivo: $${(mesaNet - mesaCash.cashDiscount).toLocaleString("es-AR")} (−${mesaCash.cashPct}%)`}
                  </p>
                )}
                {payment === "mixto" && partialPaid > 0 && (
                  <p className="text-[10px] text-muted-foreground flex-shrink-0">
                    Saldo = total ${mesaPayTotal.toLocaleString("es-AR")} − ya pagado ${partialPaid.toLocaleString("es-AR")}
                  </p>
                )}
                {/* Descuentos y volumen */}
                {mesaVolumeDiscount > 0 && (
                  <p className="text-[11px] font-medium text-violet-700 dark:text-violet-400 flex-shrink-0">
                    🎁 Desc. pack{mesaVolumeLabel ? ` · ${mesaVolumeLabel}` : ""}: −${mesaVolumeDiscount.toLocaleString("es-AR")}
                  </p>
                )}
                {discountLines}
                <div className="flex-shrink-0">{discountEditor}</div>
                <div className="flex-shrink-0">
                   <button type="button" onClick={() => setManualChargeOpen((v) => !v)} className="text-xs font-medium text-muted-foreground hover:text-foreground">
                     + Monto manual (consumicion) {manualChargeOpen ? "▲" : "▼"}
                   </button>
                   {manualChargeOpen && manualChargeRow}
                 </div>
                {/* Fiscal: fila con comprobante arriba de Agregar consumición */}
                {!fiscalReady && (
                  <p className="text-[11px] text-muted-foreground/70 flex-shrink-0">
                    
                  </p>
                )}
                {fiscalReady && (
                  <div className="space-y-1.5 flex-shrink-0 pt-2">
                    <FiscalSaleFields
                      withFiscal={withFiscal}
                      onWithFiscal={setWithFiscal}
                      receptor={{ tipo: fiscalReceptorTipo, nro: fiscalReceptorNro, nombre: fiscalReceptorNombre, cond: fiscalReceptorCond }}
                      onReceptor={(r) => {
                        setFiscalReceptorTipo(r.tipo);
                        setFiscalReceptorNro(r.nro);
                        setFiscalReceptorNombre(r.nombre);
                        setFiscalReceptorCond(r.cond);
                      }}
                      payableTotal={mesaPayTotal}
                    />
                  </div>
                )}
                <Button size="sm" className="flex-shrink-0" disabled={cart.length === 0 || resBlocked} onClick={addConsumicion}>Agregar consumición</Button>
                {resBlocked && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 flex-shrink-0">
                    🔒 Mesa reservada en este turno: sentá o cancelá la reserva para operar.
                  </p>
                )}
                {shiftBlocked && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 flex-shrink-0">
                    🔒 Abrí la caja{cashBoxes.length > 1 && activeCashBoxName ? ` ${activeCashBoxName}` : ""} para cobrar.{" "}
                    <button type="button" className="underline font-semibold" onClick={() => window.dispatchEvent(new Event("portal:go-caja"))}>
                      Ir a la caja →
                    </button>
                  </p>
                )}
                <div className="grid grid-cols-2 gap-1.5 flex-shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={printingTicket || !hasAccount}
                    onClick={printPrecuenta}
                  >
                    {printingTicket ? "Imprimiendo..." : "🖨️ Precuenta"}
                  </Button>
                  <Button size="sm" variant="secondary" disabled={!hasAccount || shiftBlocked || resBlocked || paymentBlocked} onClick={() => setPartialPayOpen(true)}>
                    💵 Cobrar parcial
                  </Button>
                 </div>
                 <Button size="sm" variant="default" className="w-full flex-shrink-0" disabled={!hasAccount || shiftBlocked || resBlocked || paymentBlocked} onClick={closeTable}>
                    Cobrar y cerrar
                  </Button>
                </div>
            </div>
          </div>

          {/* Mobile: modal pantalla completa, 2 vistas */}
          <div className="sm:hidden fixed inset-0 z-[60] bg-background flex flex-col">
            <header className="flex items-center gap-2 border-b border-border px-3 py-3">
              <button
                onClick={() => (mobileView === "detail" ? setMobileView("catalog") : setSelected(null))}
                className="shrink-0 h-8 w-8 rounded-full hover:bg-muted flex items-center justify-center text-muted-foreground"
                aria-label="Volver"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <div className="flex-1 min-w-0">
                <h3 className="font-display font-semibold leading-tight truncate">
                  {mobileView === "catalog" ? selected.name : `Cuenta · ${selected.name}`}
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  {selected.status === "ocupada" ? "Ocupada" : selected.status === "reservada" ? "Reservada" : "Libre"} · ${mesaNet.toLocaleString("es-AR")}
                </p>
              </div>
              {selected.status === "libre" && (
                <Button variant="outline" size="sm" className="h-8 text-xs shrink-0" onClick={() => openResModal(selected.id)}>📅 Reservar</Button>
              )}
            </header>

            {mobileView === "catalog" ? (
              <>
                {/* Vista A — catálogo: buscador + pastelas STICKY, grilla con espacio */}
                <div className="sticky top-0 z-10 bg-background border-b border-border/50 px-3 pt-2 pb-2 space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Buscar y agregar producto..."
                      className="flex-1 h-10 px-3 text-sm rounded-xl border border-input bg-background"
                    />
                    {cartCount > 0 && (
                      <Badge className="h-10 px-3 text-xs tabular-nums">🛒 {cartCount}</Badge>
                    )}
                  </div>
                  {categories.length > 1 && (
                    <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
                      <button
                        onClick={() => setActiveCat(null)}
                        className={`flex-shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                          activeCat === null ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                        }`}
                      >
                        Todos
                      </button>
                      {categories.map((c) => (
                        <button
                          key={c.key}
                          onClick={() => setActiveCat(activeCat === c.key ? null : c.key)}
                          className={`flex-shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                            activeCat === c.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto px-3 pt-2pb-4">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {visibleProducts.map((p) => (
                      <ProductPickCard
                        key={p.id}
                        product={p}
                        hasModifiers={(modifiersMap[p.id] || []).length > 0}
                        vertical={vendorVertical}
                        onAdd={addProduct}
                      />
                    ))}
                    {filtered.length === 0 && (
                      <p className="text-[11px] text-muted-foreground col-span-full text-center py-6">Sin productos</p>
                    )}
                  </div>
                  {filtered.length > 0 && (
                    <div className="flex flex-col items-center gap-1.5 pt-2 pb-1">
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        Mostrando {Math.min(visibleCount, filtered.length)} de {filtered.length}
                      </p>
                      {visibleCount < filtered.length && (
                        <button
                          type="button"
                          onClick={() => setVisibleCount((n) => n + CATALOG_PAGE)}
                          className="rounded-lg border border-border bg-card px-3 py-1.5 text-[11px] font-medium text-primary hover:bg-muted/50"
                        >
                          Ver {Math.min(CATALOG_PAGE, filtered.length - visibleCount)} más
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Barra a la vista "cuenta": resume lo que lleva la mesa */}
                <footer className="border-t border-border px-3 pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] bg-card">
                  <button
                    onClick={() => setMobileView("detail")}
                    className="w-full flex items-center justify-between rounded-xl bg-primary text-primary-foreground px-4 py-3 shadow-lg active:scale-[0.98] transition-transform"
                  >
                    <span className="text-sm font-semibold">
                      🧾 Detalle de la mesa
                      {cartCount > 0 && (
                        <span className="ml-1 text-[11px] opacity-90">
                          · {cartCount} sin cargar
                        </span>
                      )}
                    </span>
                    <span className="text-base font-bold tabular-nums">
                      ${mesaNet.toLocaleString("es-AR")}
                    </span>
                  </button>
                </footer>
              </>
            ) : (
              <>
                {/* Vista B — cuenta: consumiciones abiertas + pedido nuevo + cobro */}
                <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
                  {resBanner && selectedReservation && (
                    <div className={`rounded-xl border ${resBanner.cls} px-3 py-2.5 space-y-2`}>
                      <p className="text-xs font-semibold">{resBanner.title}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {new Date(selectedReservation.reserved_at).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                        {" · "}{selectedReservation.party_size} pers.{" · 📞 "}{selectedReservation.customer_phone}
                      </p>
                      <div className="grid grid-cols-3 gap-1.5">
                        <Button size="sm" disabled={resActing} onClick={() => reservationAction(selectedReservation.id, "seat", selectedReservation.table_id)}>
                          🪑 Sentar
                        </Button>
                        <Button size="sm" variant="outline" disabled={resActing} onClick={() => reservationAction(selectedReservation.id, "absent", selectedReservation.table_id)}>
                          No vino
                        </Button>
                        <Button size="sm" variant="outline" disabled={resActing} onClick={() => reservationAction(selectedReservation.id, "cancel", selectedReservation.table_id)}>
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  )}
                  <div>
                    <p className="text-[10px] uppercase tracking-wide font-semibold text-muted-foreground mb-1.5">
                      Consumiciones de la mesa ({openOrders.length})
                    </p>
                    {openOrders.length > 0 ? consumicionesBlock(false) : (
                      <p className="text-xs text-muted-foreground">Todavía no se cargaron consumiciones.</p>
                    )}
                  </div>

                  {cart.length > 0 && (
                    <div>
                      <p className="text-[10px] uppercase tracking-wide font-semibold text-muted-foreground mb-1.5">
                        Por cargar ({cartCount})
                      </p>
                      <div className="space-y-1.5">{cart.map(cartLine)}</div>
                    </div>
                  )}
                </div>

                <footer className="border-t border-border px-3 pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] space-y-2 bg-card">
                  {/* Total a cobrar - prominente */}
                  <div className="flex items-center justify-between text-sm">
                    <span>Total a cobrar</span>
                    <b className="tabular-nums">${mesaPayTotal.toLocaleString("es-AR")}</b>
                  </div>
                  {/* Forma de pago - chips */}
                  <div className="flex flex-wrap gap-1">
                    {PAYMENT_OPTIONS.map((o) => (
                      <button
                        key={o.key}
                        onClick={() => setPayment(o.key)}
                        className={`flex-1 rounded-full px-1 py-1 text-[10px] font-medium ${payment === o.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  {payment === "transferencia" && needsAccountPicker(bankAccounts) && (
                    <div className="flex items-center gap-2 pt-1">
                      {transferAccountId ? (
                        <button type="button" onClick={() => setAccountPickerOpen("close")} className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted">
                          🏦 {bankAccountLabel((bankAccounts || []).find((a) => a.id === transferAccountId))} · cambiar
                        </button>
                      ) : (
                        <button type="button" onClick={() => setAccountPickerOpen("close")} className="rounded-full border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-[11px] font-bold text-destructive hover:bg-destructive/20">
                          ⚠️ Elegir cuenta
                        </button>
                      )}
                    </div>
                  )}
                  {/* "¿Con cuánto paga?" (efectivo): el vuelto antes de cerrar. */}
                  {payment === "efectivo" && (
                    <CashTender total={mesaPayTotal} value={cashAmount} onChange={setCashAmount} compact />
                  )}
                  {/* Pago combinado: desglose por medio contra el saldo. */}
                  {payment === "mixto" && (
                    <PaymentSplit
                      total={mesaPendiente}
                      rows={splitPayments}
                      onChange={setSplitPayments}
                      subject="la mesa"
                      compact
                      accounts={bankAccounts}
                    />
                  )}
                  {mesaCash.cashDiscount > 0 && (
                    <p className="text-[11px] leading-snug text-green-600 dark:text-green-400">
                      {payment === "efectivo"
                        ? `💵 Desc. efectivo (${mesaCash.cashPct}%) aplicado: −$${mesaCash.cashDiscount.toLocaleString("es-AR")}`
                        : `💵 Pagando en efectivo: $${(mesaNet - mesaCash.cashDiscount).toLocaleString("es-AR")} (−${mesaCash.cashPct}%)`}
                    </p>
                  )}
                  {payment === "mixto" && partialPaid > 0 && (
                    <p className="text-[10px] text-muted-foreground">
                      Saldo = total ${mesaPayTotal.toLocaleString("es-AR")} − ya pagado ${partialPaid.toLocaleString("es-AR")}
                    </p>
                  )}
                  {/* Descuentos y volumen */}
                  {mesaVolumeDiscount > 0 && (
                    <p className="text-[11px] font-medium text-violet-700 dark:text-violet-400">
                      🎁 Desc. pack{mesaVolumeLabel ? ` · ${mesaVolumeLabel}` : ""}: −${mesaVolumeDiscount.toLocaleString("es-AR")}
                    </p>
                  )}
                  {discountLines}
                  {discountEditor}
                  {/* Fiscal: fila con comprobante arriba de Cargar a la mesa */}
                  {!fiscalReady && (
                    <p className="text-[11px] text-muted-foreground/70">
                      
                    </p>
                  )}
                  {fiscalReady && (
                    <div className="space-y-1.5 pt-2">
                      <FiscalSaleFields
                        withFiscal={withFiscal}
                        onWithFiscal={setWithFiscal}
                        receptor={{ tipo: fiscalReceptorTipo, nro: fiscalReceptorNro, nombre: fiscalReceptorNombre, cond: fiscalReceptorCond }}
                        onReceptor={(r) => {
                          setFiscalReceptorTipo(r.tipo);
                          setFiscalReceptorNro(r.nro);
                          setFiscalReceptorNombre(r.nombre);
                          setFiscalReceptorCond(r.cond);
                        }}
                        payableTotal={mesaPayTotal}
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-1.5">
                    {resBlocked && (
                      <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                        🔒 Mesa reservada en este turno: sentá o cancelá la reserva para operar.
                      </p>
                    )}
                    {cart.length > 0 && (
                      <>
                        <button type="button" onClick={() => setManualChargeOpen((v) => !v)} className="text-xs font-medium text-muted-foreground hover:text-foreground">
                          + Monto manual (consumicion) {manualChargeOpen ? "▲" : "▼"}
                        </button>
                        {manualChargeOpen && manualChargeRow}
                        <Button size="sm" variant="secondary" disabled={resBlocked} onClick={addConsumicion}>
                          ➕ Cargar a la mesa ({cartCount} ítem{cartCount === 1 ? "" : "s"})
                        </Button>
                      </>
                    )}
                    <div className="grid grid-cols-2 gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={printingTicket || !hasAccount}
                        onClick={printPrecuenta}
                      >
                        {printingTicket ? "Imprimiendo..." : "🖨️ Precuenta"}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!hasAccount || shiftBlocked || resBlocked || paymentBlocked}
                        onClick={() => setPartialPayOpen(true)}
                      >
                        💵 Cobrar parcial
                      </Button>
                    </div>
                    <Button
                      size="sm"
                      disabled={!hasAccount || shiftBlocked || resBlocked || paymentBlocked}
                      onClick={closeTable}
                      className="w-full"
                    >
                      Cobrado y cerrar
                    </Button>
                    {shiftBlocked && (
                      <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 mt-1.5">
                        🔒 Abrí la caja{cashBoxes.length > 1 && activeCashBoxName ? ` ${activeCashBoxName}` : ""} para cobrar.{" "}
                        <button type="button" className="underline font-semibold" onClick={() => window.dispatchEvent(new Event("portal:go-caja"))}>
                          Ir a la caja →
                        </button>
                      </p>
                    )}
                  </div>
                </footer>
              </>
            )}
          </div>
        </>
      )}

      {resModal && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" onClick={() => !resSaving && setResModal(null)}>
          <div
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-background p-4 space-y-3 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold">
                📅 Reservar {tables.find((t) => t.id === resModal.tableId)?.name ?? "mesa"}
              </h3>
              <button
                type="button"
                onClick={() => !resSaving && setResModal(null)}
                className="h-8 w-8 rounded-full hover:bg-muted flex items-center justify-center text-muted-foreground"
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>
            <div className="space-y-2.5">
              {!resModal.lockTable && (
                <div>
                  <label className="text-xs font-medium">Mesa *</label>
                  <select
                    value={resModal.tableId ?? ""}
                    onChange={(e) => {
                      const t = tables.find((x) => x.id === e.target.value);
                      setResModal({ ...resModal, tableId: e.target.value, party: String(t?.capacity || 2) });
                    }}
                    className="mt-1 w-full h-10 px-3 text-sm rounded-xl border border-input bg-background"
                  >
                    <option value="" disabled>Elegí una mesa…</option>
                    {tables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.status === "ocupada" ? "ocupada" : t.status === "reservada" ? "reservada" : `libre · ${t.capacity} pers.`})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="text-xs font-medium">Nombre del cliente *</label>
                <input
                  type="text"
                  value={resModal.name}
                  onChange={(e) => setResModal({ ...resModal, name: e.target.value })}
                  placeholder="Ej: Juan Pérez"
                  className="mt-1 w-full h-10 px-3 text-sm rounded-xl border border-input bg-background"
                />
              </div>
              <div>
                <label className="text-xs font-medium">Teléfono / WhatsApp *</label>
                <input
                  type="tel"
                  inputMode="tel"
                  value={resModal.phone}
                  onChange={(e) => setResModal({ ...resModal, phone: e.target.value })}
                  placeholder="Ej: 221 555-1234"
                  className="mt-1 w-full h-10 px-3 text-sm rounded-xl border border-input bg-background"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium">Comensales</label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={30}
                    value={resModal.party}
                    onChange={(e) => setResModal({ ...resModal, party: e.target.value })}
                    className="mt-1 w-full h-10 px-3 text-sm rounded-xl border border-input bg-background"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium">Duración (min)</label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={15}
                    max={720}
                    step={15}
                    value={resModal.duration}
                    onChange={(e) => setResModal({ ...resModal, duration: e.target.value })}
                    className="mt-1 w-full h-10 px-3 text-sm rounded-xl border border-input bg-background"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium">Fecha y hora *</label>
                <input
                  type="datetime-local"
                  value={resModal.datetime}
                  onChange={(e) => setResModal({ ...resModal, datetime: e.target.value })}
                  className="mt-1 w-full h-10 px-3 text-sm rounded-xl border border-input bg-background"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  La mesa se bloquea desde {resConfig.lead_min ?? 15} min antes hasta {resConfig.tolerance_min ?? 15} min después. Fuera de ese turno opera normal.
                </p>
              </div>
              <div>
                <label className="text-xs font-medium">Email (opcional)</label>
                <input
                  type="email"
                  value={resModal.email}
                  onChange={(e) => setResModal({ ...resModal, email: e.target.value })}
                  placeholder="cliente@mail.com"
                  className="mt-1 w-full h-10 px-3 text-sm rounded-xl border border-input bg-background"
                />
              </div>
              <div>
                <label className="text-xs font-medium">Nota (opcional)</label>
                <input
                  type="text"
                  value={resModal.notes}
                  onChange={(e) => setResModal({ ...resModal, notes: e.target.value })}
                  placeholder="Ej: cumpleaños, mesa del jardín…"
                  className="mt-1 w-full h-10 px-3 text-sm rounded-xl border border-input bg-background"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" disabled={resSaving} onClick={() => setResModal(null)}>
                Cancelar
              </Button>
              <Button
                disabled={resSaving || !resModal.tableId || !resModal.name.trim() || !resModal.phone.trim() || !resModal.datetime}
                onClick={createReservation}
              >
                {resSaving ? "Guardando…" : "Guardar reserva"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {pickerProduct && (
        <ModifierPicker
          modifiers={modifiersMap[pickerProduct.id] || []}
          productName={pickerProduct.name}
            basePrice={unitPriceOf(pickerProduct)}
          onConfirm={handleModConfirm}
          onCancel={() => setPickerProduct(null)}
        />
      )}

      {partialPayOpen && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" onClick={() => !partialPayBusy && setPartialPayOpen(false)}>
          <div
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-background p-4 space-y-3 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold">💵 Cobrar parcial — {selected?.name}</h3>
              <button
                type="button"
                onClick={() => !partialPayBusy && setPartialPayOpen(false)}
                className="h-8 w-8 rounded-full hover:bg-muted flex items-center justify-center text-muted-foreground"
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>
            <div className="text-xs text-muted-foreground">
              Total mesa: <b>${mesaPayTotal.toLocaleString("es-AR")}</b>
              {" · "}Ya pagado: <b>${partialPaid.toLocaleString("es-AR")}</b>
              {" · "}Pendiente: <b>${(partialPending ?? mesaPayTotal - partialPaid).toLocaleString("es-AR")}</b>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPartialPayMode("amount")}
                className={`flex-1 rounded-lg py-2 text-sm font-medium ${partialPayMode === "amount" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
              >
                Por monto
              </button>
              <button
                type="button"
                onClick={() => setPartialPayMode("items")}
                className={`flex-1 rounded-lg py-2 text-sm font-medium ${partialPayMode === "items" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
              >
                Por ítem
              </button>
            </div>
            <div>
              <label className="text-xs font-medium">Medio de pago</label>
              <select
                value={partialPayMethod}
                onChange={(e) => setPartialPayMethod(e.target.value)}
                className="mt-1 w-full h-10 px-3 text-sm rounded-xl border border-input bg-background"
              >
                <option value="efectivo">Efectivo</option>
                <option value="transferencia">Transferencia</option>
                <option value="tarjeta">Tarjeta</option>
                <option value="mixto">Mixto</option>
                <option value="whatsapp">WhatsApp</option>
              </select>
            </div>
            {partialPayMethod === "transferencia" && needsAccountPicker(bankAccounts) && (
              <div className="flex items-center gap-2 pt-1">
                {partialTransferAccountId ? (
                  <button type="button" onClick={() => setAccountPickerOpen("partial")} className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted">
                    🏦 {bankAccountLabel((bankAccounts || []).find((a) => a.id === partialTransferAccountId))} · cambiar
                  </button>
                ) : (
                  <button type="button" onClick={() => setAccountPickerOpen("partial")} className="rounded-full border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-[11px] font-bold text-destructive hover:bg-destructive/20">
                    ⚠️ Elegir cuenta
                  </button>
                )}
              </div>
            )}
            {partialPayMode === "amount" ? (
              <div>
                <label className="text-xs font-medium">Monto a cobrar</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={partialPayAmount}
                  onChange={(e) => setPartialPayAmount(e.target.value)}
                  className="mt-1 w-full h-10 px-3 text-sm rounded-xl border border-input bg-background"
                  placeholder="0,00"
                />
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                <p className="text-xs text-muted-foreground">Tildá las consumiciones a cobrar (cantidad editable). Las líneas ya pagadas quedan bloqueadas.</p>
                {openOrders.flatMap((o: any, oi: number) =>
                  (o.items || []).map((it: any, ii: number) => {
                    const key = `${o.id}__${ii}`;
                    const totalQty = Number(it.qty) || 1;
                    const paidQty = Number(paidQtyByKey[key] || 0);
                    const availableQty = Math.max(0, totalQty - paidQty);
                    const qty = partialItemQty[key] ?? 0;
                    const fullyPaid = paidQty >= totalQty;
                    return (
                      <div key={key} className={`flex items-center gap-2 text-sm border rounded-lg px-2 py-1.5 ${fullyPaid ? "opacity-50" : ""}`}>
                        <input
                          type="checkbox"
                          disabled={fullyPaid || availableQty <= 0}
                          checked={qty > 0 && !fullyPaid}
                          onChange={(e) =>
                            setPartialItemQty((prev) => ({
                              ...prev,
                              [key]: e.target.checked && availableQty > 0 ? availableQty : 0,
                            }))}
                        />
                        <span className="flex-1 truncate">
                          {it.name || "Ítem"}{fullyPaid ? " — cobrado" : ""}
                        </span>
                        <input
                          type="number"
                          min="0"
                          max={availableQty}
                          step="0.001"
                          value={qty > 0 && availableQty > 0 ? qty : ""}
                          disabled={fullyPaid || availableQty <= 0}
                          onChange={(e) =>
                            setPartialItemQty((prev) => ({
                              ...prev,
                              [key]: Math.min(availableQty, Math.max(0, Number(e.target.value) || 0)),
                            }))}
                          className="w-16 h-7 text-xs rounded border border-input bg-background px-1"
                        />
                        <span className="text-xs text-muted-foreground tabular-nums">
                          ${((Number(it.price) || 0) * (qty || 0)).toLocaleString("es-AR")}
                        </span>
                      </div>
                    );
                  })
                )}
                <div className="text-xs text-right font-medium">
                  Total seleccionado: $
                  {openOrders
                    .flatMap((o: any) => (o.items || []).map((it: any, ii: number) => ({ it, ii, o })))
                    .reduce((s, { it, ii, o }) => {
                      const key = `${o.id}__${ii}`;
                      const q = partialItemQty[key] ?? 0;
                      return s + (Number(it.price) || 0) * q;
                    }, 0)
                    .toLocaleString("es-AR")}
                </div>
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <Button variant="outline" disabled={partialPayBusy} onClick={() => setPartialPayOpen(false)}>
                Cerrar
              </Button>
              <Button
                variant="outline"
                disabled={partialPayBusy}
                onClick={async () => {
                  const amt = partialPayMode === "items"
                    ? openOrders.flatMap((o: any) => (o.items || []).map((it: any, ii: number) => ({ it, ii, o }))).reduce((s: number, { it, ii, o }: any) => {
                        const key = `${o.id}__${ii}`;
                        const q = partialItemQty[key] ?? 0;
                        return s + (Number(it.price) || 0) * q;
                      }, 0)
                    : Number(partialPayAmount) || 0;
                  if (!amt || amt <= 0) return;
                  try {
                    await fetch("/api/print", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        type: "precuenta",
                        tableName: selected?.name,
                        items: openOrders.flatMap((o: any) => (o.items || [])),
                        total: amt,
                      }),
                    });
                  } catch { /* best-effort */ }
                }}
              >
                🖨️ Recibo
              </Button>
              <Button disabled={partialPayBusy} onClick={doPartialPayment}>
                {partialPayBusy ? "Registrando..." : "Registrar pago"}
              </Button>
            </div>
          </div>
        </div>
      )}
    {accountPickerOpen && (
      <BankAccountPickerModal
        accounts={bankAccounts}
        open={true}
        onClose={() => setAccountPickerOpen(null)}
        onPick={(acc) => {
          if (accountPickerOpen === "close") setTransferAccountId(acc.id);
          else if (accountPickerOpen === "partial") setPartialTransferAccountId(acc.id);
          setAccountPickerOpen(null);
        }}
        title="¿A qué cuenta va la transferencia?"
        hint="La cuenta elegida queda registrada en el cobro y en los informes."
      />
    )}
    </div>
  );
}
