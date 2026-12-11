"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";

function money(n: number | null | undefined): string {
  return `$${Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDay(iso: string): string {
  const [y, m, d] = String(iso).slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : String(iso || "");
}

function fmtDateTime(value: string): string {
  return new Date(value).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function estadoOf(e: any): string {
  const amount = Number(e.credit) > 0 ? Number(e.credit) : Number(e.debit);
  if (amount > 0 && Number(e.matchedAmount || 0) >= amount - 0.01) return "Conciliado";
  if (Number(e.matchedAmount || 0) > 0) return "Parcial";
  return "Pendiente";
}

function settlementEstado(s: any): string {
  if (Number(s.net) > 0 && Number(s.matchedAmount || 0) >= Number(s.net) - 0.01) return "Conciliado";
  if (Number(s.matchedAmount || 0) > 0) return "Parcial";
  return "Pendiente";
}

/**
 * Libro bancario + conciliación en A4 (patrón cierres consolidados).
 * ?accountId=&from=YYYY-MM-DD&to=YYYY-MM-DD
 */
function BancosPrintInner() {
  const search = useSearchParams();
  const accountId = search?.get("accountId") || "";
  const from = search?.get("from") || "";
  const to = search?.get("to") || "";
  const [data, setData] = useState<any>(null);
  const [vendor, setVendor] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      if (!accountId) {
        setError("Falta la cuenta bancaria (entrá desde Finanzas → Bancos).");
        return;
      }
      try {
        const q = new URLSearchParams({ accountId });
        if (from) q.set("from", from);
        if (to) q.set("to", to);
        const [rRes, vRes] = await Promise.all([
          fetch(`/api/vendor/bank-reconciliation/report?${q.toString()}`).catch(() => null),
          fetch("/api/vendor/me").catch(() => null),
        ]);
        if (!rRes?.ok) {
          const d = await rRes?.json().catch(() => ({}));
          setError(d?.error || "No se pudo cargar el reporte");
          return;
        }
        setData(await rRes.json().catch(() => null));
        setVendor(vRes?.ok ? (await vRes.json().catch(() => ({})))?.vendor : null);
      } catch {
        setError("Error de conexión");
      }
    })();
  }, [accountId, from, to]);

  if (error) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center p-4">
        <p className="text-sm text-red-600">{error}</p>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center p-4">
        <p className="text-sm text-muted-foreground">Cargando...</p>
      </main>
    );
  }

  const meta = data.meta || {};
  const ledger = data.ledger || {};
  const entries: any[] = ledger.entries || [];
  const unassigned: any[] = ledger.unassigned || [];
  const statement = data.statement || null;
  const settlements: any[] = data.settlements || [];
  const statementClosing = statement?.closing_balance != null ? Number(statement.closing_balance) : null;
  const difference = statementClosing != null ? Math.round((statementClosing - Number(ledger.closingBalance || 0)) * 100) / 100 : null;
  const creditCount = entries.filter((e) => Number(e.credit) > 0).length;
  const debitCount = entries.filter((e) => Number(e.debit) > 0).length;

  return (
    <main className="min-h-screen bg-muted/40">
      <style>{`@page { size: A4; margin: 12mm; } @media print { .no-print { display: none !important; } body { background: white; } }`}</style>

      <div className="no-print max-w-3xl mx-auto px-4 py-3 flex items-center gap-2">
        <a href="/vendor/dashboard?tab=bancos" className="text-sm text-muted-foreground hover:text-foreground">
          ← Volver a Bancos
        </a>
        <div className="ml-auto">
          <Button size="sm" onClick={() => window.print()}>🖨️ Imprimir</Button>
        </div>
      </div>

      <div className="max-w-3xl mx-auto bg-white text-black rounded-xl sm:rounded-none p-8 mb-8 print:mb-0 print:rounded-none shadow print:shadow-none">
        <div className="flex items-start justify-between gap-4 border-b-2 border-black pb-4 mb-4">
          <div>
            <h1 className="text-2xl font-bold">{vendor?.store_name || meta.store || ""}</h1>
            {vendor?.address && <p className="text-sm text-neutral-600">{vendor.address}</p>}
          </div>
          <div className="text-right flex-shrink-0">
            <p className="text-xl font-bold">LIBRO BANCARIO</p>
            <p className="text-sm text-neutral-600">
              {meta.accountLabel}
              {meta.alias ? ` · alias ${meta.alias}` : ""}
            </p>
            <p className="text-sm text-neutral-600">
              {fmtDay(meta.from)} → {fmtDay(meta.to)}
            </p>
          </div>
        </div>

        <div className="text-sm space-y-0.5 mb-4 border border-neutral-300 rounded-lg p-3">
          <p className="flex justify-between"><span>Saldo inicial teórico:</span> <span>{money(ledger.openingBalance)}</span></p>
          <p className="flex justify-between"><span>Ingresos ({creditCount}):</span> <span>{money(ledger.totalCredits)}</span></p>
          <p className="flex justify-between"><span>Egresos ({debitCount}):</span> <span>−{money(ledger.totalDebits)}</span></p>
          <p className="flex justify-between text-base font-bold border-t border-neutral-300 pt-1 mt-1">
            <span>Saldo final teórico:</span> <span>{money(ledger.closingBalance)}</span>
          </p>
          {statementClosing != null && (
            <>
              <p className="flex justify-between"><span>Saldo final según extracto:</span> <span>{money(statementClosing)}</span></p>
              <p className="flex justify-between font-bold"><span>Diferencia (extracto − teórico):</span> <span>{money(difference)}</span></p>
            </>
          )}
          {statement && (
            <p className="text-xs text-neutral-600 pt-1">
              Extracto {fmtDay(statement.period_from)}–{fmtDay(statement.period_to)}{" "}
              {String(statement.status) === "closed" ? "· conciliación cerrada ✓" : "· conciliación abierta"}
              {data.closeInfo
                ? ` · sin conciliar del libro ${money(data.closeInfo.unmatchedBookNet)} · del extracto ${money(data.closeInfo.unmatchedLinesNet)}`
                : ""}
            </p>
          )}
        </div>

        <p className="font-bold text-sm mb-2">Movimientos del período</p>
        <table className="w-full text-sm mb-6">
          <thead>
            <tr className="border-b border-neutral-300 text-left text-neutral-600">
              <th className="py-1 pr-2">Fecha</th>
              <th className="py-1 pr-2">Concepto</th>
              <th className="py-1 pr-2 text-right">Débito</th>
              <th className="py-1 pr-2 text-right">Crédito</th>
              <th className="py-1 pr-2 text-right">Saldo</th>
              <th className="py-1 text-right">Estado</th>
            </tr>
          </thead>
          <tbody>
            {entries.length === 0 && (
              <tr><td colSpan={6} className="py-1 text-neutral-500">Sin movimientos en el período</td></tr>
            )}
            {entries.map((e: any, i: number) => (
              <tr key={`${e.sourceType}:${e.sourceId}:${i}`} className="border-b border-neutral-100">
                <td className="py-1 pr-2 whitespace-nowrap">{fmtDay(e.date)}</td>
                <td className="py-1 pr-2">
                  {e.concept}
                  <span className="block text-xs text-neutral-500">
                    {e.reference}
                    {e.counterparty ? ` · ${e.counterparty}` : ""}
                  </span>
                </td>
                <td className="py-1 pr-2 text-right">{Number(e.debit) > 0 ? money(e.debit) : "—"}</td>
                <td className="py-1 pr-2 text-right">{Number(e.credit) > 0 ? money(e.credit) : "—"}</td>
                <td className="py-1 pr-2 text-right font-medium">{money(e.balance)}</td>
                <td className="py-1 text-right whitespace-nowrap">{estadoOf(e)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {settlements.length > 0 && (
          <>
            <p className="font-bold text-sm mb-2">Liquidaciones MP/Stripe del período (neto por acreditar en el banco)</p>
            <table className="w-full text-sm mb-6">
              <thead>
                <tr className="border-b border-neutral-300 text-left text-neutral-600">
                  <th className="py-1 pr-2">Liberación</th>
                  <th className="py-1 pr-2">Proveedor</th>
                  <th className="py-1 pr-2 text-right">Bruto</th>
                  <th className="py-1 pr-2 text-right">Comisiones</th>
                  <th className="py-1 pr-2 text-right">Neto</th>
                  <th className="py-1 text-right">Estado en el banco</th>
                </tr>
              </thead>
              <tbody>
                {settlements.map((s: any) => (
                  <tr key={s.id} className="border-b border-neutral-100">
                    <td className="py-1 pr-2 whitespace-nowrap">{fmtDay(s.releasedOn)}</td>
                    <td className="py-1 pr-2">{s.provider === "stripe" ? "Stripe" : "Mercado Pago"}</td>
                    <td className="py-1 pr-2 text-right">{money(s.gross)}</td>
                    <td className="py-1 pr-2 text-right">−{money(s.fees)}</td>
                    <td className="py-1 pr-2 text-right font-medium">{money(s.net)}</td>
                    <td className="py-1 text-right whitespace-nowrap">{settlementEstado(s)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {unassigned.length > 0 && (
          <p className="text-sm text-neutral-600 mb-4">
            ⚠️ {unassigned.length} movimiento{unassigned.length === 1 ? "" : "s"} por transferencia sin cuenta asignada en el período
            (no entran en el saldo de esta cuenta).
          </p>
        )}

        <p className="text-xs text-neutral-500 mb-6">Emitido el {fmtDateTime(meta.generatedAt || new Date().toISOString())} · Portal 659</p>

        <div className="grid grid-cols-2 gap-8 mt-10 text-sm">
          <div className="border-t border-black pt-1 text-center">Firma responsable</div>
          <div className="border-t border-black pt-1 text-center">Aclaración</div>
        </div>
      </div>
    </main>
  );
}

export default function BancosReportePrintPage() {
  return (
    <Suspense fallback={
      <main className="min-h-screen bg-background flex items-center justify-center p-4">
        <p className="text-sm text-muted-foreground">Cargando...</p>
      </main>
    }>
      <BancosPrintInner />
    </Suspense>
  );
}
