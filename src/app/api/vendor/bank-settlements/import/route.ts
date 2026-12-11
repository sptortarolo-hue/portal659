import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryMany, hasTable, withTransaction } from "@/lib/db";
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { createHash } from "crypto";
import { parseAmount } from "@/lib/bank-parsers/utils";

export const dynamic = "force-dynamic";
const MIGRATION = "migrate-provider-settlements.sql";
const MAX_BYTES = 5 * 1024 * 1024;
const round2 = (n: number) => Math.round(n * 100) / 100;

type ParsedSettlement = {
  date: string;
  gross: number;
  fees: number;
  net: number;
  externalId: string;
  concept: string;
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
  return parseAmount(String(v ?? ""));
}

type ColMap = {
  date: number;
  gross: number;
  fees: number;
  taxes: number;
  net: number;
  external: number;
  concept: number;
};

function detectColumns(headerRow: unknown[]): ColMap | null {
  const h = headerRow.map(normHeader);
  const find = (...tokens: string[]) => h.findIndex((x) => tokens.some((t) => x.includes(t)));
  const date = find("fecha", "liberacion", "arrival", "acreditacion", "release");
  const gross = find("bruto", "gross");
  const fees = find("comision", "cargos", "fees", "fee");
  const taxes = find("impuestos", "impuesto", "tax");
  const net = find("neto", "net", "liberado");
  const concept = find("concepto", "descripcion", "detalle");
  let external = find("operacion", "referencia", "nro", "numero");
  if (external < 0) external = h.findIndex((x) => x.trim() === "id" || x.trim() === "id de operacion" || x.includes("payout"));
  if (date < 0 || (gross < 0 && net < 0)) return null;
  return { date, gross, fees, taxes, net, external, concept };
}

function rowsToSettlements(rows: unknown[][]): { rows: ParsedSettlement[]; error?: string } {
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
      rows: [],
      error:
        "No reconocí las columnas: se esperan las del reporte de Liberaciones de Mercado Pago (Fecha, Bruto, Comisiones, Neto) o el CSV de payouts de Stripe (Arrival date, Gross, Fees, Net).",
    };
  }
  const out: ParsedSettlement[] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const date = parseDateCell(row[cols.date]);
    if (!date) continue;
    const gross = cols.gross >= 0 ? Math.abs(parseAmountCell(row[cols.gross])) : 0;
    const fees =
      (cols.fees >= 0 ? Math.abs(parseAmountCell(row[cols.fees])) : 0) +
      (cols.taxes >= 0 ? Math.abs(parseAmountCell(row[cols.taxes])) : 0);
    let net = cols.net >= 0 ? parseAmountCell(row[cols.net]) : 0;
    if (net === 0 && gross > 0) net = round2(gross - fees);
    if (net === 0 && gross === 0) continue;
    const finalGross = gross > 0 ? gross : round2(net + fees);
    const externalRaw = cols.external >= 0 ? String(row[cols.external] ?? "").trim() : "";
    const concept = cols.concept >= 0 ? String(row[cols.concept] ?? "").trim().slice(0, 200) : "";
    out.push({
      date,
      gross: round2(finalGross),
      fees: round2(fees),
      net: round2(net),
      externalId: externalRaw,
      concept,
    });
  }
  return { rows: out };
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
 * POST /api/vendor/bank-settlements/import (multipart: provider + file)
 * Importa liquidaciones de Mercado Pago (reporte Liberaciones) o
 * payouts de Stripe para empatar el neto contra el extracto.
 */
export async function POST(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json({ error: "Bancos forma parte del plan Gestión integral", code: "plan_limit" }, { status: 403 });
  }
  const ready = await hasTable(
    { query: <T extends Record<string, any>>(sql: string, p: unknown[] = []) => queryMany<T>(sql, p) },
    "provider_settlements"
  ).catch(() => false);
  if (!ready) {
    return NextResponse.json({ error: `Falta aplicar la migración ${MIGRATION} en la base de datos`, code: "migration_pending" }, { status: 503 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Subí el reporte desde el tab Bancos" }, { status: 400 });
  }
  const provider = String(form.get("provider") || "");
  if (provider !== "mercadopago" && provider !== "stripe") {
    return NextResponse.json({ error: "Elegí el procesador (Mercado Pago o Stripe)" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Falta el archivo de liquidaciones" }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "El archivo supera los 5 MB" }, { status: 400 });

  const buf = Buffer.from(await file.arrayBuffer());
  const name = file.name || "";
  let parsed: { rows: ParsedSettlement[]; error?: string };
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
      parsed = rowsToSettlements(rows);
    } else {
      parsed = rowsToSettlements(parseCsv(buf.toString("utf8")));
    }
  } catch {
    return NextResponse.json({ error: "No pude leer el archivo. Probá con el CSV/XLSX de Liberaciones de Mercado Pago o de payouts de Stripe." }, { status: 400 });
  }
  if (parsed.error || parsed.rows.length === 0) {
    return NextResponse.json({ error: parsed.error || "El reporte no tiene liquidaciones reconocibles." }, { status: 400 });
  }

  let inserted = 0;
  await withTransaction(async (tx) => {
    for (const s of parsed.rows) {
      const externalId =
        s.externalId ||
        `hash:${createHash("sha256")
          .update(`${gate.vendor.id}|${provider}|${s.date}|${s.gross}|${s.fees}|${s.net}|${s.concept}`)
          .digest("hex")}`;
      const r = await tx.query<{ id: string }>(
        `INSERT INTO provider_settlements (vendor_id, provider, external_id, released_on, gross, fees, net, concept, source_name)
         VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9)
         ON CONFLICT (vendor_id, provider, external_id) DO NOTHING RETURNING id`,
        [gate.vendor.id, provider, externalId, s.date, s.gross, s.fees, s.net, s.concept || null, name.slice(0, 200)]
      );
      if (r.length > 0) inserted++;
    }
  }).catch(() => null);

  return NextResponse.json({
    ok: true,
    provider,
    inserted,
    skippedDuplicates: parsed.rows.length - inserted,
    totalRows: parsed.rows.length,
  });
}
