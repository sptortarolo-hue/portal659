/**
 * Verificación del diseño del panel (Tasty Station UI) contra el theme del
 * usuario (spec v2).
 * Corre con: node scripts/check-panel-ui.mjs
 *
 * EL THEME DEL USUARIO ES LA FUENTE DE VERDAD: este script lo traduce a
 * tokens y lo vigila token por token, para que el panel no se desvíe sin
 * que nadie se entere. Si el theme cambia, se actualiza el CSS del panel y
 * este script (que falla si un token no coincide exactamente).
 *
 * Comprueba:
 *   1. los tokens del theme están con su valor exacto (claro y oscuro),
 *      dentro de `@supports (color: oklch(...))`;
 *   1b. la base de cada bloque es el fallback hex/rgba EXACTO de ese oklch
 *      (Chrome <111 —p. ej. PCs con Windows 7 trabadas en Chrome 109— no
 *      entiende oklch/color-mix: sin fallback los botones del panel quedan
 *      con fondo sólido sin texto legible);
 *   2. los tokens viven bajo `.ts-ui`, NUNCA en `:root` (el sitio público
 *      no se puede repintar);
 *   2b. el accent del panel es la lima de la marca (identidad) y el
 *      override queda documentado en el CSS con el valor del theme;
 *   3. la escala de sombras del theme está conectada a las utilidades
 *      shadow-* de Tailwind (en v4 hay que pisar `--tw-shadow`);
 *   4. los bordes por defecto usan el token, pero las utilidades de color
 *      (border-red-400…) siguen mandando (están en la capa components);
 *   5. el foco usa el aro del panel al 50%;
 *   6. la paleta de charts del theme existe (claro y oscuro);
 *   7. el switch de diseño es POR NAVEGADORA y con default "tasty"
 *      (diseño nuevo); "classic" conserva el look anterior;
 *   8. los paneles admin y de comercios comparten la paleta nueva bajo
 *      `.ts-ui.app-ui`, activa solo con data-panel-ui="tasty".
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(join(root, "src/app/styles/tasty-station.css"), "utf8");
const globals = readFileSync(join(root, "src/app/globals.css"), "utf8");
const helper = readFileSync(join(root, "src/lib/panel-ui.ts"), "utf8");
const appCss = readFileSync(join(root, "src/app/styles/app-ui.css"), "utf8");
const adminLayout = readFileSync(join(root, "src/app/admin/layout.tsx"), "utf8");
const adminSidebar = readFileSync(join(root, "src/components/admin/admin-sidebar.tsx"), "utf8");
const vendorPage = readFileSync(join(root, "src/app/vendor/dashboard/page.tsx"), "utf8");
const vendorSidebar = readFileSync(join(root, "src/components/vendor/vendor-sidebar.tsx"), "utf8");

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`, extra ?? "");
  }
};

/** Tokens que el spec fija con un valor literal (no se toleran desvíos). */
const SPEC_LIGHT = {
  "--color-background": "oklch(0.9789 0.0082 121.6272)",
  "--color-foreground": "oklch(0 0 0)",
  "--color-card": "oklch(1 0 0)",
  "--color-primary": "oklch(0.6341 0.1195 232.0836)",
  "--color-primary-foreground": "oklch(1 0 0)",
  "--color-secondary": "oklch(0.8153 0.2710 141.6680)",
  "--color-muted": "oklch(0.9551 0 0)",
  "--color-muted-foreground": "oklch(0.3211 0 0)",
  "--color-destructive": "oklch(0.6368 0.2078 25.3313)",
  "--color-border": "oklch(0 0 0)",
  "--color-input": "oklch(0.5555 0 0)",
  "--color-ring": "oklch(0.7853 0.1041 274.7134)",
  "--color-sidebar": "oklch(0.9789 0.0082 121.6272)",
  "--color-sidebar-primary": "oklch(0.5106 0.2301 276.9656)",
  "--color-sidebar-primary-foreground": "oklch(1 0 0)",
  "--color-sidebar-border": "oklch(0 0 0)",
  "--color-sidebar-ring": "oklch(0.7853 0.1041 274.7134)",
  "--color-chart-1": "oklch(0.5106 0.2301 276.9656)",
  "--color-chart-2": "oklch(0.7038 0.1230 182.5025)",
  "--color-chart-3": "oklch(0.7686 0.1647 70.0804)",
  "--color-chart-4": "oklch(0.6559 0.2118 354.3084)",
  "--color-chart-5": "oklch(0.7227 0.1920 149.5793)",
  "--radius-sm": "12px",
  "--radius-md": "14px",
  "--radius-lg": "16px",
  "--radius-xl": "20px",
};

const SPEC_DARK = {
  "--color-background": "oklch(0 0 0)",
  "--color-foreground": "oklch(1 0 0)",
  "--color-card": "oklch(0.2455 0.0217 257.2823)",
  "--color-primary": "oklch(0.6341 0.1195 232.0836)",
  "--color-primary-foreground": "oklch(0 0 0)",
  "--color-muted": "oklch(0.3211 0 0)",
  "--color-muted-foreground": "oklch(0.8452 0 0)",
  "--color-destructive": "oklch(0.7467 0.2202 324.8734)",
  "--color-border": "oklch(0.4459 0 0)",
  "--color-input": "oklch(1 0 0)",
  "--color-ring": "oklch(0.6801 0.1583 276.9349)",
  "--color-sidebar": "oklch(0 0 0)",
  "--color-sidebar-foreground": "oklch(1 0 0)",
  "--color-sidebar-primary": "oklch(0.6801 0.1583 276.9349)",
  "--color-sidebar-primary-foreground": "oklch(0 0 0)",
  "--color-sidebar-border": "oklch(1 0 0)",
  "--color-sidebar-ring": "oklch(0.6801 0.1583 276.9349)",
  "--color-chart-1": "oklch(0.6801 0.1583 276.9349)",
  "--color-chart-2": "oklch(0.7845 0.1325 181.9120)",
  "--color-chart-3": "oklch(0.8790 0.1534 91.6054)",
  "--color-chart-4": "oklch(0.7253 0.1752 349.7607)",
  "--color-chart-5": "oklch(0.8003 0.1821 151.7110)",
};

/** Bloque de tokens de un selector (`.ts-ui` o `html.dark .ts-ui`). */
const blockOf = (selector) => {
  const i = css.indexOf(selector + " {");
  if (i === -1) return "";
  const end = css.indexOf("\n}", i);
  return css.slice(i, end === -1 ? undefined : end);
};

const light = blockOf(".ts-ui");
const dark = blockOf("html.dark .ts-ui");

/** Sin comentarios: los valores se comparan contra el CSS real. */
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const lightCss = strip(light);
const darkCss = strip(dark);

/** Bloques `@supports (color: oklch(...))`: el theme exacto vive ahí. */
const supportsOf = (selector) => {
  const re = new RegExp(
    `@supports \\(color: oklch\\(0 0 0\\)\\) \\{\\s*${selector.replace(".", "\\.")} \\{([\\s\\S]*?)\\n {2}\\}`,
  );
  return strip(css.match(re)?.[1] ?? "");
};
const lightSupportsCss = supportsOf(".ts-ui");
const darkSupportsCss = supportsOf("html.dark .ts-ui");

/** oklch(L C H[/A]) → hex/rgba sRGB (la misma conversión que verifica el fallback). */
function oklchToCssFallback(value) {
  const inner = value.slice(value.indexOf("(") + 1, value.indexOf(")"));
  const [main, alphaPart] = inner.split("/").map((s) => s.trim());
  const [L, C, H] = main.split(/\s+/).map(Number);
  const alpha = alphaPart === undefined ? 1 : Number(alphaPart);
  const hr = (H * Math.PI) / 180;
  const a = C * Math.cos(hr);
  const b = C * Math.sin(hr);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const lin = [
    4.0767416621 * l_ ** 3 - 3.3077115913 * m_ ** 3 + 0.2309699292 * s_ ** 3,
    -1.2684380046 * l_ ** 3 + 2.6097574011 * m_ ** 3 - 0.3413193965 * s_ ** 3,
    -0.0041960863 * l_ ** 3 - 0.7034186147 * m_ ** 3 + 1.7076147010 * s_ ** 3,
  ];
  const chan = (x) => {
    const c = Math.min(1, Math.max(0, x));
    const g = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
    return Math.round(g * 255);
  };
  const [r, g, bl] = lin.map(chan);
  if (alpha < 1) return `rgba(${r}, ${g}, ${bl}, ${alpha})`;
  return `#${[r, g, bl].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

console.log("panel-ui: verificación contra el theme del usuario (spec v2)");

// 1. Tokens del theme (claro y oscuro): el valor exacto vive en el bloque
//    @supports; los no-color (radios) quedan en la base.
for (const [token, value] of Object.entries(SPEC_LIGHT)) {
  const haystack = value.startsWith("oklch(") ? lightSupportsCss : lightCss;
  check(
    `claro ${token} = ${value}`,
    haystack.includes(`${token}: ${value};`),
    haystack.match(new RegExp(`${token}:[^;]+;`))?.[0],
  );
}
for (const [token, value] of Object.entries(SPEC_DARK)) {
  const haystack = value.startsWith("oklch(") ? darkSupportsCss : darkCss;
  check(
    `oscuro ${token} = ${value}`,
    haystack.includes(`${token}: ${value};`),
    haystack.match(new RegExp(`${token}:[^;]+;`))?.[0],
  );
}

// 1b. Fallback para Chrome <111: TODO token oklch de los bloques @supports
//     tiene su conversión exacta en la base (hex/rgba), y el @supports va
//     DESPUÉS de la base (si no, el hex pisaría al oklch en Chrome nuevo).
const supportsPairs = (text) =>
  [...text.matchAll(/(--[a-z0-9-]+):\s*(oklch\([^;]+\));/g)].map((m) => [m[1], m[2]]);
for (const [name, base, sup] of [
  ["claro", lightCss, lightSupportsCss],
  ["oscuro", darkCss, darkSupportsCss],
]) {
  const pairs = supportsPairs(sup);
  check(`fallback ${name}: hay tokens oklch en @supports`, pairs.length > 10, String(pairs.length));
  const missing = pairs.filter(([t, v]) => !base.includes(`${t}: ${oklchToCssFallback(v)};`));
  check(
    `fallback ${name}: cada oklch tiene su hex/rgba exacto en la base`,
    missing.length === 0,
    missing.map(([t, v]) => `${t}: ${v} → ${oklchToCssFallback(v)}`).join(", "),
  );
}
{
  const firstSupports = css.indexOf("@supports (color: oklch(0 0 0))");
  const secondSupports = css.indexOf("@supports (color: oklch(0 0 0))", firstSupports + 1);
  check(
    "fallback: los @supports van después de sus bloques base",
    firstSupports > css.indexOf(".ts-ui {") &&
      secondSupports > css.indexOf("html.dark .ts-ui {") &&
      secondSupports > firstSupports,
  );
}

// 2. Aislamiento: los tokens del panel NO pueden estar en :root.
const rootBlock = (() => {
  const i = globals.indexOf(":root {");
  if (i === -1) return "";
  const end = globals.indexOf("\n}", i);
  return globals.slice(i, end === -1 ? undefined : end);
})();
check(
  "los tokens del panel NO están en :root de globals.css",
  !Object.keys(SPEC_LIGHT).some((t) => rootBlock.includes(t)),
);
check(
  "el panel se aísla con la clase .ts-ui",
  css.includes(".ts-ui {") && !css.includes(":root {"),
);

// 2b. Identidad de marca: el accent del panel es la LIMA de Portal 659
// (el theme pide naranja). Es el único override de color, y tiene que
// quedar documentado en el CSS con el valor original del theme.
const BRAND_ACCENT = "#a3e635";
check(
  "el accent del panel es la lima de la marca (identidad)",
  lightCss.includes(`--color-accent: ${BRAND_ACCENT};`) &&
    darkCss.includes(`--color-accent: ${BRAND_ACCENT};`) &&
    lightCss.includes(`--color-sidebar-accent: ${BRAND_ACCENT};`) &&
    darkCss.includes(`--color-sidebar-accent: ${BRAND_ACCENT};`),
);
check(
  "el override de marca está documentado con el valor del theme",
  /oklch\(0\.7686 0\.1647 70\.0804\)/.test(css) &&
    /oklch\(0\.8790 0\.1534 91\.6054\)/.test(css),
);
check(
  "el ítem activo del riel y el 'Hoy' siguen al accent del panel",
  lightCss.includes("--color-primary-light: var(--color-accent)") &&
    lightCss.includes("--color-sun: var(--color-accent)") &&
    darkCss.includes("--color-primary-light: var(--color-accent)") &&
    darkCss.includes("--color-sun: var(--color-accent)"),
);
/** Nombres de token donde la lima puede aparecer (identidad de marca). */
const BRAND_TOKENS = new Set([
  "--color-accent",
  "--color-sidebar-accent",
  "--ts-accent-strong",
]);
const limaTokens = (cssText) =>
  [...cssText.matchAll(/(--[a-z0-9-]+)\s*:\s*#a3e635\s*;/g)].map((m) => m[1]);
check(
  "la lima solo aparece en los tokens de marca (accent/sidebar-accent/accent-strong)",
  limaTokens(lightCss).every((t) => BRAND_TOKENS.has(t)) &&
    limaTokens(darkCss).every((t) => BRAND_TOKENS.has(t)) &&
    limaTokens(lightCss).length >= 2 &&
    limaTokens(darkCss).length >= 2,
  [...limaTokens(lightCss), ...limaTokens(darkCss)].join(", "),
);

// 3. Sombras: en Tailwind v4 las shadow-* fijan --tw-shadow, hay que pisarla.
check(
  "las utilidades shadow-* pisan --tw-shadow",
  /\.shadow-sm[\s\S]{0,400}--tw-shadow:\s*var\(--ts-shadow-card\)/.test(css),
);
check(
  "shadow-lg usa la intensidad pop (no xl)",
  /\.shadow-lg\s*\{[^}]*--tw-shadow:\s*var\(--ts-shadow-pop\)/.test(css),
);
check(
  "shadow-xl usa la intensidad float",
  /\.shadow-xl\s*\{[^}]*--tw-shadow:\s*var\(--ts-shadow-float\)/.test(css),
);
check(
  "la escala --shadow-* del spec está declarada",
  ["--shadow-sm", "--shadow-md", "--shadow-lg", "--shadow-xl"].every((t) =>
    light.includes(`${t}: var(--ts-shadow`),
  ),
);

// 4. Bordes: por defecto el token; con color explícito manda la utilidad.
check(
  "el borde por defecto usa --color-border",
  /\.border,[\s\S]{0,400}border-color:\s*var\(--color-border\)/.test(css),
);
const borderRuleIdx = css.indexOf('html[data-panel-ui="tasty"] .ts-ui .border,');
const componentsIdx = css.indexOf("@layer components {");
check(
  "la regla de bordes está en la capa components (las utilidades ganan)",
  borderRuleIdx > -1 && componentsIdx > -1 && borderRuleIdx > componentsIdx,
);
check(
  "el remapeo de superficies (.bg-card) también está en components",
  /@layer components\s*\{[\s\S]{0,1200}\.bg-card\s*\{/.test(css),
);

// 5. Foco: aro del panel al 50%.
check(
  "el foco usa --ts-ring-focus (aro al 50%)",
  css.includes("--ts-ring-focus:") && css.includes("outline: 2px solid var(--ts-ring-focus)"),
);

// 6. Charts: la paleta del spec tiene que existir en claro y oscuro.
check(
  "los charts usan los tokens del spec",
  Object.keys(SPEC_LIGHT)
    .filter((t) => t.startsWith("--color-chart"))
    .every((t) => light.includes(t) && dark.includes(t)),
);

// 7. Switch por navegador, default = diseño nuevo ("tasty").
check("el default del panel es el diseño nuevo", helper.includes('PANEL_UI_DEFAULT: PanelUi = "tasty"'));
check("el switch es por cookie de navegador", helper.includes('PANEL_UI_COOKIE = "portal659-panel-ui"'));
check("se puede probar con ?ui=tasty", helper.includes('get("ui")'));

// 8. Paneles admin y comercios: paleta alineada con la Home, aislada en
//    `.ts-ui.app-ui` y activa solo con el switch en "tasty".
const ADMIN_LIGHT = {
  "--color-background": "#eef0ff",
  "--color-foreground": "#312e81",
  "--color-card": "#ffffff",
  "--color-primary": "#4f46e5",
  "--color-border": "#111111",
  "--color-sidebar-border": "#111111",
  "--color-accent": "#a3e635",
  "--color-accent-foreground": "#0f1e5a",
  "--color-sidebar-accent": "#a3e635",
  "--ts-font": "var(--font-inter), ui-sans-serif, system-ui, sans-serif",
};
const ADMIN_DARK = {
  "--color-background": "#0b1020",
  "--color-card": "#151b2e",
  "--color-primary": "#a5b4fc",
  "--color-border": "#e2e8f0",
  "--color-sidebar-border": "#e2e8f0",
  "--color-accent": "#a3e635",
};
const appBlock = (selector) => {
  const i = appCss.indexOf(selector + " {");
  if (i === -1) return "";
  const end = appCss.indexOf("\n}", i);
  return strip(appCss.slice(i, end === -1 ? undefined : end));
};
const appLight = appBlock('html[data-panel-ui="tasty"] .ts-ui.app-ui');
const appDark = appBlock('html.dark[data-panel-ui="tasty"] .ts-ui.app-ui');
console.log("panel-ui: verificación de los paneles (identidad de la Home)");
for (const [token, value] of Object.entries(ADMIN_LIGHT)) {
  check(`panel claro ${token} = ${value}`, appLight.includes(`${token}: ${value};`));
}
for (const [token, value] of Object.entries(ADMIN_DARK)) {
  check(`panel oscuro ${token} = ${value}`, appDark.includes(`${token}: ${value};`));
}
check("los tokens se aíslan bajo .ts-ui.app-ui", appCss.includes(".ts-ui.app-ui") && !appCss.includes(":root {"));
check("los tokens nuevos solo aplican con el switch en tasty", appCss.includes('html[data-panel-ui="tasty"] .ts-ui.app-ui {') && appCss.includes('html.dark[data-panel-ui="tasty"] .ts-ui.app-ui {'));
check("el CSS se importa desde globals", globals.includes('@import "./styles/app-ui.css"'));
check("el shell del admin lleva la clase app-ui", /className="ts-ui app-ui/.test(adminLayout));
check("el shell del comercio lleva la clase app-ui", /className="ts-ui app-ui/.test(vendorPage));
check("el admin muestra el switch Clásico/Nuevo", adminSidebar.includes("PanelUiSwitch"));
check("el comercio muestra el switch Clásico/Nuevo", vendorSidebar.includes("PanelUiSwitch"));

if (failures > 0) {
  console.log(`\npanel-ui: ${failures} chequeo(s) FALLARON`);
  process.exit(1);
}
console.log("\npanel-ui: todo OK");
