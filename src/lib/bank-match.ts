import { normalizeName } from "@/lib/bank-parsers/utils";

/**
 * Sugerencias de conciliación extracto ↔ libro (puro, client-safe).
 *
 * Mismo criterio que la práctica del sector (Fudo/Xero): monto
 * exacto = confianza alta; diferencia ≤2% o nombre del cliente/
 * proveedor en la descripción = probable; fecha dentro de ±5 días.
 * Nada se concilia solo: la sugerencia la confirma una persona.
 */

export type MatchableLine = {
  id: string;
  date: string; // YYYY-MM-DD
  description: string;
  debit: number;
  credit: number;
};

export type MatchableEntry = {
  sourceType: string;
  sourceId: string;
  date: string; // YYYY-MM-DD
  concept: string;
  reference: string;
  counterparty: string;
  debit: number;
  credit: number;
  matchedAmount: number;
};

export type MatchSuggestion = {
  sourceType: string;
  sourceId: string;
  confidence: "exact" | "probable";
  reason: string;
  dateDiffDays: number;
  amountDiff: number;
};

export function entryAmount(e: MatchableEntry): number {
  return Math.round((e.credit > 0 ? e.credit : e.debit) * 100) / 100;
}

export function lineAmount(l: MatchableLine): number {
  return Math.round((l.credit > 0 ? l.credit : l.debit) * 100) / 100;
}

function dayNumber(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(y || 1970, (m || 1) - 1, d || 1) / 86400000);
}

export function daysBetween(a: string, b: string): number {
  return Math.abs(dayNumber(a) - dayNumber(b));
}

function nameMatches(description: string, counterparty: string): boolean {
  const desc = normalizeName(description);
  const name = normalizeName(counterparty);
  if (!desc || name.length < 4) return false;
  if (desc.includes(name)) return true;
  const tokens = name.split(" ").filter((t) => t.length >= 4);
  return tokens.length > 0 && tokens.every((t) => desc.includes(t));
}

function referenceInDescription(description: string, reference: string): boolean {
  const digits = reference.replace(/\D/g, "");
  if (digits.length < 3) return false;
  return description.replace(/\D/g, " ").includes(digits);
}

/**
 * Para cada línea del extracto, los movimientos del libro que
 * podrían serla, ordenados por confianza. Un movimiento ya
 * conciliado por completo nunca se sugiere otra vez.
 */
export function suggestMatches(
  lines: MatchableLine[],
  entries: MatchableEntry[]
): Map<string, MatchSuggestion[]> {
  const out = new Map<string, MatchSuggestion[]>();
  const pool = entries.filter((e) => {
    const remaining = Math.round((entryAmount(e) - (e.matchedAmount || 0)) * 100) / 100;
    return remaining > 0;
  });

  for (const line of lines) {
    const amount = lineAmount(line);
    if (!(amount > 0)) {
      out.set(line.id, []);
      continue;
    }
    const isCredit = line.credit > 0;
    const suggestions: MatchSuggestion[] = [];
    for (const e of pool) {
      if (isCredit !== e.credit > 0) continue;
      const eAmount = entryAmount(e);
      const diff = Math.abs(amount - eAmount);
      const dateDiff = daysBetween(line.date, e.date);
      if (dateDiff > 5) continue;
      const exact = diff < 0.01;
      const close = !exact && diff <= Math.max(1, amount * 0.02);
      const byName = nameMatches(line.description, e.counterparty);
      const byRef = referenceInDescription(line.description, e.reference);
      if (!exact && !close && !byName && !byRef) continue;
      if (!exact && !byName && !byRef && dateDiff > 3) continue;
      const confidence: MatchSuggestion["confidence"] = exact ? "exact" : "probable";
      const parts: string[] = [];
      if (exact) parts.push("monto exacto");
      else if (diff <= Math.max(1, amount * 0.02)) parts.push(`diferencia $${Math.round(diff)}`);
      if (byName) parts.push("nombre coincide");
      if (byRef) parts.push("referencia en el extracto");
      parts.push(dateDiff === 0 ? "misma fecha" : `a ${dateDiff} día${dateDiff === 1 ? "" : "s"}`);
      suggestions.push({
        sourceType: e.sourceType,
        sourceId: e.sourceId,
        confidence,
        reason: parts.join(" · "),
        dateDiffDays: dateDiff,
        amountDiff: Math.round(diff * 100) / 100,
      });
    }
    suggestions.sort(
      (a, b) =>
        (a.confidence === b.confidence ? 0 : a.confidence === "exact" ? -1 : 1) ||
        a.dateDiffDays - b.dateDiffDays ||
        a.amountDiff - b.amountDiff
    );
    out.set(line.id, suggestions.slice(0, 5));
  }
  return out;
}
