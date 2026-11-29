/**
 * Chequeo de overflow horizontal en mobile.
 * Uso: node scripts/check-mobile-overflow.mjs
 *
 * Requiere el servidor local corriendo (npm run dev) en MOBILE_CHECK_URL.
 * Si se pasa MOBILE_CHECK_TOKEN (JWT de vendedor), también audita /vendor.
 *
 * Un elemento "sale" si su rect supera el viewport y NO está dentro de un
 * contenedor con scroll horizontal (carruseles y filas scrolleables son
 * intencionales). Cuenta también los recortados por overflow-x: clip.
 */
import { chromium } from "playwright";

const BASE = process.env.MOBILE_CHECK_URL || "http://localhost:3000";
const TOKEN = process.env.MOBILE_CHECK_TOKEN || "";
const ADMIN_TOKEN = process.env.MOBILE_CHECK_ADMIN_TOKEN || "";
const WIDTHS = [320, 360, 390];
const PUBLIC_ROUTES = [
  "/", "/buscar", "/comercios", "/barrio", "/mapa", "/planes", "/manuales",
  "/tienda/las-empanadas-de-maria", "/carta/las-empanadas-de-maria",
  "/mis-pedidos", "/favoritos", "/perfil", "/privacidad", "/login", "/registro",
];
const VENDOR_ROUTES = ["/vendor/dashboard", "/vendor/suscripcion", "/vendor/carta-qr", "/vendor/soporte"];
const ADMIN_ROUTES = [
  "/admin", "/admin/planes", "/admin/suscripciones", "/admin/comercios",
  "/admin/usuarios", "/admin/monitor", "/admin/config", "/admin/metricas",
  "/admin/logisticas", "/admin/resenas", "/admin/auditoria", "/admin/portal-wa",
  "/admin/bots", "/admin/alerta", "/admin/soporte", "/admin/seguridad", "/admin/ia",
];

const detect = () => {
  const W = window.innerWidth;
  return [...document.querySelectorAll("body *")]
    .filter((e) => {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      if (s.display === "none" || s.visibility === "hidden" || r.width === 0) return false;
      /* Las posiciones con left negativo son el drawer cerrado (intencional).
         Sólo nos interesa lo que se corta por el borde derecho. */
      if (r.right <= W + 1) return false;
      const hasText = !!(e.textContent || "").trim();
      let p = e.parentElement;
      while (p && p !== document.body) {
        const ps = getComputedStyle(p);
        if (ps.overflowX === "auto" || ps.overflowX === "scroll") return false;
        /* Círculos/decoración recortada a propósito dentro de overflow:hidden.
           El contenido con texto SIGUE reportándose aunque esté recortado. */
        if (!hasText && (ps.overflowX === "hidden" || ps.overflowX === "clip")) return false;
        p = p.parentElement;
      }
      return true;
    })
    .map((e) => {
      const r = e.getBoundingClientRect();
      return {
        tag: e.tagName.toLowerCase(),
        cls: typeof e.className === "string" ? e.className.slice(0, 60) : "",
        text: (e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 30),
        right: Math.round(r.right),
      };
    })
    .sort((a, b) => b.right - a.right);
};

let failures = 0;
const browser = await chromium.launch({ headless: true });

async function checkRoutes(ctx, routes, width) {
  const page = await ctx.newPage();
  for (const route of routes) {
    try {
      await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForTimeout(1400);
      const skip = page.getByRole("button", { name: "Saltar" });
      if (await skip.count() && await skip.first().isVisible()) await skip.first().click();
      const bad = await page.evaluate(detect);
      const docWide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (bad.length || docWide) {
        failures++;
        console.log(`FAIL ${width}px ${route} · scrollWidth excedido=${docWide} · elementos=${bad.length}`);
        for (const b of bad.slice(0, 5)) console.log(`     ${b.tag} "${b.text}" right=${b.right} class="${b.cls}"`);
      } else {
        console.log(`ok   ${width}px ${route}`);
      }
    } catch (e) {
      failures++;
      console.log(`FAIL ${width}px ${route} · ${String(e.message).slice(0, 100)}`);
    }
  }
}

try {
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 844 } });
    if (TOKEN) await ctx.addCookies([{ name: "sb-access-token", value: TOKEN, domain: "localhost", path: "/" }]);
    await checkRoutes(ctx, TOKEN ? [...PUBLIC_ROUTES, ...VENDOR_ROUTES] : PUBLIC_ROUTES, width);
    await ctx.close();

    if (ADMIN_TOKEN) {
      const adminCtx = await browser.newContext({ viewport: { width, height: 844 } });
      await adminCtx.addCookies([{ name: "sb-access-token", value: ADMIN_TOKEN, domain: "localhost", path: "/" }]);
      await checkRoutes(adminCtx, ADMIN_ROUTES, width);
      await adminCtx.close();
    }
  }
} finally {
  await browser.close();
}
if (failures) {
  console.log(`\ncheck-mobile-overflow: ${failures} fallo(s)`);
  process.exit(1);
}
console.log("\ncheck-mobile-overflow: todo OK");
