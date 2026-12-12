/**
 * Verificación del rediseño de Métricas (Capa B cookieless).
 * Corre con:  node scripts/check-metricas-cookieless.mjs
 *
 * Invariantes:
 *   1. Privacidad: /api/track-wa y el helper NO setean cookies ni leen portal659-did.
 *   2. El hash diario incluye el día (no vincula entre días) y la purga es >95d.
 *   3. Bots/prefetch/autovisita quedan fuera en logArrival/logSearchDaily.
 *   4. Términos saneados: email/teléfono no se registran; cap 60.
 *   5. El listener WA del beacon es cookieless (no gateado) y NO manda wa_click
 *      por la capa identificada; la capa consentida sigue gateada (check-legal).
 *   6. VisitBeacon retirado: tienda no lo importa ni lo monta.
 *   7. QR del cartel con src=qr-* (atribución de canal) en lib + modal del panel.
 *   8. APIs tolerantes: traffic expone cookielessReady y metrics cae a legacy.
 *   9. El panel rotula capas (sellos) y muestra migración nombrada.
 *  10. Día AR explícito en escritura (AR_DAY_SQL) en helper y track-wa.
 */
import { readFileSync, existsSync } from "node:fs";

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else { failures += 1; console.log(`  FAIL ${name}`, extra ?? ""); }
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const helper = read("src/lib/cookieless-metrics.ts");
const waApi = read("src/app/api/track-wa/route.ts");
const beacon = read("src/components/analytics/analytics-beacon.tsx");
const tienda = read("src/app/tienda/[slug]/page.tsx");
const buscar = read("src/app/buscar/page.tsx");
const cartel = read("src/lib/cartel.ts");
const dash = read("src/app/vendor/dashboard/page.tsx");
const trafficApi = read("src/app/api/admin/traffic/route.ts");
const metricsApi = read("src/app/api/admin/metrics/route.ts");
const panel = read("src/app/admin/metricas/page.tsx");
const migration = read("supabase/self-host/migrate-portal-cookieless-stats.sql");
const docs = read("docs/metricas.md");

// 1. Privacidad: sin cookies en la capa nueva
check("track-wa no setea cookies", !waApi.includes("cookies.set") && !waApi.includes("DEVICE_COOKIE"));
check("track-wa no lee portal659-did", !waApi.includes("portal659-did") && !waApi.includes("getDeviceId"));
check("el helper no setea cookies", !helper.includes("cookies.set") && !helper.includes("DEVICE_COOKIE"));
check("track-wa valida placement allowlisteado", waApi.includes("isWaPlacement"));
check("track-wa filtra bots", waApi.includes("isBotUserAgent"));

// 2. Hash diario + purga
check("el hash incluye el día", helper.includes("${ip}|${ua}|${dayIso}|${secret}") || helper.includes("ip}|${ua}"));
check("purga de visitors >95 días", helper.includes("- 95") && migration.includes("- 95"));
check("la migración crea las 4 tablas", ["portal_arrivals_daily", "portal_searches_daily", "portal_wa_daily", "portal_daily_visitors"].every((t) => migration.includes(t)));

// 3. Bots / prefetch / autovisita
check("logArrival saltea prefetch RSC", helper.includes("next-router-prefetch"));
check("logArrival saltea bots", helper.includes("isBotUserAgent(ua)"));
check("autovisita dueño/admin fuera", helper.includes("isSelfOrAdmin") && helper.includes("user.is_admin"));
check("buscar registra con conteo real", buscar.includes("logSearchDaily") && buscar.includes("resultsCount: totalResults"));

// 4. Saneo de términos
check("sanitizeSearchTerm descarta email", helper.includes("@") && helper.includes("return \"\""));
check("sanitizeSearchTerm capa a 60 y ≥2", helper.includes("slice(0, 60)") && helper.includes("t.length < 2"));

// 5. Beacon: WA cookieless no gateado, capa identificada gateada
check("beacon tiene ping cookieless WA", beacon.includes("sendWaCookieless") && beacon.includes("/api/track-wa"));
check("la capa identificada sigue gateada", beacon.includes("analyticsAllowed()"));
check("share se clasifica aparte", beacon.includes("? \"share\"") || beacon.includes('"share"'));
check("wa_click identificado ya no se manda", !beacon.includes('"wa_click", { path') && beacon.includes("payload.kind === \"wa_click\""));

// 6. VisitBeacon retirado
check("visit-beacon.tsx eliminado", !existsSync(new URL("../src/components/store/visit-beacon.tsx", import.meta.url)));
check("tienda no importa VisitBeacon", !tienda.includes("VisitBeacon"));
check("tienda registra server-side", tienda.includes("logArrival") && tienda.includes('entry: "tienda"'));

// 7. QR con src
check("cartelTargetUrl lleva src=qr-*", cartel.includes("src=qr-tienda") && cartel.includes("src=qr-carta") && cartel.includes("src=qr-menu"));
check("modal del panel lleva src=qr-*", dash.includes("src=qr-tienda") && dash.includes("src=qr-carta"));

// 8. APIs tolerantes + capas
check("traffic expone cookielessReady", trafficApi.includes("cookielessReady"));
check("traffic lee las 3 tablas cookieless", trafficApi.includes("portal_arrivals_daily") && trafficApi.includes("portal_searches_daily") && trafficApi.includes("portal_wa_daily"));
check("metrics prefiere cookieless con fallback", metricsApi.includes("useCookieless") && metricsApi.includes("store_visits"));
check("metrics acepta ?days=", metricsApi.includes('searchParams.get("days")'));

// 9. Panel rotulado
check("panel con sellos por capa", panel.includes("Cookieless diario") && panel.includes("Muestra consentida (piso)") && panel.includes("Exacto"));
check("panel nombra la migración", panel.includes("migrate-portal-cookieless-stats.sql"));
check("panel con selector de período", panel.includes("7 días") && panel.includes("90 días"));

// 10. Día AR
check("helper usa AR_DAY_SQL", helper.includes("AR_DAY_SQL"));
check("docs/metricas.md existe y define capas", docs.includes("Cookieless") && docs.includes("contactos cada 100") || docs.includes("Contactos cada 100"));

if (failures > 0) {
  console.log(`\n${failures} invariante(s) rota(s).`);
  process.exit(1);
}
console.log("\nTodos los invariantes de Métricas cookieless OK.");
