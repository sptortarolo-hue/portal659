/**
 * Verifica las invariantes de performance del Mostrador con catálogos grandes
 * (incidente: comercio con 2130 productos, la pantalla perdía fluidez al
 * pasar de una pantalla a la otra):
 *  - el catálogo se dibuja por página (no los 2000+ productos de una),
 *  - ProductPickCard está memoizado y recibe un callback estable,
 *  - buscar / filtrar / la pistola operan sobre el catálogo COMPLETO,
 *    nunca sobre lo dibujado,
 *  - el mapeo del catálogo al cargar es O(n) (Set + mapa de hijps),
 *  - el snapshot offline guarda solo los campos que se consumen.
 *
 * Corre con: node scripts/check-mostrador-perf.mjs
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), "utf8");

const mostrador = read("src/components/vendor/mostrador.tsx");
const card = read("src/components/vendor/product-pick-card.tsx");
const mesas = read("src/components/vendor/mesas.tsx");

let failures = 0;
const check = (label, cond) => {
  if (cond) console.log(`  OK  ${label}`);
  else { console.log(`  FAIL ${label}`); failures++; }
};

console.log("check-mostrador-perf");

// ── Paginación del catálogo ──────────────────────────────────────────────
check("mostrador define el tamaño de página", /const CATALOG_PAGE = \d+;/.test(mostrador));
check("mostrador pagina el grid (slice, no map completo)", /filtered\.slice\(0, visibleCount\)\.map/.test(mostrador));
check("la paginación vuelve a la página 1 al cambiar el filtro", /setCatalogFilter\(\{ q: query, cat: activeCat \}\);\s*\n\s*setVisibleCount\(CATALOG_PAGE\);/.test(mostrador));
check("hay botón para ver más", /Ver \{Math\.min\(CATALOG_PAGE, filtered\.length - visibleCount\)\} más/.test(mostrador));
check("muestra el conteo real (Mostrando X de Y)", /Mostrando \{Math\.min\(visibleCount, filtered\.length\)\} de \{filtered\.length\} productos/.test(mostrador));
check("con filtro activo muestra los resultados totales", /filtered\.length === 1 \? "resultado" : "resultados"/.test(mostrador));
check("el vacío sigue siendo \"Sin productos\"", /filtered\.length === 0 && <p[^>]*>Sin productos<\/p>/.test(mostrador));

// ── La búsqueda y la pistola NUNCA se limitan a lo dibujado ────────────────
check("findVariantBySku recorre products (no la página)", /for \(const p of products\) \{[\s\S]*?variantsMap\[p\.id\]/.test(mostrador));
check("findProductByScalePlu recorre scanProducts", /scanProducts\.find\(\(p\) => p\.available !== false && normalizePlu\(p\.scale_plu\)/.test(mostrador));
check("resolveScanCode busca en scanProducts (pistola)", /const hit = scanProducts\.find/.test(mostrador));
check("el match por nombre recorre scanProducts", /const named = scanProducts\.filter/.test(mostrador));
check("scanProducts se arma con todos los productos", /const scanProducts = useMemo\(\(\) => \{[\s\S]*?out\.push\(p\);/.test(mostrador));
check("no hay .slice antes de filtrar por query", !/filtered\.slice\([^)]*\)\s*\n?\s*\.filter/.test(mostrador));

// ── Memoización de la tarjeta ────────────────────────────────────────────
check("ProductPickCard está memoizada", /export const ProductPickCard = memo\(function ProductPickCard/.test(card));
check("el memo se cierra correctamente", /\}\);\s*$/.test(card.trimEnd()));
check("onAdd recibe el producto (permite callback estable)", /onAdd: \(product: PickProduct\) => void;/.test(card));
check("mostrador pasa un callback useCallback estable", /const pickProduct = useCallback\(\(p: Product\) => \{[\s\S]*?\}, \[\]\);/.test(mostrador));
check("mostrador usa el ref fresco de add", /const addRef = useRef\(add\);\s*\n\s*addRef\.current = add;/.test(mostrador));

// ── Carga O(n) en lugar de O(n²) ─────────────────────────────────────────
check("ids de ofertas en un Set (no .some por producto)", /const offerIds = new Set<any>\(\);/.test(mostrador));
check("hijos por padre en un mapa (no .filter por producto)", /const childrenByParent = new Map<any, any\[\]>\(\);/.test(mostrador));
check("el filtro de raíces usa el Set", /!\(o\.parent_id != null && offerIds\.has\(o\.parent_id\)\)/.test(mostrador));
check("las presentaciones salen del mapa", /const pres = childrenByParent\.get\(o\.id\) \|\| \[\];/.test(mostrador));
check("no queda filter/some anidado sobre offers", !/\(off\.offers \|\| \[\]\)\.filter\(\(c: any\) => c\.parent_id === o\.id/.test(mostrador));

// ── Índice de búsqueda precalculado ───────────────────────────────────────
check("searchIndex precalcula el texto en minúsculas", /const searchIndex = useMemo\(/.test(mostrador));
check("filtered usa el índice (sin toLowerCase por tecla)", /if \(q && !row\.hay\.includes\(q\) && !row\.varSkus\.some/.test(mostrador));
check("el filtro conserva SKU de variantes", /row\.varSkus\.some\(\(s\) => s\.includes\(q\)\)/.test(mostrador));

// ── Snapshot offline liviano ──────────────────────────────────────────────
check("el snapshot proyecta campos (no el producto crudo)", /products: mapped\.map\(\(p: any\) => \(\{/.test(mostrador));
check("el snapshot no guarda descripción", !/description: p\.description/.test(mostrador));

// ── El tab inactivo no mantiene el catálogo dibujado ─────────────────────
// Variantes del slot (POS puede mostrar búsqueda por nombre o referencia de
// teclas): lo invariante es que el catálogo (o su reemplazo) no se dibuja con
// el tab inactivo. Atajo contenido en `catalogCards` (vista clásica).
check("el catálogo no se dibuja con el tab inactivo", /\{!active \? null\s*:\s*posMode/.test(mostrador));

// ── ORDEN DE HOOKS (hotfix 04-12-2026) ────────────────────────────────────
// Los hooks agregados para la memoización quedaron primero debajo del early
// return de `loading`: el primer render los omitía y el segundo los llamaba →
// "Rendered more hooks than during the previous render" → el TabErrorBoundary
// mostraba "Error en la pestaña «pos»" y el Mostrador no aparecía. tsc y build
// NO lo detectan; esta invariante sí.
const earlyReturnRe = /^\s*if \(loading\) return/gm;
earlyReturnRe.lastIndex = mostrador.search(/^  if \(loading\) return/m);
const earlyMatch = earlyReturnRe.exec(mostrador);
const earlyReturn = earlyMatch ? earlyMatch.index : -1;
const afterEarlyReturn = earlyReturn >= 0 ? mostrador.slice(earlyReturn) : "";
check("existe el early return de loading", earlyReturn >= 0);
check("ningún hook después del early return", !/\b(useState|useEffect|useMemo|useRef|useCallback)\s*\(/.test(afterEarlyReturn));
check("addRef/pickProduct están antes del early return", /\buseRef\(add\)[\s\S]*?\buseCallback\(\(p: Product\)[\s\S]*?^  if \(loading\) return/m.test(mostrador));

console.log(failures === 0
  ? "\ncheck-mostrador-perf: OK (todas las invariantes se cumplen)"
  : `\ncheck-mostrador-perf: ${failures} invariante(s) rota(s)`);
process.exit(failures === 0 ? 0 : 1);