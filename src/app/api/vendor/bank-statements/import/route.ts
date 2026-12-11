import { gateRequest, gateError } from "@/lib/subscription-gate";
import { withTransaction, hasTable, queryMany } from "@/lib/db";
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { createHash } from "crypto";
import { parseAmount } from "@/lib/bank-parsers/utils";
import { isUsableAccount } from "@/lib/bank-accounts-server";

export const dynamic = "force-dynamic";
const MIGRATION = "migrate-bank-reconciliation.sql";
const MAX_BYTES = 5 * 1024 * 1024;
const round2 = (n: number) => Math.round(n * 100) / 100;

type ParsedLine = {
  date: string;
  description: string;
  debit: number;
  credit: number;
  balanceAfter: number | null;
};

function normHeader(v: unknown): string {
  return String(v ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function parseDateCell(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    if (v.getUTCHours() === 0 && v.getUTCMinutes() === 0 && v.getUTCSeconds() === 0) {
      const y = v.getUTCFullYear();
      const m = String(v.getUTCMonth() + 1).padStart(2, "0");
      const d = String(v.getUTCDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
    return v.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return d.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  }
  return null;
}

function parseAmountCell(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return round2(v);
  // Quita el signo menos inicial para tratarlo aparte cuando es columna de importe.
  return parseAmount(String(v ?? ""));
}

type ColMap = { date: number; desc: number; debit: number; credit: number; amount: number; balance: number };

function detectColumns(headerRow: unknown[]): ColMap | null {
  const h = headerRow.map(normHeader);
  const find = (...tokens: string[]) => h.findIndex((x) => tokens.some((t) => x.includes(t)));
  const date = find("fecha");
  const desc = find("descripcion", "concepto", "detalle", "glosa", "movimiento");
  const debit = find("debito", "debe", "salida");
  const credit = find("credito", "haber", "entrada");
  const amount = find("importe", "monto", "valor");
  const balance = find("saldo");
  if (date < 0 || desc < 0 || (debit < 0 && credit < 0 && amount < 0)) return null;
  return { date, desc, debit, credit, amount, balance };
}

function rowsToLines(rows: unknown[][]): { lines: ParsedLine[]; error?: string } {
  let headerIdx = -1;
  let cols: ColMap | null = null;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const c = detectColumns(rows[i] || []);
    if (c) {
      headerIdx = i;
      cols = c;
      break;
    }
  }
  if (!cols) {
    return {
      lines: [],
      error:
        "No reconocí las columnas del archivo. Usá encabezados: Fecha, Descripción y Débito/Crédito (o Importe), igual que la plantilla que se descarga del informe.",
    };
  }
  const lines: ParsedLine[] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const date = parseDateCell(row[cols.date]);
    if (!date) continue;
    const description = String(row[cols.desc] ?? "").trim().slice(0, 300);
    let debit = cols.debit >= 0 ? Math.abs(parseAmountCell(row[cols.debit])) : 0;
    let credit = cols.credit >= 0 ? Math.abs(parseAmountCell(row[cols.credit])) : 0;
    if (cols.amount >= 0 && debit === 0 && credit === 0) {
      const raw = row[cols.amount];
      const signed = typeof raw === "number" ? round2(raw) : parseAmountCell(raw) * (String(raw).trim().startsWith("-") ? -1 : 1);
      if (signed < 0) debit = -signed;
      else credit = signed;
    }
    if (debit === 0 && credit === 0) continue;
    const balanceAfter = cols.balance >= 0 && row[cols.balance] != null && row[cols.balance] !== "" ? parseAmountCell(row[cols.balance]) : null;
    lines.push({ date, description, debit: round2(debit), credit: round2(credit), balanceAfter });
  }
  return { lines };
}

function parseCsv(text: string): unknown[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const delim = firstLine.includes(";") ? ";" : ",";
  const rows: unknown[][] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const cells: string[] = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (quoted) {
        if (ch === '"' && raw[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === delim) {
        cells.push(cur);
        cur = "";
      } else cur += ch;
    }
    cells.push(cur);
    rows.push(cells.map((c) => c.replace(/^\uFEFF/, "")));
  }
  return rows;
}

/**
 * POST /api/vendor/bank-statements/import (multipart: file + accountId
 * + openingBalance? + closingBalance?) — importa un extracto CSV/XLSX.
 */
export async function POST(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json({ error: "Bancos forma parte del plan Gestión integral", code: "plan_limit" }, { status: 403 });
  }
  const ready = await hasTable(
    { query: <T extends Record<string, any>>(sql: string, p: unknown[] = []) => queryMany<T>(sql, p) },
    "bank_statements"
  ).catch(() => false);
  if (!ready) {
    return NextResponse.json({ error: `Falta aplicar la migración ${MIGRATION} en la base de datos`, code: "migration_pending" }, { status: 503 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Subí el extracto desde el tab Bancos" }, { status: 400 });
  }
  const accountId = String(form.get("accountId") || "");
  if (!(await isUsableAccount(gate.vendor.id, accountId))) {
    return NextResponse.json({ error: "Elegí una cuenta bancaria del comercio" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Falta el archivo del extracto" }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "El archivo supera los 5 MB" }, { status: 400 });

  const buf = Buffer.from(await file.arrayBuffer());
  const name = file.name || "";
  let parsed: { lines: ParsedLine[]; error?: string };
  try {
    if (/\.(xlsx|xls)$/i.test(name) || file.type.includes("spreadsheet")) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
      const ws = wb.worksheets[0];
      if (!ws) return NextResponse.json({ error: "El Excel no tiene hojas" }, { status: 400 });
      const rows: unknown[][] = [];
      ws.eachRow((row) => {
        const vals = (row.values as unknown[]).slice(1);
        rows.push(vals.map((v) => (v && typeof v === "object" && "result" in (v as any) ? (v as any).result : v)));
      });
      parsed = rowsToLines(rows);
    } else {
      parsed = rowsToLines(parseCsv(buf.toString("utf8")));
    }
  } catch {
    return NextResponse.json({ error: "No pude leer el archivo. Probá con CSV o XLSX descargado del banco." }, { status: 400 });
  }
  if (parsed.error || parsed.lines.length === 0) {
    return NextResponse.json({ error: parsed.error || "El extracto no tiene movimientos reconocibles." }, { status: 400 });
  }

  const lines = parsed.lines;
  const openingParam = form.get("openingBalance");
  const closingParam = form.get("closingBalance");
  const first = lines[0];
  const last = lines[lines.length - 1];
  const openingBalance =
    openingParam != null && String(openingParam) !== "" && Number.isFinite(Number(openingParam))
      ? round2(Number(openingParam))
      : first.balanceAfter != null
        ? round2(first.balanceAfter - (first.credit - first.debit))
        : 0;
  const closingBalance =
    closingParam != null && String(closingParam) !== "" && Number.isFinite(Number(closingParam))
      ? round2(Number(closingParam))
      : last.balanceAfter;
  const totalCredits = round2(lines.reduce((s, l) => s + l.credit, 0));
  const totalDebits = round2(lines.reduce((s, l) => s + l.debit, 0));
  const arithmeticOk = closingBalance == null || Math.abs(openingBalance + totalCredits - totalDebits - closingBalance) < 0.01;

  const result = await withTransaction(async (tx) => {
    const st = await tx.queryOne<{ id: string }>(
      `INSERT INTO bank_statements
         (vendor_id, bank_account_id, period_from, period_to, opening_balance, closing_balance, source_format, source_name, imported_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        gate.vendor.id,
        accountId,
        lines.reduce((m, l) => (l.date < m ? l.date : m), lines[0].date),
        lines.reduce((m, l) => (l.date > m ? l.date : m), lines[0].date),
        openingBalance,
        closingBalance,
        /\.xlsx?$/i.test(name) ? "xlsx" : "csv",
        name.slice(0, 200),
        gate.previewSession ? null : gate.user.id,
      ]
    );
    let inserted = 0;
    for (const l of lines) {
      const hash = createHash("sha256")
        .update(`${accountId}|${l.date}|${l.description}|${l.debit}|${l.credit}|${l.balanceAfter ?? ""}`)
        .digest("hex");
      const r = await tx.query<{ id: string }>(
        `INSERT INTO bank_statement_lines
           (statement_id, vendor_id, bank_account_id, line_date, description, debit, credit, balance_after, line_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (vendor_id, bank_account_id, line_hash) DO NOTHING RETURNING id`,
        [st!.id, gate.vendor.id, accountId, l.date, l.description, l.debit, l.credit, l.balanceAfter, hash]
      );
      if (r.length > 0) inserted++;
    }
    return { statementId: st!.id, inserted };
  }).catch(() => null);

  if (!result) {
    return NextResponse.json({ error: "No se pudo guardar el extracto" }, { status: 500 });
  }
  return NextResponse.json({
    ok: true,
    statementId: result.statementId,
    inserted: result.inserted,
    skippedDuplicates: lines.length - result.inserted,
    totalLines: lines.length,
    openingBalance,
    closingBalance,
    arithmeticOk,
    warning: arithmeticOk
      ? null
      : "Ojo: saldo inicial + créditos − débitos no da el saldo final del archivo. Puede haber filas duplicadas ya importadas o un saldo mal cargado.",
  });
}
