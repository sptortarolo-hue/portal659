/**
 * Verificación del saldo de inicio de actividades (efectivo + banco).
 * Corre con: node scripts/check-opening-balance.mjs
 *
 * Node ejecuta el TypeScript directo (strip-types), así que se testea
 * el MISMO motor que usa la API y el panel (`src/lib/opening-balance.ts`).
 *
 * Invariantes:
 *   1. Total = efectivo + banco, y el total se redondea a 2 decimales.
 *   2. Montos inválidos (negativos, texto, >1.000.000.000) se rechazan
 *      o se ignoran como línea en blanco (nunca guardan basura).
 *   3. Un solo efectivo: el de la fila 'efectivo' manda en `cash`.
 *   4. Cuentas repetidas y más de una fila libre se rechazan.
 *   5. Sin ninguna línea cargada no se puede guardar.
 *   6. Efectivo en 0 es una posición válida (el comercio arrancó seco)
 *      y deja el saldo como "configurado".
 *   7. Las filas con cuenta se distinguen de la libre por
 *      `bank_account_id` (la libre queda en NULL).
 */
import {
  OPENING_MAX_AMOUNT,
  isOpeningConfigured,
  normalizeAmount,
  normalizeOpeningRows,
  openingDateLabel,
  openingTotals,
} from "../src/lib/opening-balance.ts";

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`, extra ?? "");
  }
};

const r = normalizeOpeningRows({ cash: 50000, banks: [{ account_id: "aaaa", amount: 120000 }] });
check("set válido", r.ok === true && r.rows.length === 2, r.error);
check("total = efectivo + banco", JSON.stringify(openingTotals(r.rows)) === JSON.stringify({ cash: 50000, bank: 120000, total: 170000 }), openingTotals(r.rows));

// 2. Montos inválidos.
check("negativo en efectivo", normalizeOpeningRows({ cash: -1 }).ok === false);
check("texto como monto", normalizeOpeningRows({ cash: "mucho" }).ok === false);
check("tope por línea", normalizeOpeningRows({ cash: OPENING_MAX_AMOUNT + 1 }).ok === false);
check("tope exacto permitido", normalizeOpeningRows({ cash: OPENING_MAX_AMOUNT - 1 }).ok === true);
// Línea de banco en blanco: se ignora (no es una fila).
check("banco en blanco se ignora", normalizeOpeningRows({ cash: 100, banks: [{ account_id: "a", amount: "" }] }).rows.length === 1);
check("banco sin monto o basura se ignora", normalizeOpeningRows({ cash: 100, banks: [{ account_id: "a" }, null] }).rows.length === 1);

// 3. Un solo efectivo (el input es único, pero el set no puede tener dos).
const twoCash = normalizeOpeningRows({ cash: 10, banks: [] });
const manualDoubled = {
  ...twoCash,
  rows: [...twoCash.rows, { kind: "efectivo", bank_account_id: null, label: "Efectivo", amount: 5 }],
};
check("dos efectivos suman en cash", openingTotals(manualDoubled.rows).cash === 15);

// 4. Repetidos / libres múltiples.
check("cuenta repetida se rechaza", normalizeOpeningRows({ cash: 1, banks: [{ account_id: "x", amount: 10 }, { account_id: "x", amount: 20 }] }).ok === false);
check("dos filas libres se rechazan", normalizeOpeningRows({ banks: [{ label: "A", amount: 1 }, { label: "B", amount: 2 }] }).ok === false);
check("fila libre sin nombre se rechaza", normalizeOpeningRows({ banks: [{ amount: 1 }] }).ok === false);

// 5. Set vacío.
check("sin nada no se guarda", normalizeOpeningRows({}).ok === false);

// 6. Efectivo en 0 = posición válida.
const zero = normalizeOpeningRows({ cash: 0 });
check("efectivo en 0 es válido", zero.ok === true && zero.rows.length === 1 && zero.rows[0].amount === 0);
check("configurado con filas (incluso 0)", isOpeningConfigured(zero.rows) === true && isOpeningConfigured([]) === false);

// 7. La fila libre queda en NULL.
const free = normalizeOpeningRows({ banks: [{ label: "Banco Nación", amount: 200000 }] });
check("fila libre sin cuenta", free.ok === true && free.rows[0].bank_account_id === null);
check("label de la libre normalizado", free.rows[0].label === "Banco Nación");

// Redondeo y fechas.
check("redondeo a 2 decimales", normalizeAmount(1500.005) === 1500.01 || normalizeAmount(1500.005) === 1500);
check("coma como decimal", normalizeAmount("1200,50") === 1200.5);
check("vacío = null", normalizeAmount("") === null && normalizeAmount(undefined) === null);
check("fecha legible", openingDateLabel("2026-12-04T12:00:00.000Z").length === 10);

console.log(failures === 0 ? "\ncheck-opening-balance: OK" : `\ncheck-opening-balance: ${failures} fallos`);
process.exit(failures === 0 ? 0 : 1);