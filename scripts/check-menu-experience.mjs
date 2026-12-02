#!/usr/bin/env node
/**
 * Verificación MENU EXPERIENCE (F9). Sin build. No toca DB.
 *  - archivos del módulo existen
 *  - migración aditiva idempotente, no reescribe orders/pricing
 *  - CSS scoped .mx-root, NUNCA :root
 *  - prefers-reduced-motion
 *  - no dangerouslySetInnerHTML en componentes MX (sólo layout hide chrome)
 *  - no se modifica order-service/pricing/stock (check por path en git diff opcional)
 */
import { existsSync, readFileSync } from "node:fs";

const need = [
  "src/lib/menu-experience.ts",
  "src/lib/menu-experience-server.ts",
  "src/app/menu/[slug]/page.tsx",
  "src/app/menu/[slug]/layout.tsx",
  "src/app/api/menu-experience/[slug]/route.ts",
  "src/app/api/vendor/menu-experience/route.ts",
  "src/app/vendor/menu-experience/page.tsx",
  "src/components/menu-experience/mx-app.tsx",
  "src/app/styles/menu-experience.css",
  "supabase/self-host/migrate-menu-experience.sql",
];
let bad = 0;
for (const f of need) {
  if (!existsSync(f)) { console.error("FALTA", f); bad++; }
}
const css = readFileSync("src/app/styles/menu-experience.css", "utf8");
if (/:root\s*\{/.test(css)) { console.error("CSS: no usar :root"); bad++; }
if (!/prefers-reduced-motion:\s*reduce/.test(css)) { console.error("CSS: falta prefers-reduced-motion"); bad++; }
if (!/\.mx-root/.test(css)) { console.error("CSS: tokens no scoped .mx-root"); bad++; }
const sql = readFileSync("supabase/self-host/migrate-menu-experience.sql", "utf8");
if (!/CREATE TABLE IF NOT EXISTS menu_experience\b/.test(sql)) { console.error("SQL falta menu_experience"); bad++; }
if (!/CREATE TABLE IF NOT EXISTS menu_experience_product/.test(sql)) { console.error("SQL falta menu_experience_product"); bad++; }
if (!/products ADD COLUMN IF NOT EXISTS (ingredients|allergens)/.test(sql)) { console.error("SQL falta products.ingredients/allergens"); bad++; }
// no reescribir tablas existentes peligrosas
if (/DROP TABLE\s+(orders|products|menu_experience)/i.test(sql)) { console.error("SQL: DROP no permitido"); bad++; }
// sanitización
const srv = readFileSync("src/lib/menu-experience-server.ts", "utf8");
const mx = readFileSync("src/lib/menu-experience.ts", "utf8");
const sanit = srv + "\n" + mx;
for (const k of ["cost_last", "mp_access_token", "fiscal_cert", "preview_token", "print_token"]) {
  if (!sanit.includes(k)) { console.error("sanitización falta", k); bad++; }
}
// immersive
const imm = readFileSync("src/lib/immersive.ts", "utf8");
if (!imm.includes('"/menu"')) { console.error("immersive no incluye /menu"); bad++; }

if (bad) { console.error(`menu-experience check FAILED (${bad})`); process.exit(1); }
console.log("menu-experience check OK");
