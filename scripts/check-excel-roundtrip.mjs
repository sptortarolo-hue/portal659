/**
 * Verificación del round-trip Excel export → edición → import.
 * Corre con: node scripts/check-excel-roundtrip.mjs
 *
 * Invariantes:
 *   1. MenuStudio (gastro/comercio) importa el catálogo Portal con
 *      /api/vendor/products/import (analyze + import), no con el viejo.
 *   2. El importador nuevo MATCHea por _id y actualiza nombre/tipo/moneda.
 *   3. Una celda vacía NO pisa el valor anterior (boolOrNull + guards).
 *   4. El importador viejo respeta stockControl=false explícito aunque
 *      la fila traiga stock numérico (0, 1, ...).
 */
import { readFileSync } from "node:fs";

let failures = 0;
function check(name, cond) {
  if (cond) console.log(`  ✔ ${name}`);
  else { console.error(`  ✘ ${name}`); failures++; }
}

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const menuStudio = read("src/components/dashboard/menu-studio.tsx");
const newImport = read("src/app/api/vendor/products/import/route.ts");
const oldImport = read("src/app/api/vendor/offers/import/route.ts");

console.log("Excel round-trip — check de invariantes\n");

console.log("1. MenuStudio usa el import Portal (no el viejo para el catálogo exportado)");
check("handlePortalImportFile apunta a /api/vendor/products/import", menuStudio.includes('fetch("/api/vendor/products/import"'));
check("hace analyze antes de importar (confirmación con conteos)", menuStudio.includes('fdAnalyze.append("action", "analyze")'));
check("el ítem del menú dice catálogo Portal", menuStudio.includes("Importar Excel (catálogo Portal)"));
check("el import viejo queda como genérico/FUDO separado", menuStudio.includes("Importar Excel genérico / FUDO"));

console.log("\n2. Importador nuevo: match por _id y campos completos");
check("match por _id primero (existingById)", newImport.includes('existingById.get(idRaw)'));
check("el UPDATE incluye name", newImport.includes('addField("name", name, true)'));
check("el UPDATE incluye type si viene explícito", newImport.includes('if (d.type != null) addField("type", d.type, true)'));
check("el UPDATE incluye currency si viene explícita", newImport.includes('if (d.currency != null) addField("currency", d.currency, true)'));

console.log("\n3. Celdas vacías no pisan valores (update parcial)");
check("boolOrNull preserva null ante celda vacía", newImport.includes("function boolOrNull"));
check("stock_control se parsea con boolOrNull", newImport.includes('stock_control: boolOrNull(col(r, "controlar_stock"'));
check("el UPDATE de stock_control está guardado por != null", newImport.includes('if (d.stock_control != null) addField("stock_control"'));
check("available también está guardado", newImport.includes('if (d.available != null) addField("available"'));

console.log("\n4. Importador viejo: false explícito manda");
check("existe explicitStockControl", oldImport.includes("explicitStockControl"));
check("ya no infiere true solo por existir stock", !oldImport.includes("(it as CleanedItem).stockControl === true || rowStockNum != null"));
check("la condición de UPDATE usa explicitStockControl", oldImport.includes("explicitStockControl != null"));

console.log("\n5. Semántica (simulación de la regla corregida)");
function rowStockControlNew(it, rowStockNum) {
  const explicit = typeof it.stockControl === "boolean" ? it.stockControl : undefined;
  return explicit ?? rowStockNum != null;
}
check("false explícito + stock 0 → false (no se revierte)", rowStockControlNew({ stockControl: false }, 0) === false);
check("false explícito + stock 25 → false", rowStockControlNew({ stockControl: false }, 25) === false);
check("true explícito + sin stock → true", rowStockControlNew({ stockControl: true }, null) === true);
check("sin flag + con stock → true (inferencia legacy)", rowStockControlNew({}, 5) === true);
check("sin flag + sin stock → false", rowStockControlNew({}, null) === false);

console.log(failures === 0 ? "\n✔ Todos los chequeos pasaron." : `\n✘ ${failures} chequeo(s) fallaron.`);
process.exit(failures === 0 ? 0 : 1);
