/**
 * Verificación de la lectura de facturas sin IA cuando se puede.
 * Corre con: node scripts/check-invoice-noai.mjs
 *
 * Node 24 ejecuta TypeScript directo (strip-types): se testea el MISMO parser
 * puro de texto de PDF que usa la ruta de extracción.
 *
 * Reglas verificadas:
 *  - El hash se calcula y se busca compra/caché ANTES de la IA (re-escanear
 *    la misma factura no gasta cuota).
 *  - El parser determinista acepta solo si las líneas cierran contra el
 *    total; si no, devuelve null y la ruta cae a la IA de siempre.
 *  - Un PDF real (generado con pdf-lib) se lee con unpdf y se parsea.
 */
import { readFileSync } from "node:fs";
import { parseInvoicePdfText, parseArNumber, parseMoneyToken } from "../src/lib/invoice-pdf-text.ts";

let failures = 0;
function check(name, cond) {
  if (cond) console.log(`  ✔ ${name}`);
  else { console.error(`  ✘ ${name}`); failures++; }
}

console.log("Lectura de facturas sin IA (caché + texto de PDF) — check\n");

// ── 1. Números AR ───────────────────────────────────────────────────────────
console.log("1. Parseo de números AR");
check('"1.234,56" → 1234.56', parseArNumber("1.234,56") === 1234.56);
check('"2,500" → 2.5 (cantidad kg)', parseArNumber("2,500") === 2.5);
check('"1500" → 1500', parseArNumber("1500") === 1500);
check('"6.000,00" → 6000', parseArNumber("6.000,00") === 6000);
check("texto → null", parseArNumber("abc") === null);
check('US "5,988.00" → 5988 (parseMoneyToken)', parseMoneyToken("5,988.00") === 5988);
check('US "759,306.00" → 759306', parseMoneyToken("759,306.00") === 759306);
check('AR "1.234,56" → 1234.56 (importe)', parseMoneyToken("1.234,56") === 1234.56);
check('US "499.00" → 499 y "6,198.80" → 6198.8', parseMoneyToken("499.00") === 499 && parseMoneyToken("6,198.80") === 6198.8);

// ── 2. Parser: factura digital que cierra ───────────────────────────────────
console.log("\n2. Parser determinista (factura con texto que cierra)");
const GOOD_TEXT = [
  "DISTRIBUIDORA EJEMPLO SA",
  "CUIT: 30-12345678-9",
  "FACTURA A 0001-00000042",
  "Fecha de emision: 10/12/2026",
  "QUESO MUZZARELLA 2,500 kg 6000,00 15000,00",
  "ACEITE 1L 3 u 3200,00 9600,00",
  "SUBTOTAL 24600,00",
  "TOTAL 24600,00",
].join("\n");
const good = parseInvoicePdfText(GOOD_TEXT);
check("acepta una lectura que cierra", good != null);
check("proveedor detectado", good?.extracted.supplier_name === "DISTRIBUIDORA EJEMPLO SA");
check("tipo/número de comprobante", good?.extracted.receipt_type === "factura_a" && good?.extracted.receipt_number === "0001-00000042");
check("fecha ISO", good?.extracted.purchased_at === "2026-12-10");
check("2 ítems", good?.extracted.items.length === 2);
check("ítem kg: qty 2.5, unidad kg, precio y total", (() => {
  const it = good?.extracted.items[0];
  return it?.qty === 2.5 && it?.unit === "kg" && it.unit_price === 6000 && it.line_total === 15000;
})());
check("ítem u: qty 3 × 3200 = 9600", (() => {
  const it = good?.extracted.items[1];
  return it?.qty === 3 && it?.unit_price === 3200 && it?.line_total === 9600;
})());
check("total declarado 24600", good?.total === 24600);
check("confianza alta", (good?.confidence || 0) >= 0.85 && (good?.confidence || 0) <= 0.98);

// ── 3. Parser: rechazos (cae a IA, no acepta a medias) ─────────────────────
console.log("\n3. Rechazos → fallback a IA");
check("total que no cierra ⇒ null", parseInvoicePdfText(GOOD_TEXT.replace("\nTOTAL 24600,00", "\nTOTAL 99999,00")) === null);
check("sin líneas de ítem ⇒ null", parseInvoicePdfText("DISTRIBUIDORA X SA\nFACTURA C 0001-00000001\nFecha: 01/12/2026\nTOTAL 100,00\nGracias por su compra") === null);
check("qty × precio no cierra ⇒ esa línea no entra y el total no cuadra ⇒ null",
  parseInvoicePdfText(GOOD_TEXT.replace("15000,00", "99999,00")) === null);
check("texto vacío ⇒ null", parseInvoicePdfText("") === null);
check("texto corto ⇒ null", parseInvoicePdfText("hola") === null);

// ── 3b. Dragonfish multipágina: columnas CANT×PRES, zona al margen, cortes ─
console.log("\n3b. Dragonfish por columnas, multipágina (caso real reducido)");
const DRAGONFISH_TEXT = [
  "X SABORES ANDINOS",
  "DIRECTORIO 302",
  "Buenos Aires - ARGENTINA",
  "TE.: 1123345178 // 1141878262",
  "IVA RESPONSABLE INSCRIPTO",
  "00116818",
  "NOTA DE PEDIDO",
  "FECHA: 21/11/26",
  "CUIT: 30715160338",
  "SALDO A FECHA :",
  "ART CANT PRES LOTE $UNIT PRECIO Desc% MONTO",
  "3535 1.00 12 LUC VER - Spirulina reforzado con maca x 499.00 5,988.00 0.00 5,988.00 350",
  "90g",
  "3690 3.00 1 DELICIAN - Crackers clasicas x 40g SIN T 1,399.00 1,399.00 0.12 0.00 4,197.00 300",
  "ACC",
  "138 1.00 5 BA-LA-JU - Azucar integral mascabo 4,199.00 20,995.00 5.03 0.00 20,995.00 270",
  "400 1.00 25 01/05/27 Harina integral de trigo pan 815.00 20,375.00 25.13 0.00 20,375.00 230",
  "X SABORES ANDINOS",
  "DIRECTORIO 302",
  "Buenos Aires - ARGENTINA",
  "TE.: 1123345178 // 1141878262",
  "IVA RESPONSABLE INSCRIPTO",
  "00116818",
  "NOTA DE PEDIDO",
  "FECHA: 21/11/26",
  "CUIT: 30715160338",
  "SALDO A FECHA :",
  "ART CANT PRES LOTE $UNIT PRECIO Desc% MONTO",
  "899 1.00 2.5 LASFOR - Almohaditas de arroz rellenas d 6,198.80 15,497.00 2.50 0.00 15,497.00 010",
  "e frutilla",
  "ENVIO01 NN A Domicilio (Caba y Conurbano) 0.00",
  "Observaciones: Galeria Pyndo Sicardi, Yema",
  "SUBTOTAL 67,052.00",
  "DESCUENTO",
  "TOTAL $ 67,052.00",
  "Comprobante generado con Dragonfish Color y Talle - www.zoologic.com.ar",
].join("\n");
const df = parseInvoicePdfText(DRAGONFISH_TEXT);
check("acepta el documento Dragonfish multipágina", df != null);
check("proveedor sin la X del logo", df?.extracted.supplier_name === "SABORES ANDINOS");
check("fecha 21/11/26 → 2026-11-21", df?.extracted.purchased_at === "2026-11-21");
check("5 ítems de mercadería (ENVIO excluido)", df?.extracted.items.length === 5);
check("ítem 1: qty = CANT×PRES = 12, $unit 499, descripción con continuación 90g", (() => {
  const it = df?.extracted.items[0];
  return it?.qty === 12 && it?.unit_price === 499 && it?.line_total === 5988 && /con maca x 90g/.test(it.description);
})());
check("ítem 2: qty 3, descripción unida SIN TACC", (() => {
  const it = df?.extracted.items[1];
  return it?.qty === 3 && /SIN TACC/.test(it.description);
})());
check("ítem 3 (pág. 1): qty 5 × 4199", (() => {
  const it = df?.extracted.items[2];
  return it?.qty === 5 && it?.unit_price === 4199 && it?.line_total === 20995;
})());
check("ítem con LOTE-fecha: la fecha no entra a la descripción, qty 25 × 815", (() => {
  const it = df?.extracted.items[3];
  return it?.qty === 25 && it?.unit_price === 815 && it?.description === "Harina integral de trigo pan";
})());
check("ítem 5 (pág. 2): qty 2.5, $unit 6198.8, descripción unida 'de frutilla'", (() => {
  const it = df?.extracted.items[4];
  return it?.qty === 2.5 && it?.unit_price === 6198.8 && /de frutilla/.test(it.description);
})());
check("el encabezado de pág. 2 no se pegó a ninguna descripción", !(df?.extracted.items || []).some((it) => /SABORES|DIRECTORIO/.test(it.description)));
check("total declarado US 67,052.00", df?.total === 67052);

// ── 4. Integración: PDF real generado → unpdf → parser ─────────────────────
console.log("\n4. PDF real (pdf-lib → unpdf → parser)");
try {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const { extractText } = await import("unpdf");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  let y = 800;
  for (const line of GOOD_TEXT.split("\n")) {
    page.drawText(line, { x: 40, y, size: 11, font, color: rgb(0, 0, 0) });
    y -= 18;
  }
  const bytes = await doc.save();
  const { text } = await extractText(bytes, { mergePages: true });
  const fromPdf = parseInvoicePdfText(typeof text === "string" ? text : "");
  check("el PDF generado se parsea sin IA", fromPdf != null);
  check("ítems leídos del PDF", (fromPdf?.extracted.items.length || 0) >= 2);
} catch (e) {
  check(`integración PDF/unpdf (${e?.message || e})`, false);
}

// ── 5. Invariantes de la ruta ───────────────────────────────────────────────
console.log("\n5. Orden en la ruta (hash/caché/duplicado antes que IA)");
const route = readFileSync(new URL("../src/app/api/vendor/purchases/extract/route.ts", import.meta.url), "utf8");
const idx = (s) => route.indexOf(s);
const postSlice = route.slice(route.indexOf("export async function POST"));
check("hash antes de subir el archivo", postSlice.indexOf("fileSha256(buffer)") > -1 && postSlice.indexOf("fileSha256(buffer)") < postSlice.indexOf("processOneFile({"));
check("duplicado del lote se busca antes de procesar", postSlice.indexOf("findPurchaseByFileHash(gate.vendor.id, combinedHash)") > -1 && postSlice.indexOf("findPurchaseByFileHash(gate.vendor.id, combinedHash)") < postSlice.indexOf("processOneFile({"));
check("caché se consulta antes de obtener extracción", idx("getInvoiceCache(vendorId, fileHash)") > -1 && idx("getInvoiceCache(vendorId, fileHash)") < idx("obtainExtraction({"));
check("acepta varios archivos (form.getAll + tope)", route.includes('.getAll("file")') && route.includes("MAX_FILES"));
check("hash combinado del lote (1 archivo = su hash)", route.includes('hashes.length === 1 ? hashes[0]'));
check("respuesta con urls[] y modo parcial", route.includes("urls,") && route.includes("partial: failed.length > 0"));
check("archivos en paralelo con fusión en orden", route.includes("Promise.all(") && route.includes("outcomes.flatMap"));
check("extractInvoice solo dentro de obtainExtraction", route.split("extractInvoice(").length === 2);
check("PDF pasa primero por el parser determinista", idx("parseInvoicePdfText") > -1 && idx("parseInvoicePdfText") < idx("extractInvoice("));
check("la respuesta expone source/cacheHit", route.includes("source,") && route.includes("cacheHit"));
check("candado concurrente por hash", route.includes("inflight"));
const engine = readFileSync(new URL("../src/lib/invoice-extract.ts", import.meta.url), "utf8");
check("PDF solo a Gemini", engine.includes('mimeType === "application/pdf"') && engine.includes('p.kind === "gemini"'));
check("achicado antes de la IA", engine.includes("prepareImageForVision") && route.includes("prepareImageForVision(args.buffer"));
check("costo atribuido al vendor", engine.includes("vendorId: opts?.vendorId || null"));
check("timeout por intento de proveedor (25s)", (engine.match(/AbortSignal\.timeout\(25000\)/g) || []).length >= 2);
check("salida IA amplia para multipágina", engine.includes("maxOutputTokens: 16384"));
const extractClient = readFileSync(new URL("../src/lib/invoice-extract-client.ts", import.meta.url), "utf8");
check("cliente comprime fotos y reintenta una vez ante falla de red", extractClient.includes("compressImageForUpload") && extractClient.includes("createImageBitmap") && extractClient.includes("setTimeout(r, 1500)"));
const cache = readFileSync(new URL("../src/lib/invoice-cache.ts", import.meta.url), "utf8");
check("caché versionada y tolerante", cache.includes("INVOICE_EXTRACT_VERSION") && cache.includes("catch"));

// ── 6. UI ───────────────────────────────────────────────────────────────────
console.log("\n6. Panel");
const panel = readFileSync(new URL("../src/components/dashboard/purchases-manager.tsx", import.meta.url), "utf8");
check("rama duplicado sin IA no abre formulario", panel.includes('data?.source === "duplicate"'));
check("copy de caché", panel.includes("leída antes, sin IA"));
check("copy de texto de PDF", panel.includes("texto del PDF, sin IA"));
check("selector múltiple en Compras", panel.includes("multiple") && panel.includes("Array.from(e.target.files"));
check("adjuntos múltiples en Compras", panel.includes("data?.urls"));
const guidePage = readFileSync(new URL("../src/app/vendor/precios/asistente/page.tsx", import.meta.url), "utf8");
check("selector múltiple en el asistente", guidePage.includes("multiple") && guidePage.includes("handleFile(fs)"));
check("ambas UI usan el helper con reintento", panel.includes("postInvoiceExtract(files)") && guidePage.includes("postInvoiceExtract(files)"));

console.log(`\n${failures === 0 ? "OK" : `FALLARON ${failures}`} — lectura de facturas sin IA`);
process.exit(failures === 0 ? 0 : 1);
