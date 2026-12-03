/**
 * Diagnóstico de la cámara del navegador (compartido por todos los escáneres).
 *
 * `getUserMedia` falla por causas distintas y cada una tiene una salida
 * distinta: un "revisá el permiso" genérico deja al usuario sin saber qué
 * tocar. Este archivo es autocontenido (sin imports) para poder usarlo desde
 * el panel, el Mostrador y los scripts de verificación.
 */

/** Los nombres reales que devuelven Chrome/Safari/Firefox/WebViews. */
const PERMISO = new Set(["NotAllowedError", "PermissionDeniedError", "SecurityError", "PermissionDismissedError"]);
const OCUPADA = new Set(["NotReadableError", "TrackStartError", "HardwareUnavailableError"]);
const SIN_CAMARA = new Set(["NotFoundError", "OverconstrainedError", "DevicesNotFoundError", "RequestedDeviceNotFoundError"]);
const ABORTADA = new Set(["AbortError", "TimeoutError"]);

/** ¿El navegador puede abrir la cámara? (false en HTTP no-localhost y WebViews viejos). */
export function cameraAvailable(): boolean {
  if (typeof navigator === "undefined") return false;
  return !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");
}

/**
 * Mensaje accionable para el usuario. `fallback` describe la alternativa
 * (foto o escritura manual) para que nunca quede en un callejón sin salida.
 */
export function cameraError(err: unknown, fallback = "usá la foto o escribí el código"): string {
  const name = String((err as { name?: string } | null | undefined)?.name || "");
  if (PERMISO.has(name)) {
    return `La cámara está bloqueada para este sitio. Tocá el candado/ⓘ de la barra del navegador, permití la cámara y volvé a probar. Mientras tanto ${fallback}.`;
  }
  if (OCUPADA.has(name)) {
    return `La cámara está en uso por otra aplicación. Cerrá lo que la esté usando y volvé a probar. Mientras tanto ${fallback}.`;
  }
  if (SIN_CAMARA.has(name)) {
    return `Este dispositivo no tiene una cámara disponible para escanear. ${fallback.charAt(0).toUpperCase()}${fallback.slice(1)}.`;
  }
  if (ABORTADA.has(name)) {
    return `No se pudo iniciar la cámara (se interrumpió). Volvé a tocar el botón de escanear.`;
  }
  return "No se pudo abrir la cámara. Revisá el permiso del navegador y probá de nuevo; como alternativa " + fallback + ".";
}