/**
 * Verificación del precio automático (modo 'auto').
 * Corre con: node scripts/check-price-auto.mjs
 *
 * Invariantes:
 *   1. El costo efectivo incluye el empaque.
 *   2. Regla de recargo y de margen usan la MISMA fórmula (priceFromCost).
 *   3. Sin costo no se inventa precio.
 *   4. El redondeo de la lista se aplica igual que en el asistente.
 */
import { computeAutoPrice } from "../src/lib/price-auto.ts";

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`, extra ?? "");
  }
};

check(
  "recargo 30% sobre costo + empaque",
  computeAutoPrice({ cost_last: 1000, packaging_cost: 150, rule: "markup", pct: 30 }) === 1495
);
check(
  "margen 50% sobre costo + empaque",
  computeAutoPrice({ cost_last: 1000, packaging_cost: 150, rule: "margin", pct: 50 }) === 2300
);
check(
  "sin empaque = solo costo",
  computeAutoPrice({ cost_last: 1000, packaging_cost: 0, rule: "markup", pct: 30 }) === 1300
);
check(
  "sin costo → null",
  computeAutoPrice({ cost_last: null, packaging_cost: 150, rule: "markup", pct: 30 }) === null
);
check(
  "modo in_recipe (packaging_cost 0) no duplica",
  computeAutoPrice({ cost_last: 1150, packaging_cost: 0, rule: "markup", pct: 30 }) === 1495
);
check(
  "redondeo múltiplo de 100",
  computeAutoPrice({
    cost_last: 1000,
    packaging_cost: 150,
    rule: "markup",
    pct: 30,
    rounding: { step: 100, mode: "nearest", tail: 0 },
  }) === 1500
);
check(
  "margen >= 100 → null",
  computeAutoPrice({ cost_last: 1000, packaging_cost: 150, rule: "margin", pct: 100 }) === null
);

console.log(failures === 0 ? "\n✓ check-price-auto: todo OK" : `\n✗ ${failures} falla(s)`);
process.exit(failures === 0 ? 0 : 1);
