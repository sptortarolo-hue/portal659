/**
 * Cajas (puestos de cobro) — tipos y selección por dispositivo (client-safe).
 *
 * Una "caja" es un puesto físico/lógico (Mostrador, Mesas, Barra…): cada una
 * tiene su turno abierto, su arqueo y su Z. La caja activa se elige por
 * dispositivo (la tablet de Mesas opera siempre con la suya) y se recuerda
 * en localStorage; el servidor valida que pertenezca al comercio.
 *
 * Server: `cash-boxes-server.ts`. La caja default histórica es "Principal"
 * (id null cuando todavía no se creó la tabla: comportamiento legacy).
 */

export type CashBoxInfo = {
  id: string | null;
  name: string;
  isDefault: boolean;
  active: boolean;
  sortOrder?: number;
};

export const ACTIVE_CASH_BOX_KEY = "portal659-active-caja";
export const CASH_BOX_CHANGED_EVENT = "portal:cash-box-changed";

/** Id de la caja activa elegida en este dispositivo (null = default). */
export function getActiveCashBoxId(): string | null {
  try {
    const v = window.localStorage.getItem(ACTIVE_CASH_BOX_KEY);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

/** Recuerda la caja activa de este dispositivo y avisa a los hooks montados. */
export function setActiveCashBoxId(id: string | null): void {
  try {
    if (id) window.localStorage.setItem(ACTIVE_CASH_BOX_KEY, id);
    else window.localStorage.removeItem(ACTIVE_CASH_BOX_KEY);
  } catch {
    /* sin storage: la elección vive solo en memoria de la sesión */
  }
  try {
    window.dispatchEvent(new CustomEvent(CASH_BOX_CHANGED_EVENT, { detail: { cashBoxId: id } }));
  } catch {
    /* noop */
  }
}

export const MAX_ACTIVE_CASH_BOXES = 5;
