"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { Card } from "@/components/panel-ui";
import { parseMonto } from "@/lib/cash-tender";
import {
  OPENING_BALANCE_MIGRATION,
  openingDateLabel,
  openingTotals,
  type OpeningBalanceRow,
} from "@/lib/opening-balance";

type OpeningRow = OpeningBalanceRow & {
  created_at?: string | null;
  updated_at?: string | null;
  updated_by_name?: string | null;
};

type OpeningAccount = {
  id: string;
  label: string;
  alias: string | null;
  cbu: string | null;
  active: boolean;
};

type OpeningData = {
  configured: boolean;
  rows: OpeningRow[];
  cash: number;
  bank: number;
  total: number;
  created_at: string | null;
  updated_at: string | null;
  updated_by_name: string | null;
  accounts: OpeningAccount[];
  migration: string | null;
};

const EMPTY: OpeningData = {
  configured: false,
  rows: [],
  cash: 0,
  bank: 0,
  total: 0,
  created_at: null,
  updated_at: null,
  updated_by_name: null,
  accounts: [],
  migration: null,
};

function money(n: number | null | undefined): string {
  return `$${Number(n || 0).toLocaleString("es-AR")}`;
}

/** Una línea del modal (cuenta + monto tipeado). */
type BankLine = { key: string; account_id: string | null; label: string; amount: string };

function useOpeningBalance() {
  const [data, setData] = useState<OpeningData>(EMPTY);
  const [loading, setLoading] = useState(true);
  // Falló la lectura: no se ofrece la carga (nunca un falso "falta el saldo").
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    // Todo el setState va DESPUÉS del primer await: nada síncrono en el
    // cuerpo (evita renders en cascada al montar).
    let res: Response | null = null;
    try {
      res = await fetch("/api/vendor/opening-balance", { cache: "no-store" });
    } catch {
      res = null;
    }
    const d = res ? await res.json().catch(() => null) : null;
    setFailed(!res || !res.ok);
    if (res?.ok && d) setData({ ...EMPTY, ...d });
    else setData({ ...EMPTY, migration: OPENING_BALANCE_MIGRATION });
    setLoading(false);
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);
  return { data, loading, failed, refresh };
}

/** Líneas del modal derivadas de los datos (sin efecto: se precargan al montar). */
function bankLinesFrom(data: OpeningData): BankLine[] {
  const lines: BankLine[] = data.accounts.map((a) => ({
    key: a.id,
    account_id: a.id,
    label: a.label,
    amount: String(data.rows.find((r) => r.bank_account_id === a.id)?.amount ?? ""),
  }));
  for (const r of data.rows) {
    if (r.kind !== "banco" || r.bank_account_id) continue;
    lines.push({ key: `free-${r.id}`, account_id: null, label: r.label, amount: String(r.amount) });
  }
  if (lines.length === 0) lines.push({ key: "free-new", account_id: null, label: "", amount: "" });
  return lines;
}

/** Efectivo precargado: "" si no cargó nada, el monto guardado si sí. */
function cashTextFrom(data: OpeningData): string {
  const cashRow = data.rows.find((r) => r.kind === "efectivo");
  if (!cashRow) return "";
  return cashRow.amount > 0 ? String(cashRow.amount) : "0";
}

/** Montos a mandar: cuenta con monto cargado / fila libre con monto. */
function payloadFrom(cashText: string, banks: BankLine[]) {
  const banksPayload: { account_id?: string; label?: string; amount: number }[] = [];
  for (const b of banks) {
    if (b.amount.trim() === "") continue;
    if (b.account_id) banksPayload.push({ account_id: b.account_id, amount: parseMonto(b.amount) });
    else banksPayload.push({ label: b.label.trim(), amount: parseMonto(b.amount) });
  }
  return { cash: cashText.trim() === "" ? null : parseMonto(cashText), banks: banksPayload };
}

function OpeningBalanceModal({
  onClose,
  data,
  onSaved,
}: {
  onClose: () => void;
  data: OpeningData;
  onSaved: () => void;
}) {
  const [cashText, setCashText] = useState(() => cashTextFrom(data));
  const [banks, setBanks] = useState<BankLine[]>(() => bankLinesFrom(data));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const editing = data.configured;

  const total = openingTotals([
    ...(cashText.trim() !== "" ? [{ kind: "efectivo" as const, bank_account_id: null, label: "Efectivo", amount: parseMonto(cashText) }] : []),
    ...banks
      .filter((b) => b.amount.trim() !== "")
      .map((b) => ({
        kind: "banco" as const,
        bank_account_id: b.account_id,
        label: b.label || "Banco",
        amount: parseMonto(b.amount),
      })),
  ]);

  async function save() {
    setErr(null);
    if (!editing && typeof window !== "undefined") {
      const ok = window.confirm(
        "Vas a cargar el saldo con el que arrancaste. Después podés corregirlo, pero queda registrado quién y cuándo. ¿Continuar?"
      );
      if (!ok) return;
    } else if (editing && typeof window !== "undefined") {
      const ok = window.confirm("¿Corregir el saldo de inicio? Queda registrado quién y cuándo.");
      if (!ok) return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/vendor/opening-balance", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadFrom(cashText, banks)),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) {
        setErr(d?.error || "No se pudo guardar el saldo de inicio");
        return;
      }
      onSaved();
      onClose();
    } catch {
      setErr("Error de red");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title={editing ? "Corregir el saldo de inicio" : "Saldo de inicio de actividades"}
      size="md"
      footer={
        <div className="flex gap-2">
          <Button variant="outline" size="sm" className="flex-1" onClick={() => onClose()} disabled={busy}>
            Cancelar
          </Button>
          <Button size="sm" className="flex-1" onClick={save} disabled={busy}>
            {busy ? "Guardando…" : editing ? "Guardar corrección" : "Guardar saldo de inicio"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">
          Es la foto del día que empezaste a operar con Portal 659: la plata que tenías en la caja y en el banco.
          No se suma a las ventas ni al cierre de caja: es el punto de partida histórico que muestra el panel.
        </p>

        <div>
          <Label>Efectivo en caja</Label>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-sm text-muted-foreground">$</span>
            <Input
              value={cashText}
              onChange={(e) => setCashText(e.target.value)}
              inputMode="decimal"
              placeholder="0"
            />
          </div>
          <p className="mt-1 text-[10px] text-muted-foreground">
            Lo que había en el cajón ese día (fondo de la caja).
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label>Plata en el banco (transferencias)</Label>
            {banks.length === 0 && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px]"
                onClick={() => setBanks((v) => [...v, { key: `free-${Date.now()}`, account_id: null, label: "", amount: "" }])}
              >
                ＋ Sumar cuenta
              </Button>
            )}
          </div>
          {banks.filter((b) => b.account_id).length === 0 && (
            <p className="text-[11px] text-muted-foreground">
              Todavía no cargaste cuentas en Configuración → Pagos. Podés anotar acá la plata del banco con un
              nombre propio.
            </p>
          )}
          {banks.map((b, i) => {
            const account = b.account_id ? data.accounts.find((a) => a.id === b.account_id) : null;
            return (
              <div key={b.key} className="rounded-lg border border-border p-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold min-w-0 break-words">
                    🏦 {account ? account.label : "Cuenta"}
                  </span>
                  {banks.length > 1 && (
                    <button
                      className="text-[11px] text-muted-foreground hover:text-destructive"
                      onClick={() => setBanks((v) => v.filter((x) => x.key !== b.key))}
                    >
                      Quitar
                    </button>
                  )}
                </div>
                {!account && (
                  <Input
                    className="h-8 text-xs"
                    value={b.label}
                    onChange={(e) =>
                      setBanks((v) => v.map((x) => (x.key === b.key ? { ...x, label: e.target.value } : x)))
                    }
                    placeholder="Nombre de la cuenta (ej: Banco Nación)"
                    maxLength={60}
                  />
                )}
                {account && (account.alias || account.cbu) && (
                  <p className="text-[10px] text-muted-foreground break-all">
                    {[account.alias && `Alias: ${account.alias}`, account.cbu && `CBU: ${account.cbu}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">$</span>
                  <Input
                    className="h-8"
                    value={b.amount}
                    onChange={(e) =>
                      setBanks((v) => v.map((x) => (x.key === b.key ? { ...x, amount: e.target.value } : x)))
                    }
                    inputMode="decimal"
                    placeholder={i === 0 ? "0" : "0"}
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2 text-sm">
          <span className="font-medium">Total con el que arrancaste</span>
          <span className="font-display text-lg font-bold tabular-nums">{money(total.total)}</span>
        </div>
        <p className="text-[10px] text-muted-foreground tabular-nums">
          Efectivo {money(total.cash)} · Banco {money(total.bank)}
        </p>

        {err && <p className="text-xs text-red-600">{err}</p>}
      </div>
    </Modal>
  );
}

/**
 * Card de Hoy: aparece UNA sola vez, hasta que el comercio carga su
 * saldo de inicio. Después se ve de solo lectura en Caja.
 */
export function OpeningBalanceCard({
  isPreview = false,
  isStaffMember = false,
}: {
  isPreview?: boolean;
  isStaffMember?: boolean;
}) {
  const { data, loading, failed, refresh } = useOpeningBalance();
  // "Ahora no" se recuerda por navegador (no es dato del comercio).
  const [dismissed, setDismissed] = useState(() => {
    try {
      return window.localStorage.getItem("portal659:opening-balance-dismissed") === "1";
    } catch {
      return false;
    }
  });
  const [open, setOpen] = useState(false);

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem("portal659:opening-balance-dismissed", "1");
    } catch {
      /* noop */
    }
  }

  const ready =
    !loading && !failed && data.migration === null && !data.configured && !isPreview && !isStaffMember && !dismissed;
  if (!ready) return null;

  return (
    <>
      <Card className="p-4 border-primary/30">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <p className="font-medium text-sm">💼 Cargá tu saldo de inicio</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              La plata con la que arrancaste: efectivo en caja y saldo en el banco, discriminado. Se hace una sola
              vez y queda como punto de partida.
            </p>
          </div>
          <Button size="sm" className="h-8 text-xs" onClick={() => setOpen(true)}>
            Cargar saldo inicial
          </Button>
          <button
            onClick={dismiss}
            className="text-xs text-muted-foreground hover:text-foreground"
            aria-label="Ocultar"
          >
            ✕
          </button>
        </div>
      </Card>
      {open && <OpeningBalanceModal onClose={() => setOpen(false)} data={data} onSaved={refresh} />}
    </>
  );
}

/**
 * Bloque de solo lectura de Caja: el saldo de inicio guardado (o el
 * botón para cargarlo la primera vez). No participa del arqueo ni de
 * los cierres: es histórico.
 */
export function OpeningBalanceSection({ canEdit = true }: { canEdit?: boolean }) {
  const { data, loading, refresh } = useOpeningBalance();
  const [open, setOpen] = useState(false);

  // Sin migración no se muestra nada (la caja funciona igual).
  if (!loading && data.migration) return null;
  if (loading) {
    return <p className="text-xs text-muted-foreground">Cargando saldo de inicio…</p>;
  }

  return (
    <>
      <div className="border border-border rounded-xl bg-card overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-medium">💼 Saldo de inicio de actividades</span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
              Histórico
            </span>
          </div>
          {data.configured && canEdit && (
            <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setOpen(true)}>
              Corregir
            </Button>
          )}
        </div>
        <div className="px-4 py-3 space-y-1.5">
          {!data.configured ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Todavía no cargaste con cuánto arrancaste (efectivo + banco). Lo ves en Hoy, o cargalo desde acá.
              </p>
              <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setOpen(true)}>
                Cargar saldo inicial
              </Button>
            </div>
          ) : (
            <>
              {data.rows.map((r) => (
                <div key={r.id ?? r.label} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate text-muted-foreground">
                    {r.kind === "efectivo" ? "Efectivo en caja" : r.label || "Banco"}
                  </span>
                  <span className="font-medium tabular-nums">{money(r.amount)}</span>
                </div>
              ))}
              <div className="flex items-center justify-between gap-3 border-t border-border pt-1.5 text-sm">
                <span className="font-medium">Total con el que arrancaste</span>
                <span className="font-display text-base font-bold tabular-nums">{money(data.total)}</span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {data.created_at && <>Cargado el {openingDateLabel(data.created_at)}</>}
                {data.updated_at && (
                  <>
                    {" · corregido el "}
                    {openingDateLabel(data.updated_at)}
                    {data.updated_by_name && <> por {data.updated_by_name}</>}
                  </>
                )}
                {" · no suma a las ventas ni al cierre de caja."}
              </p>
            </>
          )}
        </div>
      </div>
      {open && <OpeningBalanceModal onClose={() => setOpen(false)} data={data} onSaved={refresh} />}
    </>
  );
}