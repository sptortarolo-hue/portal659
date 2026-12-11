import { hasTable, queryMany } from "@/lib/db";

/**
 * Liquidaciones de procesadores (Mercado Pago / Stripe): el neto
 * que liberan es el crédito que después aparece en el banco.
 * Se lee por período de liberación y se empareja contra el
 * extracto con el mismo mecanismo `bank_matches`
 * (source_type = 'settlement'), sin tocar el libro bancario:
 * la venta online nunca entra al libro de la cuenta bancaria.
 */

const POOL = {
  query: <T extends Record<string, any>>(sql: string, params: unknown[] = []) => queryMany<T>(sql, params),
};

export type ProviderSettlement = {
  id: string;
  provider: "mercadopago" | "stripe";
  externalId: string;
  releasedOn: string;
  gross: number;
  fees: number;
  net: number;
  concept: string;
  matchedAmount: number;
};

export type ProviderSettlementsResult = {
  ready: boolean;
  rows: ProviderSettlement[];
  totalGross: number;
  totalFees: number;
  totalNet: number;
  totalMatched: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function fetchSettlements(
  vendorId: string,
  fromDay: string,
  toDay: string
): Promise<ProviderSettlementsResult> {
  const empty: ProviderSettlementsResult = {
    ready: false,
    rows: [],
    totalGross: 0,
    totalFees: 0,
    totalNet: 0,
    totalMatched: 0,
  };
  try {
    if (!(await hasTable(POOL, "provider_settlements").catch(() => false))) return empty;
    const rows = await queryMany<Record<string, any>>(
      `SELECT s.id, s.provider, s.external_id, s.released_on, s.gross, s.fees, s.net, s.concept,
              COALESCE((SELECT SUM(m.allocated_amount) FROM bank_matches m
                         WHERE m.source_type = 'settlement' AND m.source_id = s.id), 0) AS matched
         FROM provider_settlements s
        WHERE s.vendor_id = $1 AND s.released_on >= $2::date AND s.released_on <= $3::date
        ORDER BY s.released_on ASC, s.created_at ASC`,
      [vendorId, fromDay, toDay]
    ).catch(() => []);
    const out: ProviderSettlement[] = (rows || []).map((r) => ({
      id: String(r.id),
      provider: r.provider === "stripe" ? "stripe" : "mercadopago",
      externalId: String(r.external_id || ""),
      releasedOn: String(r.released_on).slice(0, 10),
      gross: round2(Number(r.gross) || 0),
      fees: round2(Number(r.fees) || 0),
      net: round2(Number(r.net) || 0),
      concept: String(r.concept || ""),
      matchedAmount: round2(Number(r.matched) || 0),
    }));
    return {
      ready: true,
      rows: out,
      totalGross: round2(out.reduce((s, x) => s + x.gross, 0)),
      totalFees: round2(out.reduce((s, x) => s + x.fees, 0)),
      totalNet: round2(out.reduce((s, x) => s + x.net, 0)),
      totalMatched: round2(out.reduce((s, x) => s + x.matchedAmount, 0)),
    };
  } catch {
    return empty;
  }
}

export function settlementState(s: ProviderSettlement): "Conciliado" | "Parcial" | "Pendiente" {
  if (s.net > 0 && s.matchedAmount >= s.net - 0.01) return "Conciliado";
  if (s.matchedAmount > 0) return "Parcial";
  return "Pendiente";
}
