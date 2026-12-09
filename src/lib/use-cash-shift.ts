"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CASH_BOX_CHANGED_EVENT,
  getActiveCashBoxId,
  setActiveCashBoxId,
  type CashBoxInfo,
} from "@/lib/cash-boxes";
import {
  applyPendingCashActions,
  cashBoxKeyFor,
  pendingCashSalesDelta,
  resolveCashVendorId,
} from "@/lib/cash-offline";
import { enqueueOfflineAction, isNetworkError } from "@/lib/offline-actions";
import { outboxList, type CashSnapshotPayload, type OutboxAction } from "@/lib/offline-db";
import { loadCashSnapshotFor, saveCashFromResponse } from "@/lib/offline-snapshot";

type ShiftInfo = {
  id: string;
  cash_box_id?: string | null;
  cash_box_name?: string | null;
  opened_at: string;
  opening_amount: number;
  opened_by: string | null;
  opened_by_name: string | null;
  status: "open" | "closed";
};

type MovementInfo = {
  id: string;
  kind: "ingreso" | "retiro";
  amount: number;
  reason: string;
  created_at: string;
  transfer_id?: string | null;
};

export type CashBoxWithShift = CashBoxInfo & {
  openShift: ShiftInfo | null;
};

/**
 * Estado del turno de caja (apertura + disponible en vivo) de la caja activa
 * de ESTE dispositivo (multi-caja). Poll cada 30s + refresh al volver a la
 * pestaña. Lo usan la pill del header, el Mostrador y Mesas.
 *
 * Offline: hidrata desde el snapshot IndexedDB de esta caja (guardado al
 * último GET bueno) y aplica encima las acciones de caja pendientes del
 * outbox (apertura/movimientos/cierre encolados en este equipo). Si nunca
 * hubo snapshot, queda fail-open como antes (sin turno conocido).
 */
export function useCashShift(enabled = true, pollMs = 30000, vendorId?: string | null) {
  const [basePayload, setBasePayload] = useState<CashSnapshotPayload | null>(null);
  const baseRef = useRef<CashSnapshotPayload | null>(null);
  const [pendingActions, setPendingActions] = useState<OutboxAction[]>([]);
  const [stale, setStale] = useState(false);
  const [snapshotAt, setSnapshotAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [cashBoxId, setCashBoxIdState] = useState<string | null>(() => getActiveCashBoxId());
  const cashBoxIdRef = useRef<string | null>(cashBoxId);
  cashBoxIdRef.current = cashBoxId;
  const vendorIdRef = useRef<string | null>(vendorId ?? null);
  vendorIdRef.current = vendorId ?? null;

  const applyBase = useCallback((payload: CashSnapshotPayload | null, at: number | null, isStale: boolean) => {
    baseRef.current = payload;
    setBasePayload(payload);
    setSnapshotAt(at);
    setStale(isStale);
  }, []);

  const loadPending = useCallback(async () => {
    const vid = resolveCashVendorId(vendorIdRef.current);
    if (!vid) {
      setPendingActions([]);
      return;
    }
    try {
      setPendingActions(await outboxList(vid));
    } catch {
      /* sin IDB: queda el último estado */
    }
  }, []);

  /** Hidrata el snapshot de la caja pedida si todavía no hay base. */
  const hydrateSnapshot = useCallback(
    async (boxId: string | null) => {
      if (baseRef.current) return;
      const vid = resolveCashVendorId(vendorIdRef.current);
      if (!vid) return;
      try {
        const snap = await loadCashSnapshotFor(vid, cashBoxKeyFor(boxId));
        if (snap && !baseRef.current) {
          const { cachedAt, ...payload } = snap;
          applyBase(payload, cachedAt, true);
          setLoading(false);
        }
      } catch {
        /* sin snapshot: se sigue con el fetch normal */
      }
    },
    [applyBase]
  );

  const refresh = useCallback(
    async (boxIdOverride?: string | null) => {
      const boxId = boxIdOverride !== undefined ? boxIdOverride : cashBoxIdRef.current;
      try {
        const qs = boxId ? `?cashBoxId=${encodeURIComponent(boxId)}` : "";
        const res = await fetch(`/api/vendor/cash-closing${qs}`);
        const d = await res.json().catch(() => null);
        if (res.ok && d && d.summary) {
          const payload = d as CashSnapshotPayload;
          const offlineNow = typeof navigator !== "undefined" && !navigator.onLine;
          applyBase(payload, Date.now(), offlineNow);
          const vid = resolveCashVendorId(vendorIdRef.current);
          // Online: este GET es la foto nueva de ESTA caja para el próximo corte.
          if (vid && !offlineNow) {
            saveCashFromResponse(vid, cashBoxKeyFor(boxId), payload);
          }
          if (typeof d.selectedCashBoxId === "string" || d.selectedCashBoxId === null) {
            // Si la caja guardada ya no existe en este comercio, adoptar la del server.
            if (boxId && d.selectedCashBoxId !== boxId) {
              setActiveCashBoxId(d.selectedCashBoxId);
              setCashBoxIdState(d.selectedCashBoxId);
            }
          }
        } else {
          await hydrateSnapshot(boxId);
        }
      } catch {
        /* sin red: snapshot de esta caja (si hay) + acciones pendientes */
        await hydrateSnapshot(boxId);
      } finally {
        setLoading(false);
        void loadPending();
      }
    },
    [applyBase, hydrateSnapshot, loadPending]
  );

  // Cambios de caja desde la pill (mismo dispositivo) o dividendos de storage.
  useEffect(() => {
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ cashBoxId?: string | null }>).detail;
      const next = detail?.cashBoxId ?? getActiveCashBoxId();
      if (next !== cashBoxIdRef.current) {
        setCashBoxIdState(next);
        void refresh(next);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === "portal659-active-caja") {
        const next = getActiveCashBoxId();
        if (next !== cashBoxIdRef.current) {
          setCashBoxIdState(next);
          void refresh(next);
        }
      }
    };
    window.addEventListener(CASH_BOX_CHANGED_EVENT, onChanged);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CASH_BOX_CHANGED_EVENT, onChanged);
      window.removeEventListener("storage", onStorage);
    };
  }, [refresh]);

  // El outbox cambió (encolado en otra pantalla o drenado por el sync):
  // re-aplicar el overlay sobre la misma foto base.
  useEffect(() => {
    const onOutbox = () => void loadPending();
    window.addEventListener("portal:outbox-changed", onOutbox);
    return () => window.removeEventListener("portal:outbox-changed", onOutbox);
  }, [loadPending]);

  const boxKey = cashBoxKeyFor(cashBoxId);

  const derived = useMemo(
    () => applyPendingCashActions(basePayload, pendingActions, boxKey),
    [basePayload, pendingActions, boxKey]
  );
  const salesDelta = useMemo(
    () => pendingCashSalesDelta(pendingActions, boxKey, basePayload),
    [pendingActions, boxKey, basePayload]
  );
  const estimatedDisponible =
    derived.disponible != null
      ? Math.round((derived.disponible + salesDelta.total) * 100) / 100
      : null;

  /**
   * Movimiento manual de efectivo (ingreso/retiro con motivo) en el turno de
   * la caja activa. Sin conexión queda encolado (scope caja) y se aplica
   * optimista vía overlay; al reconectar el sync lo registra una sola vez.
   */
  const recordMovement = useCallback(
    async (
      kind: "ingreso" | "retiro",
      amount: number,
      reason: string,
      category?: string
    ): Promise<{ ok: boolean; queued?: boolean; error?: string }> => {
      const baseEstimate = estimatedDisponible ?? derived.disponible;
      if (kind === "retiro" && baseEstimate != null && amount > baseEstimate) {
        return {
          ok: false,
          error: `No hay suficiente: disponible ${baseEstimate.toLocaleString("es-AR")}`,
        };
      }
      const body: Record<string, unknown> = { kind, amount, reason };
      if (category) body.category = category;
      // Turno provisorio local (apertura encolada): el servidor resuelve el
      // turno real por caja al sincronizar, en orden FIFO.
      if (derived.shift?.id && !String(derived.shift.id).startsWith("local-")) {
        body.shiftId = derived.shift.id;
      }
      if (cashBoxIdRef.current) body.cashBoxId = cashBoxIdRef.current;

      const vid = resolveCashVendorId(vendorIdRef.current);
      const enqueue = async (): Promise<{ ok: boolean; queued?: boolean; error?: string }> => {
        if (!vid) return { ok: false, error: "Sin conexión y sin contexto del comercio: no se puede guardar." };
        await enqueueOfflineAction({ vendorId: vid, scope: "caja", type: "cash_movement", payload: body });
        await loadPending();
        return { ok: true, queued: true };
      };

      if (typeof navigator !== "undefined" && !navigator.onLine && vid) return enqueue();
      try {
        const res = await fetch("/api/vendor/cash-closing/movement", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const d = await res.json().catch(() => null);
        if (res.ok && d?.ok) {
          await refresh();
          return { ok: true };
        }
        return { ok: false, error: d?.error || "No se pudo registrar el movimiento." };
      } catch (e) {
        if (vid && isNetworkError(e)) return enqueue();
        return { ok: false, error: "No se pudo registrar el movimiento. Revisá tu conexión." };
      }
    },
    [derived.disponible, derived.shift?.id, estimatedDisponible, loadPending, refresh]
  );

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    void hydrateSnapshot(cashBoxIdRef.current);
    void loadPending();
    refresh();
    const t = setInterval(() => refresh(), pollMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [enabled, pollMs, refresh, hydrateSnapshot, loadPending]);

  // Re-fetch al cambiar la caja activa (pill en otra pantalla del mismo dispositivo).
  useEffect(() => {
    if (enabled) void refresh(cashBoxId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cashBoxId]);

  const setCashBoxId = useCallback((id: string | null) => {
    setActiveCashBoxId(id);
    setCashBoxIdState(id);
  }, []);

  return {
    shift: (derived.shift ?? null) as ShiftInfo | null,
    movements: derived.movements as MovementInfo[],
    disponible: derived.disponible,
    estimatedDisponible,
    pendingCashCount: derived.pendingCashCount,
    pendingSalesCash: salesDelta.total,
    pendingSalesCount: salesDelta.count,
    stale,
    snapshotAt,
    requireOpenShift: basePayload?.requireOpenShift === true,
    loading,
    refresh,
    recordMovement,
    boxes: (basePayload?.boxes ?? []) as CashBoxWithShift[],
    selectedCashBoxId: basePayload?.selectedCashBoxId ?? null,
    cashBoxId,
    setCashBoxId,
  };
}
