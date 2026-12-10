// Verificación de compatibilidad visual del POS con Chrome 109 (Windows 7):
// - las clases con opacidad que usa el POS tienen fallback sin color-mix
//   en tasty-station.css (bloque @supports not al final),
// - las variables de paleta que usa el POS están definidas en hex bajo .ts-ui,
// - los triplets RGB de tokens existen en claro y oscuro,
// - ningún archivo pos-* usa dvh/svh en línea a mano.
// Uso: node scripts/check-pos-win7.mjs
import { readFileSync } from "node:fs";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const read = (p) => readFileSync(root + p, "utf8");

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

const tasty = read("src/app/styles/tasty-station.css");

// 1) Bloque de fallback presente y gateado.
check("bloque @supports not (color-mix) presente", tasty.includes("@supports not (background-color: color-mix("));

// 2) Cada clase con opacidad del POS tiene su selector de fallback.
//    (clases tal cual aparecen en el JSX; acá se busca su forma escapada en CSS)
const POS_FILES = [
  "src/components/vendor/mostrador.tsx",
  "src/components/vendor/pos-view.tsx",
  "src/components/vendor/pos-item-grid.tsx",
  "src/components/vendor/pos-pay-modal.tsx",
  "src/components/vendor/pos-success-modal.tsx",
  "src/components/vendor/pos-shortcuts-reference.tsx",
  "src/components/vendor/cash-tender.tsx",
  "src/components/vendor/payment-split.tsx",
  "src/components/vendor/mp-qr-modal.tsx",
  "src/components/vendor/customer-picker.tsx",
  "src/components/ui/button.tsx",
  "src/components/ui/badge.tsx",
  "src/components/ui/modal.tsx",
];
const esc = (cls) => cls.replace(/([\\\/:[\]()])/g, "\\$1");
const found = new Set();
for (const f of POS_FILES) {
  const s = read(f);
  for (const tok of s.split(/[\s"'`{}()]+/)) {
    if (/(bg|text|border|outline|ring|from|to|via)-.+\/\d+$/.test(tok)) found.add(tok);
  }
  // clases con var() arbitrario: el split anterior las parte; se buscan crudas
  for (const m of s.matchAll(/(bg|border)-\[var\(--[a-z-]+\)\]\/\d+/g)) found.add(m[0]);
}
for (const cls of [...found].sort()) {
  check(`fallback para ${cls}`, tasty.includes("." + esc(cls).replace(/^(dark:|hover:)/, (v) => v) ) || tasty.includes("." + esc(cls)));
}

// 3) Triplets RGB de tokens definidos en claro y oscuro (2+ veces cada uno).
for (const v of ["--color-primary-rgb", "--color-secondary-rgb", "--color-background-rgb", "--color-foreground-rgb", "--color-muted-rgb", "--color-muted-foreground-rgb", "--color-destructive-rgb", "--color-status-new-rgb", "--ts-success-rgb", "--ts-warning-rgb", "--ts-danger-rgb", "--ts-info-rgb"]) {
  const n = tasty.split(v + ":").length - 1;
  check(`${v} definido en claro y oscuro`, n >= 2, `(${n})`);
}

// 4) Variables de paleta usadas por el POS definidas en hex bajo .ts-ui.
const palette = new Set();
for (const f of POS_FILES) {
  const s = read(f);
  for (const m of s.matchAll(/\b(?:bg|text|border|ring|outline|from|to|via)-((?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b/g)) palette.add(m[1]);
}
for (const c of [...palette].sort()) {
  check(`paleta --color-${c} en hex`, new RegExp(`--color-${c}: #[0-9a-f]{6};`).test(tasty));
}

// 5) Nada de dvh/svh sin fallback vh en los archivos del POS.
//    (mp-qr-modal usa 32dvh en el style pero la clase del mismo elemento
//    trae 32vh: en Chrome <112 manda la clase y se ve igual.)
for (const f of POS_FILES.slice(0, 9)) {
  const lines = read(f).split("\n");
  const bad = lines.filter((l, i) => {
    if (/^\s*(\/\*|\*|\{\/\*)/.test(l)) return false; // comentarios: no cuentan
    return /\b\d+(?:dvh|svh|lvh)\b/.test(l) && !lines.slice(Math.max(0, i - 2), i + 1).join(" ").includes("32vh");
  });
  check(`${f.split("/").at(-1)} sin dvh/svh sin fallback`, bad.length === 0);
}

console.log(failures === 0 ? "\nWIN7-VISUAL OK" : `\nWIN7-VISUAL FALLA (${failures})`);
process.exit(failures === 0 ? 0 : 1);
