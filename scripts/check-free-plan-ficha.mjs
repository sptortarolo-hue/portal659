/**
 * Verificación del modelo "plan gratuito = solo ficha del comercio" (sin catálogo público).
 * Corre con: node scripts/check-free-plan-ficha.mjs
 *
 * Es un check por lectura de archivos (sin dependencias nuevas, sin DB): comprueba
 * que el flag `catalogPublic` esté cableado en el resolvedor de planes y en todas
 * las superficies públicas, que existan los copys del aviso y que NO se haya
 * agregado un feature de DB innecesario (`show_catalog` / `data_only`).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const at = (...parts) => path.join(process.cwd(), ...parts);
const read = (...parts) => readFileSync(at(...parts), "utf8");

let checked = 0;
let failed = 0;

function check(name, ok, detail) {
  checked++;
  if (ok) {
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}${detail === undefined ? "" : ` → ${detail}`}`);
  }
}

function tryRead(...parts) {
  try {
    return read(...parts);
  } catch {
    return null;
  }
}

console.log("Plan gratuito = solo ficha — check de invariantes\n");

// ── 1) Resolvedor de planes ───────────────────────────────────────────────────
console.log("1) src/lib/plans.ts");
const plans = tryRead("src", "lib", "plans.ts");
check("existe src/lib/plans.ts", plans !== null);

if (plans) {
  check(
    "exporta catalogPublicFor",
    /export\s+(?:function|const)\s+catalogPublicFor\b/.test(plans),
    "se espera `export function catalogPublicFor(...)`"
  );

  const typeMatch = plans.match(/export\s+type\s+EffectivePlan\s*=\s*\{([\s\S]*?)\n\};/);
  check(
    "EffectivePlan declara catalogPublic: boolean",
    !!typeMatch && /catalogPublic\s*:\s*boolean\b/.test(typeMatch[1]),
    typeMatch ? "el tipo no declara catalogPublic" : "no se encontró EffectivePlan"
  );

  const start = plans.indexOf("export function resolveVendorPlan");
  const end = start >= 0 ? plans.indexOf("\n}", start) : -1;
  const fn = start >= 0 && end > start ? plans.slice(start, end) : "";
  check("existe resolveVendorPlan", fn.length > 0);

  if (fn) {
    const returns = [];
    let pos = 0;
    while ((pos = fn.indexOf("return {", pos)) !== -1) {
      returns.push(fn.slice(pos, pos + 600));
      pos += "return {".length;
    }
    check(
      "resolveVendorPlan tiene 3 returns de objeto (dev / preview / normal)",
      returns.length === 3,
      `encontrados: ${returns.length}`
    );
    check(
      "los 3 returns incluyen catalogPublic",
      returns.length === 3 && returns.every((r) => /\bcatalogPublic\s*:/.test(r))
    );
    check(
      "return dev: catalogPublic = true",
      /catalogPublic\s*:\s*true\b/.test(returns[0] ?? "")
    );
    check(
      "return preview: catalogPublic = true",
      /catalogPublic\s*:\s*true\b/.test(returns[1] ?? "")
    );
    check(
      "return normal: catalogPublic sale de paid",
      /catalogPublic\s*:\s*(?:paid|Boolean\s*\(\s*paid\s*\))/.test(returns[2] ?? "")
    );
  }

  check(
    "no se agregó un feature de DB show_catalog / data_only",
    !/\bshow_catalog\b|\bdata_only\b/i.test(plans),
    "no debe existir ese flag en plans.ts"
  );
}

// ── 2) Superficies públicas ───────────────────────────────────────────────────
console.log("\n2) Superficies públicas");
const tienda = tryRead("src", "app", "tienda", "[slug]", "page.tsx");
check("existe src/app/tienda/[slug]/page.tsx", tienda !== null);
if (tienda) {
  check(
    "micrositio referencia catalogPublic / catalogPublicFor",
    tienda.includes("catalogPublic")
  );
  check(
    "micrositio tiene el aviso 'todavía no publicó su catálogo'",
    tienda.includes("todavía no publicó su catálogo")
  );
  check(
    "micrositio soporta el override de QA ?dataOnly=1",
    tienda.includes("dataOnly")
  );
}

for (const [label, parts] of [
  ["src/app/carta/[slug]/page.tsx", ["src", "app", "carta", "[slug]", "page.tsx"]],
  ["src/lib/carta-data.ts", ["src", "lib", "carta-data.ts"]],
]) {
  const src = tryRead(...parts);
  check(`existe ${label}`, src !== null);
  if (src) check(`${label} referencia catalogPublic`, src.includes("catalogPublic"));
}

for (const [label, parts] of [
  ["src/app/api/store/suggestions/route.ts", ["src", "app", "api", "store", "suggestions", "route.ts"]],
  ["src/app/page.tsx", ["src", "app", "page.tsx"]],
  ["src/app/buscar/page.tsx", ["src", "app", "buscar", "page.tsx"]],
]) {
  const src = tryRead(...parts);
  check(`existe ${label}`, src !== null);
  if (src) check(`${label} referencia catalogPublicFor`, src.includes("catalogPublicFor"));
}

// ── 3) Copy de venta ──────────────────────────────────────────────────────────
console.log("\n3) Copy de /planes");
const planesPage = tryRead("src", "app", "planes", "page.tsx");
check("existe src/app/planes/page.tsx", planesPage !== null);
if (planesPage) {
  check(
    "/planes comunica 'Sin catálogo público' o 'catálogo se publica'",
    planesPage.includes("Sin catálogo público") || planesPage.includes("catálogo se publica")
  );
}

// ── Resumen ───────────────────────────────────────────────────────────────────
console.log(
  `\nResumen: ${checked - failed}/${checked} invariantes OK` +
    (failed ? ` · ${failed} FALLO(S)` : " · todo bien")
);
if (failed) process.exit(1);
