/**
 * Invariantes de Caja offline ("Caja no funciona offline", dic-2026).
 *
 * La pestaña Caja y la pill no funcionaban sin red por tres capas:
 *  1. GET /api/vendor/cash-closing no estaba en los prefijos cacheables
 *     del SW ni había snapshot en IndexedDB → la pestaña moría en error
 *     y la pill perdía el turno al recargar.
 *  2. Ninguna escritura (abrir/movimiento/cerrar) pasaba por el outbox:
 *     sin conexión todo era "Revisá tu conexión".
 *  3. Las rutas de caja ignoraban client_key (reintento = segundo Z) y el
 *     gate shift_required corría ANTES del dedup en pos/order y en el
 *     cierre de mesa (replay tras cerrar la caja = venta muerta).
 *
 * Corre con: node scripts/check-caja-offline.mjs
 */
import { execFileSync } from "node:child_process";
import { readFileSync as rf } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p) => rf(join(root, p), "utf8");

let failures = 0;
const check = (label, cond) => {
  if (cond) console.log(`  OK  ${label}`);
  else {
    console.log(`  FAIL ${label}`);
    failures++;
  }
};

console.log("check-caja-offline");

const sw = read("public/sw.js");
const offlineDb = read("src/lib/offline-db.ts");
const cashOffline = read("src/lib/cash-offline.ts");
const snapshot = read("src/lib/offline-snapshot.ts");
const actions = read("src/lib/offline-actions.ts");
const hook = read("src/lib/use-cash-shift.ts");
const pill = read("src/components/vendor/cash-shift-pill.tsx");
const caja = read("src/components/dashboard/caja-manager.tsx");
const dashboard = read("src/app/vendor/dashboard/page.tsx");
const mostrador = read("src/components/vendor/mostrador.tsx");
const mesas = read("src/components/vendor/mesas.tsx");
const syncEngine = read("src/lib/sync-engine.ts");
const syncIdem = read("src/lib/sync-idempotency.ts");
const conflicts = read("src/components/vendor/offline-conflicts.tsx");
const routeClose = read("src/app/api/vendor/cash-closing/route.ts");
const routeOpen = read("src/app/api/vendor/cash-closing/open/route.ts");
const routeMovement = read("src/app/api/vendor/cash-closing/movement/route.ts");
const posOrder = read("src/app/api/vendor/pos/order/route.ts");
const tableClose = read("src/app/api/vendor/tables/[id]/close/route.ts");

// ── 1. Lectura: snapshot por caja + SW con match exacto ──
check("SW cachea /api/vendor/cash-closing", sw.includes('"/api/vendor/cash-closing"'));
check("SW cachea /api/vendor/cash-boxes", sw.includes('"/api/vendor/cash-boxes"'));
check(
  "SW: fallback de caja exacto en la query (no cruza cajas)",
  /isCashApi[\s\S]*?pathname\.startsWith\("\/api\/vendor\/cash-closing"\)/.test(sw) &&
    /await caches\.match\(request\)/.test(sw)
);
check("IDB: snapshot de caja tipado", /export type CashSnapshotPayload/.test(offlineDb));
check("IDB: save/getCashSnapshot por boxKey", /export function saveCashSnapshot/.test(offlineDb) && /export function getCashSnapshot/.test(offlineDb));
check("IDB: scope caja en el outbox", /scope: "pos" \| "mesas" \| "orders" \| "print" \| "caja"/.test(offlineDb));
check("snapshot: saveCashFromResponse guarda pedido+resuelto", /export function saveCashFromResponse/.test(snapshot) && /payloadBoxKey\(payload\)/.test(snapshot));
check("snapshot: loadCashSnapshotFor exacto por caja", /export function loadCashSnapshotFor/.test(snapshot));

// ── 2. Overlay puro por dispositivo ──
check("cash-offline: applyPendingCashActions", /export function applyPendingCashActions/.test(cashOffline));
check("cash-offline: pendingCashSalesDelta", /export function pendingCashSalesDelta/.test(cashOffline));
check("cash-offline: match por caja del dispositivo", /export function cashActionMatchesBox/.test(cashOffline) && /cashBoxId/.test(cashOffline));
check("cash-offline: las acciones muertas no se aplican", /OUTBOX_MAX_ATTEMPTS/.test(cashOffline) && /isLive/.test(cashOffline));

// ── 3. Escrituras encoladas ──
for (const t of ["cash_open", "cash_movement", "cash_close"]) {
  check(`outbox: tipo ${t}`, actions.includes(`"${t}"`));
}
check("hook: hidrata snapshot de su caja", /hydrateSnapshot/.test(hook) && /loadCashSnapshotFor/.test(hook));
check("hook: guarda snapshot al refrescar online", /saveCashFromResponse\(/.test(hook));
check("hook: movimiento encolado offline", /type: "cash_movement"/.test(hook) && /scope: "caja"/.test(hook));
check("hook: expone estimado con ventas pendientes", /estimatedDisponible/.test(hook) && /pendingSalesCash/.test(hook));
check("pill: apertura encolada offline", /type: "cash_open"/.test(pill) && /enqueueOfflineAction/.test(pill));
check("pill: recibe vendorId y lo pasa al hook", /vendorId\?: string \| null/.test(pill) && /useCashShift\(visible, 30000, vendorId\)/.test(pill));
check("caja: fallback a snapshot en vez de error seco", /loadCashSnapshotFor\(/.test(caja) && /recovered/.test(caja));
check("caja: sendCashAction encola open/movement/close", /type: "cash_open" \| "cash_movement" \| "cash_close"/.test(caja) && /sendCashAction\("cash_close"/.test(caja));
check("caja: banner sin conexión", /Sin conexión: mostraba los datos guardados/.test(caja));
check("caja: estimado en el arqueo", /Estimado con ventas offline pendientes/.test(caja));
check("dashboard: seed de caja al cargar", /fetch\("\/api\/vendor\/cash-closing"/.test(dashboard) && /saveCashFromResponse\(vid, "__default__"/.test(dashboard));
check("dashboard: pill y CajaManager reciben vendorId", /vendorId=\{vendor\.id\}/.test(dashboard) && /vendorId=\{vendor\?\.id\}/.test(dashboard));
check("mostrador/mesas: hook con su vendorId", /useCashShift\(true, 30000, vendorId\)/.test(mostrador) && /useCashShift\(true, 30000, vendorId\)/.test(mesas));

// ── 4. Sync engine + servidor ──
check("sync: ramas cash_*", /a\.type === "cash_open" \|\| a\.type === "cash_movement" \|\| a\.type === "cash_close"/.test(syncEngine));
check("sync: sync_in_progress reintentable", /code === "sync_in_progress"/.test(syncEngine));
check("sync: errores de negocio a muerto visible", /Errores de negocio \(turno ya abierto/.test(syncEngine));
check("idempotency: SyncAction incluye caja", /"cash_open"/.test(syncIdem) && /"cash_movement"/.test(syncIdem) && /"cash_close"/.test(syncIdem));
check("conflictos: labels de caja", /cash_open: "Apertura de caja"/.test(conflicts) && /cash_close: "Cierre de caja \(Z\)"/.test(conflicts));

for (const [name, src, action] of [
  ["open", routeOpen, "cash_open"],
  ["movement", routeMovement, "cash_movement"],
  ["close", routeClose, "cash_close"],
]) {
  check(
    `servidor ${name}: claim + store + dedup (${action})`,
    src.includes(`"${action}"`) &&
      /claimSyncKey\(/.test(src) &&
      /storeSyncResult\(/.test(src) &&
      /dedup: true/.test(src)
  );
}

// ── 5. Dedup ANTES que shift_required (replay tras cerrar no muere) ──
const posDedup = posOrder.indexOf("findOrderByClientKey(gate.vendor.id, clientKey)");
const posGate = posOrder.indexOf('code: "shift_required"');
check("pos/order: dedup antes del gate de turno", posDedup > -1 && posGate > -1 && posDedup < posGate);
const tcClaim = tableClose.indexOf('claimSyncKey(tx, gate.vendor.id, clientKey, "table_close")');
const tcGate = tableClose.indexOf('code: "shift_required"');
check("tables/close: claim antes del gate de turno", tcClaim > -1 && tcGate > -1 && tcClaim < tcGate);

// ── 6. Sintaxis del SW ──
try {
  execFileSync(process.execPath, ["--check", join(root, "public/sw.js")], { stdio: "pipe" });
  check("public/sw.js es JS válido", true);
} catch (e) {
  check("public/sw.js es JS válido", false);
  console.log(String(e.stderr || e.message).slice(0, 400));
}

console.log(
  failures === 0
    ? "\ncheck-caja-offline: OK (Caja lee y opera sin red en este dispositivo)"
    : `\ncheck-caja-offline: ${failures} invariante(s) rota(s)`
);
process.exit(failures === 0 ? 0 : 1);
