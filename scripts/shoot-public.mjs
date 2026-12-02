// Captura de verificación visual (desktop + mobile) del sitio público.
// Uso: node scripts/shoot-public.mjs [outDir]
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const OUT = process.argv[2] || "C:/Users/IPS/AppData/Local/Temp/opencode/pv2-shots";
const BASE = process.env.BASE_URL || "http://localhost:3000";
mkdirSync(OUT, { recursive: true });

const pages = [
  { name: "home", url: "/" },
  { name: "explorar", url: "/buscar" },
  { name: "micrositio-gastro", url: "/tienda/pizza-a-la-piedra-sicardi" },
  { name: "micrositio-servicio", url: "/tienda/marcos-electricista" },
  { name: "checkout", url: "/checkout" },
];

const browser = await chromium.launch();
const errors = {};

for (const [label, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 393, height: 852 }],
]) {
  const ctx = await browser.newContext({ viewport, locale: "es-AR", timezoneId: "America/Argentina/Buenos_Aires" });
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("portal659_onboarded", "1");
      localStorage.removeItem("portal659_cart");
    } catch {}
  });
  for (const p of pages) {
    const page = await ctx.newPage();
    const errs = [];
    page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
    page.on("pageerror", (e) => errs.push(String(e)));
    try {
      await page.goto(BASE + p.url, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForTimeout(2200);
      await page.screenshot({ path: `${OUT}/${label}-${p.name}.png`, fullPage: label === "desktop" });
      const real = errs.filter((e) => !/favicon|manifest|sw\.js|api\/payments|401|Failed to load resource/i.test(e));
      if (real.length) errors[`${label}/${p.name}`] = real.slice(0, 4);
    } catch (e) {
      errors[`${label}/${p.name}`] = [String(e).slice(0, 200)];
    }
    await page.close();
  }
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify({ out: OUT, errors }, null, 2));
