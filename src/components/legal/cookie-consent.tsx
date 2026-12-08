"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useCart } from "@/lib/cart";
import {
  cookieBannerHiddenOn,
  cookieBannerLayout,
  getClientConsent,
  reportConsent,
  reportConsentShownOnce,
  setClientConsent,
  type CookieBannerLayout,
} from "@/lib/cookie-consent";

/**
 * Aviso de cookies (opt-in).
 *
 * Aparece una sola vez: si ya hay decisión guardada, no se muestra salvo que
 * llegue el evento `portal:cookie-consent-reopen` (el botón de /cookies).
 *
 * Sin decisión NO se trackea: la analítica propia (identificador de dispositivo
 * + vistas de página) solo arranca con "Aceptar todas". El resto del sitio
 * funciona igual con "Solo necesarias".
 *
 * POSICIÓN: el banner es `fixed bottom-0 z-50`, así que sin más tapa la barra
 * inferior fija de cada superficie (BottomNav público, nav del panel, barra del
 * menú /menu, barra del carrito). Por eso se levanta por encima del chrome que
 * haya en esa ruta y breakpoint — los altos salen de `COOKIE_BANNER_LAYOUT`
 * (medidos del maquetado real). En la Pantalla TV y en /admin no se muestra.
 */
export function CookieConsent() {
  const pathname = usePathname();
  const { count } = useCart();
  const cartVisible = count > 0;

  const [visible, setVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!getClientConsent()) {
      setVisible(true);
      // Contador agregado de "avisos vistos sin decidir" (sin identificar):
      // es la mitad que el opt-in le esconde al contador de visitantes.
      reportConsentShownOnce();
    }
    const onReopen = () => {
      setExpanded(true);
      setVisible(true);
    };
    window.addEventListener("portal:cookie-consent-reopen", onReopen);
    return () => window.removeEventListener("portal:cookie-consent-reopen", onReopen);
  }, []);

  function decide(analytics: boolean) {
    setClientConsent(analytics);
    // La decisión se cuenta SIEMPRE (también el "Solo necesarias"): si se
    // gateara por analyticsAllowed(), rechazar sería invisible para la métrica.
    reportConsent(analytics ? "all" : "necessary");
    setVisible(false);
    setExpanded(false);
  }

  if (!visible || cookieBannerHiddenOn(pathname)) return null;

  // Levante del banner por encima del chrome inferior fijo de cada ruta.
  //
  // OJO con Tailwind: las clases tienen que estar ESCRITAS LITERALES acá (nada
  // de armarlas con template strings interpolando el número): si no, el
  // escáner de Tailwind no las ve y no las genera → el banner vuelve a
  // `bottom-0` y tapa la barra. Por eso un mapa fijo clave → clase.
  const layout = cookieBannerLayout(pathname, cartVisible);

  const LIFT_CLASS: Record<CookieBannerLayout, string> = {
    // /menu/[slug]: barra del menú, visible en desktop también.
    menu: "bottom-[calc(69px+env(safe-area-inset-bottom))]",
    // Nav pública (sm:hidden) sola.
    nav: "max-sm:bottom-[calc(57px+env(safe-area-inset-bottom))]",
    // Nav del panel (lg:hidden) sola: su nav se ve hasta tablet.
    vendor: "max-lg:bottom-[calc(57px+env(safe-area-inset-bottom))]",
    // Nav + carrito apilados (móvil).
    navCart: "max-sm:bottom-[calc(123px+env(safe-area-inset-bottom))]",
    // Barra del carrito sola en móvil (/tienda, sin nav pública).
    cart: "max-sm:bottom-[calc(61px+env(safe-area-inset-bottom))]",
    // Barra del carrito sola en desktop (sm:bottom-0).
    desktopCart: "sm:bottom-[calc(67px+env(safe-area-inset-bottom))]",
    // Nada que salvar: pegado al borde.
    none: "",
  };
  const liftClass = LIFT_CLASS[layout];

  return (
    <div
      role="dialog"
      aria-live="polite"
      aria-label="Aviso de cookies"
      data-portal-cookie-consent
      className={`fixed inset-x-0 z-50 border-t border-border bg-card/95 px-4 pt-4 shadow-lg backdrop-blur ${
        // Ya está levantado sobre el chrome: el safe-area lo suma el offset,
        // no hace falta volver a sumarlo en el padding de abajo.
        layout === "none" ? "pb-[max(1rem,env(safe-area-inset-bottom))]" : "pb-4"
      } ${liftClass}`}
    >
      <div className="container mx-auto max-w-3xl">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="text-sm">
            <p className="font-display font-semibold">🍪 Usamos cookies</p>
            <p className="mt-1 text-muted-foreground">
              Las necesarias para que funcione el sitio (sesión, carrito, barrio) y, si las aceptás, una de
              analítica anónima para saber cuánta gente nos visita.{" "}
              <Link href="/cookies" className="text-primary hover:underline">
                Ver la lista completa
              </Link>
              .
            </p>
          </div>
          <div className="flex flex-shrink-0 flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setExpanded((v) => !v)}>
              {expanded ? "Ocultar detalle" : "Configurar"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => decide(false)}>
              Solo necesarias
            </Button>
            <Button size="sm" onClick={() => decide(true)}>
              Aceptar todas
            </Button>
          </div>
        </div>

        {expanded && (
          <div className="mt-3 grid gap-3 border-t border-border pt-3 text-sm sm:grid-cols-2">
            <div className="rounded-lg border border-border p-3">
              <p className="font-medium">Necesarias y de preferencia</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Sesión, seguridad, carrito, barrio y diseño del panel. Sin ellas el sitio no funciona, así que
                siempre están activas.
              </p>
            </div>
            <div className="rounded-lg border border-border p-3">
              <p className="font-medium">Analítica (opcional)</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Un identificador anónimo de dispositivo y las páginas que visitás. Nos sirve para saber qué
                comercios se miran. Si la rechazás, no medimos nada.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}