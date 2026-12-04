/**
 * Verificación del cumplimiento legal (Argentina).
 * Corre con: node scripts/check-legal.mjs
 *
 * Checks estáticos sobre el código (no runtime):
 *   1. Existen las páginas legales (términos, cookies, arrepentimiento, baja,
 *      defensa al consumidor, privacidad, eliminar cuenta).
 *   2. Cada página legal usa el shell común y NO arrastra fecha dinámica
 *      (`new Date()` en un texto legal = "última actualización" que cambia sola).
 *   3. El footer público linkea los dos "botones" y el resto de los legales.
 *   4. El footer publica los datos del responsable (CUIT, titular) y la
 *      atención al consumidor con horario (Ley 24.240 + Disp. 954/2025).
 *   5. /privacidad cubre el aviso del art. 6 de la Ley 25.326.
 *   6. /cookies declara TODAS las cookies del inventario + localStorage.
 *   7. Las 3 APIs de solicitudes existen y tienen rate-limit.
 *   8. El banner de consentimiento está montado en el layout y es client.
 *   9. La analítica propia está gateada por consentimiento (opt-in).
 *  10. Registro de compradores y de comercios piden aceptación explícita.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function read(p) {
  try {
    return readFileSync(join(root, p), "utf8");
  } catch {
    return null;
  }
}

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`, extra ?? "");
  }
};

const LEGAL_PAGES = [
  ["terminos", "/terminos"],
  ["cookies", "/cookies"],
  ["arrepentimiento", "/arrepentimiento"],
  ["baja-servicio", "/baja-servicio"],
  ["defensa-al-consumidor", "/defensa-al-consumidor"],
  ["privacidad", "/privacidad"],
  ["eliminar-cuenta", "/eliminar-cuenta"],
];

// --- 1. Páginas legales ------------------------------------------------
for (const [dir, route] of LEGAL_PAGES) {
  const src = read(`src/app/${dir}/page.tsx`);
  check(`existe src/app/${dir}/page.tsx (${route})`, Boolean(src));
}
const terminos = read("src/app/terminos/page.tsx");
check("/terminos menciona 0% de comisión", terminos?.includes("0%"));
check("/terminos dice que cada comercio es el vendedor", /no es el vendedor/.test(terminos || ""));
check("/terminos habla de responsabilidad de los datos del comercio", /responsable del tratamiento/.test(terminos || ""));

// --- 2. Fecha fija + shell común ---------------------------------------
for (const [dir] of LEGAL_PAGES) {
  const src = read(`src/app/${dir}/page.tsx`);
  check(`${dir} no usa new Date() (fecha legal dinámica)`, src ? !src.includes("new Date()") : true);
}
const legalLib = read("src/lib/legal.ts");
check("src/lib/legal.ts existe", Boolean(legalLib));
check("legal.ts tiene la fecha fija de actualización", /lastUpdate:/.test(legalLib || ""));
check("legal.ts tiene el CUIT del titular", legalLib?.includes("20292301929"));
check("legal.ts tiene el domicilio", legalLib?.includes("670 N° 1211"));

// --- 3 y 4. Footer público ----------------------------------------------
const layout = read("src/app/layout.tsx") || "";
for (const [, route] of LEGAL_PAGES) {
  check(`footer del layout linkea ${route}`, layout.includes(`href="${route}"`));
}
check("footer dice 'Botón de arrepentimiento'", layout.includes("Botón de arrepentimiento"));
check("footer dice 'Botón de baja de servicio'", layout.includes("Botón de baja de servicio"));
check("footer dice 'Atención al consumidor'", layout.includes("Atención al consumidor"));
check("footer informa el horario (mínimo 8 h/día hábil)", layout.includes("LEGAL.consumer.hours"));
check("footer muestra el CUIT", layout.includes("LEGAL.cuit"));

// --- 5. Aviso de privacidad (Ley 25.326, art. 6) ------------------------
const privacidad = read("src/app/privacidad/page.tsx") || "";
for (const needle of [
  "responsable del tratamiento",
  "CUIT",
  "Carácter de los datos",
  "obligatorio",
  "Transferencias internacionales",
  "Agencia de Acceso a la Información Pública",
  "seis meses",
  "cookies",
  "acceso",
  "supresión",
]) {
  check(`/privacidad declara "${needle}"`, privacidad.includes(needle));
}

// --- 6. Cookies ---------------------------------------------------------
const cookiesPage = read("src/app/cookies/page.tsx") || "";
const inventario = [
  "sb-access-token",
  "sb-refresh-token",
  "portal659-zone",
  "portal659-did",
  "portal659-panel-ui",
  "portal659-preview-dashboard",
  "portal659-google-state",
  "portal659-vendor-id",
  "portal659-admin-as",
  "portal659-cookie-consent",
];
for (const c of inventario) {
  check(`/cookies documenta la cookie ${c}`, cookiesPage.includes("COOKIE_INVENTORY") && (legalLib || "").includes(c));
}
check("/cookies documenta el almacenamiento local (localStorage)", cookiesPage.includes("almacenamiento local"));
check("/cookies aclara que no hay cookies de terceros para rastrear", /no tiene.{0,40}cookies de publicidad/.test(cookiesPage));

// --- 7. APIs de solicitudes --------------------------------------------
for (const [dir, base] of [
  ["arrepentimiento", "arrepentimiento"],
  ["baja-servicio", "baja"],
  ["reclamo", "reclamo"],
]) {
  const src = read(`src/app/api/legal/${dir}/route.ts`);
  check(`existe src/app/api/legal/${dir}/route.ts`, Boolean(src));
  check(`${dir} tiene rate-limit`, src?.includes("requestRateLimited") && src?.includes("checkRateLimit"));
}

// --- 8 y 9. Banner + gate de analítica ----------------------------------
const banner = read("src/components/legal/cookie-consent.tsx");
check("existe el componente del banner de cookies", Boolean(banner));
check("el banner es client component", banner?.startsWith('"use client"'));
check("el layout monta <CookieConsent />", layout.includes("<CookieConsent />"));
const consentLib = read("src/lib/cookie-consent.ts");
check("existe src/lib/cookie-consent.ts", Boolean(consentLib));
check("el consentimiento es opt-in (sin decisión no se trackea)", /return c \? c\.analytics : false/.test(consentLib || ""));
const beacon = read("src/components/analytics/analytics-beacon.tsx") || "";
check("la analítica propia está gateada por consentimiento", beacon.includes("analyticsAllowed()"));

// --- 10. Consentimiento en los registros -------------------------------
const registro = read("src/app/registro/page.tsx") || "";
check("/registro pide aceptar términos y privacidad", registro.includes("Términos y Condiciones") && registro.includes("Política de Privacidad"));
check("/registro bloquea el submit sin aceptar", registro.includes("!accepted"));
const register = read("src/app/register/page.tsx") || "";
check("/register pide aceptar términos y privacidad", register.includes("Términos y Condiciones") && register.includes("Política de Privacidad"));
check("/register bloquea el submit sin aceptar", register.includes("!accepted"));

// --- Extra: el banner no tapa el chrome inferior fijo --------------------
const bannerSrc = read("src/components/legal/cookie-consent.tsx") || "";
const consentSrc = consentLib || "";
check("el banner se posiciona por ruta (usePathname)", bannerSrc.includes("usePathname"));
check("el banner se oculta en la Pantalla TV (/pantalla)", consentSrc.includes('TV_SCREEN_PREFIX = "/pantalla"'));
check("el banner se oculta en /admin (backoffice)", /pathname\.startsWith\("\/admin"\)/.test(consentSrc));
check("el banner tiene un modo de layout por ruta", bannerSrc.includes("cookieBannerLayout(pathname, cartVisible)"));
check("el banner cubre la barra del menú /menu", consentSrc.includes('startsWith("/menu/")') && bannerSrc.includes('menu: "bottom-[calc(69px'));
check("el banner cubre la nav pública y la del panel", bannerSrc.includes('nav: "max-sm:bottom-[') && bannerSrc.includes('vendor: "max-lg:bottom-['));
check("el banner cubre la barra del carrito (móvil y desktop)", bannerSrc.includes('cart: "max-sm:bottom-[') && bannerSrc.includes('desktopCart: "sm:bottom-['));
check("el banner no cuenta dos veces el safe-area al levantarse", bannerSrc.includes('layout === "none" ? "pb-[max(1rem') && bannerSrc.includes(': "pb-4"'));
// TRAMPA REAL: las clases de Tailwind tienen que estar literales en el
// componente. Si se interpolan, el escáner no las genera y el banner vuelve a
// bottom-0 tapando la barra (así se rompió la primera vez).
const liftMap = bannerSrc.slice(bannerSrc.indexOf("LIFT_CLASS"), bannerSrc.indexOf("liftClass ="));
check("el mapa de levantado arma las clases LITERALMENTE (no interpola)", !/\$\{/.test(liftMap));
check("los altos del chrome están documentados en el runbook", (read("docs/legal-argentina.md") || "").includes("COOKIE_BANNER_LAYOUT"));

// --- Extra: arrepentimiento visible en el checkout ----------------------
const checkout = read("src/app/checkout/page.tsx") || "";
check("el checkout enlaza al Botón de Arrepentimiento", checkout.includes("/arrepentimiento"));
check("el checkout avisa que los datos van al comercio", /quien prepara y entrega/.test(checkout));

// --- Extra: las páginas legales están en el sitemap ----------------------
const sitemap = read("src/app/sitemap.ts") || "";
for (const [, route] of LEGAL_PAGES) {
  if (route === "/eliminar-cuenta") continue; // trámite de cuenta: no se indexa
  check(`sitemap incluye ${route}`, sitemap.includes(`\`${route}\``) || sitemap.includes(route));
}

if (failures) {
  console.log(`\n${failures} check(s) fallaron.`);
  process.exit(1);
}
console.log("\nTodos los checks de cumplimiento legal pasaron.");