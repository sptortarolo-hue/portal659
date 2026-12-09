import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryMany } from "@/lib/db";
import {
  applyClosingAdjustments,
  listClosingAdjustments,
  type CashAdjustment,
  type CashAdjustmentKind,
} from "@/lib/cash-closing";
import { CASH_METHOD_LABELS } from "@/lib/cash-methods";
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";

const MAX_RANGE_DAYS = 366;

const ADJUSTMENT_KIND_LABELS: Record<CashAdjustmentKind, string> = {
  venta_faltante: "Venta sin registrar",
  venta_duplicada: "Venta duplicada",
  otro: "Otro",
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseDate(v: string | null, fallback: Date): Date {
  if (!v) return fallback;
  const d = new Date(v.length <= 10 ? `${v}T00:00:00-03:00` : v);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

/**
 * Consolidado de cierres (estilo ZZ): agrega los Z del rango.
 * GET /api/vendor/cash-closing/report?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Sin params: últimos 30 días. Rango máximo: 366 días.
 */
export async function GET(request: Request) {
  const gate = await gateRequest(request, { allowStaff: true });
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json(
      { error: "Los reportes de caja forman parte del plan Gestión integral", code: "plan_limit" },
      { status: 403 }
    );
  }

  const url = new URL(request.url);
  const now = new Date();
  const defFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  let from = parseDate(url.searchParams.get("from"), defFrom);
  let to = parseDate(url.searchParams.get("to"), now);
  if (from > to) [from, to] = [to, from];
  if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
    from = new Date(to.getTime() - MAX_RANGE_DAYS * 24 * 60 * 60 * 1000);
  }

  let rows: Record<string, any>[];
  try {
    rows = await queryMany<Record<string, any>>(
      `SELECT c.id, c.closed_at, c.since, c.orders_count, c.gross_total,
              c.discounts_total, c.net_total, c.by_method, c.cash_declared,
              c.cash_difference, c.notes, c.opening_amount, c.movements,
              c.expected_cash, c.shift_id, s.opened_at, p.full_name AS opened_by_name,
              CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'cash_closings' AND column_name = 'cash_box_id') THEN c.cash_box_id ELSE NULL END AS cash_box_id,
              CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'cash_closings' AND column_name = 'cash_box_name') THEN c.cash_box_name ELSE NULL END AS cash_box_name,
              CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'cash_closings' AND column_name = 'declared_by_method') THEN c.declared_by_method ELSE NULL END AS declared_by_method,
              cb.full_name AS closed_by_name,
              COALESCE(hp.full_name, s.handed_to_name) AS handed_to
       FROM cash_closings c
       LEFT JOIN cash_shifts s ON s.id = c.shift_id
       LEFT JOIN profiles p ON p.id = s.opened_by
       LEFT JOIN profiles cb ON cb.id = c.created_by
       LEFT JOIN profiles hp ON hp.id = s.handed_to_profile
       WHERE c.vendor_id = $1 AND c.closed_at >= $2 AND c.closed_at <= $3
       ORDER BY c.closed_at ASC`,
      [gate.vendor.id, from.toISOString(), to.toISOString()]
    );
  } catch {
    // Migración de turnos sin aplicar: consolidado legacy sin esos datos.
    rows = await queryMany<Record<string, any>>(
      `SELECT id, closed_at, since, orders_count, gross_total,
              discounts_total, net_total, by_method, cash_declared,
              cash_difference, notes
       FROM cash_closings
       WHERE vendor_id = $1 AND closed_at >= $2 AND closed_at <= $3
       ORDER BY closed_at ASC`,
      [gate.vendor.id, from.toISOString(), to.toISOString()]
    );
  }
  rows = rows || [];

  // Ajustes post-cierre: correcciones cargadas después de cerrar (venta sin
  // registrar, venta duplicada o medio de pago equivocado). Se suman al neto
  // y al medio corregido, y la diferencia del arqueo se muestra "con ajustes".
  // Tolerante a migración sin aplicar (sin tabla devuelve []).
  let adjustments: CashAdjustment[] = [];
  try {
    adjustments = await listClosingAdjustments(
      gate.vendor.id,
      rows.map((r) => String(r.id))
    );
  } catch {
    adjustments = [];
  }
  const adjByClosing = new Map<string, CashAdjustment[]>();
  for (const a of adjustments) {
    const list = adjByClosing.get(a.closing_id) || [];
    list.push(a);
    adjByClosing.set(a.closing_id, list);
  }
  for (const r of rows) {
    Object.assign(r, applyClosingAdjustments(r, adjByClosing.get(String(r.id)) || []));
  }

  // Detalle de movimientos manuales por cierre (tolerante a migración sin
  // aplicar o cierres legacy sin turno: quedan con lista vacía).
  try {
    const shiftIds = [...new Set(rows.map((r) => r.shift_id).filter(Boolean))];
    if (shiftIds.length > 0) {
      const mrows = await queryMany<Record<string, any>>(
        `SELECT m.shift_id, m.kind, m.amount, m.reason, m.created_at,
                p.full_name AS by_name
         FROM cash_movements m
         LEFT JOIN profiles p ON p.id = m.created_by
         WHERE m.vendor_id = $1 AND m.shift_id = ANY($2)
         ORDER BY m.created_at ASC`,
        [gate.vendor.id, shiftIds]
      );
      const byShift = new Map<string, Record<string, any>[]>();
      for (const m of mrows || []) {
        const list = byShift.get(m.shift_id) || [];
        list.push({
          kind: m.kind,
          amount: Number(m.amount) || 0,
          reason: m.reason || "",
          created_at: m.created_at,
          by_name: m.by_name || null,
        });
        byShift.set(m.shift_id, list);
      }
      for (const r of rows) r.movement_list = byShift.get(r.shift_id) || [];
    } else {
      for (const r of rows) r.movement_list = [];
    }
  } catch {
    for (const r of rows) r.movement_list = [];
  }

  const byMethod: Record<string, { count: number; total: number }> = {};
  let gross = 0;
  let discounts = 0;
  let net = 0;
  let orders = 0;
  let expected = 0;
  let declared = 0;
  let sobra = 0;
  let falta = 0;
  let opening = 0;
  let ingresos = 0;
  let retiros = 0;
  let adjustmentsTotal = 0;
  const byAccount: Record<string, { label: string; count: number; total: number }> = {};
  const byCashBox: Record<string, { label: string; count: number; orders: number; net: number; gross: number; discounts: number }> = {};
  for (const r of rows) {
    const adjustmentTotal = Number(r.adjustment_total) || 0;
    adjustmentsTotal += adjustmentTotal;
    for (const [m, d] of Object.entries((r.by_method || {}) as Record<string, any>)) {
      if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
      byMethod[m].count += Number(d?.count) || 0;
      byMethod[m].total += Number(d?.total) || 0;
    }
    // Los ajustes corrigen el bucket del medio que se cargó en el ajuste.
    for (const a of (r.adjustments || []) as CashAdjustment[]) {
      const m = a.method || "efectivo";
      if (!byMethod[m]) byMethod[m] = { count: 0, total: 0 };
      byMethod[m].total += Number(a.amount) || 0;
    }
    // Desglose por cuenta (multi-cuenta): viene en by_account (jsonb).
    let rawAcct: unknown = r.by_account;
    if (typeof rawAcct === "string") {
      try { rawAcct = JSON.parse(rawAcct); } catch { rawAcct = null; }
    }
    if (Array.isArray(rawAcct)) {
      for (const a of rawAcct as Record<string, any>[]) {
        const id = String(a?.accountId ?? a?.account_id ?? "");
        if (!id) continue;
        const label = String(a?.label || "Cuenta");
        if (!byAccount[id]) byAccount[id] = { label, count: 0, total: 0 };
        byAccount[id].count += Number(a?.count) || 0;
        byAccount[id].total += Number(a?.total) || 0;
        if (a?.label) byAccount[id].label = String(a.label);
      }
    }
    gross += (Number(r.gross_total) || 0) + adjustmentTotal;
    discounts += Number(r.discounts_total) || 0;
    net += (Number(r.net_total) || 0) + adjustmentTotal;
    orders += Number(r.orders_count) || 0;
    if (r.expected_cash != null) expected += (Number(r.expected_cash) || 0) + Number(r.adjustment_cash || 0);
    if (r.cash_declared != null) declared += Number(r.cash_declared) || 0;
    // Diferencia "con ajustes": si hay ajustes en efectivo, el esperado (y la
    // diferencia) cambian; el Z original queda igual en el detalle.
    const diff =
      r.adjusted_cash_difference != null
        ? Number(r.adjusted_cash_difference)
        : r.cash_difference != null
          ? Number(r.cash_difference)
          : null;
    if (diff != null) {
      if (diff > 0) sobra += diff;
      else falta += Math.abs(diff);
    }
    if (r.opening_amount != null) opening += Number(r.opening_amount) || 0;
    ingresos += Number(r.movements?.ingresos) || 0;
    retiros += Number(r.movements?.retiros) || 0;
    const boxKey = String(r.cash_box_id || r.cash_box_name || "Principal");
    if (!byCashBox[boxKey]) {
      byCashBox[boxKey] = { label: String(r.cash_box_name || "Principal"), count: 0, orders: 0, net: 0, gross: 0, discounts: 0 };
    }
    byCashBox[boxKey].count++;
    byCashBox[boxKey].orders += Number(r.orders_count) || 0;
    byCashBox[boxKey].net += (Number(r.net_total) || 0) + adjustmentTotal;
    byCashBox[boxKey].gross += (Number(r.gross_total) || 0) + adjustmentTotal;
    byCashBox[boxKey].discounts += Number(r.discounts_total) || 0;
  }
  for (const d of Object.values(byCashBox)) {
    d.net = round2(d.net);
    d.gross = round2(d.gross);
    d.discounts = round2(d.discounts);
  }
  for (const d of Object.values(byMethod)) d.total = round2(d.total);
  for (const d of Object.values(byAccount)) d.total = round2(d.total);

  const payload = {
    from: from.toISOString(),
    to: to.toISOString(),
    count: rows.length,
    orders,
    byMethod,
    byAccount,
    byCashBox,
    gross: round2(gross),
    discounts: round2(discounts),
    net: round2(net),
    expected: round2(expected),
    declared: round2(declared),
    sobra: round2(sobra),
    falta: round2(falta),
    opening: round2(opening),
    ingresos: round2(ingresos),
    retiros: round2(retiros),
    /** Ajustes post-cierre del rango (ya están sumados en net/gross/byMethod). */
    adjustmentsCount: adjustments.length,
    adjustmentsTotal: round2(adjustmentsTotal),
    closings: rows,
  };

  const format = url.searchParams.get("format") || "json";
  if (format !== "xlsx" && format !== "csv") return NextResponse.json(payload);

  const vendor = gate.vendor as Record<string, unknown>;
  const storeName = String(vendor?.store_name || "Comercio");
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `portal659-caja-${stamp}`;
  const fmtDT = (v: string) =>
    new Date(v).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const methodRows = Object.entries(byMethod).map(([m, d]) => ({
    medio: CASH_METHOD_LABELS[m] || m,
    count: d.count,
    total: d.total,
  }));
  const accountRows = Object.entries(byAccount).map(([id, d]) => ({
    cuenta: d.label,
    pedidos: d.count,
    total: d.total,
  }));
  const detailRows = rows.map((r) => {
    const diff = r.cash_difference != null ? Number(r.cash_difference) : null;
    const diffAdj = r.adjusted_cash_difference != null ? Number(r.adjusted_cash_difference) : diff;
    return {
      cierre: fmtDT(r.closed_at),
      caja: r.cash_box_name || "Principal",
      abiertaPor: r.opened_by_name || "—",
      entregadaA: r.handed_to || "—",
      pedidos: Number(r.orders_count) || 0,
      neto: Number(r.adjusted_net_total ?? r.net_total) || 0,
      ajustes: Number(r.adjustment_total) || 0,
      esperado: r.adjusted_expected_cash != null ? Number(r.adjusted_expected_cash) : "",
      contado: r.cash_declared != null ? Number(r.cash_declared) : "",
      dif: diff == null ? "" : diff === 0 ? "Cuadra" : `${diff > 0 ? "Sobra " : "Falta "}${Math.abs(diff)}`,
      difAjustada:
        diffAdj == null ? "" : diffAdj === 0 ? "Cuadra" : `${diffAdj > 0 ? "Sobra " : "Falta "}${Math.abs(diffAdj)}`,
    };
  });
  const adjustmentRows = adjustments.map((a) => ({
    cierre: fmtDT(
      rows.find((r) => String(r.id) === a.closing_id)?.closed_at || a.created_at
    ),
    fecha: fmtDT(a.created_at),
    tipo: ADJUSTMENT_KIND_LABELS[a.kind] || a.kind,
    medio: CASH_METHOD_LABELS[a.method] || a.method,
    monto: a.amount,
    motivo: a.reason || "",
    venta: a.order_number
      ? `${a.kind === "venta_duplicada" ? "Anuló" : "Cargó"} N°${a.order_number}`
      : a.order_id
      ? "Vinculada"
      : "",
    por: a.created_by_name || "—",
  }));
  const movementRows: Record<string, any>[] = [];
  for (const r of rows) {
    for (const m of (r.movement_list || []) as Record<string, any>[]) {
      movementRows.push({
        cierre: fmtDT(r.closed_at),
        fecha: fmtDT(m.created_at),
        tipo: m.kind === "retiro" ? "Retiro" : "Ingreso",
        monto: Number(m.amount) || 0,
        motivo: m.reason || "",
        por: m.by_name || "—",
      });
    }
  }

  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    wb.creator = "Portal 659";
    const moneyFmt = '"$"#,##0.00';
    const table = (
      name: string,
      cols: { header: string; key: string; width?: number; numFmt?: string }[],
      recs: Record<string, any>[]
    ) => {
      const ws = wb.addWorksheet(name);
      ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width || 20 }));
      ws.getRow(1).font = { bold: true };
      for (const r of recs) ws.addRow(r);
      cols.forEach((c, i) => {
        if (c.numFmt) ws.getColumn(i + 1).numFmt = c.numFmt;
      });
      return ws;
    };
    const meta = wb.addWorksheet("Resumen");
    meta.columns = [
      { header: "Campo", key: "k", width: 22 },
      { header: "Valor", key: "v", width: 42 },
    ];
    meta.addRow({ k: "Comercio", v: storeName });
    meta.addRow({ k: "Reporte", v: "Cierres de caja consolidados" });
    meta.addRow({ k: "Período", v: `${from.toISOString().slice(0, 10)} al ${to.toISOString().slice(0, 10)}` });
    meta.addRow({ k: "Emitido", v: new Date().toLocaleString("es-AR") });
    const sumRows = [
      { k: "Cierres", v: payload.count },
      { k: "Pedidos", v: payload.orders },
      { k: "Neto", v: payload.net },
      { k: "Bruto", v: payload.gross },
      { k: "Desc. efectivo", v: payload.discounts },
      { k: "Fondo inicial", v: payload.opening },
      { k: "Esperado", v: payload.expected },
      { k: "Contado", v: payload.declared },
      { k: "Sobra", v: payload.sobra },
      { k: "Falta", v: payload.falta },
      { k: "Ingresos manuales", v: payload.ingresos },
      { k: "Retiros manuales", v: payload.retiros },
      { k: "Ajustes post-cierre", v: payload.adjustmentsTotal },
    ];
    table("Resumen números", [{ header: "Concepto", key: "k" }, { header: "Valor", key: "v", numFmt: moneyFmt }], sumRows);
    table("Por método", [
      { header: "Medio", key: "medio", width: 24 },
      { header: "Pedidos", key: "count", width: 12 },
      { header: "Total", key: "total", numFmt: moneyFmt },
    ], methodRows);
    if (accountRows.length > 0) {
      table("Por cuenta", [
        { header: "Cuenta", key: "cuenta", width: 24 },
        { header: "Pedidos", key: "pedidos", width: 12 },
        { header: "Total", key: "total", numFmt: moneyFmt },
      ], accountRows);
    }
    const cashBoxRows = Object.values(byCashBox).map((d) => ({
      caja: d.label,
      cierres: d.count,
      pedidos: d.orders,
      neto: d.net,
      bruto: d.gross,
      descuentos: d.discounts,
    }));
    if (cashBoxRows.length > 0) {
      table("Por caja", [
        { header: "Caja", key: "caja", width: 24 },
        { header: "Cierres", key: "cierres", width: 12 },
        { header: "Pedidos", key: "pedidos", width: 12 },
        { header: "Neto", key: "neto", numFmt: moneyFmt },
        { header: "Bruto", key: "bruto", numFmt: moneyFmt },
        { header: "Desc. efectivo", key: "descuentos", numFmt: moneyFmt },
      ], cashBoxRows);
    }
    table("Detalle", [
      { header: "Cierre", key: "cierre", width: 18 },
      { header: "Caja", key: "caja", width: 18 },
      { header: "Abierta por", key: "abiertaPor", width: 22 },
      { header: "Entregada a", key: "entregadaA", width: 22 },
      { header: "Pedidos", key: "pedidos", width: 12 },
      { header: "Neto", key: "neto", numFmt: moneyFmt },
      { header: "Ajustes", key: "ajustes", numFmt: moneyFmt },
      { header: "Esperado", key: "esperado", numFmt: moneyFmt },
      { header: "Contado", key: "contado", numFmt: moneyFmt },
      { header: "Dif.", key: "dif", width: 16 },
      { header: "Dif. con ajustes", key: "difAjustada", width: 18 },
    ], detailRows);
    if (adjustmentRows.length > 0) {
      table("Ajustes post-cierre", [
        { header: "Cierre", key: "cierre", width: 18 },
        { header: "Fecha", key: "fecha", width: 18 },
        { header: "Tipo", key: "tipo", width: 22 },
        { header: "Medio", key: "medio", width: 18 },
        { header: "Monto", key: "monto", numFmt: moneyFmt },
        { header: "Motivo", key: "motivo", width: 34 },
        { header: "Venta", key: "venta", width: 20 },
        { header: "Por", key: "por", width: 22 },
      ], adjustmentRows);
    }
    if (movementRows.length > 0) {
      table("Movimientos", [
        { header: "Cierre", key: "cierre", width: 18 },
        { header: "Fecha", key: "fecha", width: 18 },
        { header: "Tipo", key: "tipo", width: 12 },
        { header: "Monto", key: "monto", numFmt: moneyFmt },
        { header: "Motivo", key: "motivo", width: 34 },
        { header: "Por", key: "por", width: 22 },
      ], movementRows);
    }
    const buf = await wb.xlsx.writeBuffer();
    return new NextResponse(buf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
      },
    });
  }

  // CSV (separador ; + BOM para Excel en español).
  const cell = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines: string[] = [
    ["Comercio", storeName].map(cell).join(";"),
    ["Reporte", "Cierres de caja consolidados"].map(cell).join(";"),
    [`Período`, `${from.toISOString().slice(0, 10)} al ${to.toISOString().slice(0, 10)}`].map(cell).join(";"),
    ["Emitido", new Date().toLocaleString("es-AR")].map(cell).join(";"),
    "",
    ["Concepto", "Valor"].map(cell).join(";"),
    ...[
      ["Cierres", payload.count],
      ["Pedidos", payload.orders],
      ["Neto", payload.net],
      ["Bruto", payload.gross],
      ["Desc. efectivo", payload.discounts],
      ["Fondo inicial", payload.opening],
      ["Esperado", payload.expected],
      ["Contado", payload.declared],
      ["Sobra", payload.sobra],
      ["Falta", payload.falta],
      ["Ingresos manuales", payload.ingresos],
      ["Retiros manuales", payload.retiros],
      ["Ajustes post-cierre", payload.adjustmentsTotal],
    ].map((r) => r.map(cell).join(";")),
    "",
    ["Medio", "Pedidos", "Total"].map(cell).join(";"),
    ...methodRows.map((r) => [r.medio, r.count, r.total].map(cell).join(";")),
    "",
    ...(accountRows.length > 0
      ? [
          ["Cuenta", "Pedidos", "Total"].map(cell).join(";"),
          ...accountRows.map((r) => [r.cuenta, r.pedidos, r.total].map(cell).join(";")),
          "",
        ]
      : []),
    ["Cierre", "Abierta por", "Entregada a", "Pedidos", "Neto", "Ajustes", "Esperado", "Contado", "Dif.", "Dif. con ajustes"].map(cell).join(";"),
    ...detailRows.map((r) => [r.cierre, r.abiertaPor, r.entregadaA, r.pedidos, r.neto, r.ajustes, r.esperado, r.contado, r.dif, r.difAjustada].map(cell).join(";")),
    ...(adjustmentRows.length > 0
      ? [
          "",
          ["Cierre", "Fecha", "Tipo", "Medio", "Monto", "Motivo", "Venta", "Por"].map(cell).join(";"),
          ...adjustmentRows.map((r) => [r.cierre, r.fecha, r.tipo, r.medio, r.monto, r.motivo, r.venta, r.por].map(cell).join(";")),
        ]
      : []),
    ...(movementRows.length > 0
      ? [
          "",
          ["Cierre", "Fecha", "Tipo", "Monto", "Motivo", "Por"].map(cell).join(";"),
          ...movementRows.map((r) => [r.cierre, r.fecha, r.tipo, r.monto, r.motivo, r.por].map(cell).join(";")),
        ]
      : []),
  ];
  return new NextResponse(String.fromCharCode(0xFEFF) + lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.csv"`,
    },
  });
}
