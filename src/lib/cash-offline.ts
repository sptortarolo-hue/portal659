/**
 * Caja offline: overlay de acciones pendientes sobre el snapshot.
 *
 * La caja activa es POR DISPOSITIVO (multi-caja: `portal659-active-caja`
 * en localStorage). Cada acción encolada lleva el `cashBoxId` activo al
 * momento de encolar, y el overlay solo aplica las de la caja que se está
 * mirando: cambiar de caja en la pill no mezcla lo pendiente de la otra.
 * Sin `cashBoxId` (payloads viejos) la acción se atribuye a la caja
 * default del comercio (la que trae el snapshot en `boxes`).
 *
 * Puro y client-safe: lo usan la pill (vía useCashShift), Mostrador/Mesas
 * (vía el mismo hook) y la pestaña Caja.
 */
import {
  OUTBOX_MAX_ATTEMPTS,
  type CashSnapshotPayload,
  type OutboxAction,
} from "./offline-db";

export const CASH_DEFAULT_BOX_KEY = "__default__";
export const CASH_ALL_BOX_KEY = "__all__";

/** Clave de snapshot/caja pedida: id explícito, `__all__` o la default. */
export function cashBoxKeyFor(requested: string | null | undefined): string {
  if (requested === CASH_ALL_BOX_KEY) return CASH_ALL_BOX_KEY;
  return requested && requested.trim() ? requested : CASH_DEFAULT_BOX_KEY;
}

/** Clave canónica según lo que respondió el servidor para este pedido. */
export function payloadBoxKey(payload: CashSnapshotPayload | null | undefined): string {
  if (!payload) return CASH_DEFAULT_BOX_KEY;
  if (payload.consolidated) return CASH_ALL_BOX_KEY;
  return payload.selectedCashBoxId || CASH_DEFAULT_BOX_KEY;
}

/** Id de la caja default según el snapshot (para atribuir acciones sin caja). */
export function defaultBoxIdOf(payload: CashSnapshotPayload | null | undefined): string | null {
  if (!payload) return null;
  const boxes = Array.isArray(payload.boxes) ? payload.boxes : [];
  const def = boxes.find((b: any) => b?.isDefault && b?.id);
  if (def?.id) return String(def.id);
  return payload.selectedCashBoxId || null;
}

function resolveActionBoxKey(action: OutboxAction, payload: CashSnapshotPayload | null): string {
  const raw = (action.payload as Record<string, any>)?.cashBoxId;
  if (typeof raw === "string" && raw.trim()) return raw;
  return defaultBoxIdOf(payload) ?? CASH_DEFAULT_BOX_KEY;
}

/** ¿La acción pertenece a la caja pedida? `__all__` matchea todo. */
export function cashActionMatchesBox(
  action: OutboxAction,
  boxKey: string,
  payload: CashSnapshotPayload | null
): boolean {
  if (boxKey === CASH_ALL_BOX_KEY) return true;
  const target =
    boxKey === CASH_DEFAULT_BOX_KEY
      ? defaultBoxIdOf(payload) ?? CASH_DEFAULT_BOX_KEY
      : boxKey;
  return resolveActionBoxKey(action, payload) === target;
}

const CASH_ACTION_TYPES = new Set(["cash_open", "cash_movement", "cash_close"]);
const SALES_ACTION_TYPES = new Set(["pos_order", "table_close"]);

function isLive(a: OutboxAction): boolean {
  // Las muertas (terminales) no se aplican: ya están en el visor de
  // conflictos para revisión manual; aplicarlas mostraría plata fantasma.
  return (a.attempts || 0) < OUTBOX_MAX_ATTEMPTS;
}

export type PendingCashDerived = {
  shift: Record<string, any> | null;
  movements: Record<string, any>[];
  disponible: number | null;
  /** Acciones de caja pendientes (open/movement/close) de esta caja. */
  pendingCashCount: number;
};

/**
 * Aplica en orden FIFO las acciones de caja pendientes sobre el payload
 * base (última respuesta del servidor o snapshot). El resumen (`summary`)
 * queda intacto: al reconectar el servidor recalcula todo.
 */
export function applyPendingCashActions(
  payload: CashSnapshotPayload | null,
  actions: OutboxAction[],
  boxKey: string
): PendingCashDerived {
  let shift: Record<string, any> | null = payload?.shift ?? null;
  let movements: Record<string, any>[] = Array.isArray(payload?.movements)
    ? [...payload.movements]
    : [];
  let disponible: number | null = payload?.disponible ?? null;
  let pendingCashCount = 0;

  for (const a of actions) {
    if (!CASH_ACTION_TYPES.has(a.type) || !isLive(a)) continue;
    if (!cashActionMatchesBox(a, boxKey, payload)) continue;
    pendingCashCount++;
    const p = (a.payload || {}) as Record<string, any>;
    const at = typeof p.occurred_at === "string" ? p.occurred_at : new Date(a.createdAt).toISOString();

    if (a.type === "cash_open") {
      const boxId = resolveActionBoxKey(a, payload);
      const box = (Array.isArray(payload?.boxes) ? payload.boxes : []).find(
        (b: any) => b?.id === boxId
      );
      const opening = Number(p.opening_amount) || 0;
      shift = {
        id: a.localId || "local-cash-open",
        cash_box_id: boxId !== CASH_DEFAULT_BOX_KEY ? boxId : payload?.selectedCashBoxId ?? null,
        cash_box_name: box?.name ?? payload?.shift?.cash_box_name ?? null,
        opened_at: at,
        opening_amount: opening,
        opened_by: null,
        opened_by_name: null,
        status: "open",
        pending: true,
      };
      movements = [];
      disponible = opening;
    } else if (a.type === "cash_movement") {
      if (!shift) continue;
      const amount = Number(p.amount) || 0;
      movements = [
        ...movements,
        {
          id: a.localId || `local-mov-${a.id ?? pendingCashCount}`,
          kind: p.kind === "retiro" ? "retiro" : "ingreso",
          amount,
          reason: typeof p.reason === "string" ? p.reason : "",
          created_at: at,
          created_by: null,
          created_by_name: null,
          pending: true,
        },
      ];
      const base = disponible ?? 0;
      disponible = Math.round(((p.kind === "retiro" ? base - amount : base + amount)) * 100) / 100;
    } else if (a.type === "cash_close") {
      shift = null;
      movements = [];
      disponible = null;
    }
  }

  return { shift, movements, disponible, pendingCashCount };
}

function cashPortionOfSale(p: Record<string, any>, type: string): number {
  if (p.deferPayment === true || p.paymentMethod === "fiado") return 0;
  const payments = Array.isArray(p.payments) ? p.payments : null;
  if (payments) {
    let sum = 0;
    for (const pay of payments) {
      if (pay && pay.method === "efectivo") sum += Number(pay.amount) || 0;
    }
    return Math.round(sum * 100) / 100;
  }
  if (p.paymentMethod !== "efectivo") return 0;
  if (type === "table_close") return Math.round((Number(p.__closeTotal ?? p.total) || 0) * 100) / 100;
  return Math.round((Number(p.total) || 0) * 100) / 100;
}

/**
 * Efectivo ya cobrado en este equipo pero todavía no sincronizado
 * (ventas de mostrador y cierres de mesa en el outbox). Es plata que está
 * en el cajón: se muestra como estimado, nunca se mezcla en silencio con
 * el disponible del servidor.
 */
export function pendingCashSalesDelta(
  actions: OutboxAction[],
  boxKey: string,
  payload: CashSnapshotPayload | null
): { total: number; count: number } {
  let total = 0;
  let count = 0;
  for (const a of actions) {
    if (!SALES_ACTION_TYPES.has(a.type) || !isLive(a)) continue;
    if (!cashActionMatchesBox(a, boxKey, payload)) continue;
    const cash = cashPortionOfSale((a.payload || {}) as Record<string, any>, a.type);
    if (cash > 0) {
      total += cash;
      count++;
    }
  }
  return { total: Math.round(total * 100) / 100, count };
}

/** vendorId a usar por el hook: prop explícita o el último comercio de este equipo. */
export function resolveCashVendorId(explicit?: string | null): string | null {
  if (explicit) return explicit;
  try {
    return window.localStorage.getItem("portal659_last_vendor") || null;
  } catch {
    return null;
  }
}
