/**
 * Verificación del IVA discriminable por producto.
 * Corre con: node scripts/check-product-iva.mjs
 *
 * Testea el MISMO código que usan pricing.ts, el ticket térmico, el
 * offline y el panel: src/lib/iva.ts.
 *
 * Invariantes:
 *   1. Extracción inclusiva: neto = bruto/(1+r), IVA = bruto − neto (Σ exacta).
 *   2. 21% y 10,5% con los ejemplos clásicos ($12.100 → 10.000/2.100).
 *   3. Mezcla de alícuotas: buckets separados, Σ neto+IVA = total del ticket.
 *   4. Descuento de la venta: se distribuye proporcional y cierra con el total.
 *   5. Envío entra en la cubeta 21%.
 *   6. Sin snapshot (pedidos viejos) → null (ticket como siempre).
 *   7. Pack: el bruto de línea es pack-native (orderLineTotal).
 *   8. Parseo tolerante ("10,5", "21%", 10.50 de la DB) y códigos ARCA.
 */
import {
  splitIvaGross,
  summarizeOrderIva,
  parseIvaRate,
  normalizeIvaRate,
  arcaAlicuotaId,
  ivaBreakdownRows,
} from "../src/lib/iva.ts";

let failures = 0;
function check(name, cond) {
  if (cond) console.log(`  ✔ ${name}`);
  else { console.error(`  ✘ ${name}`); failures++; }
}
const eq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

console.log("IVA por producto — check de invariantes\n");

console.log("1. Extracción inclusiva");
check("12100 al 21% → neto 10000 + IVA 2100", (() => { const s = splitIvaGross(12100, 21); return eq(s.net, 10000) && eq(s.iva, 2100); })());
check("11050 al 10,5% → neto 10000 + IVA 1050", (() => { const s = splitIvaGross(11050, 10.5); return eq(s.net, 10000) && eq(s.iva, 1050); })());
check("0% exento → neto = bruto, IVA 0", (() => { const s = splitIvaGross(5000, 0); return eq(s.net, 5000) && eq(s.iva, 0); })());
check("el error clásico NO pasa: 12100×0,79 ≠ neto", !eq(splitIvaGross(12100, 21).net, 9559));

console.log("\n2. Parseo y códigos ARCA");
check('parse "10,5" → 10.5', parseIvaRate("10,5") === 10.5);
check('parse "21%" → 21', parseIvaRate("21%") === 21);
check("parse 10.50 (numeric de DB) → 10.5", parseIvaRate(10.5) === 10.5);
check("parse basura → null, normalize → 21", parseIvaRate("abc") === null && normalizeIvaRate("abc") === 21);
check("códigos ARCA 5/4/3", arcaAlicuotaId(21) === 5 && arcaAlicuotaId(10.5) === 4 && arcaAlicuotaId(0) === 3);

console.log("\n3. Mezcla de alícuotas");
const mixed = summarizeOrderIva(
  [
    { price: 12100, qty: 1, iva_rate: 21 },
    { price: 11050, qty: 1, iva_rate: 10.5 },
    { price: 2000, qty: 1, iva_rate: 0 },
  ],
  { total: 25150 }
);
check("hay resumen con 3 buckets", !!mixed && mixed.buckets.length === 3);
check("Σ neto + Σ IVA = total exacto", !!mixed && eq(mixed.netTotal + mixed.ivaTotal, 25150));
check("IVA 21% = 2100", !!mixed && eq(mixed.buckets.find((b) => b.rate === 21)?.iva ?? -1, 2100));
check("IVA 10,5% = 1050", !!mixed && eq(mixed.buckets.find((b) => b.rate === 10.5)?.iva ?? -1, 1050));
check("exento sin IVA", !!mixed && eq(mixed.buckets.find((b) => b.rate === 0)?.iva ?? -1, 0));
check("filas del ticket: neto, ivas, exento, contenido", (() => {
  if (!mixed) return false;
  const rows = ivaBreakdownRows(mixed);
  return rows[0].label.startsWith("Neto") && rows[rows.length - 1].label.startsWith("IVA contenido") && rows.some((r) => r.label.startsWith("Exento"));
})());

console.log("\n4. Descuento de la venta (proporcional, cierra con el total)");
const discounted = summarizeOrderIva(
  [
    { price: 12100, qty: 1, iva_rate: 21 },
    { price: 11050, qty: 1, iva_rate: 10.5 },
  ],
  { total: 23150 - 2000 } // $2.000 de descuento (efectivo/volumen/manual)
);
check("con descuento Σ neto+IVA = total pagado", !!discounted && eq(discounted.netTotal + discounted.ivaTotal, 21150));
check("IVA total menor que sin descuento", !!discounted && !!mixed && discounted.ivaTotal < mixed.ivaTotal);

console.log("\n5. Envío en la cubeta 21%");
const withShip = summarizeOrderIva(
  [{ price: 12100, qty: 1, iva_rate: 10.5 }],
  { total: 12100 + 1210, deliveryFee: 1210 }
);
check("envío $1.210 discriminado al 21% (IVA $210)", !!withShip && eq(withShip.buckets.find((b) => b.rate === 21)?.iva ?? -1, 210));

console.log("\n6. Sin snapshot → null (ticket histórico intacto)");
check("sin iva_rate en ningún ítem → null", summarizeOrderIva([{ price: 1000, qty: 2 }], { total: 2000 }) === null);
check("línea manual sin snapshot en venta nueva → cae a 21%", (() => {
  const s = summarizeOrderIva(
    [
      { price: 11050, qty: 1, iva_rate: 10.5 },
      { price: 12100, qty: 1 }, // manual
    ],
    { total: 23150 }
  );
  return !!s && s.buckets.some((b) => b.rate === 21) && eq(s.netTotal + s.ivaTotal, 23150);
})());

console.log("\n7. Pack (bruto pack-native)");
const packed = summarizeOrderIva(
  [{ price: 12100, qty: 6, pack_size: 6, iva_rate: 21 }],
  { total: 12100 }
);
check("pack de 6 a $12.100 → IVA $2.100 (no ×6)", !!packed && eq(packed.ivaTotal, 2100));

console.log("\n8. Centavos: Σ cierra siempre");
const cents = summarizeOrderIva(
  [
    { price: 999.99, qty: 3, iva_rate: 21 },
    { price: 123.45, qty: 7, iva_rate: 10.5 },
  ],
  { total: 3861.12 }
);
check("con centavos Σ neto+IVA = total (±0,01)", !!cents && Math.abs(cents.netTotal + cents.ivaTotal - 3861.12) <= 0.011);

console.log(failures === 0 ? "\n✔ Todos los checks pasan" : `\n✘ ${failures} checks fallaron`);
process.exit(failures === 0 ? 0 : 1);
