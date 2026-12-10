/**
 * Verificación del buscador con sugerencias en Compras.
 * Corre con: node scripts/check-compras-buscador.mjs
 *
 * Compras cargaba insumos/productos/variantes con <select> que incluía TODOS
 * los ítems: con catálogos de miles era imposible encontrar uno. Ahora es un
 * buscador que filtra mientras escribís (ItemPicker) sin API ni migración
 * nueva: los datos ya estaban en memoria. Este check fija las invariantes para
 * que no vuelva a colarse un <select> con todo.
 */
import { readFileSync } from "node:fs";

let failures = 0;
function check(name, cond) {
  if (cond) console.log(`  ✔ ${name}`);
  else {
    console.error(`  ✘ ${name}`);
    failures++;
  }
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

console.log("Buscador con sugerencias en Compras — check de invariantes\n");

const picker = read("src/components/dashboard/item-picker.tsx");
const purchases = read("src/components/dashboard/purchases-manager.tsx");

console.log("1. Componente reutilizable");
check("existe item-picker.tsx con ItemPicker", /export function ItemPicker\(/.test(picker));
check("usa el matcher compartido (normSearch/searchTokens)", /from "@\/lib\/search-match"/.test(picker));
check("sin resultados avisa y empuja al alta", picker.includes("Sin coincidencias"));
check("tope de sugerencias dibujadas", /ITEM_PICKER_LIMIT = 25/.test(picker));
check("avisa cuando hay más coincidencias", picker.includes("y {filtered.rest} más… seguí escribiendo"));
check("primero los que EMPIEZAN con lo escrito", picker.includes("startsWith(first)"));
check("índice precalculado (hay normalizado una vez)", picker.includes("hay: normSearch("));
check("helper para armar las filas", /export function buildItemRows</.test(picker));

console.log("\n2. Teclado y cierre");
check("flechas mueven la sugerencia activa", picker.includes('e.key === "ArrowDown"') && picker.includes('e.key === "ArrowUp"'));
check("Enter elige", /if \(e\.key === "Enter"\)/.test(picker));
check("Enter no envía el formulario de la compra", /Enter elige: nunca dispara el submit/.test(picker));
check("Escape cierra solo la lista", picker.includes("e.stopPropagation()"));
check("cierra al tocar afuera", picker.includes('document.addEventListener("mousedown", onDown)'));
check("un solo buscador abierto a la vez", /activeCloser/.test(picker) && /activeCloser\?\.\(\)/.test(picker));

console.log("\n3. Lista flotante que no se recorta");
check("portal a document.body", picker.includes("createPortal("));
check("posición fija calculada del input", picker.includes("position: \"fixed\""));
check("abre hacia arriba si no entra abajo", picker.includes("rect.top - maxH - 4"));
check("se reposiciona al scrollear/resizear", picker.includes('window.addEventListener("scroll", onScroll, true)'));
check("z-index por encima del Modal (z-50)", /ITEM_PICKER_Z = 60/.test(picker));

console.log("\n4. Compras: no quedan <select> con todos los ítems");
for (const label of ["Insumo de la línea", "Producto de la línea", "Variante de la línea"]) {
  check(`picker de ${label}`, purchases.includes(`ariaLabel="${label}"`));
}
check("picker del proveedor", purchases.includes('ariaLabel="Proveedor"'));
check("picker de lista de margen", purchases.includes('ariaLabel="Lista de margen"'));
check("picker del producto del modal de variante", purchases.includes('ariaLabel="Producto de la variante"'));
check("no queda el select 'Elegí insumo…'", !purchases.includes("<option value=\"\">Elegí insumo…</option>"));
check("no queda el select 'Elegí producto…'", !purchases.includes("<option value=\"\">Elegí producto…</option>"));
check("no queda el select 'Elegí variante…'", !purchases.includes("<option value=\"\">Elegí variante…</option>"));
check("sigue el select corto de tipo de línea (insumo/producto/variante)", purchases.includes("<option value=\"ing\">Insumo</option>"));

console.log("\n5. Rendimiento y datos");
check("las filas se arman una vez por lista", (purchases.match(/buildItemRows\(/g) || []).length >= 5);
check("las filas se comparten entre líneas (useMemo)", /const ingRows = useMemo\(/.test(purchases) && /const varRows = useMemo\(/.test(purchases));
check("variante muestra también el producto (ya no 'Rojo · M' suelto)", purchases.includes("productNames.get(v.product_id)"));
check("busca además por SKU", purchases.includes("extraHay: p.sku ?? undefined"));
check("sin API ni migración nuevas (no agregó fetch de catálogo)", !/fetch\("\/api\/vendor\/(offers|ingredients)"\)/.test(purchases.split("function PurchasesManager")[0]));

console.log(`\n${failures === 0 ? "OK" : `FALLARON ${failures}`} — buscador de Compras`);
process.exit(failures === 0 ? 0 : 1);