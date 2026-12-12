// Capturas para los manuales (set 3, 2026): usa deep-links del dashboard
// (?tab= / ?seccion= / ?mv=pos) en vez de clicks de navegación, así sobrevive
// a los rediseños del panel (POS, Menu Experience, Bancos, agenda, taller…).
//
// Uso:
//   npm run dev -p 3100 (o el server de captura que corresponda) con la DB
//   de desarrollo migrada + seed (scripts/seed.mjs + seed-manuales-demo.mjs)
//   node scripts/capture-manuales-3.mjs
//
// Env: MANUAL_BASE (default http://localhost:3100), MANUAL_ONLY (slug/substring).

import { chromium } from "@playwright/test";
import sharp from "sharp";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "..", "public", "manuales", "capturas");
const BASE = process.env.MANUAL_BASE || "http://localhost:3100";
const ONLY = (process.env.MANUAL_ONLY || "").split(",").map((s) => s.trim()).filter(Boolean);
const PASSWORD = "test123456";

const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 800 },
];

const U = {
  gastro: "vendedor2@test.com", // Pastas Rossi (gastronomía)
  comercio: "vendedor5@test.com", // Verdulería La Huerta (comercio)
  moda: "vendedor7@test.com", // Lucía Indumentaria (moda)
  servicio: "vendedor6@test.com", // Marcos Electricista (servicio/oficios)
  estetica: "vendedor11@test.com", // Salón Brisa (estética, seed-manuales-demo)
  taller: "vendedor12@test.com", // BiciTaller Sur (taller, seed-manuales-demo)
};

// Flujo: {slug, user ('public' o clave de U), url, click?, clickText?, scrollText?, addProduct?, pressF2?}
const FLOWS = [
  // ---- públicas ----
  { slug: "alta-home", user: "public", url: "/" },
  { slug: "alta-login", user: "public", url: "/login" },
  { slug: "alta-register", user: "public", url: "/register" },
  { slug: "alta-micrositio", user: "public", url: "/tienda/pastas-rossi" },
  { slug: "comercio-alta-micrositio", user: "public", url: "/tienda/verduleria-la-huerta" },
  { slug: "pesables-micrositio", user: "public", url: "/tienda/verduleria-la-huerta", scrollText: "Tomate perita" },
  { slug: "tv-carta", user: "public", url: "/pantalla/demo-tv-token-captura" },

  // ---- gastronomía (vendedor2) ----
  { slug: "alta-dashboard", user: "gastro", url: "/vendor/dashboard?tab=hoy" },
  { slug: "recepcion-pedidos", user: "gastro", url: "/vendor/dashboard?tab=orders" },
  { slug: "recepcion-comanda", user: "gastro", url: "/vendor/dashboard?tab=comanda" },
  { slug: "mostrador-grid", user: "gastro", url: "/vendor/dashboard?tab=pos" },
  { slug: "mostrador-pos", user: "gastro", url: "/vendor/dashboard?tab=pos&mv=pos" },
  { slug: "mostrador-cobro", user: "gastro", url: "/vendor/dashboard?tab=pos&mv=pos", addProduct: "Ravioles", pressF2: true },
  { slug: "mesas-grid", user: "gastro", url: "/vendor/dashboard?tab=mesas" },
  { slug: "catalogo-editor", user: "gastro", url: "/vendor/dashboard?tab=menu", click: /(\+|Nuevo) (Plato|Producto)/ },
  { slug: "catalogo-opciones", user: "gastro", url: "/vendor/dashboard?tab=menu", clickText: "Opciones" },
  { slug: "catalogo-volumen", user: "gastro", url: "/vendor/dashboard?tab=menu", clickText: "Precios por volumen" },
  { slug: "catalogo-promos", user: "gastro", url: "/vendor/dashboard?tab=promos" },
  { slug: "costos-preparacion", user: "gastro", url: "/vendor/dashboard?tab=recetas" },
  { slug: "caja", user: "gastro", url: "/vendor/dashboard?tab=caja" },
  { slug: "gastos", user: "gastro", url: "/vendor/dashboard?tab=gastos" },
  { slug: "bancos", user: "gastro", url: "/vendor/dashboard?tab=bancos" },
  { slug: "tv-editor", user: "gastro", url: "/vendor/dashboard?tab=pantalla" },
  { slug: "alta-config-perfil", user: "gastro", url: "/vendor/dashboard?tab=config&seccion=perfil" },
  { slug: "alta-config-ubicacion", user: "gastro", url: "/vendor/dashboard?tab=config&seccion=ubicacion" },
  { slug: "alta-config-pagos", user: "gastro", url: "/vendor/dashboard?tab=config&seccion=pagos" },
  { slug: "impresora-config", user: "gastro", url: "/vendor/dashboard?tab=config&seccion=impresora" },
  { slug: "alertas-config", user: "gastro", url: "/vendor/dashboard?tab=config&seccion=alertas" },

  // ---- comercio (vendedor5) ----
  { slug: "comercio-alta-dashboard", user: "comercio", url: "/vendor/dashboard?tab=hoy" },
  { slug: "comercio-recepcion-pedidos", user: "comercio", url: "/vendor/dashboard?tab=orders" },
  { slug: "comercio-mostrador-grid", user: "comercio", url: "/vendor/dashboard?tab=pos" },
  { slug: "comercio-catalogo", user: "comercio", url: "/vendor/dashboard?tab=menu" },
  { slug: "comercio-caja", user: "comercio", url: "/vendor/dashboard?tab=caja" },
  { slug: "comercio-inventario-compras", user: "comercio", url: "/vendor/dashboard?tab=inventario", clickText: "Compras" },
  { slug: "comercio-inventario-conteos", user: "comercio", url: "/vendor/dashboard?tab=inventario", clickText: "Conteos" },
  { slug: "comercio-inventario-kardex", user: "comercio", url: "/vendor/dashboard?tab=inventario", clickText: "Kardex" },
  { slug: "comercio-inventario-reposicion", user: "comercio", url: "/vendor/dashboard?tab=inventario", clickText: "Reposición" },
  { slug: "comercio-alta-config-perfil", user: "comercio", url: "/vendor/dashboard?tab=config&seccion=perfil" },
  { slug: "comercio-alta-config-ubicacion", user: "comercio", url: "/vendor/dashboard?tab=config&seccion=ubicacion" },
  { slug: "comercio-alta-config-pagos", user: "comercio", url: "/vendor/dashboard?tab=config&seccion=pagos" },
  { slug: "pesables-config", user: "comercio", url: "/vendor/dashboard?tab=config&seccion=pagos", scrollText: "Venta por kilo" },
  { slug: "comercio-impresora-config", user: "comercio", url: "/vendor/dashboard?tab=config&seccion=impresora" },
  { slug: "comercio-alertas-config", user: "comercio", url: "/vendor/dashboard?tab=config&seccion=alertas" },

  // ---- moda (vendedor7) ----
  { slug: "moda-dashboard", user: "moda", url: "/vendor/dashboard?tab=hoy" },
  { slug: "moda-pedidos", user: "moda", url: "/vendor/dashboard?tab=orders" },
  { slug: "moda-variantes", user: "moda", url: "/vendor/dashboard?tab=menu", clickFirstProduct: true },
  { slug: "moda-reparto", user: "moda", url: "/vendor/dashboard?tab=config&seccion=pagos", scrollText: "Horarios de reparto" },

  // ---- servicio/oficios (vendedor6) ----
  { slug: "servicio-dashboard", user: "servicio", url: "/vendor/dashboard?tab=hoy" },
  { slug: "servicio-presupuestos", user: "servicio", url: "/vendor/dashboard?tab=orders" },
  { slug: "servicio-turnos", user: "servicio", url: "/vendor/dashboard?tab=pos" },
  { slug: "servicio-clientes", user: "servicio", url: "/vendor/dashboard?tab=clientes" },

  // ---- estética (vendedor11) ----
  { slug: "estetica-dashboard", user: "estetica", url: "/vendor/dashboard?tab=hoy" },
  { slug: "estetica-servicios", user: "estetica", url: "/vendor/dashboard?tab=servicios" },
  { slug: "estetica-agenda", user: "estetica", url: "/vendor/dashboard?tab=pos" },
  { slug: "estetica-turno-manual", user: "estetica", url: "/vendor/dashboard?tab=pos", click: /Nuevo turno|\+ Turno|Agregar turno|Nuevo/ },
  { slug: "estetica-packs", user: "estetica", url: "/vendor/dashboard?tab=config&seccion=packs" },
  { slug: "estetica-ficha", user: "estetica", url: "/vendor/dashboard?tab=config&seccion=fichas" },

  // ---- taller (vendedor12) ----
  { slug: "taller-tablero", user: "taller", url: "/vendor/dashboard?tab=taller", clickText: "Tablero" },
];

async function snap(page, slug, vp) {
  const tmp = path.join(OUT_DIR, `${slug}-${vp.name}.tmp.jpg`);
  const fin = path.join(OUT_DIR, `${slug}-${vp.name}.jpg`);
  await page.screenshot({ path: tmp, fullPage: false });
  let img = sharp(tmp);
  const meta = await img.metadata();
  if (meta.width > 800) img = img.resize(800);
  await img.jpeg({ quality: 85 }).toFile(fin);
  fs.unlinkSync(tmp);
  console.log(`OK ${slug}-${vp.name}.jpg (${fs.statSync(fin).size} bytes)`);
}

async function dismissConsent(page) {
  try {
    const btn = page.getByRole("button", { name: /Solo necesarias/ }).filter({ visible: true }).first();
    if ((await btn.count()) > 0) await btn.click({ timeout: 3000 });
  } catch {}
}

async function waitRendered(page) {
  // El dashboard en dev (webpack) compila en frío: esperar a que haya
  // contenido real en vez de un tiempo fijo.
  try {
    await page.waitForFunction(() => (document.body.innerText || "").length > 600, { timeout: 90000 });
  } catch {}
  // Algunas pestañas (Caja/Gastos) tardan en hidratar tras la primera compilación.
  try {
    await page.waitForFunction(() => !/Cargando/.test(document.body.innerText || ""), { timeout: 90000 });
  } catch {}
  await page.waitForTimeout(2000);
  await dismissConsent(page);
  await page.waitForTimeout(400);
}

async function login(page, email) {
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.evaluate(() => localStorage.setItem("portal659_onboarded", "1"));
  await dismissConsent(page);
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.waitForTimeout(1500);
  await dismissConsent(page);
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/vendor/dashboard**", { timeout: 120000 });
  await waitRendered(page);
}

function visibleBtn(page, name) {
  return page.getByRole("button", { name }).filter({ visible: true }).first();
}

async function runFlow(page, flow, vp) {
  await page.goto(`${BASE}${flow.url}`, { waitUntil: "domcontentloaded", timeout: 180000 });
  if (flow.url.includes("/vendor/dashboard")) {
    await waitRendered(page);
  } else {
    await page.waitForTimeout(3000);
    await dismissConsent(page);
  }

  if (flow.addProduct) {
    let added = false;
    try {
      // Vista clásica (mobile): tocar la tarjeta agrega directo.
      const card = page.locator("button, [role='button']", { hasText: flow.addProduct }).filter({ visible: true }).first();
      if ((await card.count()) > 0) {
        await card.click({ timeout: 4000 });
        added = true;
      }
    } catch {}
    if (!added) {
      try {
        const search = page.locator('input[placeholder*="Escaneá" i], input[placeholder*="Escanea" i]').first();
        await search.click({ timeout: 15000 });
        await search.fill(flow.addProduct);
        await page.waitForTimeout(1200);
        await page.keyboard.press("Enter");
        await page.waitForTimeout(1200);
      } catch (e) {
        console.log(`  addProduct ${flow.slug}: ${String(e).split("\n")[0].slice(0, 100)}`);
      }
    }
    await page.waitForTimeout(1500);
  }

  // F2 abre el modal solo en la vista POS (desktop); en clásica cobra directo.
  if (flow.pressF2 && vp.name === "desktop") {
    await page.keyboard.press("F2");
    await page.waitForTimeout(1800);
  }

  if (flow.click) {
    try {
      await visibleBtn(page, flow.click).click({ timeout: 8000 });
      await page.waitForTimeout(1800);
    } catch (e) {
      console.log(`  click ${flow.slug}: no encontrado (${String(e).split("\n")[0].slice(0, 80)})`);
    }
  }
  if (flow.clickText) {
    try {
      await visibleBtn(page, new RegExp(flow.clickText)).click({ timeout: 8000 });
      await page.waitForTimeout(1800);
    } catch (e) {
      console.log(`  clickText ${flow.slug}: no encontrado (${String(e).split("\n")[0].slice(0, 80)})`);
    }
  }
  if (flow.clickFirstProduct) {
    try {
      // La fila abre el editor con su botón «Editar» (3er producto demo: Bolso).
      const editBtn = page.getByRole("button", { name: "Editar" }).filter({ visible: true }).nth(2);
      await editBtn.click({ timeout: 15000 });
      await page.waitForTimeout(2000);
      await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll("h1,h2,h3,p,label,legend,span"));
        const t = els.find((x) => /variante/i.test(x.textContent || "") && x.offsetParent !== null);
        if (t) t.scrollIntoView({ block: "start" });
      });
      await page.waitForTimeout(600);
    } catch (e) {
      console.log(`  clickFirstProduct ${flow.slug}: ${String(e).split("\n")[0].slice(0, 80)}`);
    }
  }
  if (flow.scrollText) {
    await page.evaluate((txt) => {
      const els = Array.from(document.querySelectorAll("h1,h2,h3,p,span,div,label"));
      const t = els.find((x) => (x.textContent || "").includes(txt) && x.offsetParent !== null);
      if (t) {
        t.scrollIntoView({ block: "center" });
        window.scrollBy(0, -60);
      }
    }, flow.scrollText);
    await page.waitForTimeout(700);
  }

  await snap(page, flow.slug, vp);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const flows = FLOWS.filter((f) => !ONLY.length || ONLY.some((o) => f.slug.includes(o)));

  for (const vp of VIEWPORTS) {
    // contexto público
    {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await ctx.newPage();
      try {
        await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 180000 });
        await page.evaluate(() => localStorage.setItem("portal659_onboarded", "1"));
        await dismissConsent(page);
      } catch {}
      for (const flow of flows.filter((f) => f.user === "public")) {
        try {
          await runFlow(page, flow, vp);
        } catch (e) {
          console.error(`ERROR ${flow.slug} (${vp.name}): ${String(e).split("\n")[0].slice(0, 160)}`);
        }
      }
      await ctx.close();
    }
    // un contexto por usuario (login una vez)
    for (const key of Object.keys(U)) {
      const mine = flows.filter((f) => f.user === key);
      if (!mine.length) continue;
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await ctx.newPage();
      try {
        await login(page, U[key]);
      } catch (e) {
        console.error(`LOGIN ${key} (${vp.name}) falló: ${String(e).split("\n")[0].slice(0, 160)}`);
        await ctx.close();
        continue;
      }
      for (const flow of mine) {
        try {
          await runFlow(page, flow, vp);
        } catch (e) {
          console.error(`ERROR ${flow.slug} (${vp.name}): ${String(e).split("\n")[0].slice(0, 160)}`);
        }
      }
      await ctx.close();
    }
  }

  await browser.close();
  console.log("capturas set3 done");
}

main().catch(console.error);
