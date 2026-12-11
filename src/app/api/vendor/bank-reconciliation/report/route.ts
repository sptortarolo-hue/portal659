import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryMany, queryOne } from "@/lib/db";
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { fetchBankLedger, type BankLedgerEntry } from "@/lib/bank-ledger";
import { fetchSettlements, settlementState } from "@/lib/provider-settlements";
import { suggestMatches, type MatchableLine } from "@/lib/bank-match";
import { listVendorBankAccounts } from "@/lib/bank-accounts-server";
import { hasTable } from "@/lib/db";

export const dynamic = "force-dynamic";

const MIGRATION = "migrate-bank-reconciliation.sql";
const MAX_RANGE_DAYS = 366;
const round2 = (n: number) => Math.round(n * 100) / 100;

function dayStr(v: string | null, fallback: string): string {
  if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  if (v) {
    const d = new Date(v.length <= 10 ? `${v}T12:00:00-03:00` : v);
    if (!Number.isNaN(d.getTime())) return d.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  }
  return fallback;
}

const fmtDay = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
};

function estadoOf(e: BankLedgerEntry): string {
  const amount = e.credit > 0 ? e.credit : e.debit;
  if (e.matchedAmount >= amount - 0.01 && amount > 0) return "Conciliado";
  if (e.matchedAmount > 0) return "Parcial";
  return "Pendiente";
}

/**
 * GET /api/vendor/bank-reconciliation/report
 *   ?accountId=<id|__unassigned__>&from=YYYY-MM-DD&to=YYYY-MM-DD
 *   &openingBalance=&statementId=&format=json|xlsx|csv
 *
 * Libro de una cuenta bancaria con saldo corrido + resumen de la
 * conciliación si se eligió un extracto importado. Es el informe
 * para conciliar a mano o contra el extracto ya importado.
 */
export async function GET(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json(
      { error: "Bancos forma parte del plan Gestión integral", code: "plan_limit" },
      { status: 403 }
    );
  }
  const vendorId = gate.vendor.id;
  const url = new URL(request.url);
  const accountParam = String(url.searchParams.get("accountId") || "");
  const unassignedMode = accountParam === "__unassigned__";

  const accounts = await listVendorBankAccounts(vendorId);
  const account = unassignedMode ? null : accounts.find((a) => a.id === accountParam) || null;
  if (!unassignedMode && !account) {
    return NextResponse.json({ error: "Elegí una cuenta bancaria del local" }, { status: 400 });
  }

  const todayAr = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const [y, m] = todayAr.split("-").map(Number);
  const monthStart = `${y}-${String(m).padStart(2, "0")}-01`;
  let fromDay = dayStr(url.searchParams.get("from"), monthStart);
  let toDay = dayStr(url.searchParams.get("to"), todayAr);
  if (fromDay > toDay) [fromDay, toDay] = [toDay, fromDay];
  const rangeDays = Math.floor((Date.parse(toDay) - Date.parse(fromDay)) / 86400000) + 1;
  if (rangeDays > MAX_RANGE_DAYS) {
    const capped = new Date(Date.parse(toDay) - (MAX_RANGE_DAYS - 1) * 86400000)
      .toISOString()
      .slice(0, 10);
    fromDay = capped;
  }
  const sinceISO = new Date(`${fromDay}T00:00:00-03:00`).toISOString();
  const nextDay = new Date(Date.parse(`${toDay}T12:00:00-03:00`) + 86400000)
    .toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const untilISO = new Date(`${nextDay}T00:00:00-03:00`).toISOString();

  const statementsReady = await hasTable({ query: <T extends Record<string, any>>(sql: string, p: unknown[] = []) => queryMany<T>(sql, p) }, "bank_statements").catch(() => false);

  // Extracto elegido (o el más reciente de la cuenta si no viene uno).
  let statement: Record<string, any> | null = null;
  let lines: MatchableLine[] = [];
  let matchesByLine = new Map<string, { sourceType: string; sourceId: string; allocated: number; confidence: string; matchId: string }[]>();
  const statementIdParam = String(url.searchParams.get("statementId") || "");
  if (statementsReady && account) {
    statement = statementIdParam
      ? ((await queryOne<Record<string, any>>(
          `SELECT * FROM bank_statements WHERE id = $1 AND vendor_id = $2 AND bank_account_id = $3`,
          [statementIdParam, vendorId, account.id]
        ).catch(() => null)) ?? null)
      : ((await queryOne<Record<string, any>>(
          `SELECT * FROM bank_statements WHERE vendor_id = $1 AND bank_account_id = $2
             AND period_to >= $3::date AND period_from <= $4::date
            ORDER BY period_from DESC LIMIT 1`,
          [vendorId, account.id, fromDay, toDay]
        ).catch(() => null)) ?? null);
  }

  const openingParam = url.searchParams.get("openingBalance");
  const openingBalance =
    statement?.opening_balance != null && statementIdParam
      ? Number(statement.opening_balance)
      : openingParam != null && openingParam !== "" && Number.isFinite(Number(openingParam))
        ? Number(openingParam)
        : null;

  const ledger = await fetchBankLedger(vendorId, {
    accountId: unassignedMode ? null : account!.id,
    since: sinceISO,
    until: untilISO,
    openingBalance,
  });

  const settlements = unassignedMode
    ? { ready: false, rows: [] as Awaited<ReturnType<typeof fetchSettlements>>["rows"], totalGross: 0, totalFees: 0, totalNet: 0, totalMatched: 0 }
    : await fetchSettlements(vendorId, fromDay, toDay);

  let statements: Record<string, any>[] = [];
  if (statementsReady && account) {
    statements = (await queryMany<Record<string, any>>(
      `SELECT id, period_from, period_to, opening_balance, closing_balance, source_name, status, created_at
         FROM bank_statements WHERE vendor_id = $1 AND bank_account_id = $2
        ORDER BY period_from DESC LIMIT 24`,
      [vendorId, account.id]
    ).catch(() => [])) || [];
  }

  if (statement) {
    const rawLines = (await queryMany<Record<string, any>>(
      `SELECT id, line_date, description, debit, credit, ignored_at FROM bank_statement_lines
        WHERE statement_id = $1 ORDER BY line_date ASC, created_at ASC`,
      [String(statement.id)]
    ).catch(() => [])) || [];
    lines = rawLines.map((l) => ({
      id: String(l.id),
      date: String(l.line_date).slice(0, 10),
      description: String(l.description || ""),
      debit: round2(Number(l.debit) || 0),
      credit: round2(Number(l.credit) || 0),
    }));
    const rawMatches = (await queryMany<Record<string, any>>(
      `SELECT m.id, m.statement_line_id, m.source_type, m.source_id, m.allocated_amount, m.confidence
         FROM bank_matches m JOIN bank_statement_lines l ON l.id = m.statement_line_id
        WHERE l.statement_id = $1`,
      [String(statement.id)]
    ).catch(() => [])) || [];
    matchesByLine = new Map();
    for (const mm of rawMatches) {
      const key = String(mm.statement_line_id);
      const arr = matchesByLine.get(key) || [];
      arr.push({
        matchId: String(mm.id),
        sourceType: String(mm.source_type),
        sourceId: String(mm.source_id),
        allocated: round2(Number(mm.allocated_amount) || 0),
        confidence: String(mm.confidence || "manual"),
      });
      matchesByLine.set(key, arr);
    }
  }
  const ignoredLineIds = new Set<string>(
    statement
      ? ((await queryMany<{ id: string }>(
          `SELECT id FROM bank_statement_lines WHERE statement_id = $1 AND ignored_at IS NOT NULL`,
          [String(statement.id)]
        ).catch(() => [])) || []
      ).map((r) => String(r.id))
      : []
  );

  const settlementEntries = settlements.rows.map((s) => ({
    sourceType: "settlement",
    sourceId: s.id,
    date: s.releasedOn,
    concept: `Liquidación ${s.provider === "stripe" ? "Stripe" : "Mercado Pago"}`,
    reference: `Liquidación ${s.provider === "stripe" ? "Stripe" : "Mercado Pago"}`,
    counterparty: s.provider === "stripe" ? "Stripe" : "Mercado Pago",
    debit: 0,
    credit: s.net,
    matchedAmount: s.matchedAmount,
  }));
  const suggestions = statement
    ? Object.fromEntries(suggestMatches(lines, [...ledger.entries, ...settlementEntries]))
    : {};

  // Resumen de cierre: qué queda sin emparejar de cada lado.
  let closeInfo: { unmatchedBookNet: number; unmatchedLinesNet: number; difference: number; canClose: boolean } | null = null;
  if (statement) {
    let unmatchedBookNet = 0;
    for (const e of ledger.entries) {
      const amount = e.credit > 0 ? e.credit : e.debit;
      const remaining = round2(amount - e.matchedAmount);
      if (remaining > 0) unmatchedBookNet = round2(unmatchedBookNet + (e.credit > 0 ? remaining : -remaining));
    }
    let unmatchedLinesNet = 0;
    for (const l of lines) {
      if (ignoredLineIds.has(l.id)) continue;
      const allocated = (matchesByLine.get(l.id) || []).reduce((s, x) => s + x.allocated, 0);
      const remaining = round2((l.credit > 0 ? l.credit : l.debit) - allocated);
      if (remaining > 0) unmatchedLinesNet = round2(unmatchedLinesNet + (l.credit > 0 ? remaining : -remaining));
    }
    const difference =
      statement.closing_balance != null ? round2(Number(statement.closing_balance) - ledger.closingBalance) : 0;
    closeInfo = {
      unmatchedBookNet,
      unmatchedLinesNet,
      difference,
      canClose: Math.abs(unmatchedBookNet) < 0.01 && Math.abs(unmatchedLinesNet) < 0.01 && String(statement.status) === "open",
    };
  }

  const accountLabel = unassignedMode ? "Sin asignar" : account!.label;
  const meta = {
    accountId: unassignedMode ? null : account!.id,
    accountLabel,
    alias: account?.alias ?? null,
    cbu: account?.cbu ?? null,
    holder: account?.holder ?? null,
    from: fromDay,
    to: toDay,
    generatedAt: new Date().toISOString(),
    store: String((gate.vendor as Record<string, unknown>).store_name || ""),
  };

  const format = String(url.searchParams.get("format") || "json");
  if (format !== "xlsx" && format !== "csv") {
    return NextResponse.json({
      meta,
      ledger: {
        entries: ledger.entries,
        unassigned: ledger.unassigned,
        openingBalance: ledger.openingBalance,
        openingSource: ledger.openingSource,
        totalCredits: ledger.totalCredits,
        totalDebits: ledger.totalDebits,
        closingBalance: ledger.closingBalance,
        egressesAttributed: ledger.egressesAttributed,
      },
      statementsReady,
      settlementsReady: settlements.ready,
      settlements: settlements.rows,
      settlementTotals: {
        gross: settlements.totalGross,
        fees: settlements.totalFees,
        net: settlements.totalNet,
        matched: settlements.totalMatched,
      },
      migration: statementsReady ? null : MIGRATION,
      statements,
      statement: statement
        ? {
            ...statement,
            lines: lines.map((l) => ({
              ...l,
              ignored: ignoredLineIds.has(l.id),
              matches: matchesByLine.get(l.id) || [],
            })),
          }
        : null,
      suggestions,
      closeInfo,
    });
  }

  const slug = accountLabel.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "cuenta";
  const filename = `portal659-banco-${slug}-${fromDay.replace(/-/g, "")}-${toDay.replace(/-/g, "")}`;
  const movementRows = ledger.entries.map((e) => ({
    fecha: fmtDay(e.date),
    concepto: e.concept,
    referencia: e.reference,
    contraparte: e.counterparty || "—",
    debito: e.debit || "",
    credito: e.credit || "",
    saldo: e.balance ?? "",
    origen: e.sourceType,
    estado: estadoOf(e),
  }));
  const unassignedRows = ledger.unassigned.map((e) => ({
    fecha: fmtDay(e.date),
    concepto: e.concept,
    referencia: e.reference,
    contraparte: e.counterparty || "—",
    debito: e.debit || "",
    credito: e.credit || "",
    origen: e.sourceType,
  }));
  const statementClosing = statement?.closing_balance != null ? Number(statement.closing_balance) : null;
  const difference = statementClosing != null ? round2(statementClosing - ledger.closingBalance) : null;

  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    wb.creator = "Portal 659";
    const moneyFmt = '"$"#,##0.00';
    const table = (name: string, cols: { header: string; key: string; width?: number; numFmt?: string }[], rows: Record<string, any>[]) => {
      const ws = wb.addWorksheet(name);
      ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width || 20 }));
      ws.getRow(1).font = { bold: true };
      for (const r of rows) ws.addRow(r);
      cols.forEach((c, i) => {
        if (c.numFmt) ws.getColumn(i + 1).numFmt = c.numFmt;
      });
      return ws;
    };
    const metaWs = wb.addWorksheet("Resumen");
    metaWs.columns = [
      { header: "Campo", key: "k", width: 30 },
      { header: "Valor", key: "v", width: 44 },
    ];
    const addMeta = (k: string, v: unknown) => metaWs.addRow({ k, v });
    addMeta("Comercio", meta.store);
    addMeta("Reporte", unassignedMode ? "Movimientos sin cuenta asignada" : "Libro bancario y conciliación");
    addMeta("Cuenta", accountLabel);
    if (account?.alias) addMeta("Alias", account.alias);
    if (account?.cbu) addMeta("CBU/CVU", account.cbu);
    addMeta("Período", `${fmtDay(fromDay)} al ${fmtDay(toDay)}`);
    addMeta("Emitido", new Date(meta.generatedAt).toLocaleString("es-AR"));
    if (!unassignedMode) {
      addMeta("Saldo inicial teórico", ledger.openingBalance);
      addMeta(`Ingresos (${ledger.entries.filter((e) => e.credit > 0).length})`, ledger.totalCredits);
      addMeta(`Egresos (${ledger.entries.filter((e) => e.debit > 0).length})`, ledger.totalDebits);
      addMeta("Saldo final teórico", ledger.closingBalance);
      if (statementClosing != null) {
        addMeta("Saldo final según extracto", statementClosing);
        addMeta("Diferencia (extracto − teórico)", difference ?? "");
      }
      if (statement) addMeta("Extracto conciliado", `${ledger.entries.filter((e) => estadoOf(e) === "Conciliado").length} de ${ledger.entries.length} movimientos`);
    }
    table(
      "Movimientos",
      [
        { header: "Fecha", key: "fecha", width: 12 },
        { header: "Concepto", key: "concepto", width: 36 },
        { header: "Referencia", key: "referencia", width: 20 },
        { header: "Contraparte", key: "contraparte", width: 26 },
        { header: "Débito", key: "debito", width: 16, numFmt: moneyFmt },
        { header: "Crédito", key: "credito", width: 16, numFmt: moneyFmt },
        { header: "Saldo", key: "saldo", width: 16, numFmt: moneyFmt },
        { header: "Origen", key: "origen", width: 16 },
        { header: "Estado", key: "estado", width: 14 },
      ],
      movementRows
    );
    if (unassignedRows.length > 0) {
      table(
        "Sin asignar",
        [
          { header: "Fecha", key: "fecha", width: 12 },
          { header: "Concepto", key: "concepto", width: 36 },
          { header: "Referencia", key: "referencia", width: 20 },
          { header: "Contraparte", key: "contraparte", width: 26 },
          { header: "Débito", key: "debito", width: 16, numFmt: moneyFmt },
          { header: "Crédito", key: "credito", width: 16, numFmt: moneyFmt },
          { header: "Origen", key: "origen", width: 16 },
        ],
        unassignedRows
      );
    }
    if (statement) {
      table(
        "Conciliación",
        [
          { header: "Fecha extracto", key: "fecha", width: 14 },
          { header: "Descripción extracto", key: "descripcion", width: 44 },
          { header: "Débito extracto", key: "debito", width: 16, numFmt: moneyFmt },
          { header: "Crédito extracto", key: "credito", width: 16, numFmt: moneyFmt },
          { header: "Conciliado contra", key: "contra", width: 40 },
          { header: "Estado", key: "estado", width: 14 },
        ],
        lines.map((l) => {
          const ms = matchesByLine.get(l.id) || [];
          const byKey = new Map(ledger.entries.map((e) => [`${e.sourceType}:${e.sourceId}`, e]));
          const allocated = ms.reduce((s, x) => s + x.allocated, 0);
          const amount = l.credit > 0 ? l.credit : l.debit;
          return {
            fecha: fmtDay(l.date),
            descripcion: l.description,
            debito: l.debit || "",
            credito: l.credit || "",
            contra: ms.map((m) => byKey.get(`${m.sourceType}:${m.sourceId}`)?.reference || m.sourceType).join(" + "),
            estado: allocated >= amount - 0.01 && amount > 0 ? "Conciliado" : allocated > 0 ? "Parcial" : "Pendiente",
          };
        })
      );
    }
    if (settlements.rows.length > 0) {
      table(
        "Liquidaciones MP/Stripe",
        [
          { header: "Fecha liberación", key: "fecha", width: 16 },
          { header: "Proveedor", key: "proveedor", width: 16 },
          { header: "Bruto", key: "bruto", width: 16, numFmt: moneyFmt },
          { header: "Comisiones", key: "comisiones", width: 16, numFmt: moneyFmt },
          { header: "Neto acreditado", key: "neto", width: 16, numFmt: moneyFmt },
          { header: "Estado en el banco", key: "estado", width: 16 },
        ],
        settlements.rows.map((s) => ({
          fecha: fmtDay(s.releasedOn),
          proveedor: s.provider === "stripe" ? "Stripe" : "Mercado Pago",
          bruto: s.gross,
          comisiones: s.fees,
          neto: s.net,
          estado: settlementState(s),
        }))
      );
    }
    const buf = await wb.xlsx.writeBuffer();
    return new NextResponse(buf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
      },
    });
  }

  // CSV (plano, ; + BOM para Excel en español).
  const cell = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const linesCsv: string[] = [
    ["Comercio", meta.store].map(cell).join(";"),
    ["Cuenta", accountLabel].map(cell).join(";"),
    ["Período", `${fmtDay(fromDay)} al ${fmtDay(toDay)}`].map(cell).join(";"),
    ["Saldo inicial teórico", ledger.openingBalance].map(cell).join(";"),
    ["Saldo final teórico", ledger.closingBalance].map(cell).join(";"),
    ...(statementClosing != null ? [["Saldo final según extracto", statementClosing].map(cell).join(";")] : []),
    "",
    ["Fecha", "Concepto", "Referencia", "Contraparte", "Débito", "Crédito", "Saldo", "Origen", "Estado"].map(cell).join(";"),
    ...movementRows.map((r) => [r.fecha, r.concepto, r.referencia, r.contraparte, r.debito, r.credito, r.saldo, r.origen, r.estado].map(cell).join(";")),
  ];
  if (unassignedRows.length > 0) {
    linesCsv.push("", "Sin asignar");
    linesCsv.push(["Fecha", "Concepto", "Referencia", "Contraparte", "Débito", "Crédito", "Origen"].map(cell).join(";"));
    for (const r of unassignedRows) linesCsv.push([r.fecha, r.concepto, r.referencia, r.contraparte, r.debito, r.credito, r.origen].map(cell).join(";"));
  }
  if (settlements.rows.length > 0) {
    linesCsv.push("", "Liquidaciones MP/Stripe (neto que debe acreditarse en el banco)");
    linesCsv.push(["Fecha liberación", "Proveedor", "Bruto", "Comisiones", "Neto acreditado", "Estado en el banco"].map(cell).join(";"));
    for (const s of settlements.rows) {
      linesCsv.push(
        [fmtDay(s.releasedOn), s.provider === "stripe" ? "Stripe" : "Mercado Pago", s.gross, s.fees, s.net, settlementState(s)].map(cell).join(";")
      );
    }
  }
  return new NextResponse("\uFEFF" + linesCsv.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.csv"`,
    },
  });
}