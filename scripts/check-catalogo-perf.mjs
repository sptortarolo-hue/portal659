/**
 * Invariantes de performance del panel con catálogos grandes.
 *
 * Incidente (dic-2026): un comercio cargó 7000 productos y la navegación del
 * panel dejó de ser fluida ("tarda en abrir lo que tocás"). Causas:
 *   1) el Catálogo (MenuStudio) se montaba desde el arranque del dashboard
 *      aunque estuvieras en "Hoy" y dibujaba los 7000 productos DOS veces
 *      (cards mobile + tabla desktop), sin paginar;
 *   2) Mesas dibujaba los 7000 fichas DOS veces (grilla + sheet) y con un
 *      `onAdd` inestable que anulaba el memo de la tarjeta en cada tecla;
 *   3) el filtrado del Catálogo llamaba getPricingStatus hasta 4 veces por
 *      producto por tecla (~28k llamadas con 7000 productos);
 *   4) las búsquedas armaban strings en minúscula por producto por pulsación.
 *
 * Lo que se arregló (y este script verifica):
 *   - Catálogo, OfferList y Mesas dibujan UNA PÁGINA con "Ver más";
 *     buscar / filtrar / masivas operan sobre el catálogo COMPLETO;
 *   - el Catálogo se monta al entrar al tab (no desde el arranque);
 *   - ProductPickCard recibe un callback ESTABLE (useCallback + ref);
 *   - los snapshots offline NO se tocan (check-offline-sw.mjs los cubre).
 *
 * Corre con: node scripts/check-catalogo-perf.mjs
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), "utf8");

const dashboard = read("src/app/vendor/dashboard/page.tsx");
const menuStudio = read("src/components/dashboard/menu-studio.tsx");
const shared = read("src/components/dashboard/shared.tsx");
const productsTable = read("src/components/dashboard/products-table.tsx");
const mesas = read("src/components/vendor/mesas.tsx");

let failures = 0;
const check = (label, cond) => {
  if (cond) console.log(`  OK  ${label}`);
  else { console.log(`  FAIL ${label}`); failures++; }
};

console.log("check-catalogo-perf");

// ── 1. El Catálogo no se monta con el dashboard ────────────────────────────
check(
  "dashboard: 'menu' NO está en el arranque de mountedTabs",
  /new Set\(\["hoy", "orders", "config"\]\)/.test(dashboard)
);
check(
  "dashboard: el tab menu está gateado por mountedTabs",
  /mountedTabs\.has\("menu"\) && \(isGastro \|\| isComercio \?/.test(dashboard)
);
check(
  "dashboard: el tab menu sigue montándose al entrar (effect de mountedTabs)",
  /setMountedTabs\(\(prev\) => \(prev\.has\(tab\) \? prev : new Set\(prev\)\.add\(tab\)\)\)/.test(dashboard)
);

// ── 2. Catálogo (MenuStudio): paginación de dibujo ────────────────────────
check("menu-studio define el tamaño de página", /const CATALOG_PAGE = \d+;/.test(menuStudio));
check("menu-studio pagina la tabla (slice, no map completo)", /offers=\{visibleOffers\}/.test(menuStudio));
check("menu-studio pasa el catálogo filtrado COMPLETO a la tabla", /allOffers=\{filteredOffers\}/.test(menuStudio));
check("menu-studio pasa el catálogo completo a OfferList (ofrece su paginación)", /<OfferList\s+offers=\{filteredOffers\}/.test(menuStudio));
check("menu-studio muestra el conteo (Mostrando X de Y)", /Mostrando \{Math\.min\(visibleCount, filteredOffers\.length\)\} de/.test(menuStudio));
check("menu-studio tiene botón para ver más", /Ver \{Math\.min\(CATALOG_PAGE, filteredOffers\.length - visibleCount\)\} más/.test(menuStudio));
check(
  "menu-studio vuelve a la página 1 al cambiar filtro (estado derivado)",
  /if \(lastFilters\.search !== search \|\| lastFilters\.catFilter !== catFilter/.test(menuStudio)
);
// El filtro NO debe llamar getPricingStatus por cada condición (era 4x por
// producto por tecla): se calcula una vez y se reutiliza.
check(
  "menu-studio calcula getPricingStatus UNA vez por producto",
  /const st = statusFilter === "all"[\s\S]{0,400}?getPricingStatus\(o\);/.test(menuStudio)
);
check(
  "menu-studio reutiliza st en los 4 filtros de precio",
  (menuStudio.match(/st\?\.missing\.includes\(/g) || []).length >= 3
);

// ── 3. OfferList: paginación propia + índice de búsqueda ──────────────────
check("shared define el tamaño de página", /const LIST_PAGE = \d+;/.test(shared));
check("shared precalcula el índice de búsqueda", /const searchIndex = useMemo\(/.test(shared));
check("shared filtra con el índice (sin toLowerCase por producto)", /searchIndex\.filter\(\(r\) => r\.hay\.includes\(q\)\)/.test(shared));
check("shared dibuja solo la página", /shownOffers\.map\(\(offer\) =>/.test(shared));
check("shared tiene botón para ver más", /Ver \{Math\.min\(LIST_PAGE, filtered\.length - visible\)\} más/.test(shared));
check("shared vuelve a la página 1 al cambiar búsqueda/carga", /if \(lastListKey\.offers !== offers \|\| lastListKey\.query !== query\)/.test(shared));

// ── 4. ProductsTable: «seleccionar todos» abarca todo lo filtrado ──────────
check("products-table acepta el catálogo completo", /allOffers\?: Offer\[\];/.test(productsTable));
check("products-table selecciona sobre TODO lo filtrado", /\(allOffers \?\? sortedOffers\)\.filter/.test(productsTable));

// ── 5. Mesas: paginación + callback estable + índice de búsqueda ──────────
check("mesas define el tamaño de página", /const CATALOG_PAGE = \d+;/.test(mesas));
check("mesas precalcula el índice de búsqueda", /const searchIndex = useMemo\(/.test(mesas));
check("mesas filtra con el índice", /hayOf\(p\)\.includes\(q\)/.test(mesas));
check("mesas pagina la grilla desktop", /visibleProducts\.map\(\(p\) =>/.test(mesas));
check("mesas pagina las dos vistas (sheet mobile incluido)", (mesas.match(/visibleProducts\.map\(/g) || []).length >= 2);
check("mesas tiene botón para ver más", /Ver \{Math\.min\(CATALOG_PAGE, filtered\.length - visibleCount\)\} más/.test(mesas));
check("mesas vuelve a la página 1 al cambiar filtro", /if \(lastCatFilter\.query !== query \|\| lastCatFilter\.activeCat !== activeCat\)/.test(mesas));
// El bug que anulaba el memo: `onAdd={addProduct}` con una función nueva por render.
check(
  "mesas pasa un onAdd ESTABLE (useCallback sin deps)",
  /const addProduct = useCallback\(\(p: Product\) => \{[\s\S]*?\}, \[\]\);/.test(mesas)
);
check("mesas usa refs frescos (addLine/modifiersMap)", /const addLineRef = useRef\(addLine\);\s*\n\s*addLineRef\.current = addLine;/.test(mesas));
check(
  "mesas pasa el callback estable a las tarjetas",
  (mesas.match(/onAdd=\{addProduct\}/g) || []).length >= 2
);

// ── 6. Los snapshots offline no se achican por esto ───────────────────────
// (check-offline-sw.mjs es el dueño de esas invariantes; acá solo se avisa
//  que el guardado desde el dashboard sigue intacto.)
check(
  "dashboard sigue guardando el catálogo completo para offline",
  /saveCatalogFromDashboardLoad\(vid, \{/.test(dashboard)
);

console.log(failures === 0
  ? "\ncheck-catalogo-perf: OK (todas las invariantes se cumplen)"
  : `\ncheck-catalogo-perf: ${failures} invariante(s) rota(s)`);
process.exit(failures === 0 ? 0 : 1);