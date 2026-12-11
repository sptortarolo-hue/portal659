#!/usr/bin/env node
/**
 * Invariantes de Finanzas > Bancos (libro bancario + conciliación).
 * Verifica que el informe use las mismas reglas que la Caja (sin
 * duplicar plata), que el cierre exija cero pendientes de ambos
 * lados y que la ubicación sea Finanzas (no Caja ni Config).
 *
 * Uso: node scripts/check-bank-reconciliation.mjs
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const checks = [];
const ok = (name, cond, detail = "") => checks.push({ name, ok: !!cond, detail });

const ledger = read("src/lib/bank-ledger.ts");
const match = read("src/lib/bank-match.ts");
const report = read("src/app/api/vendor/bank-reconciliation/report/route.ts");
const importRoute = read("src/app/api/vendor/bank-statements/import/route.ts");
const matchRoute = read("src/app/api/vendor/bank-reconciliation/match/route.ts");
const closeRoute = read("src/app/api/vendor/bank-statements/[id]/close/route.ts");
const sidebar = read("src/components/vendor/vendor-sidebar.tsx");
const dashboard = read("src/app/vendor/dashboard/page.tsx");
const cajaManager = read("src/components/dashboard/caja-manager.tsx");
const migration = read("supabase/self-host/migrate-bank-reconciliation.sql");
const manager = read("src/components/dashboard/bank-reconciliation-manager.tsx");
const settlementsMigration = read("supabase/self-host/migrate-provider-settlements.sql");
const settlementsImport = read("src/app/api/vendor/bank-settlements/import/route.ts");
const settlementsLib = read("src/lib/provider-settlements.ts");
const a4page = read("src/app/vendor/bancos/reporte/page.tsx");

// 1) Misma fuente de verdad que la Caja: preview/cancelados/ajustes fuera.
ok("el libro excluye ventas de ajuste post-cierre", ledger.includes("adjustmentSalesFilter"));
ok("el libro excluye pedidos de prueba", ledger.includes("COALESCE(o.is_preview, false) = false"));
ok("el libro excluye cancelados", ledger.includes("o.status <> 'cancelled'"));

// 2) Sin doble conteo: pedido con filas no vuelve a entrar por orders.
ok(
  "pedidos con order_payments no se duplican desde orders",
  ledger.includes("paid_via_payments, false") &&
    ledger.includes("sourceType: \"order_payment\"") &&
    ledger.includes("sourceType: \"order\"")
);

// 3) Saldo corrido: abrir con saldo inicial y cerrar = inicial + créditos − débitos.
ok(
  "saldo corrido con cierre aritmético",
  ledger.includes("running = round2(running + e.credit - e.debit)") &&
    ledger.includes("openingBalance + totalCredits - totalDebits")
);

// 4) Tolerante a migraciones: detecta columnas/tablas antes de consultar.
ok(
  "tolerante a migración sin aplicar",
  ledger.includes("hasColumn(POOL, \"expenses\", \"bank_account_id\")") &&
    ledger.includes("hasTable(POOL, \"bank_movements_manual\")") &&
    report.includes("migration_pending") === false &&
    report.includes("migrate-bank-reconciliation.sql")
);

// 5) Egresos atribuibles: gastos y reembolsos por transferencia entran al libro.
ok("los gastos por transferencia son débitos del libro", ledger.includes("sourceType: \"expense\"") && ledger.includes("payment_method = 'transferencia'"));
ok("los reembolsos por transferencia son débitos del libro", ledger.includes("sourceType: \"refund\""));

// 6) Importación con dedupe y validación aritmética del archivo.
ok("la importación deduplica por hash de línea", importRoute.includes("ON CONFLICT (vendor_id, bank_account_id, line_hash) DO NOTHING"));
ok("la importación valida saldo inicial + créditos − débitos = final", importRoute.includes("arithmeticOk"));

// 7) El cierre exige cero pendientes de AMBOS lados (criterio del sector).
ok(
  "el cierre exige extracto y libro conciliados",
  closeRoute.includes("unmatchedBookNet") &&
    closeRoute.includes("unmatchedLinesNet") &&
    closeRoute.includes("unmatched_pending") &&
    closeRoute.includes("status = 'closed'")
);

// 8) Un movimiento no se concilia dos veces por completo (tope por allocations).
ok(
  "el match topa lo asignado a línea y a movimiento",
  matchRoute.includes("lineRemaining") && matchRoute.includes("entryRemaining") && matchRoute.includes("Math.min(lineRemaining, entryRemaining)")
);

// 9) Sugerencias: exacto manda; ≤2% o nombre en la descripción; nunca automático.
ok(
  "sugerencias con confianza y tolerancia 2%",
  match.includes("amount * 0.02") && match.includes("\"exact\"") && match.includes("nameMatches")
);

// 10) Ubicación: grupo Finanzas de la sidebar, NO dentro de Config ni de Caja.
ok(
  "Bancos vive en el grupo Finanzas (sidebar)",
  sidebar.includes("{/* FINANZAS */}") &&
    sidebar.includes('handleTab("bancos")') &&
    sidebar.includes('label="Bancos"')
);
ok(
  "el tab Bancos existe en el dashboard con gate pos + no empleado",
  dashboard.includes('"bancos"') &&
    dashboard.includes("MemoBankReconciliationManager") &&
    dashboard.includes('tab === "bancos" ? "Bancos"')
);
ok(
  "Caja solo linkea (no aloja la conciliación)",
  cajaManager.includes("tab=bancos&account=") && !cajaManager.includes("BankReconciliationManager")
);

// 11) Descarga Excel + CSV desde el tab Bancos.
ok(
  "descarga XLSX multi-hoja y CSV desde el informe",
  report.includes('addWorksheet("Resumen")') &&
    report.includes('"Movimientos"') &&
    report.includes('"Sin asignar"') &&
    report.includes("text/csv")
);
ok("el manager ofrece Excel, CSV e importar extracto", manager.includes("⭳ Excel") && manager.includes("⭳ CSV") && manager.includes("Importar extracto"));

// 12) Migración aditiva con las cinco piezas.
ok(
  "migración con cuentas en egresos, movimientos manuales, extractos y matches",
  migration.includes("ALTER TABLE public.expenses") &&
    migration.includes("bank_movements_manual") &&
    migration.includes("bank_statements") &&
    migration.includes("bank_statement_lines") &&
    migration.includes("bank_matches")
);

// 13) Liquidaciones MP/Stripe: dedupe por liquidación del procesador.
ok(
  "liquidaciones con dedupe por proveedor + external_id",
  settlementsMigration.includes("UNIQUE (vendor_id, provider, external_id)") &&
    settlementsImport.includes("ON CONFLICT (vendor_id, provider, external_id) DO NOTHING")
);

// 14) El importador reconoce MP (Liberaciones) y Stripe (payouts).
ok(
  "importador flexible MP/Stripe",
  settlementsImport.includes('"liberacion"') &&
    settlementsImport.includes('"arrival"') &&
    settlementsImport.includes("bruto") &&
    settlementsImport.includes('"neto"')
);

// 15) El neto de la liquidación entra a las sugerencias y a la descarga.
ok(
  "liquidaciones en sugerencias y en el XLSX/CSV",
  report.includes('sourceType: "settlement"') &&
    report.includes('"Liquidaciones MP/Stripe"') &&
    settlementsLib.includes("source_type = 'settlement'")
);

// 16) El match acepta liquidaciones (source_type settlement).
ok("el matcher acepta liquidaciones del procesador", matchRoute.includes('sourceType === "settlement"'));

// 17) A4 imprimible del libro bancario.
ok(
  "A4 del libro bancario con datos del informe",
  a4page.includes("@page") &&
    a4page.includes("LIBRO BANCARIO") &&
    a4page.includes("/api/vendor/bank-reconciliation/report")
);

let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
}
console.log(`\n${checks.length - failed}/${checks.length} invariantes ok`);
process.exit(failed ? 1 : 0);
