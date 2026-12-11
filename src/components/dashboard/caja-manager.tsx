"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { CASH_METHOD_LABELS } from "@/lib/cash-methods";
import { EXPENSE_CATEGORIES } from "@/lib/expenses";
import { activeDiscountConcepts } from "@/lib/order-discounts";
import { CashAdjustmentModal } from "@/components/dashboard/cash-adjustment-modal";
import { OpeningBalanceSection } from "@/components/dashboard/opening-balance";
import { getActiveCashBoxId, setActiveCashBoxId } from "@/lib/cash-boxes";
import {
  applyPendingCashActions,
  cashBoxKeyFor,
  pendingCashSalesDelta,
  resolveCashVendorId,
} from "@/lib/cash-offline";
import { enqueueOfflineAction, isNetworkError } from "@/lib/offline-actions";
import { outboxList, type CashSnapshotPayload } from "@/lib/offline-db";
import { loadCashSnapshotFor, saveCashFromResponse } from "@/lib/offline-snapshot";

type MethodTotals = { count: number; total: number };

type ClosingSummary = {
  since: string;
  cashBoxId?: string | null;
  refundsTotal?: number;
  refundsCount?: number;
  byDay?: Array<{ day: string; net: number; cash: number }>;
  ordersCount: number;
  /** Vendido del período (fecha de venta) vs. cobrado (Total vendido). */
  soldNet?: number;
  grossTotal: number;
  discountsTotal: number;
  netTotal: number;
  /** TODOS los conceptos de descuento del período (helper compartido). */
  discounts?: import("@/lib/order-discounts").DiscountBreakdown;
  /** Precio de lista: neto + todos los descuentos. */
  grossAll?: number;
  byMethod: Record<string, MethodTotals>;
  transferByAccount?: { accountId: string; label: string; count: number; total: number }[];
  cashTotal: number;
  avgTicket: number;
  senasTotal?: number;
  senasCount?: number;
  depositsTotal?: number;
  depositsCount?: number;
  depositsByMethod?: Record<string, MethodTotals>;
  egresosGastos?: number;
  egresosGastosCount?: number;
  gastosEfectivo?: number;
};

type CashShift = {
  id: string;
  cash_box_id?: string | null;
  cash_box_name?: string | null;
  opened_at: string;
  opening_amount: number;
  opened_by: string | null;
  opened_by_name: string | null;
  status: "open" | "closed";
};

type CashMovement = {
  id: string;
  kind: "ingreso" | "retiro";
  amount: number;
  reason: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  transfer_id?: string | null;
};

type CashBoxView = {
  id: string | null;
  name: string;
  isDefault: boolean;
  active: boolean;
  openShift: CashShift | null;
};

type ClosingAdjustment = {
  id: string;
  amount: number;
  method: string;
  kind: "venta_faltante" | "venta_duplicada" | "otro";
  reason: string;
  /** Venta vinculada (migrate-cash-adjustments-orders.sql): la creada o la
   *  anulada desde el ajuste. NULL = solo números. */
  order_id?: string | null;
  order_number?: number | null;
  created_at: string;
  created_by_name?: string | null;
};

type Closing = {
  id: string;
  closed_at: string;
  since: string;
  orders_count: number;
  gross_total: number;
  discounts_total: number;
  net_total: number;
  by_method: Record<string, MethodTotals> | null;
  cash_declared: number | null;
  cash_difference: number | null;
  notes: string | null;
  opened_at?: string | null;
  opening_amount?: number | null;
  opened_by_name?: string | null;
  handed_to?: string | null;
  movements?: { ingresos: number; retiros: number } | null;
  expected_cash?: number | null;
  /** Ajustes post-cierre (ver migrate-cash-adjustments.sql). */
  adjustments?: ClosingAdjustment[];
  adjustment_count?: number;
  adjustment_total?: number;
  adjustment_cash?: number;
  adjusted_net_total?: number;
  adjusted_expected_cash?: number;
  adjusted_cash_difference?: number | null;
  cash_box_id?: string | null;
  cash_box_name?: string | null;
  declared_by_method?: Record<string, number> | null;
  period_days?: number | null;
};

function money(n: number | null | undefined): string {
  return `$${Number(n || 0).toLocaleString("es-AR")}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function arDayKey(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
}

function fmtDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const METHOD_ORDER = ["efectivo", "transferencia", "tarjeta", "mixto", "whatsapp", "mercadopago"];

function sortedMethods(byMethod: Record<string, MethodTotals>): [string, MethodTotals][] {
  return Object.entries(byMethod || {}).sort(
    (a, b) => (METHOD_ORDER.indexOf(a[0]) + 1 || 99) - (METHOD_ORDER.indexOf(b[0]) + 1 || 99)
  );
}

export function CajaManager({
  closeRequest = 0,
  canEditMoney = true,
  vendorId,
}: {
  closeRequest?: number;
  /** Dueño / Encargado pueden cargar o corregir el saldo de inicio. */
  canEditMoney?: boolean;
  /** Para snapshot/outbox offline (la caja activa es por dispositivo). */
  vendorId?: string | null;
}) {
  const [summary, setSummary] = useState<ClosingSummary | null>(null);
  const [shift, setShift] = useState<CashShift | null>(null);
  const [boxes, setBoxes] = useState<CashBoxView[]>([]);
  // Caja seleccionada en esta pantalla ("__all__" = consolidado). El
  // dispositivo también elige su caja activa (pill/mostrador): se sincroniza.
  const [selectedBox, setSelectedBox] = useState<string | null>(() => getActiveCashBoxId());
  const [viewAll, setViewAll] = useState(false);
  const [newBoxName, setNewBoxName] = useState("");
  const [creatingBox, setCreatingBox] = useState(false);
  const [declaredTransfer, setDeclaredTransfer] = useState("");
  const [declaredCard, setDeclaredCard] = useState("");
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferTo, setTransferTo] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [transferSaving, setTransferSaving] = useState(false);
  const [movements, setMovements] = useState<CashMovement[]>([]);
  const [disponible, setDisponible] = useState<number | null>(null);
  const [closings, setClosings] = useState<Closing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [cashDeclared, setCashDeclared] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setClosing] = useState(false);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  // Apertura
  const [openingAmount, setOpeningAmount] = useState("");
  const [opening, setOpening] = useState(false);
  // Movimiento manual (modal)
  const [movKind, setMovKind] = useState<"ingreso" | "retiro" | null>(null);
  const [movAmount, setMovAmount] = useState("");
  const [movReason, setMovReason] = useState("");
  const [movCategory, setMovCategory] = useState("");
  const [movSaving, setMovSaving] = useState(false);
  // Pre-cierre (modal en 2 pasos: 1 Revisar, 2 Confirmar)
  const [showPreClose, setShowPreClose] = useState(false);
  const [preStep, setPreStep] = useState<1 | 2>(1);
  // Pase de turno (entrega opcional en el paso 2): "" = cierre común,
  // profileId = usuario del local, "__free" = nombre libre.
  const [handoverTo, setHandoverTo] = useState("");
  const [handoverName, setHandoverName] = useState("");
  const [receivers, setReceivers] = useState<{ id: string; name: string }[]>([]);
  // Tras cerrar con entrega: ofrece abrir el turno del receptor.
  const [handoverDone, setHandoverDone] = useState<{ name: string; amount: number } | null>(null);
  const [openingNext, setOpeningNext] = useState(false);
  // Ajuste post-cierre: cierre elegido en el historial (modal).
  const [adjClosing, setAdjClosing] = useState<Closing | null>(null);
  // Offline: hora del snapshot mostrado (null = dato fresco del servidor)
  // y lo que este equipo tiene encolado sin sincronizar.
  const [staleAt, setStaleAt] = useState<number | null>(null);
  const [pendingCashCount, setPendingCashCount] = useState(0);
  const [pendingSales, setPendingSales] = useState<{ total: number; count: number }>({ total: 0, count: 0 });
  const baseRef = useRef<CashSnapshotPayload | null>(null);

  async function loadReceivers() {
    try {
      const res = await fetch("/api/vendor/staff");
      const d = await res.json().catch(() => null);
      const list = Array.isArray(d?.staff) ? d.staff : Array.isArray(d) ? d : [];
      setReceivers(
        list
          .filter((s: any) => s && s.profile_id && s.status === "active" && s.role !== "delivery")
          .map((s: any) => ({
            id: String(s.profile_id),
            name: String(s.display_name || s.full_name || s.username || "Usuario"),
          }))
      );
    } catch {
      /* sin lista: queda el nombre libre */
    }
  }

  // Abrir el pre-cierre con números frescos (pueden haber entrado ventas).
  async function openPreClose() {
    setPreStep(1);
    setHandoverTo("");
    setHandoverName("");
    setHandoverDone(null);
    setShowPreClose(true);
    await Promise.all([load(), loadReceivers()]);
  }

  // Pedido de cierre desde la pill del header: auto-abre el pre-cierre
  // (llega como prop porque el tab monta lazy).
  const closeReqSeen = useRef(0);
  useEffect(() => {
    if (closeRequest > 0 && closeRequest !== closeReqSeen.current) {
      closeReqSeen.current = closeRequest;
      openPreClose();
    }
  }, [closeRequest]);
  // Switch "exigir caja abierta para cobrar en Mostrador/Mesas".
  const [requireShift, setRequireShift] = useState(false);
  const [requireSaving, setRequireSaving] = useState(false);
  // Vista parcial X (snapshot sin cerrar)
  const [showSnapshot, setShowSnapshot] = useState(false);
  const [printingSnapshot, setPrintingSnapshot] = useState(false);

  async function handlePrintSnapshot() {
    setPrintingSnapshot(true);
    try {
      const res = await fetch("/api/print", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "cash_snapshot", cashBoxId: viewAll ? undefined : selectedBox || undefined }),
      });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.ok) {
        setMsg(d.queued ? "Vista parcial encolada para imprimir." : "Vista parcial enviada a la impresora.");
      } else if (d?.code === "plan_limit") {
        setMsg("La impresión forma parte del plan Gestión integral.");
      } else {
        setMsg(d?.error || "No se pudo imprimir.");
      }
    } catch {
      setMsg("No se pudo imprimir. Revisá tu conexión.");
    } finally {
      setPrintingSnapshot(false);
    }
  }

  // Reporte consolidado por rango (estilo ZZ)
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const todayStr = new Date().toISOString().slice(0, 10);
  const [repFrom, setRepFrom] = useState(weekAgo);
  const [repTo, setRepTo] = useState(todayStr);
  const [report, setReport] = useState<any>(null);
  const [repLoading, setRepLoading] = useState(false);

  async function loadReport() {
    setRepLoading(true);
    try {
      const q = new URLSearchParams();
      if (repFrom) q.set("from", repFrom);
      if (repTo) q.set("to", repTo);
      const res = await fetch(`/api/vendor/cash-closing/report?${q.toString()}`);
      const d = await res.json().catch(() => null);
      if (res.ok && d) setReport(d);
      else setMsg(d?.error || "No se pudo cargar el reporte.");
    } catch {
      setMsg("No se pudo cargar el reporte. Revisá tu conexión.");
    } finally {
      setRepLoading(false);
    }
  }

  /**
   * Overlay offline: aplica las acciones de caja pendientes de ESTA caja
   * (outbox scope caja) sobre la foto base del servidor/snapshot, y suma
   * el efectivo de ventas ya cobradas offline en este equipo como estimado.
   */
  const applyOverlay = useCallback(
    async (base: CashSnapshotPayload | null) => {
      const vid = resolveCashVendorId(vendorId);
      if (!vid || !base) {
        setPendingCashCount(0);
        setPendingSales({ total: 0, count: 0 });
        return;
      }
      try {
        const rows = await outboxList(vid);
        const key = viewAll ? "__all__" : cashBoxKeyFor(selectedBox);
        const derived = applyPendingCashActions(base, rows, key);
        const sd = pendingCashSalesDelta(rows, key, base);
        setPendingCashCount(derived.pendingCashCount);
        setPendingSales(sd);
        if (derived.pendingCashCount > 0) {
          setShift(derived.shift as CashShift | null);
          setMovements(derived.movements as CashMovement[]);
          setDisponible(derived.disponible);
        }
      } catch {
        /* sin IDB: queda la foto base */
      }
    },
    [vendorId, selectedBox, viewAll]
  );

  // El outbox cambió en otra pantalla (Mostrador/pill) o el sync drenó:
  // re-aplicar el overlay sobre la misma foto base.
  useEffect(() => {
    const h = () => void applyOverlay(baseRef.current);
    window.addEventListener("portal:outbox-changed", h);
    return () => window.removeEventListener("portal:outbox-changed", h);
  }, [applyOverlay]);

  /**
   * POST de caja con fallback offline: intenta online; ante error de RED
   * encola la acción (scope caja, client_key de syncBase) para el sync
   * FIFO. Los errores de negocio del servidor NO se encolan.
   */
  async function sendCashAction(
    type: "cash_open" | "cash_movement" | "cash_close",
    path: string,
    body: Record<string, any>
  ): Promise<
    | { ok: true; queued?: boolean; data: any }
    | { ok: false; error: string; code?: string; data?: any }
  > {
    const vid = resolveCashVendorId(vendorId);
    const doEnqueue = async () => {
      if (!vid) throw new Error("sin vendor");
      await enqueueOfflineAction({ vendorId: vid, scope: "caja", type, payload: body });
      await applyOverlay(baseRef.current);
    };
    if (typeof navigator !== "undefined" && !navigator.onLine && vid) {
      try {
        await doEnqueue();
        return { ok: true, queued: true, data: null };
      } catch {
        return { ok: false, error: "No se pudo guardar sin conexión." };
      }
    }
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.ok) return { ok: true, data: d };
      return { ok: false, error: d?.error || "No se pudo completar la operación.", code: d?.code, data: d };
    } catch (e) {
      if (vid && isNetworkError(e)) {
        try {
          await doEnqueue();
          return { ok: true, queued: true, data: null };
        } catch {
          /* cae al error de conexión */
        }
      }
      return { ok: false, error: "No se pudo completar. Revisá tu conexión." };
    }
  }

  const load = useCallback(async () => {
    try {
      const boxQs = viewAll ? "?cashBoxId=all" : selectedBox ? `?cashBoxId=${encodeURIComponent(selectedBox)}` : "";
      const histQs = viewAll ? "" : selectedBox ? `?cashBoxId=${encodeURIComponent(selectedBox)}` : "";
      const [live, hist] = await Promise.all([
        fetch(`/api/vendor/cash-closing${boxQs}`).then(async (r) => {
          const d = await r.json().catch(() => null);
          if (r.ok && d && d.summary) return d as {
            summary: ClosingSummary;
            shift: CashShift | null;
            movements: CashMovement[];
            disponible: number | null;
            requireOpenShift?: boolean;
            boxes?: CashBoxView[];
            selectedCashBoxId?: string | null;
          };
          throw new Error("sin datos");
        }),
        fetch(`/api/vendor/cash-closing/history${histQs}`).then(async (r) => {
          const d = await r.json().catch(() => null);
          return r.ok && d ? (d as { closings: Closing[] }) : { closings: [] };
        }),
      ]);
      setSummary(live.summary);
      setShift(live.shift || null);
      setMovements(live.movements || []);
      setDisponible(live.disponible);
      setRequireShift(live.requireOpenShift === true);
      if (Array.isArray(live.boxes)) setBoxes(live.boxes);
      setClosings(hist.closings || []);
      setError(false);
      setStaleAt(null);
      baseRef.current = live as unknown as CashSnapshotPayload;
      // Foto offline de ESTA caja (la pill guarda la activa de su dispositivo).
      const vid = resolveCashVendorId(vendorId);
      const isOfflineNow = typeof navigator !== "undefined" && !navigator.onLine;
      if (vid && !isOfflineNow) {
        saveCashFromResponse(vid, viewAll ? "__all__" : cashBoxKeyFor(selectedBox), baseRef.current);
      }
      await applyOverlay(baseRef.current);
    } catch {
      // Sin red: snapshot guardado de esta caja + pendientes del outbox.
      const vid = resolveCashVendorId(vendorId);
      let recovered = false;
      if (vid) {
        try {
          const snap = await loadCashSnapshotFor(
            vid,
            viewAll ? "__all__" : cashBoxKeyFor(selectedBox)
          );
          if (snap?.summary) {
            const { cachedAt, ...payload } = snap;
            baseRef.current = payload;
            setSummary(payload.summary as unknown as ClosingSummary);
            setShift((payload.shift as CashShift | null) || null);
            setMovements((payload.movements as CashMovement[]) || []);
            setDisponible(payload.disponible ?? null);
            setRequireShift(payload.requireOpenShift === true);
            if (Array.isArray(payload.boxes)) setBoxes(payload.boxes as unknown as CashBoxView[]);
            setClosings([]);
            setStaleAt(cachedAt);
            setError(false);
            recovered = true;
            await applyOverlay(payload);
          }
        } catch {
          /* sin snapshot utilizable */
        }
      }
      if (!recovered) setError(true);
    } finally {
      setLoading(false);
    }
  }, [selectedBox, viewAll, vendorId, applyOverlay]);

  useEffect(() => { load(); }, [load]);

  function selectBox(id: string | null) {
    setViewAll(false);
    setSelectedBox(id);
    setActiveCashBoxId(id);
  }

  const declared = cashDeclared === "" ? null : Number(cashDeclared);
  // Estimado con lo ya cobrado en este equipo sin sincronizar: el arqueo
  // se hace contra la plata que está en el cajón, no contra la foto del
  // servidor. En el pre-cierre con turno, la diferencia es contra el
  // esperado (apertura + ventas + movimientos); sin turno, contra el efectivo.
  const estimatedDisponible = disponible != null ? Math.round((disponible + pendingSales.total) * 100) / 100 : null;
  const expectedBase = shift
    ? estimatedDisponible ?? disponible ?? 0
    : (summary?.cashTotal ?? 0) + pendingSales.total;
  const difference =
    declared != null && summary ? Math.round((declared - expectedBase) * 100) / 100 : null;

  async function handlePrint(closingId: string) {
    setPrintingId(closingId);
    try {
      const res = await fetch("/api/print", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "cash_close", closingId }),
      });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.ok) {
        setMsg(d.queued ? "Impresión encolada: la app del relay la recibe al reconectarse." : "Enviado a la impresora.");
      } else if (d?.code === "plan_limit") {
        setMsg("La impresión forma parte del plan Gestión integral.");
      } else {
        setMsg(d?.error || "No se pudo imprimir.");
      }
    } catch {
      setMsg("No se pudo imprimir. Revisá tu conexión.");
    } finally {
      setPrintingId(null);
    }
  }

  async function handleOpen() {
    const amount = Number(openingAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      setMsg("Indicá el monto inicial en efectivo (0 o más).");
      return;
    }
    setOpening(true);
    setMsg("");
    const r = await sendCashAction("cash_open", "/api/vendor/cash-closing/open", {
      opening_amount: amount,
      cashBoxId: selectedBox || undefined,
    });
    if (r.ok) {
      setMsg(
        r.queued
          ? `Apertura encolada: la caja se abre al reconectar, con ${money(amount)} de fondo inicial.`
          : `Caja abierta con ${money(amount)} de fondo inicial.`
      );
      setOpeningAmount("");
      await load();
    } else {
      if (r.code === "shift_open") await load();
      setMsg(r.error || "No se pudo abrir la caja.");
    }
    setOpening(false);
  }

  // Switch "exigir caja abierta": persiste en vendors.require_open_shift.
  // Se lee el valor devuelto por el servidor (si falta la migración, el
  // guardado la saltea y el switch queda apagado).
  async function handleRequireToggle(next: boolean) {
    setRequireSaving(true);
    setMsg("");
    try {
      const res = await fetch("/api/vendor/me", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ require_open_shift: next }),
      });
      const d = await res.json().catch(() => null);
      const saved = d?.vendor?.require_open_shift === true;
      setRequireShift(saved);
      setMsg(
        saved
          ? "Con caja cerrada ya no se puede cobrar en Mostrador ni Mesas."
          : next
            ? "No se pudo activar (¿falta la migración de turnos en la base?)."
            : "Cobro liberado: ya no se exige caja abierta."
      );
    } catch {
      setMsg("No se pudo guardar. Revisá tu conexión.");
    } finally {
      setRequireSaving(false);
    }
  }

  // Fondo al cierre → próxima apertura: prellena el monto inicial con lo
  // último contado (editable; no pisa lo que ya estés escribiendo).
  useEffect(() => {
    if (shift || openingAmount !== "" || closings.length === 0) return;
    const last = closings[0];
    const v = last.cash_declared ?? last.expected_cash;
    if (v != null && Number(v) >= 0) setOpeningAmount(String(v));
  }, [shift, openingAmount, closings]);

  async function handleMovement() {    if (!movKind) return;
    const amount = Number(movAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setMsg("Indicá un monto mayor a 0.");
      return;
    }
    if (!movReason.trim()) {
      setMsg("Indicá el motivo del movimiento.");
      return;
    }
    // Espejo local del guard del servidor, contra el estimado (incluye
    // ventas offline ya cobradas en este equipo).
    if (movKind === "retiro" && estimatedDisponible != null && amount > estimatedDisponible) {
      setMsg(`No hay suficiente: disponible ${money(estimatedDisponible)}.`);
      return;
    }
    setMovSaving(true);
    setMsg("");
    const r = await sendCashAction("cash_movement", "/api/vendor/cash-closing/movement", {
      kind: movKind,
      amount,
      reason: movReason.trim(),
      // Turno provisorio (local-): el servidor resuelve por caja al sincronizar.
      shiftId: shift?.id && !shift.id.startsWith("local-") ? shift.id : undefined,
      cashBoxId: selectedBox || undefined,
      // Solo retiros categorizados alimentan Gastos.
      ...(movKind === "retiro" && movCategory ? { category: movCategory } : {}),
    });
    if (r.ok) {
      setMsg(
        r.queued
          ? `${movKind === "ingreso" ? "Ingreso" : "Retiro"} de ${money(amount)} encolado: se registra al reconectar.`
          : movKind === "ingreso"
            ? `Ingreso de ${money(amount)} registrado.`
            : `Retiro de ${money(amount)} registrado${movCategory ? " (va a Gastos)." : "."}`
      );
      setMovKind(null);
      setMovAmount("");
      setMovReason("");
      setMovCategory("");
      await load();
    } else {
      setMsg(r.error || "No se pudo registrar el movimiento.");
    }
    setMovSaving(false);
  }

  async function handleTransfer() {
    const amount = Number(transferAmount);
    if (!transferTo) {
      setMsg("Elegí la caja destino del traspaso.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setMsg("Indicá un monto mayor a 0.");
      return;
    }
    if (!transferReason.trim()) {
      setMsg("Indicá el motivo del traspaso.");
      return;
    }
    const fromBoxId = shift?.cash_box_id || selectedBox;
    if (!fromBoxId) {
      setMsg("Abrí el turno de la caja de origen antes de traspasar.");
      return;
    }
    setTransferSaving(true);
    setMsg("");
    try {
      const res = await fetch("/api/vendor/cash-closing/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromCashBoxId: fromBoxId,
          toCashBoxId: transferTo,
          amount,
          reason: transferReason.trim(),
        }),
      });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.ok) {
        setMsg(`Traspaso de ${money(amount)} registrado (${d.transfer?.from} → ${d.transfer?.to}).`);
        setShowTransfer(false);
        setTransferAmount("");
        setTransferReason("");
        await load();
      } else {
        setMsg(d?.error || "No se pudo registrar el traspaso.");
      }
    } catch {
      setMsg("No se pudo registrar el traspaso. Revisá tu conexión.");
    } finally {
      setTransferSaving(false);
    }
  }

  async function handleCreateBox() {
    const name = newBoxName.trim();
    if (!name) {
      setMsg("Escribí el nombre de la caja (ej: Barra).");
      return;
    }
    setCreatingBox(true);
    setMsg("");
    try {
      const res = await fetch("/api/vendor/cash-boxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.ok) {
        setMsg(`Caja "${d.box.name}" creada.`);
        setNewBoxName("");
        await load();
      } else {
        setMsg(d?.error || "No se pudo crear la caja.");
      }
    } catch {
      setMsg("No se pudo crear la caja. Revisá tu conexión.");
    } finally {
      setCreatingBox(false);
    }
  }

  async function handlePatchBox(id: string, patch: { name?: string; active?: boolean }) {
    setMsg("");
    try {
      const res = await fetch("/api/vendor/cash-boxes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.ok) {
        await load();
      } else {
        setMsg(d?.error || "No se pudo guardar la caja.");
      }
    } catch {
      setMsg("No se pudo guardar la caja. Revisá tu conexión.");
    }
  }

  async function handleClose() {
    // El conteo físico es obligatorio para cerrar (paso 1 del pre-cierre
    // y arqueo legacy lo exigen en UI; el servidor también lo valida).
    if (declared == null || !(declared >= 0)) {
      setMsg("Contá el efectivo del cajón antes de cerrar la caja.");
      return;
    }
    // Entrega opcional: perfil del local o nombre libre (vacío = cierre común).
    const freeName = handoverTo === "__free" ? handoverName.trim().slice(0, 80) : "";
    if (handoverTo === "__free" && !freeName) {
      setMsg("Escribí el nombre de quien recibe la caja (o elegí cierre común).");
      return;
    }
    const receiverName =
      handoverTo && handoverTo !== "__free"
        ? receivers.find((r) => r.id === handoverTo)?.name || "el receptor"
        : freeName || null;
    setClosing(true);
    setMsg("");
    const r = await sendCashAction("cash_close", "/api/vendor/cash-closing", {
      cashDeclared: declared,
      cashBoxId: selectedBox || undefined,
      declaredByMethod: {
        efectivo: declared,
        ...(declaredTransfer.trim() !== "" && Number(declaredTransfer) >= 0 ? { transferencia: Number(declaredTransfer) } : {}),
        ...(declaredCard.trim() !== "" && Number(declaredCard) >= 0 ? { tarjeta: Number(declaredCard) } : {}),
      },
      notes,
      ...(handoverTo && handoverTo !== "__free"
        ? { handed_to_profile: handoverTo }
        : freeName
          ? { handed_to_name: freeName }
          : {}),
    });
    if (r.ok) {
      const d = r.data;
      // El contado de este cierre prellena la próxima apertura.
      if (cashDeclared !== "") setOpeningAmount(cashDeclared);
      setCashDeclared("");
      setDeclaredTransfer("");
      setDeclaredCard("");
      setNotes("");
      setShowPreClose(false);
      setPreStep(1);
      if (receiverName) {
        // Pase registrado: ofrecer abrir el turno del receptor con lo contado.
        setHandoverDone({ name: receiverName, amount: declared });
      } else if (r.queued) {
        setMsg("Cierre encolado: el Z se liquida al reconectar, con el conteo que cargaste. El ticket se imprime al sincronizar.");
      } else {
        setMsg("Caja cerrada. Los próximos cobros arrancan desde ahora.");
      }
      setHandoverTo("");
      setHandoverName("");
      setShowHistory(true);
      await load();
      if (!r.queued && d?.closing?.id) await handlePrint(d.closing.id);
    } else {
      setMsg(r.error || "No se pudo cerrar la caja.");
    }
    setClosing(false);
  }

  // Abrir el turno del receptor tras el pase (mismo endpoint de apertura).
  async function handleOpenNext() {
    if (!handoverDone) return;
    setOpeningNext(true);
    const r = await sendCashAction("cash_open", "/api/vendor/cash-closing/open", {
      opening_amount: handoverDone.amount,
      cashBoxId: selectedBox || undefined,
    });
    if (r.ok) {
      setMsg(
        r.queued
          ? `Apertura encolada: el turno de ${handoverDone.name} se abre al reconectar, con ${money(handoverDone.amount)}.`
          : `Turno de ${handoverDone.name} abierto con ${money(handoverDone.amount)}.`
      );
      setHandoverDone(null);
      setOpeningAmount("");
      await load();
    } else {
      setMsg(r.error || "No se pudo abrir el turno.");
    }
    setOpeningNext(false);
  }

  if (loading) return <p className="text-muted-foreground text-sm">Cargando caja...</p>;

  if (error || !summary) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
        <p className="text-sm text-muted-foreground">
          No se pudo cargar la caja. Revisá tu conexión — o abrí la Caja con conexión una vez en este equipo para guardar el último estado y poder seguir sin red.
        </p>
        <button onClick={load} className="text-sm font-medium text-primary underline">Reintentar</button>
      </div>
    );
  }

  const methods = sortedMethods(summary.byMethod);
  const ingresosTotal = movements.filter((m) => m.kind === "ingreso").reduce((s, m) => s + m.amount, 0);
  const retirosTotal = movements.filter((m) => m.kind === "retiro").reduce((s, m) => s + m.amount, 0);
  const shiftCrossedMidnight = !!shift && arDayKey(shift.opened_at) !== arDayKey(new Date());
  const shiftDays = shift
    ? Math.max(1, Math.ceil((Date.now() - new Date(shift.opened_at).getTime()) / 86_400_000))
    : 0;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-xl font-semibold">Caja</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          {viewAll
            ? `Consolidado · cobros desde ${fmtDateTime(summary.since)}`
            : shift
              ? `Turno abierto desde ${fmtDateTime(shift.opened_at)}${shift.cash_box_name ? ` · ${shift.cash_box_name}` : ""}`
              : `Cobros desde ${fmtDateTime(summary.since)} (último cierre de caja)`}
        </p>
        {boxes.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {boxes.map((b) => {
              const active = !viewAll && (selectedBox || null) === (b.id || null);
              return (
                <button
                  key={b.id || "default"}
                  type="button"
                  onClick={() => selectBox(b.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
                >
                  {b.name}
                  {b.openShift && <span className="inline-block w-1.5 h-1.5 rounded-full bg-current" />}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setViewAll(true)}
              className={`inline-flex items-center rounded-full px-3 py-1.5 text-xs font-medium ${viewAll ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
            >
              Consolidado
            </button>
          </div>
        )}
      </div>

      {msg && (
        <p className={`text-sm rounded-lg px-3 py-2 ${msg.includes("Caja cerrada") || msg.includes("abierta") || msg.includes("abierto") || msg.includes("registrado") || msg.includes("impresora") || msg.includes("encolada") || msg.includes("encolado") ? "text-green-600 bg-green-50" : "text-red-600 bg-red-50"}`}>
          {msg}
        </p>
      )}

      {(staleAt != null || pendingCashCount > 0 || pendingSales.count > 0) && (
        <p className="text-xs rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-800">
          📴{" "}
          {staleAt != null
            ? `Sin conexión: mostraba los datos guardados de las ${new Date(staleAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })} en este equipo.`
            : "Cambios de caja pendientes de sincronizar en este equipo."}{" "}
          {pendingCashCount > 0 &&
            `${pendingCashCount} acción${pendingCashCount === 1 ? "" : "es"} de caja encolada${pendingCashCount === 1 ? "" : "s"}: se aplica${pendingCashCount === 1 ? "" : "n"} al reconectar. `}
          {pendingSales.count > 0 &&
            `Efectivo ya cobrado offline: +${money(pendingSales.total)} en ${pendingSales.count} venta${pendingSales.count === 1 ? "" : "s"} (incluido en el estimado).`}
        </p>
      )}

      {handoverDone && !shift && (
        <div className="border border-primary/30 bg-primary/5 rounded-xl p-4 space-y-3">
          <div>
            <h3 className="font-medium text-sm">Turno entregado a {handoverDone.name} ✓</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Contado: {money(handoverDone.amount)}. Que verifique el conteo al abrir.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" onClick={() => setHandoverDone(null)}>
              Después
            </Button>
            <Button type="button" onClick={handleOpenNext} disabled={openingNext}>
              {openingNext ? "Abriendo..." : `Abrir turno (${money(handoverDone.amount)})`}
            </Button>
          </div>
        </div>
      )}

      {viewAll ? null : shift ? (
        <div className="border border-primary/30 rounded-xl p-4 bg-card space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-medium text-sm">Turno abierto</h3>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-full bg-green-100 text-green-700">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-current" /> Abierta
            </span>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
            <div className="rounded-lg bg-muted/50 px-3 py-2 min-w-0">
              <dt className="text-[10px] text-muted-foreground uppercase tracking-wide">Abierta por</dt>
              <dd className="font-medium truncate">{shift.opened_by_name || "—"}</dd>
            </div>
            <div className="rounded-lg bg-muted/50 px-3 py-2 min-w-0">
              <dt className="text-[10px] text-muted-foreground uppercase tracking-wide">Apertura</dt>
              <dd className="font-medium tabular-nums">{fmtDateTime(shift.opened_at)}</dd>
            </div>
            <div className="rounded-lg bg-muted/50 px-3 py-2 min-w-0">
              <dt className="text-[10px] text-muted-foreground uppercase tracking-wide">Monto inicial</dt>
              <dd className="font-medium tabular-nums">{money(shift.opening_amount)}</dd>
            </div>
          </dl>
          {shiftCrossedMidnight && (
            <p className="text-xs rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-800">
              ⚠️ Este turno arrancó {shiftDays > 1 ? `hace ${shiftDays} días` : "ayer"} ({fmtDateTime(shift.opened_at)}): la plata
              de días anteriores sigue en este cajón y podés verla discriminada por día acá
              abajo. Conviene cerrar el día antes de seguir; si preferís, podés cerrar después
              igual — el período queda registrado.
            </p>
          )}
          <div className="rounded-xl bg-primary/5 border border-primary/20 px-4 py-3 text-center">
            <p className="text-[11px] text-muted-foreground uppercase tracking-wide">Efectivo esperado en cajón</p>
            <p className="font-display text-3xl font-bold tabular-nums">{money(disponible)}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5">sólo efectivo · incluye fondo, ventas y movimientos</p>
            {pendingSales.total > 0 && (
              <p className="text-[11px] font-medium text-amber-700 mt-1">
                Estimado con ventas offline pendientes: {money(estimatedDisponible)}
              </p>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Button type="button" variant="outline" onClick={() => { setMovKind("ingreso"); setMovAmount(""); setMovReason(""); setMovCategory(""); }}>
              + Ingresar
            </Button>
            <Button type="button" variant="outline" onClick={() => { setMovKind("retiro"); setMovAmount(""); setMovReason(""); setMovCategory(""); }}>
              − Retirar
            </Button>
            <Button type="button" onClick={openPreClose}>
              🔒 Cerrar caja
            </Button>
          </div>
          {boxes.length > 1 && (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => { setTransferTo(""); setTransferAmount(""); setTransferReason(""); setShowTransfer(true); }}
            >
              ⇄ Traspasar efectivo a otra caja
            </Button>
          )}
        </div>
      ) : (
        <div className="border border-border rounded-xl p-4 bg-card space-y-3">
          <div>
            <h3 className="font-medium text-sm">Abrir caja</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Registrá el fondo inicial en efectivo: las ventas y movimientos del turno se cuentan desde la apertura.
            </p>
            {closings.length > 0 && closings[0].cash_declared != null && (
              <p className="text-xs text-muted-foreground mt-1">
                El turno anterior contó {money(closings[0].cash_declared)} — verificalo al abrir.
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">$</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={openingAmount}
              onChange={(e) => setOpeningAmount(e.target.value)}
              placeholder="Monto inicial en efectivo"
              aria-label="Monto inicial en efectivo"
              className="flex-1 min-w-0 h-10 rounded-md border border-input bg-background px-3 text-sm"
            />
            <Button type="button" onClick={handleOpen} disabled={opening}>
              {opening ? "Abriendo..." : "Abrir caja"}
            </Button>
          </div>
          <p className="text-[10px] text-muted-foreground">
            Opcional: sin turno abierto podés seguir cerrando la caja como hasta ahora (período desde el último cierre).
          </p>
        </div>
      )}

      <div className="border border-border rounded-xl p-4 bg-card flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-medium text-sm">Exigir caja abierta para cobrar</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Prendido: el Mostrador y el cierre de mesa rechazan cobrar sin turno abierto.
          </p>
        </div>
        <Switch
          checked={requireShift}
          onCheckedChange={handleRequireToggle}
          disabled={requireSaving}
          aria-label="Exigir caja abierta para cobrar"
        />
      </div>

      {boxes.some((b) => b.id) && (
        <div className="border border-border rounded-xl p-4 bg-card space-y-3">
          <div>
            <h3 className="font-medium text-sm">Cajas (puestos de cobro)</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Cada caja abre su turno, arquea y cierra su Z. Máximo 5 activas.
            </p>
          </div>
          <div className="space-y-1.5">
            {boxes.map((b) => (
              <div key={b.id || "default"} className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate">
                  <span className="font-medium">{b.name}</span>
                  {b.isDefault && <span className="text-[11px] text-muted-foreground"> · principal</span>}
                  <span className="text-[11px] text-muted-foreground"> · {b.openShift ? "abierta" : "cerrada"}</span>
                </span>
                <span className="flex items-center gap-1.5 flex-shrink-0">
                  <button
                    type="button"
                    className="text-xs font-medium text-primary underline"
                    onClick={() => {
                      const next = window.prompt("Nombre de la caja", b.name)?.trim();
                      if (next && next !== b.name) void handlePatchBox(b.id || "", { name: next.slice(0, 40) });
                    }}
                  >
                    Renombrar
                  </button>
                  {!b.isDefault && (
                    <button
                      type="button"
                      className="text-xs font-medium text-primary underline"
                      onClick={() => void handlePatchBox(b.id || "", { active: !b.active })}
                    >
                      {b.active ? "Desactivar" : "Activar"}
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newBoxName}
              onChange={(e) => setNewBoxName(e.target.value)}
              placeholder="Nueva caja (ej: Barra)"
              aria-label="Nueva caja"
              maxLength={40}
              className="flex-1 min-w-0 h-9 rounded-md border border-input bg-background px-2.5 text-sm"
            />
            <Button type="button" size="sm" variant="outline" onClick={handleCreateBox} disabled={creatingBox}>
              {creatingBox ? "Creando..." : "+ Caja"}
            </Button>
          </div>
        </div>
      )}

      <div className="border border-border rounded-xl p-4 bg-card">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-medium text-sm">{viewAll ? "Consolidado" : shift ? "Ventas del turno" : "Cierre actual"}</h3>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{summary.ordersCount} cobros</span>
            <button
              type="button"
              onClick={() => setShowSnapshot(true)}
              title="Vista parcial sin cerrar (X)"
              className="text-xs font-medium text-primary underline"
            >
              👁 Vista parcial
            </button>
          </div>
        </div>
         <div className="rounded-xl bg-primary/5 border border-primary/20 px-4 py-3 text-center mb-3">
           <p className="text-[11px] text-muted-foreground uppercase tracking-wide">
             {shift ? "Cobrado del turno" : "Cobrado del período"}
           </p>
           <p className="font-display text-2xl font-bold tabular-nums">{money(summary.netTotal)}</p>
           <p className="text-[10px] text-muted-foreground mt-0.5">todos los medios de pago · incluye señas cobradas</p>
         </div>
         {/* Puente vendido vs. cobrado: la plata que se vendió en el período y
             todavía no tiene registro de cobro (efectivo a cobrar al entregar,
             transferencia sin acreditar, fiado) deja de ser una diferencia
             misteriosa entre vistas. */}
         {typeof summary.soldNet === "number" && Math.abs(summary.soldNet - summary.netTotal) >= 1 && (
           <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 mb-3 space-y-1">
             <div className="flex justify-between text-sm">
               <span className="text-muted-foreground">Vendido en el período (fecha de venta)</span>
               <span className="tabular-nums font-medium">{money(summary.soldNet)}</span>
             </div>
             <div className="flex justify-between text-sm">
               <span className="text-muted-foreground">Cobrado en el período (fecha de cobro)</span>
               <span className="tabular-nums font-medium">{money(summary.netTotal)}</span>
             </div>
             <div className="flex justify-between text-sm border-t border-border pt-1">
               <span className="text-muted-foreground">Vendido y aún sin cobrar</span>
               <span className="tabular-nums font-bold">{money(Math.max(0, round2(summary.soldNet - summary.netTotal)))}</span>
             </div>
           </div>
         )}
        {/* Desglose por día del período (turno que cruzó la medianoche): la
            plata de ayer y de hoy, discriminada, sin cerrar nada. */}
        {Array.isArray(summary.byDay) && summary.byDay.length > 1 && (
          <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 mb-3 space-y-1">
            <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Cobrado por día</p>
            {summary.byDay.map((d) => (
              <div key={d.day} className="flex justify-between text-sm">
                <span className="text-muted-foreground tabular-nums">
                  {d.day.slice(8)}/{d.day.slice(5, 7)}
                  {d.day === arDayKey(new Date()) ? " · hoy" : ""}
                </span>
                <span className="tabular-nums">
                  <span className="font-medium">{money(d.net)}</span>
                  <span className="text-[11px] text-muted-foreground"> · efectivo {money(d.cash)}</span>
                </span>
              </div>
            ))}
          </div>
        )}
        {(summary.refundsTotal || 0) > 0 && (
          <div className="flex justify-between text-sm mb-2">
            <span className="text-muted-foreground">↩️ Reembolsos del período (ya restados del cobrado)</span>
            <span className="tabular-nums font-medium text-red-600">-{money(summary.refundsTotal)}</span>
          </div>
        )}
        {methods.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {shift ? "Sin cobros desde la apertura." : "Sin cobros desde el último cierre."}
          </p>
        ) : (
          <div className="space-y-2">
            {methods.map(([m, d]) => (
              <div key={m} className="space-y-1">
                <div className="flex justify-between text-sm">
                  <span className={m === "efectivo" ? "font-medium" : "text-muted-foreground"}>
                    {CASH_METHOD_LABELS[m] || m} <span className="text-xs text-muted-foreground">({d.count})</span>
                  </span>
                  <span className={`tabular-nums ${m === "efectivo" ? "font-medium" : ""}`}>{money(d.total)}</span>
                </div>
                {m === "transferencia" && Array.isArray(summary.transferByAccount) && summary.transferByAccount.length > 0 && (
                  <div className="pl-3 space-y-0.5">
                    {summary.transferByAccount.map((a) => (
                      <div key={a.accountId} className="flex justify-between text-[11px] text-muted-foreground">
                        <a href={`/vendor/dashboard?tab=bancos&account=${encodeURIComponent(a.accountId)}`} title="Ver el libro de esta cuenta en Finanzas → Bancos" className="hover:underline">
                          ↳ {a.label} <span className="text-[10px]">({a.count})</span>
                        </a>
                        <span className="tabular-nums">{money(a.total)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <p className="text-[10px] text-muted-foreground mt-2">
           Mercado Pago, Transferencia, Tarjeta y Mixto se listan informativos: no entran al cajón (se acreditan aparte).
         </p>
        {(summary.senasCount || 0) > 0 && (
          <p className="text-xs text-muted-foreground mt-2">
            + {money(summary.senasTotal)} en señas cobradas con saldo pendiente (ya están en el cajón)
          </p>
        )}
        {(summary.depositsCount || 0) > 0 && (
          <div className="mt-2 space-y-1">
            <p className="text-xs font-medium text-muted-foreground">
              Señas cobradas (turnos/consultas): {money(summary.depositsTotal)}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(summary.depositsByMethod || {}).map(([m, d]) => (
                <span key={m} className="text-[11px] rounded-md bg-muted px-1.5 py-0.5">
                  {CASH_METHOD_LABELS[m] || m} {money(d.total)} <span className="text-muted-foreground">({d.count})</span>
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="border-t border-border mt-3 pt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
          <div>
            <p className="text-sm font-bold tabular-nums">{money(summary.netTotal)}</p>
            <p className="text-[10px] text-muted-foreground">Total vendido</p>
          </div>
          <div>
            <p className="text-sm font-bold tabular-nums">{money(summary.cashTotal)}</p>
            <p className="text-[10px] text-muted-foreground">Efectivo ventas</p>
          </div>
          <div>
            <p className="text-sm font-bold tabular-nums">{money(summary.avgTicket)}</p>
            <p className="text-[10px] text-muted-foreground">Ticket prom.</p>
          </div>
          <div>
            <p className="text-sm font-bold tabular-nums">{summary.discountsTotal > 0 ? `-${money(summary.discountsTotal)}` : money(0)}</p>
            <p className="text-[10px] text-muted-foreground">Desc. efectivo</p>
          </div>
        </div>
        {/* Descuentos otorgados, por concepto: mismos criterios que
            Estadísticas y los reportes (helper compartido). Antes la Caja
            solo veía el descuento en efectivo. */}
        {summary.discounts && activeDiscountConcepts(summary.discounts).length > 0 && (
          <div className="border-t border-border mt-3 pt-3">
            <p className="text-[11px] font-medium text-muted-foreground mb-2">Descuentos otorgados del período</p>
            <div className="space-y-1">
              {activeDiscountConcepts(summary.discounts).map((c) => (
                <div key={c.key} className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{c.label}</span>
                  <span className="tabular-nums font-medium">-{money(c.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between text-sm border-t border-border pt-1">
                <span className="text-muted-foreground">Total descuentos</span>
                <span className="tabular-nums font-bold">-{money(summary.discounts.total)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Precio de lista (sin descuentos)</span>
                <span className="tabular-nums font-bold">{money(summary.grossAll ?? summary.grossTotal)}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {!viewAll && (
        <>
      <div className="border border-border rounded-xl p-4 bg-card">
        <h3 className="font-medium text-sm mb-3">Egresos del turno</h3>
        <div className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Retiros manuales</span>
            <span className="tabular-nums text-red-600">-{money(retirosTotal)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Gastos (manual + compras) <span className="text-xs">({summary.egresosGastosCount || 0})</span></span>
            <span className="tabular-nums text-red-600">-{money(summary.egresosGastos || 0)}</span>
          </div>
          <div className="border-t border-border pt-2 flex justify-between font-bold">
            <span>Total egresos</span>
            <span className="tabular-nums text-red-600">-{money(retirosTotal + (summary.egresosGastos || 0))}</span>
          </div>
        </div>
        <p className="text-[10px] text-muted-foreground mt-2">
          Los retiros categorizados ya estan en Gastos y no se duplican. Los gastos pagados en efectivo bajan el efectivo esperado del cajon.
        </p>
      </div>

      <div className="rounded-xl bg-primary/5 border border-primary/20 px-4 py-3 text-center">
        <p className="text-[11px] text-muted-foreground uppercase tracking-wide">Resultado del turno</p>
        <p className="font-display text-2xl font-bold tabular-nums">{money(summary.netTotal - (retirosTotal + (summary.egresosGastos || 0)))}</p>
        <p className="text-[10px] text-muted-foreground mt-0.5">ventas (todos los medios) - egresos</p>
      </div>
        </>
      )}

      {shift && movements.length > 0 && (
        <div className="border border-border rounded-xl p-4 bg-card">
          <h3 className="font-medium text-sm mb-3">Movimientos del turno</h3>
          <div className="space-y-2">
            {movements.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium truncate">
                    <span className={m.kind === "ingreso" ? "text-green-600" : "text-red-600"}>
                      {m.kind === "ingreso" ? "+" : "−"}
                    </span>{" "}
                    {m.reason}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {fmtDateTime(m.created_at)}
                    {m.created_by_name ? ` · ${m.created_by_name}` : ""}
                    {(m as any).pending ? " · 📴 encolado" : ""}
                  </p>
                </div>
                <span className={`font-bold tabular-nums flex-shrink-0 ${m.kind === "ingreso" ? "text-green-600" : "text-red-600"}`}>
                  {m.kind === "ingreso" ? "+" : "−"}{money(m.amount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {!shift && (
        <div className="border border-border rounded-xl p-4 bg-card">
          <h3 className="font-medium text-sm mb-1">Arqueo</h3>
          <p className="text-xs text-muted-foreground mb-3">
            Contá el efectivo de la caja (obligatorio para cerrar): el sistema espera {money(summary.cashTotal)}.
          </p>
          <div className="flex items-center gap-2 mb-2">
            <span className="text-sm text-muted-foreground">$</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={cashDeclared}
              onChange={(e) => setCashDeclared(e.target.value)}
              placeholder="Conteo físico"
              aria-label="Conteo físico de efectivo"
              className="flex-1 min-w-0 h-10 rounded-md border border-input bg-background px-3 text-sm"
            />
          </div>
          {difference != null && (
            <p className={`text-sm font-semibold mb-3 ${difference === 0 ? "text-green-600" : "text-red-600"}`}>
              {difference === 0
                ? "✓ Cuadra con el sistema"
                : `${difference > 0 ? "Sobra" : "Falta"} ${money(Math.abs(difference))}`}
            </p>
          )}
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notas del cierre (opcional)"
            aria-label="Notas del cierre"
            rows={2}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm mb-3 resize-none"
          />
          <Button
            className="w-full"
            onClick={handleClose}
            disabled={saving || declared == null || declared < 0}
          >
            {saving ? "Cerrando..." : declared == null ? "🔒 Contá el efectivo para cerrar" : "🔒 Cerrar caja (Z)"}
          </Button>
          <p className="text-[10px] text-muted-foreground mt-2 text-center">
            Congela los cobros de este período y arranca uno nuevo desde ahora.
          </p>
        </div>
      )}

      <div className="border border-border rounded-xl p-4 bg-card">
        <h3 className="font-medium text-sm mb-1">Reporte por rango</h3>
        <p className="text-xs text-muted-foreground mb-3">
          Consolidado de cierres (estilo ZZ) para archivar o llevar al contador.
        </p>
        <div className="grid grid-cols-2 gap-2 mb-2">
          <div className="min-w-0">
            <label className="text-xs text-muted-foreground">Desde</label>
            <input
              type="date"
              value={repFrom}
              onChange={(e) => setRepFrom(e.target.value)}
              className="mt-1 w-full h-10 rounded-md border border-input bg-background px-2 text-sm min-w-0"
            />
          </div>
          <div className="min-w-0">
            <label className="text-xs text-muted-foreground">Hasta</label>
            <input
              type="date"
              value={repTo}
              onChange={(e) => setRepTo(e.target.value)}
              className="mt-1 w-full h-10 rounded-md border border-input bg-background px-2 text-sm min-w-0"
            />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Button type="button" variant="outline" onClick={loadReport} disabled={repLoading}>
            {repLoading ? "Cargando..." : "Ver resumen"}
          </Button>
          <a
            href={`/vendor/cierres/reporte?from=${encodeURIComponent(repFrom)}&to=${encodeURIComponent(repTo)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button type="button" variant="outline" className="w-full">📄 A4</Button>
          </a>
          <div className="grid grid-cols-2 gap-2">
            <a
              href={`/api/vendor/cash-closing/report?from=${encodeURIComponent(repFrom)}&to=${encodeURIComponent(repTo)}&format=xlsx`}
            >
              <Button type="button" variant="outline" size="sm" className="w-full">XLSX</Button>
            </a>
            <a
              href={`/api/vendor/cash-closing/report?from=${encodeURIComponent(repFrom)}&to=${encodeURIComponent(repTo)}&format=csv`}
            >
              <Button type="button" variant="outline" size="sm" className="w-full">CSV</Button>
            </a>
          </div>
        </div>
        {report && (
          <div className="mt-3 rounded-lg bg-muted/50 px-3 py-2 text-sm space-y-0.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">{report.count} cierres · {report.orders} pedidos</span>
              <span className="font-bold tabular-nums">{money(report.net)}</span>
            </div>
            {(Number(report.sobra) > 0 || Number(report.falta) > 0) && (
              <p className="text-xs text-muted-foreground">
                {Number(report.sobra) > 0 && `Sobra ${money(report.sobra)}`}
                {Number(report.sobra) > 0 && Number(report.falta) > 0 && " · "}
                {Number(report.falta) > 0 && `Falta ${money(report.falta)}`}
              </p>
            )}
            {Number(report.adjustmentsCount) > 0 && (
              <p className="text-xs text-muted-foreground">
                Incluye {report.adjustmentsCount} ajuste{report.adjustmentsCount === 1 ? "" : "s"} post-cierre:{" "}
                {money(report.adjustmentsTotal)}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Saldo de inicio de actividades (histórico, no participa del arqueo). */}
      <OpeningBalanceSection canEdit={canEditMoney} />

      <div className="border border-border rounded-xl bg-card overflow-hidden">
        <button
          onClick={() => setShowHistory((v) => !v)}
          className="w-full flex items-center justify-between px-4 py-3 text-sm font-medium"
          aria-expanded={showHistory}
        >
          <span>Historial de cierres {closings.length > 0 && `(${closings.length})`}</span>
          <span className="text-muted-foreground">{showHistory ? "▲" : "▼"}</span>
        </button>
        {showHistory && (
          <div className="px-4 pb-4 space-y-2">
            {closings.length === 0 ? (
              <p className="text-sm text-muted-foreground">Todavía no cerraste la caja.</p>
            ) : (
              closings.map((c) => {
                const diff = c.cash_difference != null ? Number(c.cash_difference) : null;
                const adjustments = Array.isArray(c.adjustments) ? c.adjustments : [];
                const hasAdj = adjustments.length > 0;
                // Con ajustes, el semáforo del arqueo se lee sobre el esperado
                // corregido; el Z original sigue mostrando sus números.
                const diffShown =
                  c.adjusted_cash_difference != null
                    ? Number(c.adjusted_cash_difference)
                    : diff;
                return (
                  <div key={c.id} className="border border-border rounded-lg p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">{fmtDateTime(c.closed_at)}</p>
                        <p className="text-xs text-muted-foreground">
                          Desde {fmtDateTime(c.since)} · {c.orders_count} pedidos
                          {c.cash_box_name ? ` · ${c.cash_box_name}` : ""}
                          {c.period_days != null && c.period_days > 1 ? ` · abarca ${c.period_days} días` : ""}
                        </p>
                        {c.opened_at != null && (
                          <p className="text-xs text-muted-foreground">
                            Turno{c.opened_by_name ? ` de ${c.opened_by_name}` : ""} · inicial {money(c.opening_amount)}
                            {c.handed_to ? ` → entregado a ${c.handed_to}` : ""}
                          </p>
                        )}
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="font-bold tabular-nums">
                          {money(hasAdj ? c.adjusted_net_total ?? c.net_total : c.net_total)}
                        </p>
                        {hasAdj && (
                          <p className="text-[10px] text-muted-foreground tabular-nums">
                            Z: {money(c.net_total)}
                          </p>
                        )}
                        {diffShown != null && diffShown !== 0 && (
                          <p className={`text-xs font-medium ${diffShown > 0 ? "text-green-600" : "text-red-600"}`}>
                            {diffShown > 0 ? "sobra" : "falta"} {money(Math.abs(diffShown))}
                            {hasAdj ? " (con ajustes)" : ""}
                          </p>
                        )}
                      </div>
                    </div>
                    {hasAdj && (
                      <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs space-y-0.5">
                        <p className="font-medium text-amber-800">
                          🔧 Ajustes post-cierre: {Number(c.adjustment_total) >= 0 ? "+" : "−"}
                          {money(Math.abs(Number(c.adjustment_total) || 0))}
                        </p>
                        {adjustments.map((a) => (
                          <p key={a.id} className="text-amber-900/80 break-words">
                            {a.amount >= 0 ? "+" : "−"}
                            {money(Math.abs(a.amount))} · {CASH_METHOD_LABELS[a.method] || a.method} · {a.reason}
                            {a.order_id && (
                              <span className="ml-1 rounded bg-amber-100 px-1 font-medium">
                                🧾 {a.kind === "venta_duplicada" ? "anuló" : "cargó"}{" "}
                                {a.order_number ? `Venta N°${a.order_number}` : "una venta"}
                              </span>
                            )}
                            <span className="text-amber-900/60">
                              {" "}
                              ({fmtDateTime(a.created_at)}
                              {a.created_by_name ? ` · ${a.created_by_name}` : ""})
                            </span>
                          </p>
                        ))}
                        {c.cash_declared != null && (
                          <p className="text-amber-900/80">
                            Contado {money(c.cash_declared)} · esperado con ajustes{" "}
                            {money(c.adjusted_expected_cash ?? c.expected_cash)} ·{" "}
                            {diffShown == null || diffShown === 0
                              ? "cuadra ✓"
                              : `${diffShown > 0 ? "sobra" : "falta"} ${money(Math.abs(diffShown))}`}
                          </p>
                        )}
                      </div>
                    )}
                    {c.notes && (
                      <p className="text-xs text-muted-foreground mt-1.5 break-words">"{c.notes}"</p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handlePrint(c.id)}
                        disabled={printingId === c.id}
                      >
                        🖨️ {printingId === c.id ? "Enviando..." : "Imprimir"}
                      </Button>
                      <a href={`/vendor/cierre/${c.id}`} target="_blank" rel="noopener noreferrer">
                        <Button variant="outline" size="sm">
                          📄 A4
                        </Button>
                      </a>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setAdjClosing(c)}
                        title="Corregir una venta sin registrar, duplicada o con el medio de pago equivocado"
                      >
                        🔧 Ajuste post-cierre
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {showTransfer && (
        <div className="fixed inset-0 z-[70] bg-black/50 flex items-end sm:items-center justify-center sm:p-4" onClick={() => !transferSaving && setShowTransfer(false)}>
          <div className="bg-card rounded-t-2xl sm:rounded-2xl p-5 w-full max-w-sm space-y-3" onClick={(e) => e.stopPropagation()}>
            <div>
              <h3 className="font-display text-lg font-semibold">Traspasar efectivo</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Desde {shift?.cash_box_name || "esta caja"} (disponible {money(disponible)}) a otra caja abierta.
              </p>
            </div>
            <select
              value={transferTo}
              onChange={(e) => setTransferTo(e.target.value)}
              aria-label="Caja destino"
              className="w-full h-10 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">Elegí la caja destino</option>
              {boxes
                .filter((b) => b.id && b.id !== (shift?.cash_box_id || selectedBox))
                .map((b) => (
                  <option key={b.id} value={b.id || ""}>
                    {b.name}{b.openShift ? "" : " (turno cerrado)"}
                  </option>
                ))}
            </select>
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">$</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={transferAmount}
                onChange={(e) => setTransferAmount(e.target.value)}
                placeholder="Monto a traspasar"
                aria-label="Monto del traspaso"
                className="flex-1 min-w-0 h-10 rounded-md border border-input bg-background px-3 text-sm"
              />
            </div>
            <input
              type="text"
              value={transferReason}
              onChange={(e) => setTransferReason(e.target.value)}
              placeholder="Motivo (ej: cambio a Mesas)"
              aria-label="Motivo del traspaso"
              maxLength={140}
              className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" onClick={() => setShowTransfer(false)} disabled={transferSaving}>
                Cancelar
              </Button>
              <Button type="button" onClick={handleTransfer} disabled={transferSaving}>
                {transferSaving ? "Guardando..." : "Traspasar"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showSnapshot && (
        <div className="fixed inset-0 z-[70] bg-black/50 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setShowSnapshot(false)}>
          <div className="bg-card rounded-t-2xl sm:rounded-2xl p-5 w-full max-w-lg space-y-4 max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div>
              <h3 className="font-display text-lg font-semibold">Vista parcial (X)</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Foto del momento: no cierra la caja ni congela nada.
              </p>
            </div>
            <div className="rounded-xl border border-border p-3 space-y-1.5 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Período desde</span>
                <span className="tabular-nums">{fmtDateTime(summary.since)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Pedidos</span>
                <span className="tabular-nums">{summary.ordersCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Neto cobrado</span>
                <span className="tabular-nums font-medium">{money(summary.netTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Efectivo ventas</span>
                <span className="tabular-nums">{money(summary.cashTotal)}</span>
              </div>
              {shift && (
                <>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Fondo inicial</span>
                    <span className="tabular-nums">{money(shift.opening_amount)}</span>
                  </div>
                  <div className="flex justify-between font-bold">
                    <span>Esperado ahora</span>
                    <span className="tabular-nums">{money(disponible)}</span>
                  </div>
                </>
              )}
            </div>
            {methods.length > 0 && (
              <div className="rounded-xl border border-border p-3 space-y-1.5 text-sm">
                {methods.map(([m, d]) => (
                  <div key={m} className="space-y-0.5">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        {CASH_METHOD_LABELS[m] || m} <span className="text-xs">({d.count})</span>
                      </span>
                      <span className="tabular-nums">{money(d.total)}</span>
                    </div>
                    {m === "transferencia" && Array.isArray(summary.transferByAccount) && summary.transferByAccount.length > 0 && (
                      <div className="pl-3 space-y-0.5">
                        {summary.transferByAccount.map((a) => (
                          <div key={a.accountId} className="flex justify-between text-[11px] text-muted-foreground">
                            <span>↳ {a.label} ({a.count})</span>
                            <span className="tabular-nums">{money(a.total)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" onClick={() => setShowSnapshot(false)}>
                Cerrar vista
              </Button>
              <Button type="button" onClick={handlePrintSnapshot} disabled={printingSnapshot}>
                {printingSnapshot ? "Enviando..." : "🖨️ Imprimir X"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {movKind && (
        <div className="fixed inset-0 z-[70] bg-black/50 flex items-end sm:items-center justify-center p-4" onClick={() => !movSaving && setMovKind(null)}>
          <div className="bg-card rounded-2xl p-5 w-full max-w-sm space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-display text-lg font-semibold">
              {movKind === "ingreso" ? "+ Ingresar efectivo" : "− Retirar efectivo"}
            </h3>
            {movKind === "retiro" && disponible != null && (
              <p className="text-xs text-muted-foreground">Disponible: {money(disponible)}</p>
            )}
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">$</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={movAmount}
                onChange={(e) => setMovAmount(e.target.value)}
                placeholder="Monto"
                aria-label="Monto del movimiento"
                className="flex-1 min-w-0 h-10 rounded-md border border-input bg-background px-3 text-sm"
              />
            </div>
            <input
              type="text"
              value={movReason}
              onChange={(e) => setMovReason(e.target.value)}
              placeholder={movKind === "ingreso" ? "Motivo (ej: cambio, fondo extra)" : "Motivo (ej: pago proveedor, retiro parcial)"}
              aria-label="Motivo del movimiento"
              maxLength={140}
              className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm"
            />
            {movKind === "retiro" && (
              <div>
                <label className="text-xs text-muted-foreground">Categoría de gasto (opcional)</label>
                <select
                  value={movCategory}
                  onChange={(e) => setMovCategory(e.target.value)}
                  className="mt-1 w-full h-10 rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="">Sin categoría — no es gasto</option>
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                {movCategory && (
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Va al libro de Gastos como {movCategory}.
                  </p>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" onClick={() => setMovKind(null)} disabled={movSaving}>
                Cancelar
              </Button>
              <Button type="button" onClick={handleMovement} disabled={movSaving}>
                {movSaving ? "Guardando..." : "Confirmar"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showPreClose && shift && (
        <div className="fixed inset-0 z-[70] bg-black/50 flex items-end sm:items-center justify-center sm:p-4" onClick={() => !saving && setShowPreClose(false)}>
          <div className="bg-card rounded-t-2xl sm:rounded-2xl p-5 w-full max-w-lg space-y-4 max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-semibold">Cerrar caja</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Período: {fmtDateTime(shift.opened_at)} → ahora
                  {shift.cash_box_name ? ` · ${shift.cash_box_name}` : ""}
                  {shiftDays > 1 ? ` · abarca ${shiftDays} días` : ""}
                  {shift.opened_by_name ? ` · abierta por ${shift.opened_by_name}` : ""}
                </p>
              </div>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground flex-shrink-0">
                Paso {preStep} de 2
              </span>
            </div>

            {preStep === 1 ? (
              <>
                <div className="rounded-xl border border-border p-3 space-y-1.5 text-sm">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Resumen</p>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Total vendido del turno ({summary.ordersCount} cobros)</span>
                    <span className="tabular-nums font-medium">{money(summary.netTotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Monto inicial</span>
                    <span className="tabular-nums">{money(shift.opening_amount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Efectivo del turno</span>
                    <span className="tabular-nums">{money(summary.cashTotal)}</span>
                  </div>
                  {(summary.senasCount || 0) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Señas en efectivo</span>
                      <span className="tabular-nums">{money(summary.senasTotal)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Ingresos manuales</span>
                    <span className="tabular-nums text-green-600">+{money(ingresosTotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Retiros manuales</span>
                    <span className="tabular-nums text-red-600">−{money(retirosTotal)}</span>
                  </div>
                   <div className="flex justify-between">
                     <span className="text-muted-foreground">Gastos (manual + compras)</span>
                     <span className="tabular-nums text-red-600">-{money(summary.egresosGastos || 0)}</span>
                   </div>
                   <div className="flex justify-between">
                     <span className="text-muted-foreground">Resultado del turno</span>
                     <span className="tabular-nums font-medium">{money(summary.netTotal - (retirosTotal + (summary.egresosGastos || 0)))}</span>
                   </div>
               <div className="border-t border-border pt-1.5 flex justify-between font-bold">
                    <span>Efectivo esperado</span>
                    <span className="tabular-nums">{money(disponible)}</span>
                  </div>
                </div>

                <div className="rounded-xl border border-border p-3 space-y-1.5 text-sm">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Por método de pago</p>
                  {methods.length === 0 ? (
                    <p className="text-muted-foreground">Sin cobros en el turno.</p>
                  ) : (
                    methods.map(([m, d]) => (
                      <div key={m} className="space-y-0.5">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">
                            {CASH_METHOD_LABELS[m] || m} <span className="text-xs">({d.count})</span>
                          </span>
                          <span className="tabular-nums">{money(d.total)}</span>
                        </div>
                        {m === "transferencia" && Array.isArray(summary.transferByAccount) && summary.transferByAccount.length > 0 && (
                          <div className="pl-3 space-y-0.5">
                            {summary.transferByAccount.map((a) => (
                              <div key={a.accountId} className="flex justify-between text-[11px] text-muted-foreground">
                                <span>↳ {a.label} ({a.count})</span>
                                <span className="tabular-nums">{money(a.total)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <div>
                  <h4 className="font-medium text-sm mb-1">Conteo físico (obligatorio)</h4>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-sm text-muted-foreground">$</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      value={cashDeclared}
                      onChange={(e) => setCashDeclared(e.target.value)}
                      placeholder="Efectivo contado en el cajón"
                      aria-label="Conteo físico de efectivo"
                      className="flex-1 min-w-0 h-10 rounded-md border border-input bg-background px-3 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 mb-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-muted-foreground flex-shrink-0">Transf.</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        value={declaredTransfer}
                        onChange={(e) => setDeclaredTransfer(e.target.value)}
                        placeholder="Contado (opc.)"
                        aria-label="Declarado en transferencia"
                        className="flex-1 min-w-0 h-9 rounded-md border border-input bg-background px-2 text-sm"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-muted-foreground flex-shrink-0">Tarjeta</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        value={declaredCard}
                        onChange={(e) => setDeclaredCard(e.target.value)}
                        placeholder="Contado (opc.)"
                        aria-label="Declarado en tarjeta"
                        className="flex-1 min-w-0 h-9 rounded-md border border-input bg-background px-2 text-sm"
                      />
                    </div>
                  </div>
                  {difference != null && (
                    <p className={`text-sm font-semibold ${difference === 0 ? "text-green-600" : "text-red-600"}`}>
                      {difference === 0
                        ? "✓ Cuadra con el sistema"
                        : `${difference > 0 ? "Sobra" : "Falta"} ${money(Math.abs(difference))}`}
                    </p>
                  )}
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Notas del cierre (opcional)"
                    aria-label="Notas del cierre"
                    rows={2}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm mt-3 resize-none"
                  />
                </div>

                <p className="text-xs text-muted-foreground">
                  Revisá los números: si falta cargar algo (una venta, un movimiento), cancelá y hacelo antes de cerrar.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Button type="button" variant="outline" onClick={() => setShowPreClose(false)} disabled={saving}>
                    Cancelar
                  </Button>
                  <Button type="button" onClick={() => setPreStep(2)} disabled={declared == null || declared < 0}>
                    {declared == null ? "Contá para seguir" : "Revisar cierre →"}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 text-center space-y-1">
                  <p className="text-xs text-muted-foreground uppercase tracking-wide">Resultado del cierre</p>
                  <p className={`font-display text-2xl font-bold tabular-nums ${difference === 0 ? "text-green-600" : "text-red-600"}`}>
                    {difference == null || difference === 0
                      ? "Cuadra ✓"
                      : `${difference > 0 ? "Sobra" : "Falta"} ${money(Math.abs(difference))}`}
                  </p>
                  <div className="grid grid-cols-3 gap-2 pt-2 text-sm">
                    <div>
                      <p className="text-[10px] text-muted-foreground">Esperado</p>
                      <p className="font-bold tabular-nums">{money(disponible)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground">Contado</p>
                      <p className="font-bold tabular-nums">{money(declared)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground">Ventas</p>
                      <p className="font-bold tabular-nums">{money(summary.netTotal)}</p>
                    </div>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground text-center">
                  Al confirmar se congela el turno y se genera el Z. No se puede rectificar después.
                </p>
                <div>
                  <label className="text-xs text-muted-foreground">Entregar turno a (opcional)</label>
                  <select
                    value={handoverTo}
                    onChange={(e) => setHandoverTo(e.target.value)}
                    disabled={saving}
                    className="mt-1 w-full h-10 rounded-md border border-input bg-background px-2 text-sm"
                  >
                    <option value="">Sin receptor — cierre común</option>
                    {receivers.map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                    <option value="__free">Otra persona… (escribir nombre)</option>
                  </select>
                  {handoverTo === "__free" && (
                    <input
                      type="text"
                      value={handoverName}
                      onChange={(e) => setHandoverName(e.target.value)}
                      placeholder="Nombre de quien recibe"
                      maxLength={80}
                      disabled={saving}
                      className="mt-2 w-full h-10 rounded-md border border-input bg-background px-3 text-sm"
                    />
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button type="button" variant="outline" onClick={() => setPreStep(1)} disabled={saving}>
                    ← Volver
                  </Button>
                  <Button type="button" onClick={handleClose} disabled={saving}>
                    {saving ? "Cerrando..." : "🔒 Confirmar cierre"}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {adjClosing && (
        <CashAdjustmentModal
          closing={adjClosing}
          onClose={() => setAdjClosing(null)}
          onSaved={(message) => {
            setAdjClosing(null);
            setMsg(message);
            load();
          }}
        />
      )}
    </div>
  );
}
