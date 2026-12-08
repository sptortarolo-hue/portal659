"use client";

/**
 * PosView — vista adicional "Mostrador POS" (densa/visual + atajos).
 *
 * NO agrega nada nuevo: reutiliza los mismos estados/handlers de `Mostrador`.
 * `scanAndCommandSlot` trae buscador/escáner + alta rápida y, en POS, la
 * referencia de teclas en lugar del catálogo de tarjetas; `orderFooter` ya
 * trae totales + cobro + pagos + fiscal + `BankAccountPickerModal`;
 * `saleDetailsFields` ya trae cliente. Aquí solo cambia la disposición
 * (densa, 2 columnas ~68/32, header + footer de estado).
 */
import type { ReactNode } from "react";
import { PosItemGrid, type PosLineItem } from "@/components/vendor/pos-item-grid";
import { ProductImage } from "@/components/product-image";

export type PosSale = {
  storeName: string | null;
  storeLogo: string | null;
  caja: { active: boolean; openedAt?: string | null; openedByName?: string | null; disponible?: number | null; requireOpenShift?: boolean } | null;
  cashierName: string | null;
  online: boolean;
  pendingSync: number;
  pendingPrints: number;
  items: PosLineItem[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  keyOf: (i: PosLineItem) => string;
  codeOf: (i: PosLineItem) => string;
  imageOf?: (i: PosLineItem) => string | null;
  onQtyDelta: (key: string, delta: number) => void;
  onKg: (key: string, kg: number) => void;
  onPesar?: (key: string) => void;
  onRemove: (key: string) => void;
  kgReading?: boolean;
  onDiscount: () => void;
  onChangeQty: () => void;
  /** Cobro QR de Mercado Pago (mismo flujo diferido que el botón del pie). */
  onChargeQr?: () => void;
  showQr?: boolean;
  qrDisabled?: boolean;
  /** Buscador/escáner + (en POS) referencia de teclas; en clásico, catálogo. */
  scanAndCommandSlot: ReactNode;
  saleDetailsFields: ReactNode;
  orderFooter: ReactNode;
};

function money(n: number | null | undefined) {
  return `$${(Number(n || 0)).toLocaleString("es-AR")}`;
}

export function PosView(s: PosSale) {
  const selIndex = s.selectedKey ? s.items.findIndex((i) => s.keyOf(i) === s.selectedKey) : -1;
  const sel = selIndex >= 0 ? s.items[selIndex] : undefined;

  return (
    <div className="flex h-[calc(100vh-7rem)] min-h-[420px] flex-col gap-3 overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          {s.storeLogo ? (
            <ProductImage src={s.storeLogo} name={s.storeName || ""} alt={s.storeName || ""} className="h-7 w-7 rounded object-cover" />
          ) : (
            <span className="h-7 w-7 rounded bg-muted" aria-hidden />
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{s.storeName || "Mostrador"}</p>
            <p className="truncate text-[11px] text-muted-foreground">
              Caja:{" "}
              {s.caja?.active
                ? `abierta${s.caja.openedByName ? ` · ${s.caja.openedByName}` : ""}${s.caja.disponible != null ? ` · disp. ${money(s.caja.disponible)}` : ""}`
                : s.caja?.requireOpenShift
                  ? "cerrada"
                  : "—"}
              {" · "}Cajero: {s.cashierName || "—"}
            </p>
          </div>
        </div>
        {s.showQr && s.onChargeQr && (
          <button
            type="button"
            onClick={s.onChargeQr}
            disabled={s.qrDisabled}
            className="h-11 flex-shrink-0 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
            title="Crear la venta y mostrar el QR de Mercado Pago para que el cliente pague"
          >
            💳 Cobrar QR
          </button>
        )}
      </header>

      <div className="flex min-h-0 flex-1 gap-3">
        <section className="flex min-w-0 flex-[7] flex-col gap-2">
          <PosItemGrid
            items={s.items}
            selectedKey={s.selectedKey}
            keyOf={s.keyOf}
            codeOf={s.codeOf}
            imageOf={s.imageOf}
            onSelect={s.onSelect}
            onQtyDelta={s.onQtyDelta}
            onKg={s.onKg}
            onPesar={s.onPesar}
            onRemove={(key) => s.onRemove(key)}
            kgReading={s.kgReading}
          />
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-card px-2 py-1.5">
            <span className="mr-1 truncate text-[11px] text-muted-foreground">
              {sel ? `Fila activa #${selIndex + 1} de ${s.items.length}: ${sel.name}` : "Ningún ítem seleccionado"}
            </span>
            <button type="button" onClick={() => sel && s.onRemove(s.selectedKey!)} disabled={!sel} className="rounded-lg bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-accent disabled:opacity-40">
              Quitar <span className="opacity-60">Supr</span>
            </button>
            <button type="button" onClick={s.onDiscount} className="rounded-lg bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-accent">
              Descuento <span className="opacity-60">F3</span>
            </button>
            <button type="button" onClick={s.onChangeQty} disabled={!sel || sel.unit === "kg"} className="rounded-lg bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-accent disabled:opacity-40">
              Cantidad <span className="opacity-60">+ −</span>
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">{s.scanAndCommandSlot}</div>
        </section>

        <aside className="flex min-w-0 flex-[3] flex-col gap-2 overflow-auto">
          <div className="rounded-xl border border-border bg-card p-3">{s.saleDetailsFields}</div>
          <div className="rounded-xl border border-border bg-card p-3">{s.orderFooter}</div>
        </aside>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-1.5 text-[11px] text-muted-foreground">
        <span>Caja: {s.caja?.active ? "abierta" : s.caja?.requireOpenShift ? "cerrada" : "—"}</span>
        <span>Cajero: {s.cashierName || "—"}</span>
        <span>{s.online ? "🟢 En línea" : "🔴 Sin conexión"}{s.pendingSync > 0 ? ` · ${s.pendingSync} pend.` : ""}{s.pendingPrints > 0 ? ` · ${s.pendingPrints} impr.` : ""}</span>
      </footer>
    </div>
  );
}
