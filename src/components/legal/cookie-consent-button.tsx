"use client";

import { reopenConsentBanner } from "@/lib/cookie-consent";

/**
 * Botón "volver a abrir el aviso de cookies": necesita ser cliente porque
 * despacha un evento que escucha el banner. La página /cookies es server
 * component (tiene metadata), así que el handler vive acá.
 */
export function CookieConsentButton() {
  return (
    <button
      type="button"
      onClick={() => reopenConsentBanner()}
      className="text-primary hover:underline font-medium"
    >
      Volver a abrir el aviso de cookies
    </button>
  );
}