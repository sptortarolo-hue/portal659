"use client";

/**
 * Selector de vista de Mostrador.
 *
 * - `classic` = "Mostrador clásico" (vista existente, sin cambios; DEFAULT).
 * - `pos`     = "Mostrador POS"     (vista adicional densa/visual + atajos).
 *
 * La vista POS es solo para pantallas de escritorio desde 768 px: por debajo
 * de ese ancho la vista efectiva es siempre `classic`, aunque la URL o
 * localStorage digan `pos` (la preferencia guardada no se pisa y vuelve al
 * ensanchar). Solo re-presenta lo que ya hace `Mostrador`; no toca backend,
 * modelo, cobro, impresión ni offline. Persistido por navegador
 * (localStorage) + override por URL `?mv=classic|pos`. No es parte del
 * borrador `SaleDraft`.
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

/** Ancho mínimo (viewport) para poder usar la vista POS. */
export const MOSTRADOR_POS_MIN_WIDTH_PX = 768;

/** Media query de teléfono/móvil: por debajo del corte va siempre clásico. */
export const MOSTRADOR_PHONE_VIEWPORT_QUERY = `(max-width: ${MOSTRADOR_POS_MIN_WIDTH_PX - 1}px)`;

export const MOSTRADOR_VIEW_STORAGE_KEY = "portal659-mostrador-view";

export function isMostradorView(v: unknown): v is MostradorView {
  return v === "classic" || v === "pos";
}

/** Vista que realmente se muestra: en teléfono manda clásico, sin pisar la preferida. */
export function resolveMostradorView(preferred: MostradorView, isPhoneViewport: boolean): MostradorView {
  return isPhoneViewport ? "classic" : preferred;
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
