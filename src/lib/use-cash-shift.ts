"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CASH_BOX_CHANGED_EVENT,
  getActiveCashBoxId,
  setActiveCashBoxId,
  type CashBoxInfo,
} from "@/lib/cash-boxes";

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
 * de este dispositivo (multi-caja). Poll cada 30s + refresh al volver a la
 * pestaña. Lo usan la pill del header, el Mostrador y Mesas.
 */
export function useCashShift(enabled = true, pollMs = 30000) {
  const [shift, setShift] = useState<ShiftInfo | null>(null);
  const [movements, setMovements] = useState<MovementInfo[]>([]);
  const [disponible, setDisponible] = useState<number | null>(null);
  const [requireOpenShift, setRequireOpenShift] = useState(false);
  const [loading, setLoading] = useState(true);
  const [boxes, setBoxes] = useState<CashBoxWithShift[]>([]);
  const [selectedCashBoxId, setSelectedCashBoxId] = useState<string | null>(null);
  const [cashBoxId, setCashBoxIdState] = useState<string | null>(() => getActiveCashBoxId());
  const cashBoxIdRef = useRef<string | null>(cashBoxId);
  cashBoxIdRef.current = cashBoxId;

  const setCashBoxId = useCallback((id: string | null) => {
    setActiveCashBoxId(id);
    setCashBoxIdState(id);
  }, []);

  const refresh = useCallback(async (boxIdOverride?: string | null) => {
    const boxId = boxIdOverride !== undefined ? boxIdOverride : cashBoxIdRef.current;
    try {
      const qs = boxId ? `?cashBoxId=${encodeURIComponent(boxId)}` : "";
      const res = await fetch(`/api/vendor/cash-closing${qs}`);
      const d = await res.json().catch(() => null);
      if (res.ok && d && d.summary) {
        setShift(d.shift ?? null);
        setMovements(d.movements ?? []);
        setDisponible(d.disponible ?? null);
        setRequireOpenShift(d.requireOpenShift === true);
        if (Array.isArray(d.boxes)) setBoxes(d.boxes);
        if (typeof d.selectedCashBoxId === "string" || d.selectedCashBoxId === null) {
          setSelectedCashBoxId(d.selectedCashBoxId ?? null);
          // Si la caja guardada ya no existe en este comercio, adoptar la del server.
          if (boxId && d.selectedCashBoxId !== boxId) {
            setActiveCashBoxId(d.selectedCashBoxId);
            setCashBoxIdState(d.selectedCashBoxId);
          }
        }
      }
    } catch {
      /* sin red: se mantiene el último estado */
    } finally {
      setLoading(false);
    }
  }, []);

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

  /**
   * Movimiento manual de efectivo (ingreso/retiro con motivo) en el turno de
   * la caja activa. Refresca el estado para que el disponible quede actualizado.
   */
  const recordMovement = useCallback(
    async (
      kind: "ingreso" | "retiro",
      amount: number,
      reason: string,
      category?: string
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const body: Record<string, unknown> = { kind, amount, reason };
        if (category) body.category = category;
        if (shift?.id) body.shiftId = shift.id;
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
      } catch {
        return { ok: false, error: "No se pudo registrar el movimiento. Revisá tu conexión." };
      }
    },
    [refresh, shift?.id]
  );

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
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
  }, [enabled, pollMs, refresh]);

  // Re-fetch al cambiar la caja activa (pill en otra pantalla del mismo dispositivo).
  useEffect(() => {
    if (enabled) void refresh(cashBoxId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cashBoxId]);

  return {
    shift,
    movements,
    disponible,
    requireOpenShift,
    loading,
    refresh,
    recordMovement,
    boxes,
    selectedCashBoxId,
    cashBoxId,
    setCashBoxId,
  };
}
