"use client";

/**
 * Selector de vista de Mostrador.
 *
 * - `classic` = "Mostrador clásico" (vista existente, sin cambios; DEFAULT).
 * - `pos`     = "Mostrador POS"     (vista adicional densa/visual + atajos).
 *
 * Solo re-presenta lo que ya hace `Mostrador`; no toca backend, modelo,
 * cobro, impresión ni offline. Persistido por navegador (localStorage) +
 * override por URL `?mv=classic|pos`. No es parte del borrador `SaleDraft`.
 */

export type MostradorView = "classic" | "pos";

export const MOSTRADOR_VIEWS: MostradorView[] = ["classic", "pos"];

export const MOSTRADOR_VIEW_LABEL: Record<MostradorView, string> = {
  classic: "Mostrador clásico",
  pos: "Mostrador POS",
};

/** Nombre corto para el switch. */
export const MOSTRADOR_VIEW_SHORT: Record<MostradorView, string> = {
  classic: "Clásico",
  pos: "POS",
};

export const DEFAULT_MOSTRADOR_VIEW: MostradorView = "classic";

export const MOSTRADOR_VIEW_STORAGE_KEY = "portal659-mostrador-view";

export function isMostradorView(v: unknown): v is MostradorView {
  return v === "classic" || v === "pos";
}

/** Lee la vista inicial (URL `?mv=` → localStorage → default). */
export function readMostradorView(): MostradorView {
  try {
    const url = new URLSearchParams(window.location.search);
    const fromUrl = url.get("mv");
    if (isMostradorView(fromUrl)) return fromUrl;
  } catch {
    /* noop */
  }
  try {
    const stored = window.localStorage.getItem(MOSTRADOR_VIEW_STORAGE_KEY);
    if (isMostradorView(stored)) return stored;
  } catch {
    /* noop */
  }
  return DEFAULT_MOSTRADOR_VIEW;
}

export function persistMostradorView(v: MostradorView): void {
  try {
    window.localStorage.setItem(MOSTRADOR_VIEW_STORAGE_KEY, v);
  } catch {
    /* noop */
  }
}
