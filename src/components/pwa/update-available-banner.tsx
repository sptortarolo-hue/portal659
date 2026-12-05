"use client";

import { useEffect, useState } from "react";

/**
 * Aviso de nueva versión + auto-aplicación (v20).
 *
 * El SW NO hace skipWaiting en install a propósito: así se puede avisar
 * antes de recargar. El problema es que si nadie toca "Actualizar", el
 * dispositivo queda corriendo un SW viejo para siempre — y en el modo
 * offline eso es un círculo vicioso (para instalar el SW nuevo hace falta
 * internet, y sin el SW nuevo el panel arranca en offline.html).
 *
 * Regla nueva: la actualización pendiente se aplica sola cuando
 * (a) vuelve la conexión (online siempre gana la red: no hay riesgo de
 *     servir HTML viejo) o
 * (b) lleva esperando más de WAITING_GRACE_MS (6 h) sin que nadie la
 *     confirme — el SW esperando ya sobrevivió a todas las sesiones.
 * El botón "Actualizar" sigue estando para quien quiera aplicarla ya.
 */

const WAITING_KEY = "portal659-sw-waiting-since";
const WAITING_GRACE_MS = 6 * 60 * 60 * 1000;

function markWaiting(): void {
  try {
    if (!window.localStorage.getItem(WAITING_KEY)) {
      window.localStorage.setItem(WAITING_KEY, String(Date.now()));
    }
  } catch {
    /* sin localStorage: se aplica solo por el evento online */
  }
}

function waitingSince(): number | null {
  try {
    const v = Number(window.localStorage.getItem(WAITING_KEY) || 0);
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

function clearWaiting(): void {
  try {
    window.localStorage.removeItem(WAITING_KEY);
  } catch {
    /* noop */
  }
}

export function UpdateAvailableBanner() {
  const [show, setShow] = useState(false);
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;

    // Ref fresco del registration (los handlers se registran una sola vez y
    // el estado `registration` del render no alcanza para los eventos).
    const registrationRef: { current: ServiceWorkerRegistration | null } = { current: null };

    // Aplica el SW en espera. Idempotente: si no hay waiting, no hace nada.
    const applyNow = (why: string) => {
      const reg = registrationRef.current;
      if (reg?.waiting) {
        console.info("[sw] actualización aplicada:", why);
        reg.waiting.postMessage({ type: "SKIP_WAITING" });
      }
    };

    navigator.serviceWorker.register("/sw.js").then((reg) => {
      setRegistration(reg);
      registrationRef.current = reg;

      // Si ya hay un SW esperando (ej. tab reabierta), mostrar banner.
      if (reg.waiting) {
        setShow(true);
        markWaiting();
      }

      reg.addEventListener("updatefound", () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        // Mientras se descarga/instala sigue activo el viejo: recién cuando
        // termina y HAY controlador queda "esperando" (ese es el que cuenta).
        newWorker.addEventListener("statechange", () => {
          if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
            setShow(true);
            markWaiting();
          }
        });
      });
    }).catch(() => {});

    // (a) Al volver la red se aplica sin preguntar.
    const onOnline = () => applyNow("vuelve la conexión");
    window.addEventListener("online", onOnline);

    // (b) SW esperando demasiado tiempo (o visible cada vez que se monta el
    // layout, así no depende de que la pestaña haya estado abierta 6 h).
    const checkStale = () => {
      const since = waitingSince();
      if (since && Date.now() - since > WAITING_GRACE_MS) applyNow(`esperando ${WAITING_GRACE_MS / 3600000}h`);
    };
    checkStale();
    const timer = window.setInterval(checkStale, 15 * 60 * 1000);

    // Cuando el nuevo SW toma control, recargar.
    let refreshing = false;
    const onControllerChange = () => {
      if (refreshing) return;
      refreshing = true;
      clearWaiting();
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    return () => {
      window.removeEventListener("online", onOnline);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      window.clearInterval(timer);
    };
  }, []);

  if (!show) return null;

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] max-w-md w-[calc(100%-2rem)]">
      <div className="bg-card border border-border rounded-xl shadow-lg px-4 py-3 flex items-center gap-3">
        <span className="text-lg">🔄</span>
        <p className="flex-1 text-sm font-medium">Nueva versión disponible</p>
        <button
          type="button"
          onClick={() => {
            registration?.waiting?.postMessage({ type: "SKIP_WAITING" });
          }}
          className="rounded-lg bg-primary text-primary-foreground px-3 py-1.5 text-xs font-bold hover:opacity-90"
        >
          Actualizar
        </button>
        <button
          type="button"
          onClick={() => setShow(false)}
          className="text-muted-foreground hover:text-foreground text-xs"
          aria-label="Cerrar"
        >
          ✕
        </button>
      </div>
    </div>
  );
}