/**
 * Parser determinista de comprobantes de proveedor desde la CAPA DE TEXTO
 * de un PDF (facturas/remitos/notas de pedido emitidos por sistemas, con
 * texto embebido; sirve igual para documentos de 1 o N hojas: cada página
 * repite encabezado y el parser acumula ítems de todas).
 *
 * Es el camino SIN IA de la extracción: si el PDF es "born-digital" y las
 * líneas cierran contra el total declarado, se acepta acá y nunca se llama
 * al proveedor de visión. Si no cierra o no hay texto (PDF escaneado), el
 * llamador cae a la IA como siempre.
 *
 * Dos modos:
 *  - Por columnas (si hay fila de encabezado ART/CANT/.../MONTO): la
 *    cantidad real es CANT × PRES (presentaciones), el $UNIT es el costo
 *    unitario y el MONTO la línea; la descripción puede venir cortada en
 *    dos líneas y la continuación se une al ítem anterior. Este es el
 *    formato de Dragonfish/Zoologic y similares. Tolerá números US
 *    (5,988.00) y AR (1.234,56).
 *  - Genérico (sin encabezado): números finales de la línea como
 *    cantidad/precio/total con búsqueda del último triple que cierre.
 *
 * Puro y sin imports en runtime: se testea directo con Node 24 (strip-types)
 * en scripts/check-invoice-noai.mjs.
 */

export type InvoicePdfItem = {
  description: string;
  qty: number;
  unit: string;
  unit_price: number;
  line_total: number;
  unit_price_net?: number;
  unit_price_total?: number;
  iva_discriminado?: boolean;
  confidence?: number;
};

export type InvoicePdfExtracted = {
  supplier_name: string | null;
  receipt_type: string | null;
  receipt_number: string | null;
  purchased_at: string | null;
  items: InvoicePdfItem[];
};

export type InvoicePdfParse = {
  extracted: InvoicePdfExtracted;
  total: number;
  confidence: number;
};

const UNIT_TOKENS = new Set([
  "kg", "kgs", "kilo", "kilos", "kilogramo", "kilogramos",
  "g", "gr", "grs", "gramo", "gramos",
  "l", "lt", "lts", "litro", "litros",
  "ml", "cc", "cl",
  "u", "un", "unid", "und", "unidad", "unidades",
]);

function normalizeUnitToken(raw: string): string | null {
  const t = raw.trim().toLowerCase().replace(/\.$/, "");
  if (!UNIT_TOKENS.has(t)) return null;
  if (t === "kilo" || t === "kilos" || t === "kilogramo" || t === "kilogramos" || t === "kgs") return "kg";
  if (t === "gramo" || t === "gramos" || t === "gr" || t === "grs") return "g";
  if (t === "litro" || t === "litros" || t === "lt" || t === "lts") return "l";
  if (t === "un" || t === "unid" || t === "und" || t === "unidad" || t === "unidades") return "u";
  return t;
}

/**
 * Cantidades y números genéricos AR: "2,500" (kg) → 2.5, "1.234,56" → 1234.56,
 * "1.00" → 1. (Para importes usar parseMoneyToken, que desambigua US/AR.)
 */
export function parseArNumber(raw: string): number | null {
  const s = String(raw || "").trim().replace(/[$%]/g, "").replace(/,$/, "");
  if (!/^-?\d[\d.,]*$/.test(s)) return null;
  let v: number;
  if (/^-?\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) {
    v = Number(s.replace(/\./g, "").replace(",", "."));
  } else if (/^-?\d+,\d{1,2}$/.test(s)) {
    v = Number(s.replace(",", "."));
  } else if (/^-?\d+,\d{3}$/.test(s)) {
    v = Number(s.replace(",", "."));
  } else if (/^-?\d+\.\d{1,2}$/.test(s) && !/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    v = Number(s);
  } else if (/^-?\d+$/.test(s)) {
    v = Number(s);
  } else {
    return null;
  }
  return Number.isFinite(v) ? v : null;
}

/**
 * Importes en formato AR ("1.234,56") o US ("5,988.00", típico de
 * Dragonfish/Zoologic): con ambos separadores, el último es el decimal;
 * con uno solo, 3 dígitos finales son miles y 1–2 decimales.
 */
export function parseMoneyToken(raw: string): number | null {
  const s = String(raw || "").trim().replace(/[$%]/g, "").replace(/,$/, "");
  if (!/^-?\d[\d.,]*$/.test(s)) return null;
  const hasDot = s.includes(".");
  const hasComma = s.includes(",");
  let v: number;
  if (hasDot && hasComma) {
    const lastDot = s.lastIndexOf(".");
    const lastComma = s.lastIndexOf(",");
    if (lastComma > lastDot) {
      v = Number(s.replace(/\./g, "").replace(",", "."));
    } else {
      v = Number(s.replace(/,/g, ""));
    }
  } else if (hasComma) {
    if (/^-?\d{1,3}(,\d{3})+$/.test(s)) {
      v = Number(s.replace(/,/g, ""));
    } else {
      v = Number(s.replace(",", "."));
    }
  } else if (hasDot) {
    if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
      v = Number(s.replace(/\./g, ""));
    } else if (/^-?\d{1,3}(\.\d{3})+\.\d{1,2}$/.test(s)) {
      const i = s.lastIndexOf(".");
      v = Number(s.slice(0, i).replace(/\./g, "") + s.slice(i));
    } else {
      v = Number(s);
    }
  } else {
    v = Number(s);
  }
  return Number.isFinite(v) ? v : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isClose(a: number, b: number, pct = 0.02, floor = 1): boolean {
  return Math.abs(a - b) <= Math.max(Math.abs(b) * pct, floor);
}

const SKIP_RE = /^(subtotal|total|saldo|neto gravado|iva|descuento|flete|percepci|impuesto|recargo|vuelto|cambio|forma de pago|medio de pago|cuenta corriente|fecha|comprobante|factura|remito|ticket|nota de pedido|cuits?\b|raz[oó]n social|denominaci|domicilio|tel[eé]fono|e-?mail|www\.|pagina|page|original|duplicado|recib[ií]|entreg|firma|aclaraci|son:|importe total|total a pagar|observaciones|comprobante generado)/i;

function isColumnHeader(line: string): boolean {
  const u = line.toUpperCase();
  return u.includes("CANT") && u.includes("MONTO") && (u.includes("PRECIO") || u.includes("UNIT"));
}

/** Une la continuación de una descripción cortada por el ancho de columna. */
function appendContinuation(desc: string, cont: string): string {
  const lastToken = desc.split(/\s+/).pop() || "";
  // "SIN T" + "ACC" → "SIN TACC"; "Frutilla d" + "eli x 45g" → "Frutilla deli x 45g".
  // La "x" de "...con maca x" + "90g" sí lleva espacio (es preposición, no un corte).
  if (lastToken.length === 1 && lastToken.toLowerCase() !== "x" && /^[A-Za-záéíóúñü]/.test(cont)) {
    return desc + cont;
  }
  return `${desc} ${cont}`;
}

/** Encabezado repetido al cambiar de hoja: corta la continuación anterior. */
function isPageHeaderLine(line: string, nextLine: string | undefined): boolean {
  if (/directorio|iva responsable|saldo a fecha|comprobante generado/i.test(line)) return true;
  if (/^TE\.?:/i.test(line) || /^VENDEDOR:/i.test(line) || /^PESO:/i.test(line)) return true;
  // Primera línea del encabezado, sin rótulo propio (ej. "X SABORES ANDINOS").
  if (
    nextLine &&
    /directorio/i.test(nextLine) &&
    line.length >= 8 &&
    /^[A-ZÁÉÍÓÚÑ0-9 .&+\-]+$/.test(line)
  ) {
    return true;
  }
  return false;
}

/**
 * Renglón con columnas ART CANT PRES [LOTE] descripción $UNIT PRECIO Desc% MONTO [zona].
 * Devuelve el ítem validado o null si la línea no es un renglón (o no cierra).
 */
function parseColumnRow(line: string): InvoicePdfItem | null {
  const tokens = line.split(/\s+/).filter(Boolean);
  if (tokens.length < 8) return null;
  const cant = parseArNumber(tokens[1]);
  const pres = parseArNumber(tokens[2]);
  if (cant == null || pres == null || !(cant > 0) || !(pres > 0)) return null;
  let idx = 3;
  // LOTE opcional: fecha dd/mm/aa (o aa) entre PRES y la descripción.
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(tokens[idx] || "")) idx++;
  let end = tokens.length;
  // Código de zona al margen derecho: entero corto después del MONTO con decimales.
  if (
    end >= 2 &&
    /^-?\d{1,3}$/.test(tokens[end - 1]) &&
    parseMoneyToken(tokens[end - 2]) != null &&
    /[.,]\d{2}$/.test(tokens[end - 2])
  ) {
    end--;
  }
  if (end - idx < 5) return null;
  // Importes finales del renglón ($UNIT, PRECIO, código chico, Desc%, MONTO):
  // no asumo posiciones fijas — busco el par cantidad × $UNIT que dé el MONTO,
  // probando primero la cantidad efectiva CANT × PRES.
  let suffixStart = end;
  while (suffixStart > idx && parseMoneyToken(tokens[suffixStart - 1]) != null) suffixStart--;
  const moneyVals = tokens
    .slice(suffixStart, end)
    .map((t) => parseMoneyToken(t))
    .filter((n): n is number => n != null);
  if (moneyVals.length < 2) return null;
  const monto = moneyVals[moneyVals.length - 1];
  if (!(monto > 0)) return null;
  let qty: number | null = null;
  let unitPrice: number | null = null;
  for (const q of [cant * pres, cant, pres]) {
    for (const u of moneyVals.slice(0, -1)) {
      if (u > 0 && isClose(q * u, monto, 0.02, 2)) {
        qty = q;
        unitPrice = u;
        break;
      }
    }
    if (qty != null) break;
  }
  if (qty == null || unitPrice == null) return null;
  const desc = tokens.slice(idx, suffixStart).join(" ").replace(/\s+/g, " ").trim();
  if (desc.length < 2 || !/[a-zA-Záéíóúñü]/.test(desc)) return null;
  const unit = /(^|\s)(kg|kgs|kilo|kilos)$/i.test(desc) ? "kg" : "u";
  return {
    description: desc,
    qty: Math.round(qty * 10000) / 10000,
    unit,
    unit_price: round2(unitPrice),
    line_total: round2(monto),
    unit_price_net: round2(unitPrice),
    unit_price_total: round2(unitPrice),
    iva_discriminado: false,
    confidence: 0.85,
  };
}

function collectColumnItems(lines: string[]): InvoicePdfItem[] {
  const items: InvoicePdfItem[] = [];
  let current: InvoicePdfItem | null = null;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (isColumnHeader(line) || isPageHeaderLine(line, lines[li + 1])) {
      current = null;
      continue;
    }
    if (SKIP_RE.test(line) || /^total\b/i.test(line) || /subtotal/i.test(line)) {
      current = null;
      continue;
    }
    const row = parseColumnRow(line);
    if (row) {
      items.push(row);
      current = row;
      continue;
    }
    const tokens = line.split(/\s+/).filter(Boolean);
    // Renglón no-mercadería (ej. ENVIO01 NN ...): corta la continuación.
    if (tokens.length >= 2 && /^[A-Z]{2,}$/.test(tokens[1]) && parseArNumber(tokens[1]) == null) {
      current = null;
      continue;
    }
    // Continuación de descripción cortada por ancho de columna.
    if (current && line.length >= 1 && !SKIP_RE.test(line)) {
      current.description = appendContinuation(current.description, line);
    }
  }
  return items;
}

/** Tokens numéricos al final de la línea (con separadores x/= y unidad en el medio). */
function trailingRaws(line: string): { raws: string[]; unit: string | null; desc: string } | null {
  const tokens = line.split(/\s+/).filter(Boolean);
  const raws: string[] = [];
  let unit: string | null = null;
  let i = tokens.length;
  while (i > 0) {
    const tok = tokens[i - 1];
    const clean = tok.replace(/^[$]/, "").replace(/;$/, "");
    if (/^(x|=)$/i.test(clean)) {
      i--;
      continue;
    }
    const maybeUnit = raws.length > 0 ? normalizeUnitToken(clean) : null;
    if (maybeUnit) {
      if (!unit) unit = maybeUnit;
      i--;
      continue;
    }
    if (parseArNumber(clean) == null && parseMoneyToken(clean) == null) break;
    raws.unshift(clean);
    i--;
  }
  if (raws.length < 2) return null;
  const desc = tokens.slice(0, i).join(" ").replace(/[\s:=–-]+$/, "").trim();
  if (desc.length < 2 || !/[a-zA-Záéíóúñü]/.test(desc)) return null;
  return { raws, unit, desc };
}

function collectGenericItems(lines: string[]): InvoicePdfItem[] {
  const items: InvoicePdfItem[] = [];
  let prevWasRow = false;
  for (const line of lines) {
    if (SKIP_RE.test(line)) {
      prevWasRow = false;
      continue;
    }
    const t = trailingRaws(line);
    if (!t) {
      if (prevWasRow && items.length) {
        const last = items[items.length - 1];
        last.description = appendContinuation(last.description, line);
      }
      continue;
    }
    let qty: number | null = null;
    let unitPrice: number | null = null;
    let lineTotal: number | null = null;
    // Último triple consecutivo (cantidad, precio, importe) que cierre.
    for (let s = t.raws.length - 3; s >= 0 && qty == null; s--) {
      const q = parseArNumber(t.raws[s]);
      const u = parseMoneyToken(t.raws[s + 1]);
      const tot = parseMoneyToken(t.raws[s + 2]);
      if (q != null && u != null && tot != null && q > 0 && u > 0 && tot > 0 && isClose(q * u, tot, 0.02, 1.5)) {
        qty = q;
        unitPrice = u;
        lineTotal = tot;
      }
    }
    if (qty == null && t.raws.length === 2) {
      const q = parseArNumber(t.raws[0]);
      const u = parseMoneyToken(t.raws[1]);
      if (q != null && u != null && q > 0 && u > 0) {
        qty = q;
        unitPrice = u;
        lineTotal = q * u;
      }
    }
    if (qty == null || unitPrice == null || lineTotal == null) {
      prevWasRow = false;
      continue;
    }
    const description = t.desc.replace(/\s+/g, " ").trim();
    if (description.length < 2) {
      prevWasRow = false;
      continue;
    }
    items.push({
      description,
      qty: Math.round(qty * 10000) / 10000,
      unit: t.unit || "u",
      unit_price: round2(unitPrice),
      line_total: round2(lineTotal),
      unit_price_net: round2(unitPrice),
      unit_price_total: round2(unitPrice),
      iva_discriminado: false,
      confidence: 0.85,
    });
    prevWasRow = true;
  }
  return items;
}

function headerDate(lines: string[]): string | null {
  const re = /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/g;
  const pick = (line: string) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      const d = Number(m[1]);
      const mo = Number(m[2]);
      let y = Number(m[3]);
      if (y < 100) y += 2000;
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= 2100) {
        return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      }
    }
    return null;
  };
  for (const l of lines) {
    if (/fecha|emisi[oó]n/i.test(l)) {
      const f = pick(l);
      if (f) return f;
    }
  }
  for (const l of lines) {
    const f = pick(l);
    if (f) return f;
  }
  return null;
}

function headerReceipt(textUpper: string): { type: string | null; number: string | null } {
  let type: string | null = null;
  const fm = textUpper.match(/FACTURA\s*[-: ]?\s*([ABC])\b/);
  if (fm) type = `factura_${fm[1].toLowerCase()}`;
  else if (/REMITO/.test(textUpper)) type = "remito";
  else if (/TICKET/.test(textUpper)) type = "ticket";
  const styled = textUpper.match(/\b(\d{4,5}-\d{4,8})\b/);
  const afterLabel = textUpper.match(/COMPROBANTE[^0-9]{0,12}(\d[\d\-]*\d)/);
  const number = styled?.[1] || (afterLabel?.[1] ? afterLabel[1].replace(/\s+/g, "") : null);
  return { type, number };
}

function cleanSupplier(name: string): string {
  // El logo ("X" de SABORES ANDINOS) sale como primera línea/token suelto.
  return name.replace(/^[A-ZÁÉÍÓÚÑ]\s+(?=[A-ZÁÉÍÓÚÑ]{2,}\b)/, "").trim();
}

function headerSupplier(lines: string[]): string | null {
  const labelRe = /(?:raz[oó]n social|denominaci[oó]n|proveedor|emisor|se[ñn]ores?\.?|sres\.?)\s*[:\-]?\s+(.+)$/i;
  for (let idx = 0; idx < lines.length; idx++) {
    const m = lines[idx].match(labelRe);
    if (m && m[1].trim().length >= 2) return cleanSupplier(m[1].trim().replace(/\s+/g, " ").slice(0, 120));
    if (m && idx + 1 < lines.length && lines[idx + 1].trim().length >= 2) {
      return cleanSupplier(lines[idx + 1].trim().replace(/\s+/g, " ").slice(0, 120));
    }
  }
  // Sin rótulo: primera línea "de empresa" antes de la línea de CUIT.
  const cuitIdx = lines.findIndex((l) => /cuit|nota de pedido|iva responsable/i.test(l));
  const limit = cuitIdx >= 0 ? cuitIdx : Math.min(lines.length, 8);
  for (let idx = 0; idx < limit; idx++) {
    const l = lines[idx].trim();
    if (l.length < 4) continue;
    if (/factura|remito|ticket|fecha|comprobante|original|duplicado|cuits?\b|@|www\.|nota de pedido|iva responsable/i.test(l)) continue;
    if (/^[A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚáéíóúñü&.\- ]{3,}$/.test(l) && /[A-Z]/.test(l)) return cleanSupplier(l.slice(0, 120));
  }
  return null;
}

function declaredTotal(lines: string[]): number | null {
  let total: number | null = null;
  for (const line of lines) {
    if (/subtotal/i.test(line)) continue;
    if (!/\btotal\b/i.test(line) && !/importe a pagar/i.test(line)) continue;
    const nums = [...line.matchAll(/-?\d[\d.,]*\d(?:[.,]\d+)?|-?\d+/g)]
      .map((m) => parseMoneyToken(m[0]))
      .filter((n): n is number => n != null);
    if (nums.length) total = nums[nums.length - 1];
  }
  return total;
}

/**
 * Parsea el texto de un comprobante (de una o varias hojas). Devuelve null
 * si no hay una lectura confiable (sin ítems válidos, sin total declarado o
 * las líneas no cierran contra el total): el llamador debe caer a la IA,
 * nunca aceptar a medias.
 */
export function parseInvoicePdfText(text: string): InvoicePdfParse | null {
  const rawText = String(text || "");
  if (rawText.trim().length < 80) return null;
  const lines = rawText.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const textUpper = rawText.toUpperCase();

  const columnMode = lines.some(isColumnHeader);
  const items = columnMode ? collectColumnItems(lines) : collectGenericItems(lines);
  if (!items.length) return null;

  const total = declaredTotal(lines);
  if (total == null || !(total > 0)) return null;
  const sum = round2(items.reduce((s, i) => s + i.line_total, 0));
  // Por columnas los MONTO son explícitos: el cierre debe ser casi exacto; un
  // 2% aceptaría en silencio una lectura a la que le falta una línea chica.
  // (En modo genérico se tolera más: descuentos/fletes fuera de los ítems.)
  if (!isClose(sum, total, columnMode ? 0.001 : 0.02, columnMode ? 2 : 1.5)) return null;

  const { type, number } = headerReceipt(textUpper);
  const supplier = headerSupplier(lines);
  const date = headerDate(lines);
  if (!supplier && !number && !date) return null;

  let confidence = 0.8;
  if (Math.abs(sum - total) <= 1.5) confidence += 0.1;
  if (supplier && date && number) confidence += 0.08;

  return {
    extracted: {
      supplier_name: supplier,
      receipt_type: type,
      receipt_number: number,
      purchased_at: date,
      items,
    },
    total,
    confidence: Math.min(0.98, confidence),
  };
}
