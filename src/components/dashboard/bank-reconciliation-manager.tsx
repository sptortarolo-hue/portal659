"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

function money(n: number | null | undefined): string {
  const v = Number(n || 0);
  return `$${v.toLocaleString("es-AR", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

function fmtDay(iso: string): string {
  const [y, m, d] = String(iso).slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : String(iso || "");
}

function arToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
}

function stateOf(e: any): string {
  const amount = Number(e.credit) > 0 ? Number(e.credit) : Number(e.debit);
  if (amount > 0 && Number(e.matchedAmount || 0) >= amount - 0.01) return "Conciliado";
  if (Number(e.matchedAmount || 0) > 0) return "Parcial";
  return "Pendiente";
}

const chipClass: Record<string, string> = {
  Conciliado: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
  Parcial: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  Pendiente: "bg-muted text-muted-foreground",
};

/**
 * Finanzas > Bancos: libro bancario por cuenta con saldo corrido,
 * descarga Excel/CSV para conciliar a mano e importación del
 * extracto para conciliar acá. Espejo del sector (Fudo Finanzas,
 * Holded Tesorería, Alegra Bancos): la configuración de cuentas
 * vive en Config → Pagos y entrega; acá se opera el libro.
 */
export function BankReconciliationManager() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [accountId, setAccountId] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get("account") || "";
    } catch {
      return "";
    }
  });
  const [preset, setPreset] = useState<"mes" | "mesAnterior" | "30" | "custom">("mes");
  const today = arToday();
  const [fromDay, setFromDay] = useState(`${today.slice(0, 7)}-01`);
  const [toDay, setToDay] = useState(today);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState("");
  const [statementId, setStatementId] = useState<string>("");
  const [busyLine, setBusyLine] = useState<string | null>(null);
  const [manualPick, setManualPick] = useState<Record<string, string>>({});
  const [assignPick, setAssignPick] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importOpening, setImportOpening] = useState("");
  const [importClosing, setImportClosing] = useState("");
  const [importing, setImporting] = useState(false);
  const [settlementProvider, setSettlementProvider] = useState<"mercadopago" | "stripe">("mercadopago");
  const [importingSettlement, setImportingSettlement] = useState(false);
  const settlementFileRef = useRef<HTMLInputElement | null>(null);
  // Movimiento manual de cuenta
  const [movOpen, setMovOpen] = useState(false);
  const [movKind, setMovKind] = useState<"in" | "out" | "transfer">("in");
  const [movAmount, setMovAmount] = useState("");
  const [movDate, setMovDate] = useState(today);
  const [movConcept, setMovConcept] = useState("");
  const [movFrom, setMovFrom] = useState("");
  const [movTo, setMovTo] = useState("");
  const [movBusy, setMovBusy] = useState(false);

  useEffect(() => {
    fetch("/api/vendor/bank-accounts")
      .then((r) => r.json())
      .then((d) => {
        const list = Array.isArray(d.accounts) ? d.accounts.filter((a: any) => a.active !== false) : [];
        setAccounts(list);
        setAccountId((prev) => prev || list.find((a: any) => a.is_default)?.id || list[0]?.id || "");
        setMovFrom(list.find((a: any) => a.is_default)?.id || list[0]?.id || "");
        setMovTo(list.find((a: any) => a.is_default)?.id || list[0]?.id || "");
      })
      .catch(() => {});
  }, []);

  const applyPreset = (p: typeof preset) => {
    setPreset(p);
    const t = arToday();
    const [y, m] = t.split("-").map(Number);
    if (p === "mes") {
      setFromDay(`${y}-${String(m).padStart(2, "0")}-01`);
      setToDay(t);
    } else if (p === "mesAnterior") {
      const pm = m === 1 ? 12 : m - 1;
      const py = m === 1 ? y - 1 : y;
      const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      setFromDay(`${py}-${String(pm).padStart(2, "0")}-01`);
      setToDay(`${py}-${String(pm).padStart(2, "0")}-${String(last).padStart(2, "0")}`);
    } else if (p === "30") {
      setFromDay(new Date(Date.parse(t) - 29 * 86400000).toISOString().slice(0, 10));
      setToDay(t);
    }
  };

  const load = useCallback(async () => {
    if (!accountId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const p = new URLSearchParams({ accountId, from: fromDay, to: toDay });
      if (statementId) p.set("statementId", statementId);
      const res = await fetch(`/api/vendor/bank-reconciliation/report?${p.toString()}`);
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ledger) throw new Error(d?.error || "sin datos");
      setData(d);
      if (!statementId && d.statement?.id) {
        // Queda como sugerencia visual vía statements/statement del server;
        // no fijamos el id para no pelear con el selector hasta que el usuario elige otro.
      }
    } catch (e: any) {
      setMsg(e?.message || "No se pudo cargar el libro bancario.");
    } finally {
      setLoading(false);
    }
  }, [accountId, fromDay, toDay, statementId]);

  useEffect(() => {
    load();
  }, [load]);

  const entries: any[] = data?.ledger?.entries || [];
  const unassigned: any[] = data?.ledger?.unassigned || [];
  const statement = data?.statement || null;
  const suggestions: Record<string, any[]> = data?.suggestions || {};
  const closeInfo = data?.closeInfo || null;
  const entryByKey = useMemo(() => {
    const map = new Map<string, any>();
    for (const e of entries) map.set(`${e.sourceType}:${e.sourceId}`, e);
    return map;
  }, [entries]);

  const settlements: any[] = data?.settlements || [];
  const settlementsByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of settlements) {
      map.set(
        `settlement:${s.id}`,
        `Liquidación ${s.provider === "stripe" ? "Stripe" : "Mercado Pago"} · ${money(s.net)}`
      );
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const downloadHref = (format: "xlsx" | "csv") => {
    if (!accountId) return "#";
    const p = new URLSearchParams({ accountId, from: fromDay, to: toDay, format });
    if (statementId) p.set("statementId", statementId);
    return `/api/vendor/bank-reconciliation/report?${p.toString()}`;
  };

  async function handleImport(file: File) {
    setImporting(true);
    setMsg("");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("accountId", accountId);
      if (importOpening.trim()) form.set("openingBalance", importOpening.trim().replace(",", "."));
      if (importClosing.trim()) form.set("closingBalance", importClosing.trim().replace(",", "."));
      const res = await fetch("/api/vendor/bank-statements/import", { method: "POST", body: form });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) throw new Error(d?.error || "No se pudo importar el extracto.");
      setMsg(
        `Extracto importado: ${d.inserted} movimientos nuevos${d.skippedDuplicates ? ` (${d.skippedDuplicates} ya estaban)` : ""}.` +
          (d.warning ? ` ${d.warning}` : "")
      );
      if (d.statementId) setStatementId(d.statementId);
      else await load();
    } catch (e: any) {
      setMsg(e?.message || "No se pudo importar el extracto.");
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleSettlementImport(file: File) {
    setImportingSettlement(true);
    setMsg("");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("provider", settlementProvider);
      const res = await fetch("/api/vendor/bank-settlements/import", { method: "POST", body: form });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) throw new Error(d?.error || "No se pudieron importar las liquidaciones.");
      setMsg(
        `Liquidaciones importadas: ${d.inserted} nuevas${d.skippedDuplicates ? ` (${d.skippedDuplicates} ya estaban)` : ""}. El neto de cada una debe aparecer como crédito en el extracto del banco.`
      );
      await load();
    } catch (e: any) {
      setMsg(e?.message || "No se pudieron importar las liquidaciones.");
    } finally {
      setImportingSettlement(false);
      if (settlementFileRef.current) settlementFileRef.current.value = "";
    }
  }

  async function confirmMatch(lineId: string, sourceType: string, sourceId: string, confidence?: string) {
    setBusyLine(lineId);
    setMsg("");
    try {
      const res = await fetch("/api/vendor/bank-reconciliation/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lineId, sourceType, sourceId, confidence: confidence || "manual" }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) throw new Error(d?.error || "No se pudo conciliar.");
      await load();
    } catch (e: any) {
      setMsg(e?.message || "No se pudo conciliar.");
    } finally {
      setBusyLine(null);
    }
  }

  async function unlinkMatch(matchId: string) {
    setMsg("");
    try {
      const res = await fetch(`/api/vendor/bank-reconciliation/match/${matchId}`, { method: "DELETE" });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || "No se pudo deshacer.");
      await load();
    } catch (e: any) {
      setMsg(e?.message || "No se pudo deshacer.");
    }
  }

  async function toggleIgnore(lineId: string, ignore: boolean) {
    setBusyLine(lineId);
    try {
      const res = await fetch("/api/vendor/bank-reconciliation/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lineId, action: ignore ? "ignore" : "unignore" }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || "No se pudo guardar.");
      await load();
    } catch (e: any) {
      setMsg(e?.message || "No se pudo guardar.");
    } finally {
      setBusyLine(null);
    }
  }

  async function closeReconciliation() {
    if (!statement?.id) return;
    setMsg("");
    try {
      const res = await fetch(`/api/vendor/bank-statements/${statement.id}/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ closingBalance: statement.closing_balance ?? undefined }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) throw new Error(d?.error || "No se pudo cerrar.");
      setMsg("Conciliación cerrada: extracto y libro coinciden.");
      await load();
    } catch (e: any) {
      setMsg(e?.message || "No se pudo cerrar.");
    }
  }

  async function assignEntry(sourceType: string, sourceId: string, targetAccountId: string) {
    if (!targetAccountId) {
      setMsg("Elegí la cuenta a la que asignarlo.");
      return;
    }
    setMsg("");
    try {
      const res = await fetch("/api/vendor/bank-reconciliation/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: targetAccountId, items: [{ sourceType, sourceId }] }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) throw new Error(d?.error || "No se pudo asignar.");
      await load();
    } catch (e: any) {
      setMsg(e?.message || "No se pudo asignar.");
    }
  }

  async function handleManualMovement() {
    const amount = Number(movAmount.replace(",", "."));
    if (!(amount > 0)) {
      setMsg("Indicá un monto mayor a 0 para el movimiento manual.");
      return;
    }
    if (!movConcept.trim()) {
      setMsg("Indicá el concepto del movimiento manual.");
      return;
    }
    setMovBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/vendor/bank-movements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: movKind,
          amount,
          date: movDate || undefined,
          concept: movConcept.trim(),
          fromAccountId: movKind === "in" ? undefined : movFrom || undefined,
          toAccountId: movKind === "out" ? undefined : movTo || undefined,
        }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) throw new Error(d?.error || "No se pudo guardar el movimiento.");
      setMsg("Movimiento de cuenta registrado.");
      setMovOpen(false);
      setMovAmount("");
      setMovConcept("");
      await load();
    } catch (e: any) {
      setMsg(e?.message || "No se pudo guardar el movimiento.");
    } finally {
      setMovBusy(false);
    }
  }

  if (accounts.length === 0 && !loading) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-card p-5">
          <h2 className="font-display text-lg font-semibold">🏦 Bancos y conciliación</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Todavía no tenés cuentas bancarias cargadas. Cargá al menos una en Configuración → Pagos y entrega → “Cuentas para transferencias”.
          </p>
          <a href="/vendor/dashboard?tab=config" className="text-sm font-medium underline mt-2 inline-block">
            Ir a configurar cuentas →
          </a>
        </div>
      </div>
    );
  }

  const ledger = data?.ledger;
  const statementClosing = statement?.closing_balance != null ? Number(statement.closing_balance) : null;
  const difference = closeInfo ? closeInfo.difference : statementClosing != null && ledger ? Math.round((statementClosing - ledger.closingBalance) * 100) / 100 : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-semibold">🏦 Bancos y conciliación</h2>
          <p className="text-xs text-muted-foreground">Libro de cada cuenta con saldo corrido: bajás el Excel/CSV para conciliar a mano o importás el extracto y conciliás acá.</p>
        </div>
        <select
          value={accountId}
          onChange={(e) => {
            setAccountId(e.target.value);
            setStatementId("");
          }}
          className="h-10 rounded-md border border-input bg-background px-2 text-sm min-w-0"
          aria-label="Cuenta bancaria"
        >
          {accounts.map((a: any) => (
            <option key={a.id} value={a.id}>
              {a.label}
              {a.alias ? ` · ${a.alias}` : ""}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-md border border-input overflow-hidden">
          {(
            [
              ["mes", "Este mes"],
              ["mesAnterior", "Mes anterior"],
              ["30", "Últimos 30 días"],
              ["custom", "Personalizado"],
            ] as const
          ).map(([p, label]) => (
            <button
              key={p}
              type="button"
              onClick={() => applyPreset(p)}
              className={`px-2.5 py-2 text-xs font-medium ${preset === p ? "bg-primary text-primary-foreground" : "bg-background"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <input type="date" value={fromDay} onChange={(e) => { setPreset("custom"); setFromDay(e.target.value); }} className="h-9 rounded-md border border-input bg-background px-2 text-sm" aria-label="Desde" />
        <input type="date" value={toDay} onChange={(e) => { setPreset("custom"); setToDay(e.target.value); }} className="h-9 rounded-md border border-input bg-background px-2 text-sm" aria-label="Hasta" />
        <div className="flex gap-1.5 ml-auto">
          <a href={`/vendor/bancos/reporte?accountId=${encodeURIComponent(accountId)}&from=${fromDay}&to=${toDay}`} target="_blank" rel="noreferrer">
            <Button type="button" variant="outline" size="sm">🖨️ A4</Button>
          </a>
          <a href={downloadHref("xlsx")} target="_blank" rel="noreferrer">
            <Button type="button" variant="outline" size="sm">⭳ Excel</Button>
          </a>
          <a href={downloadHref("csv")} target="_blank" rel="noreferrer">
            <Button type="button" variant="outline" size="sm">⭳ CSV</Button>
          </a>
        </div>
      </div>

      {data && !data.ledger.egressesAttributed && (
        <p className="text-xs rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-3 py-2">
          ⚠️ Los gastos pagados por transferencia todavía no se pueden atribuir a una cuenta (falta la migración{" "}
          <span className="font-mono">migrate-bank-reconciliation.sql</span> en la base). El libro muestra igual todos los cobros ya atribuidos.
        </p>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        {[
          ["Saldo inicial", ledger ? money(ledger.openingBalance) : "—"],
          ["Ingresos", ledger ? money(ledger.totalCredits) : "—"],
          ["Egresos", ledger ? money(ledger.totalDebits) : "—"],
          ["Saldo final teórico", ledger ? money(ledger.closingBalance) : "—"],
          [
            "Según extracto",
            statementClosing != null
              ? `${money(statementClosing)}${difference != null ? ` (dif. ${money(difference)})` : ""}`
              : "Sin importar",
          ],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border bg-card p-3 min-w-0">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
            <p className="font-display text-base font-semibold truncate">{loading && !ledger ? "…" : value}</p>
          </div>
        ))}
      </div>

      {msg && <p className="text-sm rounded-lg border border-border bg-muted/40 px-3 py-2">{msg}</p>}

      {/* Libro */}
      <section className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 border-b border-border">
          <h3 className="text-sm font-semibold flex-1 min-w-0">Movimientos de la cuenta</h3>
          <Button type="button" variant="outline" size="sm" onClick={() => setMovOpen((v) => !v)}>
            ＋ Movimiento manual
          </Button>
        </div>
        {movOpen && (
          <div className="px-3 py-3 border-b border-border space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <select value={movKind} onChange={(e) => setMovKind(e.target.value as any)} className="h-10 rounded-md border border-input bg-background px-2 text-sm min-w-0" aria-label="Tipo de movimiento">
                <option value="in">Ingreso a una cuenta</option>
                <option value="out">Egreso de una cuenta</option>
                <option value="transfer">Traspaso entre cuentas</option>
              </select>
              <input type="number" inputMode="decimal" min="0" step="0.01" value={movAmount} onChange={(e) => setMovAmount(e.target.value)} placeholder="Monto $" className="h-10 rounded-md border border-input bg-background px-3 text-sm min-w-0" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="date" value={movDate} onChange={(e) => setMovDate(e.target.value)} className="h-10 rounded-md border border-input bg-background px-2 text-sm min-w-0" aria-label="Fecha" />
              <input type="text" value={movConcept} onChange={(e) => setMovConcept(e.target.value)} placeholder="Concepto (ej: comisión del banco, depósito de caja)" maxLength={200} className="h-10 rounded-md border border-input bg-background px-3 text-sm min-w-0" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              {movKind !== "in" && (
                <select value={movFrom} onChange={(e) => setMovFrom(e.target.value)} className="h-10 rounded-md border border-input bg-background px-2 text-sm min-w-0" aria-label="Cuenta de origen">
                  {accounts.map((a: any) => (
                    <option key={a.id} value={a.id}>Sale de: {a.label}</option>
                  ))}
                </select>
              )}
              {movKind !== "out" && (
                <select value={movTo} onChange={(e) => setMovTo(e.target.value)} className="h-10 rounded-md border border-input bg-background px-2 text-sm min-w-0" aria-label="Cuenta de destino">
                  {accounts.map((a: any) => (
                    <option key={a.id} value={a.id}>Entra a: {a.label}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setMovOpen(false)}>Cancelar</Button>
              <Button type="button" size="sm" onClick={handleManualMovement} disabled={movBusy}>{movBusy ? "Guardando…" : "Guardar movimiento"}</Button>
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="text-left text-xs text-muted-foreground border-b border-border">
                <th className="px-3 py-2 font-medium">Fecha</th>
                <th className="px-3 py-2 font-medium">Concepto</th>
                <th className="px-3 py-2 font-medium text-right">Débito</th>
                <th className="px-3 py-2 font-medium text-right">Crédito</th>
                <th className="px-3 py-2 font-medium text-right">Saldo</th>
                <th className="px-3 py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {loading && entries.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">Cargando libro…</td></tr>
              )}
              {!loading && entries.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">Sin movimientos de esta cuenta en el período.</td></tr>
              )}
              {entries.map((e: any) => (
                <tr key={`${e.sourceType}:${e.sourceId}:${e.date}`} className="border-b border-border/60 last:border-0">
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDay(e.date)}</td>
                  <td className="px-3 py-2 min-w-0">
                    <span className="font-medium">{e.concept}</span>
                    <span className="block text-xs text-muted-foreground truncate">{e.reference}{e.counterparty ? ` · ${e.counterparty}` : ""}</span>
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{Number(e.debit) > 0 ? money(e.debit) : "—"}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{Number(e.credit) > 0 ? money(e.credit) : "—"}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap font-medium">{money(e.balance)}</td>
                  <td className="px-3 py-2">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${chipClass[stateOf(e)]}`}>{stateOf(e)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Sin asignar */}
      {unassigned.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50/60 dark:bg-amber-950/20 p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold flex-1 min-w-0">⚠️ Sin asignar a una cuenta ({unassigned.length})</h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                const res = await fetch("/api/vendor/bank-reconciliation/assign", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ accountId, items: unassigned.map((e: any) => ({ sourceType: e.sourceType, sourceId: e.sourceId })) }),
                });
                const d = await res.json().catch(() => null);
                if (!res.ok || !d?.ok) setMsg(d?.error || "No se pudo asignar en lote.");
                else {
                  setMsg(`Se asignaron ${d.updated} movimientos a la cuenta elegida.`);
                  await load();
                }
              }}
            >
              Asignar todos a esta cuenta
            </Button>
          </div>
          <div className="space-y-1.5">
            {unassigned.slice(0, 12).map((e: any) => {
              const key = `${e.sourceType}:${e.sourceId}`;
              return (
                <div key={key} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2">
                  <span className="text-xs whitespace-nowrap">{fmtDay(e.date)}</span>
                  <span className="text-sm flex-1 min-w-[140px] truncate">
                    {e.concept} <span className="text-muted-foreground">· {e.reference}</span>
                  </span>
                  <span className="text-sm font-medium whitespace-nowrap">
                    {Number(e.credit) > 0 ? `+${money(e.credit)}` : `−${money(e.debit)}`}
                  </span>
                  <select
                    value={assignPick[key] || accountId}
                    onChange={(ev) => setAssignPick((p) => ({ ...p, [key]: ev.target.value }))}
                    className="h-8 rounded-md border border-input bg-background px-1.5 text-xs min-w-0"
                    aria-label="Cuenta destino"
                  >
                    {accounts.map((a: any) => (
                      <option key={a.id} value={a.id}>{a.label}</option>
                    ))}
                  </select>
                  <Button type="button" variant="outline" size="sm" onClick={() => assignEntry(e.sourceType, e.sourceId, assignPick[key] || accountId)}>
                    Asignar
                  </Button>
                </div>
              );
            })}
            {unassigned.length > 12 && <p className="text-xs text-muted-foreground">…y {unassigned.length - 12} más (todos salen en la descarga Excel, hoja “Sin asignar”).</p>}
          </div>
        </section>
      )}

      {/* Liquidaciones MP/Stripe */}
      <section className="rounded-xl border border-border bg-card">
        <div className="px-3 py-2.5 border-b border-border">
          <h3 className="text-sm font-semibold">Liquidaciones MP/Stripe</h3>
          <p className="text-[11px] text-muted-foreground">
            El procesador libera el dinero <span className="font-medium">neto</span> (bruto − comisiones) y recién ahí cae en tu cuenta
            bancaria: importá el reporte de Liberaciones/payouts y empatá cada neto contra el crédito del extracto acá abajo.
          </p>
        </div>
        <div className="p-3 space-y-2">
          {!data?.settlementsReady ? (
            <p className="text-sm text-muted-foreground">
              Para importar liquidaciones falta aplicar la migración{" "}
              <span className="font-mono">migrate-provider-settlements.sql</span> en la base. El resto de Bancos sigue igual.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input ref={settlementFileRef} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) handleSettlementImport(f); }} />
                <select value={settlementProvider} onChange={(e) => setSettlementProvider(e.target.value as any)} className="h-9 rounded-md border border-input bg-background px-2 text-sm" aria-label="Procesador">
                  <option value="mercadopago">Mercado Pago (Liberaciones)</option>
                  <option value="stripe">Stripe (payouts)</option>
                </select>
                <Button type="button" variant="outline" size="sm" onClick={() => settlementFileRef.current?.click()} disabled={importingSettlement}>
                  {importingSettlement ? "Importando…" : "📥 Importar liquidaciones"}
                </Button>
                {settlements.length > 0 && (
                  <span className="text-xs text-muted-foreground">
                    En el período: bruto {money(data?.settlementTotals?.gross)} − comisiones {money(data?.settlementTotals?.fees)} ={" "}
                    <span className="font-medium text-foreground">neto {money(data?.settlementTotals?.net)}</span>
                  </span>
                )}
              </div>
              {settlements.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin liquidaciones en el período elegido.</p>
              ) : (
                <div className="space-y-1.5">
                  {settlements.map((s: any) => {
                    const st = Number(s.matchedAmount || 0) >= Number(s.net || 0) - 0.01 && Number(s.net) > 0 ? "Conciliado" : Number(s.matchedAmount || 0) > 0 ? "Parcial" : "Pendiente";
                    return (
                      <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-2.5 py-2">
                        <span className="text-xs whitespace-nowrap">{fmtDay(s.releasedOn)}</span>
                        <span className="text-sm font-medium">{s.provider === "stripe" ? "Stripe" : "Mercado Pago"}</span>
                        <span className="text-xs text-muted-foreground">
                          bruto {money(s.gross)} − comisiones {money(s.fees)}
                        </span>
                        <span className="flex-1" />
                        <span className="text-sm font-semibold whitespace-nowrap">neto {money(s.net)}</span>
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${chipClass[st]}`}>{st}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {/* Importar + conciliar */}
      <section className="rounded-xl border border-border bg-card">
        <div className="px-3 py-2.5 border-b border-border">
          <h3 className="text-sm font-semibold">Conciliación contra el extracto</h3>
        </div>
        <div className="p-3 space-y-3">
          {!data?.statementsReady ? (
            <p className="text-sm text-muted-foreground">
              Para importar extractos falta aplicar la migración{" "}
              <span className="font-mono">migrate-bank-reconciliation.sql</span> en la base. Mientras tanto podés descargar el Excel/CSV y conciliar a mano.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input ref={fileRef} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) handleImport(f); }} />
                <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={importing}>
                  {importing ? "Importando…" : "📥 Importar extracto (CSV/Excel)"}
                </Button>
                <input value={importOpening} onChange={(e) => setImportOpening(e.target.value)} placeholder="Saldo inicial (opc.)" inputMode="decimal" className="h-9 w-36 rounded-md border border-input bg-background px-2 text-sm" aria-label="Saldo inicial del extracto" />
                <input value={importClosing} onChange={(e) => setImportClosing(e.target.value)} placeholder="Saldo final (opc.)" inputMode="decimal" className="h-9 w-36 rounded-md border border-input bg-background px-2 text-sm" aria-label="Saldo final del extracto" />
                {(data?.statements || []).length > 0 && (
                  <select value={statementId || statement?.id || ""} onChange={(e) => setStatementId(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm min-w-0" aria-label="Extracto importado">
                    {(data.statements as any[]).map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {fmtDay(s.period_from)}–{fmtDay(s.period_to)} {s.status === "closed" ? "· cerrada" : ""}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Columnas reconocidas: Fecha, Descripción y Débito/Crédito (o Importe con signo), Saldo opcional. Reimportar el mismo extracto no duplica líneas.
              </p>
            </>
          )}

          {statement && (
            <div className="space-y-2">
              {closeInfo && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
                  <span>
                    Del libro sin conciliar: <strong>{money(closeInfo.unmatchedBookNet)}</strong> · Del extracto sin conciliar:{" "}
                    <strong>{money(closeInfo.unmatchedLinesNet)}</strong>
                  </span>
                  <span className="flex-1" />
                  {String(statement.status) === "closed" ? (
                    <span className="text-emerald-700 dark:text-emerald-300 font-medium">✓ Conciliación cerrada</span>
                  ) : (
                    <Button type="button" size="sm" disabled={!closeInfo.canClose} onClick={closeReconciliation} title={closeInfo.canClose ? "" : "Quedan movimientos sin emparejar de un lado"}>
                      Cerrar conciliación
                    </Button>
                  )}
                </div>
              )}
              {(statement.lines || []).map((l: any) => {
                const amount = Number(l.credit) > 0 ? Number(l.credit) : Number(l.debit);
                const allocated = (l.matches || []).reduce((s: number, m: any) => s + Number(m.allocated || 0), 0);
                const lineState = l.ignored ? "Ignorada" : allocated >= amount - 0.01 && amount > 0 ? "Conciliado" : allocated > 0 ? "Parcial" : "Pendiente";
                const lineSuggestions = suggestions[l.id] || [];
                const manualOptions = entries.filter((e: any) => {
                  const eAmt = Number(e.credit) > 0 ? Number(e.credit) : Number(e.debit);
                  return Number(e.matchedAmount || 0) < eAmt - 0.01 && (Number(e.credit) > 0) === (Number(l.credit) > 0);
                });
                return (
                  <div key={l.id} className={`rounded-lg border border-border px-3 py-2 space-y-1.5 ${l.ignored ? "opacity-60" : ""}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs whitespace-nowrap">{fmtDay(l.date)}</span>
                      <span className="text-sm flex-1 min-w-[160px] truncate">{l.description}</span>
                      <span className="text-sm font-medium whitespace-nowrap">{Number(l.credit) > 0 ? `+${money(l.credit)}` : `−${money(l.debit)}`}</span>
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${chipClass[lineState] || chipClass.Pendiente}`}>{lineState}</span>
                      <Button type="button" variant="ghost" size="sm" onClick={() => toggleIgnore(l.id, !l.ignored)} disabled={busyLine === l.id}>
                        {l.ignored ? "Designorar" : "Ignorar"}
                      </Button>
                    </div>
                    {(l.matches || []).map((m: any) => {
                      const ent = entryByKey.get(`${m.sourceType}:${m.sourceId}`);
                      return (
                        <div key={m.matchId} className="flex flex-wrap items-center gap-2 text-xs pl-2">
                          <span className="text-emerald-700 dark:text-emerald-300">↳ {ent ? `${ent.reference} · ${ent.concept}` : settlementsByKey.get(`${m.sourceType}:${m.sourceId}`) || m.sourceType} ({money(m.allocated)})</span>
                          <button type="button" className="underline text-muted-foreground" onClick={() => unlinkMatch(m.matchId)}>
                            Deshacer
                          </button>
                        </div>
                      );
                    })}
                    {!l.ignored && lineState !== "Conciliado" && (
                      <div className="space-y-1.5 pl-2">
                        {lineSuggestions.map((s: any) => {
                          const ent = entryByKey.get(`${s.sourceType}:${s.sourceId}`);
                          return (
                            <div key={`${s.sourceType}:${s.sourceId}`} className="flex flex-wrap items-center gap-2 text-xs">
                              <span>
                                ◆ {ent ? `${ent.reference} · ${ent.concept} · ${money(Number(ent.credit) > 0 ? ent.credit : ent.debit)}` : settlementsByKey.get(`${s.sourceType}:${s.sourceId}`) || s.sourceType} ({s.reason})
                              </span>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busyLine === l.id}
                                onClick={() => confirmMatch(l.id, s.sourceType, s.sourceId, s.confidence)}
                              >
                                ✓ Confirmar
                              </Button>
                            </div>
                          );
                        })}
                        {manualOptions.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={manualPick[l.id] || ""}
                              onChange={(e) => setManualPick((p) => ({ ...p, [l.id]: e.target.value }))}
                              className="h-8 rounded-md border border-input bg-background px-1.5 text-xs min-w-0 flex-1"
                              aria-label="Elegir movimiento del libro"
                            >
                              <option value="">Elegir del libro…</option>
                              {manualOptions.slice(0, 30).map((e: any) => (
                                <option key={`${e.sourceType}:${e.sourceId}`} value={`${e.sourceType}:${e.sourceId}`}>
                                  {fmtDay(e.date)} · {e.reference} · {money(Number(e.credit) > 0 ? e.credit : e.debit)}
                                </option>
                              ))}
                            </select>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busyLine === l.id || !manualPick[l.id]}
                              onClick={() => {
                                const [st, sid] = (manualPick[l.id] || "").split(":");
                                if (st && sid) confirmMatch(l.id, st, sid, "manual");
                              }}
                            >
                              Vincular
                            </Button>
                          </div>
                        )}
                        {lineSuggestions.length === 0 && manualOptions.length === 0 && (
                          <p className="text-xs text-muted-foreground">Sin registro en Portal para esta línea: podés ignorarla o cargar el movimiento manual arriba.</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
