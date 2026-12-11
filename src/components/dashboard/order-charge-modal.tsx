"use client";

import { useMemo, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { PaymentSplit, splitCoversTotal, splitPayload, type SplitRow } from "@/components/vendor/payment-split";
import { CashTender } from "@/components/vendor/cash-tender";
import { tenderState } from "@/lib/cash-tender";
import { BankAccountPickerModal } from "@/components/vendor/bank-account-picker";
import { bankAccountLabel, needsAccountPicker, type VendorBankAccount } from "@/lib/bank-accounts";
import { getActiveCashBoxId } from "@/lib/cash-boxes";
import type { SplitMethod } from "@/lib/order-payments";

type Props = {
  orderId: string;
  total: number;
  customerName?: string | null;
  pickupNumber?: number | null;
  bankAccounts?: VendorBankAccount[] | null;
  /** Carga el pedido en el Mostrador para agregar/quitar productos y volver. */
  onAdjustInPos?: () => void;
  onClose: () => void;
  /** Cobro registrado (el server ya pasó el pedido a entregado). */
  onCharged: (order: Record<string, unknown>) => void;
};

const SINGLE_METHODS: { key: SplitMethod; label: string }[] = [
  { key: "efectivo", label: "💵 Efectivo" },
  { key: "transferencia", label: "🏦 Transferencia" },
  { key: "tarjeta", label: "💳 Tarjeta" },
];

/**
 * "Cobrar y entregar" — cobro al retirar de un pedido de Mostrador armado sin
 * cobrar (`pay_at_pickup`). Registra el medio real (único o combinado, con
 * vuelto y cuenta destino) JUNTO con el pase a entregado: un solo PATCH
 * atómico al servidor. La Factura C se emite después desde el detalle con
 * el botón "Facturar" de siempre.
 */
export function OrderChargeModal({ orderId, total, customerName, pickupNumber, bankAccounts, onAdjustInPos, onClose, onCharged }: Props) {
  const [mode, setMode] = useState<"single" | "split">("single");
  const [method, setMethod] = useState<SplitMethod>("efectivo");
  const [tendered, setTendered] = useState("");
  const [splitRows, setSplitRows] = useState<SplitRow[]>([]);
  const [chosenAccountId, setChosenAccountId] = useState<string | null>(null);
  const [accountPickerOpen, setAccountPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const tot = Math.max(0, Number(total) || 0);
  const tender = tenderState(tendered, tot);
  const activeAccounts = useMemo(
    () => (bankAccounts || []).filter((a) => a.active !== false),
    [bankAccounts]
  );
  const singleAccount = activeAccounts.length === 1 ? activeAccounts[0] : null;
  const effectiveAccountId = chosenAccountId || singleAccount?.id || null;
  const chosenAccount = (bankAccounts || []).find((a) => a.id === effectiveAccountId) || null;
  const transferNeedsPicker = method === "transferencia" && mode === "single" && needsAccountPicker(bankAccounts);
  const splitOk = mode !== "split" || splitCoversTotal(splitRows, tot);
  const tenderOk = !(method === "efectivo" && mode === "single" && tender.touched && !tender.ok);
  const accountOk = !(transferNeedsPicker && !effectiveAccountId);
  const canConfirm = !busy && tot >= 0 && splitOk && tenderOk && accountOk;

  async function confirm() {
    if (!canConfirm) return;
    setBusy(true);
    setError("");
    const charge_on_complete =
      mode === "split"
        ? { payments: splitPayload(splitRows) }
        : {
            method,
            ...(method === "efectivo" && tender.ok ? { tendered: tender.amount } : {}),
            ...(method === "transferencia" && effectiveAccountId ? { bank_account_id: effectiveAccountId } : {}),
          };
    try {
      const res = await fetch(`/api/vendor/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // La caja activa de este dispositivo: el cobro se estampa ahí (multi-caja).
        body: JSON.stringify({
          status: "completed",
          charge_on_complete,
          ...(getActiveCashBoxId() ? { cashBoxId: getActiveCashBoxId() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        setError(data.error || "No se pudo registrar el cobro");
        setBusy(false);
        return;
      }
      onCharged((data.order || {}) as Record<string, unknown>);
    } catch {
      setError("Sin conexión: el cobro al retirar se registra online. Reintentá al recuperar la red.");
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="💰 Cobrar y entregar"
      zIndex={80}
      footer={
        <>
          <Button type="button" variant="outline" className="flex-1" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="button" className="flex-1" onClick={confirm} disabled={!canConfirm}>
            {busy ? "Cobrando…" : `Cobrar $${tot.toLocaleString("es-AR")} y entregar`}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {pickupNumber != null ? (
            <>
              Pedido <span className="font-semibold text-foreground">Nro. {pickupNumber}</span>
              {customerName ? <> · {customerName}</> : null} — se cobra al retirar.
            </>
          ) : (
            "Pedido armado sin cobrar — se cobra al retirar."
          )}
        </p>

        <div className="flex gap-1.5" role="radiogroup" aria-label="Tipo de cobro">
          <button
            type="button"
            role="radio"
            aria-checked={mode === "single"}
            onClick={() => setMode("single")}
            className={`flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === "single" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
            }`}
          >
            Medio único
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === "split"}
            onClick={() => setMode("split")}
            className={`flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === "split" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
            }`}
          >
            🪙 Combinado
          </button>
        </div>

        {mode === "single" ? (
          <>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Medio de pago">
              {SINGLE_METHODS.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  role="radio"
                  aria-checked={method === o.key}
                  onClick={() => setMethod(o.key)}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                    method === o.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {method === "efectivo" && (
              <CashTender total={tot} value={tendered} onChange={setTendered} disabled={busy} compact />
            )}
            {method === "transferencia" && transferNeedsPicker && (
              <button
                type="button"
                onClick={() => setAccountPickerOpen(true)}
                className="rounded-full border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-[11px] font-bold text-destructive hover:bg-destructive/20"
              >
                ⚠️ Elegir cuenta destino
              </button>
            )}
            {method === "transferencia" && !transferNeedsPicker && chosenAccount && (
              <div className="text-[11px] text-muted-foreground">🏦 {bankAccountLabel(chosenAccount)}</div>
            )}
            {method === "transferencia" && transferNeedsPicker && effectiveAccountId && chosenAccount && (
              <button
                type="button"
                onClick={() => setAccountPickerOpen(true)}
                className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
              >
                🏦 {bankAccountLabel(chosenAccount)} · cambiar
              </button>
            )}
          </>
        ) : (
          <PaymentSplit
            total={tot}
            rows={splitRows}
            onChange={setSplitRows}
            subject="el pedido"
            disabled={busy}
            compact
            accounts={bankAccounts || null}
          />
        )}

        {onAdjustInPos && (
          <Button
            type="button"
            variant="outline"
            className="w-full border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
            onClick={onAdjustInPos}
            disabled={busy}
          >
            🛒 Ajustar productos en Mostrador
          </Button>
        )}

        {error && (
          <p className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
        )}
        <p className="text-[11px] text-muted-foreground">
          Al confirmar, el pedido pasa a <strong>entregado</strong> y el cobro entra a la Caja de hoy. La Factura C (si
          corresponde) se emite desde el detalle con el botón Facturar.
        </p>
      </div>
      {accountPickerOpen && (
        <BankAccountPickerModal
          accounts={bankAccounts || []}
          open={accountPickerOpen}
          onClose={() => setAccountPickerOpen(false)}
          onPick={(acc) => {
            setChosenAccountId(acc.id);
            setAccountPickerOpen(false);
          }}
          title="¿A qué cuenta va la transferencia?"
          hint="La cuenta elegida queda registrada en el cobro y en los informes."
        />
      )}
    </Modal>
  );
}
