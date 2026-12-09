/**
 * Invariantes del arranque offline del panel (v20, incidente dic-2026:
 * "si no hay internet la aplicación no sigue funcionando").
 *
 * El panel tiene modo offline (Track Ventas F1-F6), pero recargar la PWA
 * con una pestaña abierta caía a offline.html porque:
 *  1. el match del documento y de las APIs era EXACTO en la query — la PWA
 *     recarga /vendor/dashboard?tab=pos y el push abre ?tab=turnos,
 *     mientras el SW guarda la URL pelita;
 *  2. el SW nuevo quedaba "esperando" hasta que alguien tocara
 *     "Actualizar": sin internet ese día no llega nunca (círculo vicioso);
 *  3. el catálogo/mesas para vender offline se guardaban solo al abrir
 *     Mostrador/Mesas.
 * Este script verifica que ninguno de los tres se vuelva a romper.
 *
 * Corre con: node scripts/check-offline-sw.mjs
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), "utf8");

const sw = read("public/sw.js");
const banner = read("src/components/pwa/update-available-banner.tsx");
const snapshot = read("src/lib/offline-snapshot.ts");
const dashboard = read("src/app/vendor/dashboard/page.tsx");
const mostrador = read("src/components/vendor/mostrador.tsx");

let failures = 0;
const check = (label, cond) => {
  if (cond) console.log(`  OK  ${label}`);
  else {
    console.log(`  FAIL ${label}`);
    failures++;
  }
};

console.log("check-offline-sw");

// ── 1. Match tolerante: la query y la barra final no pueden perder el doc ──
check("el SW declara el match tolerante (ignoreSearch)", /ignoreSearch:\s*true/.test(sw));
check("el documento del panel se busca con matchCached", /const cachedResponse = await matchCached\(request\);/.test(sw));
// Excepción caja (check-caja-offline): cash-closing usa match exacto por
// query porque el resumen es por caja; el resto sigue tolerante.
check("las APIs cacheadas se buscan con matchCached (salvo caja exacta)", /await matchCached\(request\)/.test(sw) && /isCashApi[\s\S]*?await caches\.match\(request\)/.test(sw));
check("existe el helper matchCached con ignoreSearch", /async function matchCached\(request\)[\s\S]*?caches\.match\(request, \{ ignoreSearch: true \}\)/.test(sw));
check("/vendor sin subpath cae al documento del dashboard", /if \(p === "\/vendor"\) return "\/vendor\/dashboard";/.test(sw));
check("la barra final se normaliza", sw.includes('p = p.replace(/\\/+$/, "");'));
check("el doc fallback cubre /vendor además de /vendor/*", /url\.pathname === "\/vendor" \|\| url\.pathname\.startsWith\("\/vendor\/"\)/.test(sw));

// ── 2. Sin timeout, "Wi-Fi sin internet" deja la pantalla en blanco ────────
check("hay helper de fetch con timeout", /function fetchWithTimeout\(/.test(sw));
check("el documento del panel usa fetch con timeout", /const networkResponse = await fetchWithTimeout\(request\);/.test(sw));
check("el reintento también usa timeout", /const retry = await fetchWithTimeout\(request\);/.test(sw));
check("las APIs cacheadas usan fetch con timeout", /const networkResponse = await fetchWithTimeout\(request\);[\s\S]*?API_CACHE/.test(sw));
check("el timeout es razonable (2-8s)", (() => { const m = sw.match(/FETCH_TIMEOUT_MS = (\d+)/); return m && +m[1] >= 2000 && +m[1] <= 8000; })());

// ── 3. La actualización del SW no puede quedar colgada para siempre ───────
check("el banner aplica la actualización al volver la red", /window\.addEventListener\("online", onOnline\)/.test(banner));
check("el banner auto-aplica si el SW espera demasiado", /WAITING_GRACE_MS/.test(banner) && /Date\.now\(\) - since > WAITING_GRACE_MS/.test(banner));
check("el aviso sigue estando (botón Actualizar)", /SKIP_WAITING/.test(banner));
check("no se recarga a ciegas: solo tras controllerchange", /addEventListener\("controllerchange"/.test(banner));

// ── 4. El panel no arranca a medias: faltaban APIs en el caché ───────────
for (const p of ["bookings", "variants", "gallery", "product-images", "quotes"]) {
  check(`API cacheable: /api/vendor/${p}`, new RegExp(`"/api/vendor/${p}"`).test(sw));
}
check("API cacheable: /api/subscriptions/plans", /"\/api\/subscriptions\/plans"/.test(sw));

// ── 5. Con una carga online alcanza para vender offline ──────────────────
check("el dashboard guarda catálogo al cargar", /saveCatalogFromDashboardLoad\(/.test(dashboard));
check("el dashboard guarda mesas al cargar", /saveTablesFromDashboardLoad\(/.test(dashboard));
check("el dashboard pide /api/vendor/tables", /fetch\("\/api\/vendor\/tables"/.test(dashboard));
check("el snapshot proyecta campos livianos", /export function slimProductsForSnapshot/.test(snapshot));
check("el snapshot no guarda descripción", !/description:/.test(snapshot));

// ── 6. Anti-deriva: la proyección espeja la del Mostrador ────────────────
const mostradorFields = (mostrador.match(/saveCatalogSnapshot\(vid, \{[\s\S]*?products: mapped\.map\(\(p: any\) => \(\{([\s\S]*?)\}\),/) || [])[1] || "";
const helperFields = (snapshot.match(/return mapped\.map\(\(p: any\) => \(\{([\s\S]*?)\}\)\);/) || [])[1] || "";
const fields = (s) =>
  (s.match(/^\s+(\w+):/gm) || [])
    .map((l) => l.trim().replace(/:$/, ""))
    .filter((f) => f !== "...");
const mf = fields(mostradorFields);
const hf = fields(helperFields);
check("la proyección del snapshot no perdió campos vs Mostrador", mf.length > 5 && mf.every((f) => hf.includes(f)));
check("la proyección del helper no inventa campos", hf.every((f) => mf.includes(f) || f === "promo_price"));

// ── 7. Sintaxis del SW ──────────────────────────────────────────────────
import { execFileSync } from "node:child_process";
try {
  execFileSync(process.execPath, ["--check", join(root, "public/sw.js")], { stdio: "pipe" });
  check("public/sw.js es JS válido", true);
} catch (e) {
  check("public/sw.js es JS válido", false);
  console.log(String(e.stderr || e.message).slice(0, 400));
}

console.log(
  failures === 0
    ? "\ncheck-offline-sw: OK (el panel arranca offline en cualquier pestaña)"
    : `\ncheck-offline-sw: ${failures} invariante(s) rota(s)`
);
process.exit(failures === 0 ? 0 : 1);