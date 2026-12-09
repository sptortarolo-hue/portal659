/**
 * IVA discriminado sobre el precio de venta (incluido), por producto.
 *
 * Modelo de las apps grandes (Square/Toast "tax inclusive", Fudo, Tiendanube,
 * Pedisy): el precio que ve y paga el cliente YA trae el IVA adentro — la
 * alícuota del producto solo sirve para EXTRACCION informativa en el ticket
 * (y, el día que exista Factura A/B de Responsable Inscripto, para el
 * desglose fiscal por alícuota). Nunca cambia el total que paga el cliente
 * ni se suma "IVA aparte" al precio.
 *
 *   neto = bruto / (1 + alícuota/100) · IVA incluido = bruto − neto
 *
 * (21% sobre $12.100 → neto $10.000 + IVA $2.100. Restar el 21% del bruto
 * sería el error clásico: 12.100 × 0,79 = $9.559.)
 *
 * Acá vive SOLO la matemática pura (client-safe, sin imports server):
 *   - `iva_rate` por producto: 21 (general), 10,5 (reducida) o 0 (exento).
 *   - Snapshot `iva_rate` por línea del pedido al vender (igual que `cost`
 *     en Fase D): el ticket reimpreso usa la alícuota de ESE momento.
 *   - `summarizeOrderIva`: agrupa por alícuota distribuyendo los descuentos
 *     de la venta (efectivo/volumen/manual/giftcard) proporcionalmente, para
 *     que Σ neto + Σ IVA cierre EXACTO con el total impreso. El envío entra
 *     en la cubeta del 21% (servicio general).
 *   - Sin snapshot en ningún ítem (pedidos anteriores a esta función, o DB
 *     sin `migrate-product-iva.sql`) el resumen es `null` y el ticket sale
 *     como siempre: cero cambio retroactivo.
 */
import { orderLineTotal } from "./order-line.ts";

/** Alícuotas ofrecidas en el editor de producto (%). 0 = exento/sin IVA. */
export const IVA_RATES = [21, 10.5, 0] as const;
export type IvaRate = (typeof IVA_RATES)[number];
/** Alícuota general: default de productos nuevos y de líneas sin clasificar. */
export const DEFAULT_IVA_RATE: IvaRate = 21;
/** El envío se discrimina a la alícuota general (servicio gravado). */
export const DELIVERY_IVA_RATE: IvaRate = 21;
/** Leyenda del Régimen de Transparencia Fiscal (Ley 27.743 / RG 5614). */
export const IVA_TRANSPARENCY_LEGEND =
  "Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)";

const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * Parsea una alícuota cruda (número DB, string "10.50"/"10,5"/"21%") a una
 * de las permitidas. `null` si no matchea ninguna.
 */
export function parseIvaRate(v: unknown): IvaRate | null {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace("%", "").replace(",", "."));
  if (!Number.isFinite(n)) return null;
  for (const r of IVA_RATES) if (Math.abs(n - r) < 0.005) return r;
  return null;
}

/** Alícuota saneada: lo que haya, o el fallback (21% por defecto). */
export function normalizeIvaRate(v: unknown, fallback: IvaRate = DEFAULT_IVA_RATE): IvaRate {
  return parseIvaRate(v) ?? parseIvaRate(fallback) ?? DEFAULT_IVA_RATE;
}

/** Etiqueta corta: "21%", "10,5%", "0% (exento)". */
export function ivaRateLabel(rate: unknown): string {
  const r = normalizeIvaRate(rate);
  if (r === 0) return "0% (exento)";
  return `${String(r).replace(".", ",")}%`;
}

/**
 * Código de alícuota ARCA (tabla FEParamGetTiposIva) para una futura
 * Factura A/B: 0%→3, 10,5%→4, 21%→5. La Factura C que hoy emite el portal
 * NO lleva IVA discriminado en el WSFE (ImpIVA=0 obligatorio), así que esto
 * hoy solo documenta el mapeo; el desglose del ticket es informativo.
 */
export function arcaAlicuotaId(rate: unknown): number {
  const r = normalizeIvaRate(rate);
  if (r === 0) return 3;
  if (r === 10.5) return 4;
  return 5;
}

/** Parte un bruto CON IVA en neto + IVA incluido (Σ siempre = bruto). */
export function splitIvaGross(gross: number, rate: unknown): { net: number; iva: number } {
  const g = round2(Math.max(0, Number(gross) || 0));
  const r = normalizeIvaRate(rate);
  if (r === 0) return { net: g, iva: 0 };
  const net = round2(g / (1 + r / 100));
  return { net, iva: round2(g - net) };
}

export type IvaLineInput = {
  price: number;
  qty: number;
  pack_size?: number | null;
  /** Snapshot al vender (products.iva_rate). Ausente = línea sin clasificar. */
  iva_rate?: number | string | null;
  [key: string]: unknown;
};

export type IvaBucket = {
  rate: IvaRate;
  /** Bruto (con IVA) de la venta en esta alícuota, tras descuentos. */
  gross: number;
  net: number;
  iva: number;
};

export type IvaSummary = {
  buckets: IvaBucket[];
  netTotal: number;
  ivaTotal: number;
  /** Total del comprobante (Σ neto + Σ IVA, exacto al centavo). */
  total: number;
};

/** ¿La línea trae snapshot de alícuota? (define si el ticket discrimina). */
export function hasIvaSnapshot(item: { iva_rate?: unknown } | null | undefined): boolean {
  return parseIvaRate(item?.iva_rate) != null;
}

/**
 * Resumen de IVA de una venta para discriminar en el ticket.
 *
 * - `null` si ningún ítem trae snapshot (pedidos viejos / sin migración):
 *   el ticket queda como antes, sin bloque de IVA.
 * - En ventas nuevas, las líneas sin snapshot (manuales de mostrador)
 *   caen a la alícuota general 21%.
 * - Los descuentos se distribuyen proporcional al bruto de cada línea
 *   (el total impreso ya es neto de descuentos: efectivo, volumen, manual
 *   y giftcard), así el bloque cierra con el TOTAL del ticket.
 * - `lineGrossOf` permite reutilizarlo en el ticket offline, donde la
 *   línea lleva precio por unidad × cantidad (sin la semántica de pack).
 */
export function summarizeOrderIva(
  items: IvaLineInput[] | null | undefined,
  opts: {
    total: number;
    deliveryFee?: number | null;
    lineGrossOf?: (item: IvaLineInput) => number;
  }
): IvaSummary | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  if (!items.some((i) => hasIvaSnapshot(i))) return null;

  const total = round2(Math.max(0, Number(opts.total) || 0));
  if (total <= 0) return null;
  const deliveryFee = round2(Math.max(0, Number(opts.deliveryFee) || 0));
  const grossOf =
    opts.lineGrossOf ?? ((i: IvaLineInput) => orderLineTotal(i as { price: number; qty: number; pack_size?: number | null }));

  const lineGross = items.map((i) => Math.max(0, round2(grossOf(i) || 0)));
  const grossLines = round2(lineGross.reduce((s, n) => s + n, 0));
  if (grossLines <= 0 && deliveryFee <= 0) return null;

  // Factor neto-de-descuentos sobre el bruto de mercadería (el envío no se
  // descuenta: los descuentos de la venta nunca aplican al envío).
  const factor =
    grossLines > 0 ? Math.max(0, Math.min(1.5, (total - deliveryFee) / grossLines)) : 0;

  const byRate = new Map<IvaRate, number>();
  items.forEach((i, idx) => {
    const r = normalizeIvaRate(i.iva_rate);
    byRate.set(r, (byRate.get(r) || 0) + lineGross[idx] * factor);
  });
  if (deliveryFee > 0) {
    byRate.set(
      DELIVERY_IVA_RATE,
      (byRate.get(DELIVERY_IVA_RATE) || 0) + deliveryFee
    );
  }

  const buckets: IvaBucket[] = [...byRate.entries()]
    .map(([rate, grossRaw]) => {
      const gross = round2(grossRaw);
      const { net, iva } = splitIvaGross(gross, rate);
      return { rate, gross, net, iva };
    })
    .filter((b) => b.gross > 0)
    .sort((a, b) => b.rate - a.rate);
  if (buckets.length === 0) return null;

  // Ajuste de centavos: Σ neto + Σ IVA tiene que cerrar con el total del
  // ticket. La diferencia (redondeos por cubeta) va a la cubeta más grande.
  const partsTotal = round2(buckets.reduce((s, b) => s + b.net + b.iva, 0));
  const diff = round2(total - partsTotal);
  if (diff !== 0) {
    const biggest = buckets.reduce((m, b) => (b.gross > m.gross ? b : m), buckets[0]);
    biggest.gross = round2(biggest.gross + diff);
    biggest.net = round2(biggest.net + diff);
  }

  return {
    buckets,
    netTotal: round2(buckets.reduce((s, b) => s + b.net, 0)),
    ivaTotal: round2(buckets.reduce((s, b) => s + b.iva, 0)),
    total,
  };
}

/**
 * Filas listas para imprimir (label + monto), en el orden clásico:
 * neto → IVA por alícuota → exento → total de IVA contenido.
 */
export function ivaBreakdownRows(summary: IvaSummary): { label: string; amount: number; bold?: boolean }[] {
  const rows: { label: string; amount: number; bold?: boolean }[] = [
    { label: "Neto gravado:", amount: summary.netTotal },
  ];
  for (const b of summary.buckets) {
    if (b.rate > 0) rows.push({ label: `IVA ${ivaRateLabel(b.rate)}:`, amount: b.iva });
  }
  for (const b of summary.buckets) {
    if (b.rate === 0) rows.push({ label: "Exento (sin IVA):", amount: b.gross });
  }
  rows.push({ label: "IVA contenido:", amount: summary.ivaTotal, bold: true });
  return rows;
}
