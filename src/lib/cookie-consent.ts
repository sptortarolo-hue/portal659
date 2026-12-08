/**
 * Consentimiento de cookies (client-safe).
 *
 * Paradigma: las cookies del sitio son TODAS propias y de origen first-party
 * (ver COOKIE_INVENTORY en `legal.ts`). Las "analíticas" son la única
 * categoría opcional: identificador de dispositivo anónimo (`portal659-did`)
 * + vistas de página/búsquedas en `portal_page_views` / `portal_events`.
 *
 * Se guarda la elección en una cookie (`portal659-cookie-consent`, 6 meses)
 * para que el servidor también pueda leerla, y en localStorage como respaldo.
 */

export const CONSENT_COOKIE = "portal659-cookie-consent";
export const CONSENT_MAX_AGE = 60 * 60 * 24 * 30 * 6; // 6 meses
export const CONSENT_VERSION = 1;

export type ConsentValue = "all" | "necessary";

export type ConsentState = {
  v: number;
  /** Categorías aceptadas. `necessary` siempre está implícita. */
  analytics: boolean;
  /** Marca temporal ISO de cuándo se decidió. */
  at: string;
};

const STORAGE_KEY = "portal659-consent-v1";

/** Lee la cookie cruda desde un header Cookie (server) o del documento (client). */
export function readConsentCookie(cookieHeader: string | null | undefined): ConsentState | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k !== CONSENT_COOKIE) continue;
    const raw = rest.join("=").trim();
    if (!raw) continue;
    try {
      return normalize(JSON.parse(decodeURIComponent(raw)));
    } catch {
      // Valor viejo/corrupto: se trata como "sin decidir" (pregunta de nuevo).
      return null;
    }
  }
  return null;
}

function normalize(v: unknown): ConsentState | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const version = Number(o.v);
  if (!Number.isFinite(version)) return null;
  if (version < CONSENT_VERSION) return null; // Cambió el esquema: se vuelve a preguntar.
  return {
    v: CONSENT_VERSION,
    analytics: o.analytics === true,
    at: typeof o.at === "string" ? o.at : new Date().toISOString(),
  };
}

export function serializeConsent(state: ConsentState): string {
  return `${CONSENT_COOKIE}=${encodeURIComponent(JSON.stringify(state))}; Path=/; Max-Age=${CONSENT_MAX_AGE}; SameSite=Lax`;
}

export function defaultConsent(analytics: boolean): ConsentState {
  return { v: CONSENT_VERSION, analytics, at: new Date().toISOString() };
}

/** Valor vigente en el cliente (cookie primero, localStorage como respaldo). */
export function getClientConsent(): ConsentState | null {
  if (typeof document === "undefined") return null;
  const fromCookie = readConsentCookie(document.cookie);
  if (fromCookie) return fromCookie;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return normalize(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function setClientConsent(analytics: boolean): ConsentState {
  const state = defaultConsent(analytics);
  try {
    document.cookie = serializeConsent(state);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Modo privado sin almacenamiento: la decisión dura lo que dure la sesión.
  }
  return state;
}

/** ¿Se pueden mandar los beacons de analítica propia? */
export function analyticsAllowed(): boolean {
  const c = getClientConsent();
  // Sin decisión explícita: no se trackea (opt-in). El consumo de primera
  // parte tiene un costo real de confianza y la ganancia es mínima.
  return c ? c.analytics : false;
}

/** Abre el banner de nuevo (evento que escucha <CookieConsent/>). */
export function reopenConsentBanner(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("portal:cookie-consent-reopen"));
}

/* --- Contador de decisiones (medir la tasa de aceptación) ---------------
   La analítica propia es opt-in, así que /api/track-page solo ve a quien
   acepta. Para poder leer "cuánta gente vio el aviso / aceptó / rechazó"
   sin identificar a nadie se manda un contador agregado a
   /api/track-consent (tabla portal_consent_stats: día + kind + n, sin
   device_id ni path). NO reemplaza al beacon de páginas ni lo desbloquea:
   el opt-in de `analyticsAllowed()` queda exactamente igual.            */

/** Eventos que acepta el contador (única fuente: migración + banner + API). */
export const CONSENT_KINDS = ["shown", "all", "necessary"] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];

export function isConsentKind(v: unknown): v is ConsentKind {
  return typeof v === "string" && (CONSENT_KINDS as readonly string[]).includes(v);
}

/** Mismos prefijos que saltea el beacon de analítica: el panel y el
 *  backoffice no son visitantes del portal. */
export const CONSENT_TRACK_SKIP_PREFIXES = ["/vendor", "/admin", "/preview"];

/** ¿El contador de consentimiento aplica en esta ruta? */
export function consentTrackablePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return !CONSENT_TRACK_SKIP_PREFIXES.some((p) => pathname.startsWith(p));
}

/** Manda el evento al contador agregado (fire-and-forget, nunca rompe). */
export function reportConsent(kind: ConsentKind): void {
  if (typeof window === "undefined") return;
  if (!consentTrackablePath(window.location.pathname)) return;
  try {
    fetch("/api/track-consent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // El contador nunca puede romper la página.
  }
}

/**
 * `shown` una sola vez por sesión/día (sessionStorage): quien recarga 10
 * veces sin decidir pesa 1, no 10. Sigue siendo un piso —vuelve a contar si
 * abre otra sesión—, y el panel lo nombra como "sesiones", no "visitantes".
 */
export function reportConsentShownOnce(): void {
  if (typeof window === "undefined") return;
  if (!consentTrackablePath(window.location.pathname)) return;
  const day = new Date().toISOString().slice(0, 10);
  const id = `portal659-consent:shown:${day}`;
  try {
    if (sessionStorage.getItem(id) === "1") return;
    sessionStorage.setItem(id, "1");
  } catch {
    // Sin sessionStorage: manda igual (infla un poco, no identifica).
  }
  reportConsent("shown");
}

/* --- Posicionamiento: no tapar el chrome inferior fijo -----------------
   El banner es `fixed inset-x-0 bottom-0 z-50`, así que sin más tapa la
   barra inferior de cada superficie (BottomNav público, nav del panel,
   barra del menú /menu, barra del carrito). `cookieBannerLayout()` decide
   qué hay que salvar y el componente lo mapea a UNA clase Tailwind literal
   (ver la trampa del escáner ahí).

   Los números de COOKIE_BANNER_LAYOUT son los altos MEDIDOS del maquetado
   real: documentan de dónde sale cada px. No se usan para interpolar (Tailwind
   no generaría la clase), pero si cambiás una barra, este objeto te dice qué
   clase literal hay que tocar. Tabla completa en docs/legal-argentina.md. */

/** Pantalla TV del comercio: pantalla completa, no es un visitante. */
const TV_SCREEN_PREFIX = "/pantalla";

/** Altos reales del chrome inferior fijo (sin safe-area, que se suma aparte). */
export const COOKIE_BANNER_LAYOUT = {
  /** Barra inferior del menú /menu/[slug]: base ≈66, premium ≈69, azahar ≈67. */
  menuBar: 69,
  /** Nav inferior pública (BottomNav): `h-14` (56) + borde (1). */
  bottomNav: 57,
  /** Nav inferior del panel del comercio: `py-2.5` (20) + ícono 20 + label 13. */
  vendorNav: 57,
  /** Barra del carrito (CartFooter): `py-3` (24) + fila 36 + borde (1). */
  cartBar: 61,
  /** Aire entre el banner y la barra, para que no queden pegados. */
  gap: 6,
} as const;

/**
 * ¿El aviso NO debe aparecer en esta ruta?
 * - `/pantalla/[token]`: es la tele del local (pantalla completa inmersiva),
 *   no hay visitante al que avisarle.
 * - `/admin`: backoffice del portal, sin analítica propia (los beacons se
 *   saltean en `/admin`), solo cookies de sesión.
 * En el resto (público, /vendor, /menu) el aviso corresponde: quien mira es
 * un titular de datos.
 */
export function cookieBannerHiddenOn(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  if (pathname === TV_SCREEN_PREFIX || pathname.startsWith(`${TV_SCREEN_PREFIX}/`)) return true;
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return true;
  return false;
}

/** ¿La ruta tiene la nav inferior del panel del comercio (`lg:hidden`)? */
function isVendorDashboard(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === "/vendor/dashboard" || pathname.startsWith("/vendor/dashboard/");
}

/** ¿La ruta tiene la nav inferior pública (`sm:hidden`)? */
function hasPublicBottomNav(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  if (pathname.startsWith("/admin") || pathname.startsWith("/vendor")) return false;
  if (pathname === "/tienda" || pathname.startsWith("/tienda/")) return false;
  return true; // home, /buscar, /checkout, /perfil, /mis-pedidos, /planes...
}

/**
 * Modo de posicionamiento del banner: qué chrome inferior hay que salvar en
 * esta ruta. El componente lo mapea a UNA clase Tailwind literal (las clases
 * interpoladas no las genera el escáner de Tailwind).
 *
 *   none        nada que salvar → `bottom-0`
 *   menu        barra del menú /menu (se ve en desktop también)
 *   nav         nav pública (`sm:hidden`)
 *   vendor      nav del panel (`lg:hidden`, llega hasta tablet)
 *   navCart     nav + carrito apilados (móvil)
 *   cart        barra del carrito sola en móvil (/tienda, sin nav pública)
 *   desktopCart barra del carrito sola en desktop (`sm:bottom-0`)
 */
export type CookieBannerLayout =
  | "none"
  | "menu"
  | "nav"
  | "vendor"
  | "navCart"
  | "cart"
  | "desktopCart";

export function cookieBannerLayout(
  pathname: string | null | undefined,
  cartVisible: boolean
): CookieBannerLayout {
  if (!pathname) return cartVisible ? "desktopCart" : "none";
  if (pathname === "/menu" || pathname.startsWith("/menu/")) return "menu";
  const isVendor = isVendorDashboard(pathname);
  const hasNav = isVendor || hasPublicBottomNav(pathname);
  if (hasNav) {
    if (isVendor) return "vendor";
    return cartVisible ? "navCart" : "nav";
  }
  return cartVisible ? "cart" : "none";
}