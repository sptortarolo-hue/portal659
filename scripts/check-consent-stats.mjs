/**
 * Verificación del contador de consentimiento (por qué el contador de
 * visitantes cayó y cómo se lee ahora). Corre con:
 *   node scripts/check-consent-stats.mjs
 *
 * Invariantes:
 *   1. Los `kind` coinciden en migración, lib, API y panel (no se pueden
 *      desincronizar en silencio).
 *   2. PRIVACIDAD: la tabla no tiene device_id/cookie/IP/path — el contador
 *      es un agregado, no un registro de personas.
 *   3. El beacon de decisión NO está gateado por analyticsAllowed(): si lo
 *      estuviera, rechazar la analítica haría invisible el propio rechazo.
 *   4. El opt-in de la analítica queda INTACTO (misma línea que verifica
 *      scripts/check-legal.mjs y el beacon sigue llamando a analyticsAllowed).
 *   5. Se saltean /vendor, /admin y /preview: el panel no es tráfico.
 *   6. Incremento atómico (ON CONFLICT sobre el PK): dos beacons simultáneos
 *      no pierden uno.
 *   7. Día en huso AR explícito en escritura y lectura.
 *   8. Tolerancia a migración sin aplicar: 42P01 → ok + skipped, y el panel
 *      avisa nombrando el archivo.
 *   9. El banner manda las DOS ramas de la decisión y el "shown" una sola
 *      vez por sesión/día.
 *  10. El contador nunca setea cookies (no hay res.cookies.set en la ruta).
 */
import { readFileSync } from "node:fs";
import { CONSENT_KINDS, isConsentKind } from "../src/lib/cookie-consent.ts";

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`, extra ?? "");
  }
};

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const migration = read("supabase/self-host/migrate-portal-consent-stats.sql");
const api = read("src/app/api/track-consent/route.ts");
const lib = read("src/lib/cookie-consent.ts");
const banner = read("src/components/legal/cookie-consent.tsx");
const beacon = read("src/components/analytics/analytics-beacon.tsx");
const trafficApi = read("src/app/api/admin/traffic/route.ts");
const panel = read("src/app/admin/metricas/page.tsx");
const legalCheck = read("scripts/check-legal.mjs");

// --- 1. kinds consistentes en todos lados ---
const sqlKinds = (migration.match(/CHECK \(kind IN \(([^)]+)\)\)/)?.[1] || "")
  .split(",")
  .map((s) => s.trim().replace(/^'|'$/g, ""))
  .sort();
check(
  "los kinds coinciden en migración y lib",
  JSON.stringify(sqlKinds) === JSON.stringify([...CONSENT_KINDS].sort()),
  `sql=${JSON.stringify(sqlKinds)} lib=${JSON.stringify([...CONSENT_KINDS])}`
);
check("la API valida el kind con el helper compartido", api.includes("isConsentKind(kind)"));
check("el panel lee shown / all / necessary", ["shown", "all", "necessary"].every((k) => panel.includes(k)));
check("isConsentKind acepta los válidos y rechaza basura", CONSENT_KINDS.every(isConsentKind) && !isConsentKind("pageview"));

// --- 2. priviedad: contador agregado, sin identificar ---
const tableBody = migration.slice(migration.indexOf("CREATE TABLE"));
check("la tabla NO tiene device_id", !/device_id/.test(tableBody));
check("la tabla NO guarda path ni ip", !/\bpath\b|\bip\b/i.test(tableBody));
check("la API no lee cookies del visitante", !/getDeviceId|headers\.get\("cookie"\)/.test(api));
check("la API no setea cookies", !/cookies\.set/.test(api));
check("el comentario explica el no-gate", api.includes("NO está gateado por `analyticsAllowed()`"));

// --- 3/4. el opt-in de la analítica sigue intacto ---
check(
  "la lib conserva la línea que verifica check-legal.mjs",
  lib.includes("return c ? c.analytics : false;")
);
check(
  "el beacon sigue gateado por consentimiento",
  beacon.includes("analyticsAllowed()")
);
check(
  "check-legal sigue cubriendo las dos invariantes",
  legalCheck.includes("/return c \\? c\\.analytics : false/") && legalCheck.includes('beacon.includes("analyticsAllowed()")')
);

// --- 5. mismo skip que la analítica ---
check("se saltean /vendor, /admin y /preview", lib.includes('"/vendor", "/admin", "/preview"'));
check("consentTrackablePath rechaza /admin", lib.includes("return !CONSENT_TRACK_SKIP_PREFIXES.some"));
check("el banner no mide rutas ocultas del aviso", lib.includes("consentTrackablePath(window.location.pathname)"));

// --- 6. incremento atómico ---
check("upsert atómico sobre (day, kind)", /ON CONFLICT \(day, kind\) DO UPDATE SET n = portal_consent_stats\.n \+ 1/.test(api));

// --- 7. día en huso AR ---
check("la escritura pasa el día AR explícito", api.includes("AR_DAY_SQL"));
check("la lectura del admin usa la misma conversión", trafficApi.includes("${AR_DAY_SQL} - ${days - 1}") && trafficApi.includes("generate_series(${since}"));

// --- 8. tolerancia a migración sin aplicar ---
check("42P01 → ok + skipped", api.includes('e?.code === "42P01"'));
check("el admin expone consentReady", trafficApi.includes("consentReady"));
check("el panel avisa nombrando la migración", panel.includes("migrate-portal-consent-stats.sql"));

// --- 9. el banner manda los eventos ---
check("manda la decisión en las dos ramas", banner.includes('reportConsent(analytics ? "all" : "necessary")'));
check("manda el aviso visto una sola vez", banner.includes("reportConsentShownOnce()"));
check("el shown se dedupea por sesión/día", lib.includes("portal659-consent:shown:"));

// --- 10. el contador nunca rompe la página ---
check("la ruta devuelve 200 siempre", api.includes("return NextResponse.json({ ok: true") && !api.includes("status: 500"));

if (failures > 0) {
  console.log(`\n${failures} invariante(s) rota(s).`);
  process.exit(1);
}
console.log("\nTodos los invariantes del contador de consentimiento OK.");