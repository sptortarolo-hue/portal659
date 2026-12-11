"use client";

import { summarizeOrderIva, ivaBreakdownRows, IVA_TRANSPARENCY_LEGEND } from "./iva";

/**
 * Ticket de contingencia offline (Track Impresión F1).
 *
 * Builder ESC/POS en JS puro, cero dependencias, para imprimir sin servidor
 * (vía listener local en agente PC / app Android). Layout SOLO-TEXTO:
 * - Sin logo (el raster necesita sharp, solo disponible en el servidor).
 * - Sin QR fiscal (ARCA exige internet).
 * - Encabezado PROVISORIO + número provisorio P-N (nunca definitivo).
 *
 * Cuando vuelve la conexión, el documento real (con Nro. definitivo) sale
 * por el camino servidor normal; lo impreso offline NO se reimprime.
 */

export type ContingencyKind = "COMANDA" | "TICKET" | "RETIRO" | "PRECUENTA" | "DESPACHO";

export type ContingencyItem = {
  qty: number;
  name: string;
  /** Precio unitario (para imprimir el subtotal por item). */
  price?: number | null;
  /** Modificadores ya como labels (ej. ["sin cebolla"]) o string unido. */
  modifiers?: string[] | string | null;
  /** Componentes del combo ya como "1× Remera Lisa (Blanca · M)". */
  combo_members?: string[] | null;
  /** Snapshot de la alícuota de IVA (discrimina en el TICKET offline). */
  iva_rate?: number | null;
};

export type ContingencyDoc = {
  storeName: string;
  kind: ContingencyKind;
  /** Número provisorio del día (P-N). Null = sin número. */
  provisional?: number | null;
  tableName?: string | null;
  customerName?: string | null;
  items: ContingencyItem[];
  total: number;
  paymentLabel?: string | null;
  /** Info de efectivo para precuenta/ticket: % y total a abonar. */
  cashPct?: number | null;
  cashTotal?: number | null;
  /** "¿Con cuánto abonás?" (efectivo + delivery): monto y vuelto estimado. */
  cashAmount?: number | null;
  /** Pago combinado (split): una línea por medio con su monto. */
  payments?: { method: string; amount: number; tendered?: number | null }[];
  /** Descuento por pack aplicado (precuenta de mesa). */
  volumeDiscount?: number | null;
  /** Descuento manual aplicado (precuenta de mesa / ticket de mostrador). */
  manualDiscount?: number | null;
  /** Productos excluidos de la base del descuento manual (trazabilidad). */
  manualDiscountExcluded?: { productId?: string; name: string; amount?: number }[] | null;
  createdAt?: number;
  /** 48 = 80mm, 32 = 58mm. */
  width?: 48 | 32;
};

const ESC = 0x1b;
const GS = 0x1d;

/** latin1: ñ/tildes van directo (códigos < 256); lo demás se degrada. */
const REPLACEMENTS: Record<string, string> = {
  "—": "-", "–": "-", "“": '"', "”": '"', "‘": "'", "’": "'",
  "…": "...", "•": "-", "°": "o", "·": "-", "✓": "v", "⚠": "!",
  "📡": "", "🖨": "", "🧾": "", "💵": "", "🏦": "", "💳": "",
};

function sanitizeLine(s: string): string {
  let out = "";
  for (const ch of String(s ?? "")) {
    if (ch === "\n" || ch === "\r" || ch === "\t") {
      out += " ";
      continue;
    }
    const code = ch.codePointAt(0) ?? 63;
    if (code < 32) continue;
    if (code < 256) {
      out += ch;
      continue;
    }
    out += REPLACEMENTS[ch] ?? "?";
  }
  return out;
}

function padRight(str: string, len: number): string {
  if (str.length >= len) return str.slice(0, len);
  return str + " ".repeat(len - str.length);
}
function padLeft(str: string, len: number): string {
  if (str.length >= len) return str.slice(0, len);
  return " ".repeat(len - str.length) + str;
}
function money(n: number): string {
  const v = Number(n) || 0;
  return `$${v.toLocaleString("es-AR", { maximumFractionDigits: 2 })}`;
}

function wrap(text: string, width: number): string[] {
  const words = sanitizeLine(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > width) {
      if (cur) lines.push(cur);
      cur = w.length > width ? w.slice(0, width) : w;
    } else {
      cur = (cur + " " + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : [""];
}

class EscPos {
  private bytes: number[] = [];

  raw(...b: number[]): this {
    this.bytes.push(...b);
    return this;
  }
  init(): this {
    return this.raw(ESC, 0x40);
  }
  align(n: 0 | 1 | 2): this {
    return this.raw(ESC, 0x61, n);
  }
  bold(on: boolean): this {
    return this.raw(ESC, 0x45, on ? 1 : 0);
  }
  doubleSize(on: boolean): this {
    return this.raw(GS, 0x21, on ? 0x11 : 0x00);
  }
  text(s: string): this {
    const clean = sanitizeLine(s);
    for (let i = 0; i < clean.length; i++) {
      this.bytes.push(clean.charCodeAt(i) & 0xff);
    }
    return this.raw(0x0a);
  }
  rule(width: number): this {
    return this.text("-".repeat(width));
  }
  feedAndCut(): this {
    // feed 3 líneas + corte parcial (igual que el agente PC).
    return this.raw(ESC, 0x64, 0x03, GS, 0x56, 0x42, 0x00);
  }
  build(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

function fmtTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString("es-AR", {
      timeZone: "America/Argentina/Buenos_Aires",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return new Date(ts).toLocaleString();
  }
}

/** Renderiza el documento de contingencia a bytes ESC/POS listos para TCP. */
export function buildContingencyBytes(doc: ContingencyDoc): Uint8Array {
  const width = doc.width === 32 ? 32 : 48;
  const p = new EscPos().init();

  p.align(1).bold(true);
  for (const line of wrap(doc.storeName || "Mi comercio", width)) p.text(line);
  p.text(doc.kind);
  p.bold(false);
  p.text("PROVISORIO - SIN VALIDEZ FISCAL");
  p.align(0).rule(width);

  const meta: string[] = [];
  if (doc.provisional != null) meta.push(`P-${doc.provisional}`);
  meta.push(fmtTime(doc.createdAt ?? Date.now()));
  p.text(meta.join(" - "));
  if (doc.tableName) p.text(`Mesa: ${doc.tableName}`);
  if (doc.customerName) p.text(`Cliente: ${doc.customerName}`);
  p.rule(width);

  for (const item of doc.items || []) {
    const qty = Number(item.qty) || 1;
    const qtyLabel = (item as any).unit === "kg"
      ? `${qty.toLocaleString("es-AR", { maximumFractionDigits: 3 })}kg`
      : `${qty}x`;
    const priceStr = money(Number((item as any).price ?? 0) * qty);
    const firstCap = width - qtyLabel.length - 1;
    const name = String(item.name ?? "");
    if (name.length + qtyLabel.length + 1 + priceStr.length + 1 <= width) {
      const avail = width - qtyLabel.length - 1 - priceStr.length;
      for (const line of wrap(`${qtyLabel} ${padRight(name, avail)}${priceStr}`, width)) p.text(line);
    } else if (name.length <= firstCap) {
      for (const line of wrap(`${qtyLabel} ${name}`, width)) p.text(line);
      p.text(padLeft(priceStr, width));
    } else {
      for (const line of wrap(`${qtyLabel} ${name.slice(0, firstCap)}`, width)) p.text(line);
      let rem = name.slice(firstCap);
      const contCap = width - 2;
      const chunks: string[] = [];
      while (rem.length > 0) { chunks.push(rem.slice(0, contCap)); rem = rem.slice(contCap); }
      const last = chunks.pop() ?? "";
      if (last.length + 1 + priceStr.length <= contCap) {
        const base = padRight(last, contCap - priceStr.length);
        for (const c of chunks) p.text(`  ${c}`);
        p.text(`  ${base}${priceStr}`);
      } else {
        for (const c of chunks) p.text(`  ${c}`);
        if (last) p.text(`  ${last}`);
        p.text(padLeft(priceStr, width));
      }
    }
    const mods = Array.isArray(item.modifiers)
      ? item.modifiers.filter(Boolean).join(", ")
      : item.modifiers || "";
    if (mods) {
      for (const line of wrap(`(${mods})`, width - 3)) p.text(`   ${line}`);
    }
    if (Array.isArray((item as any).combo_members) && (item as any).combo_members.length > 0) {
      const list = ((item as any).combo_members as string[]).filter(Boolean).join(", ");
      if (list) {
        for (const line of wrap(`[${list}]`, width - 3)) p.text(`   ${line}`);
      }
    }
  }
  p.rule(width);

  p.bold(true).doubleSize(width > 32);
  if ((doc.volumeDiscount ?? 0) > 0) {
    p.text(`Desc. volumen: -${money(doc.volumeDiscount as number)}`);
  }
  if ((doc.manualDiscount ?? 0) > 0) {
    p.text(`Descuento: -${money(doc.manualDiscount as number)}`);
    const exclNames = (doc.manualDiscountExcluded || [])
      .map((x) => String(x?.name || "").trim())
      .filter(Boolean);
    if (exclNames.length > 0) {
      for (const line of wrap(`Sin descuento: ${exclNames.join(", ")}`, width)) p.text(line);
    }
  }
  p.text(`TOTAL: ${money(doc.total)}`);
  p.doubleSize(false).bold(false);
  // IVA incluido discriminado: solo en el TICKET (la comanda/precuenta no
  // es venta). Mismo criterio que el ticket del servidor: sin snapshot de
  // alícuota en las líneas no se imprime nada. Los descuentos ya vienen
  // netos en doc.total y el resumen los distribuye proporcionalmente.
  if (doc.kind === "TICKET") {
    const ivaSummary = summarizeOrderIva(doc.items as any[], {
      total: doc.total,
      lineGrossOf: (i) => (Number((i as any).price) || 0) * (Number((i as any).qty) || 0),
    });
    if (ivaSummary) {
      p.text("");
      p.bold(true).text("IVA incluido en el total:").bold(false);
      for (const row of ivaBreakdownRows(ivaSummary)) {
        const amt = money(row.amount);
        const line = `${row.label} ${amt}`;
        if (row.bold) p.bold(true);
        p.text(line.length <= width ? padRight(row.label, width - amt.length) + amt : line);
        if (row.bold) p.bold(false);
      }
      p.align(1);
      for (const line of wrap(IVA_TRANSPARENCY_LEGEND, width)) p.text(line);
      p.align(0);
    }
  }
  if (doc.paymentLabel) p.text(`Pago: ${doc.paymentLabel}`);
  if ((doc.cashPct ?? 0) > 0 && (doc.cashTotal ?? 0) > 0) {
    p.text(`Efectivo (-${doc.cashPct}%): ${money(doc.cashTotal as number)}`);
  }
  if (Number(doc.cashAmount) > 0) {
    p.text(`Abona con: ${money(Number(doc.cashAmount))}`);
    p.text(`Vuelto: ${money(Math.max(0, Number(doc.cashAmount) - doc.total))}`);
  }
  const splitRows = Array.isArray(doc.payments)
    ? doc.payments.filter((x) => Number(x?.amount) > 0)
    : null;
  if (splitRows && splitRows.length > 0) {
    const splitPaid = splitRows.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const splitCash = splitRows.find((x) => x.method === "efectivo");
    for (const x of splitRows) p.text(`${x.method}: ${money(Number(x.amount))}`);
    p.bold(true).text(`TOTAL PAGADO: ${money(splitPaid)}`).bold(false);
    if (splitCash && Number(splitCash.tendered) > 0) {
      p.text(`Abona con: ${money(Number(splitCash.tendered))}`);
      p.text(`Vuelto: ${money(Math.max(0, Number(splitCash.tendered) - Number(splitCash.amount)))}`);
    }
  }
  p.rule(width);
  p.align(1).text("Portal 659 - ticket offline");
  p.align(0).feedAndCut();

  return p.build();
}

/** Uint8Array → base64 (para el contrato /local-print). */
export function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  try {
    return btoa(s);
  } catch {
    return "";
  }
}
