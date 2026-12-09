"use client";

/**
 * PosItemGrid — grilla densa de ítems para la vista Mostrador POS.
 * Solo re-presenta `LineItem[]`; no calcula ni persiste nada nuevo.
 * columnas `# / Código / Descripción / Cantidad / Unitario / Importe`.
 * fila activa (clic + ↑/↓ externo), scroll interno, `tabular-nums`, moneda.
 */
import { useEffect, useRef } from "react";
import { ProductImage } from "@/components/product-image";

export type PosLineItem = {
  product_id: string;
  variant_id?: string;
  name: string;
  price: number;
  qty: number;
  requires_prep: boolean;
  modifiers?: { group: string; label: string; price_mod: number }[];
  hasPromo: boolean;
  cashExcluded: boolean;
  packSize?: number;
  unit?: string;
  manual?: boolean;
  label?: boolean;
  _sig?: string;
};

function money(n: number) {
  return `$${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString("es-AR")}`;
}

// Pastel por producto (como el prototipo): color estable según el nombre.
const TILE_COLORS = [
  { bg: "#dcfce7", fg: "#166534" },
  { bg: "#fef9c3", fg: "#854d0e" },
  { bg: "#ffe4e6", fg: "#9f1239" },
  { bg: "#e0e7ff", fg: "#3730a3" },
  { bg: "#ffedd5", fg: "#9a3412" },
  { bg: "#ccfbf1", fg: "#115e59" },
];
function tileColorFor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length];
}

function lineTotal(i: PosLineItem) {
  return Math.round((Number(i.price) || 0) * (Number(i.qty) || 0) * 100) / 100;
}

export function PosItemGrid({
  items,
  selectedKey,
  keyOf,
  codeOf,
  imageOf,
  onSelect,
  onQtyDelta,
  onKg,
  onPesar,
  onRemove,
  kgReading,
}: {
  items: PosLineItem[];
  selectedKey: string | null;
  keyOf: (i: PosLineItem) => string;
  codeOf: (i: PosLineItem) => string;
  imageOf?: (i: PosLineItem) => string | null;
  onSelect: (key: string) => void;
  onQtyDelta: (key: string, delta: number) => void;
  onKg: (key: string, kg: number) => void;
  onPesar?: (key: string) => void;
  onRemove: (key: string) => void;
  kgReading?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll: al navegar con ↑/↓ (o al hacer clic), la fila activa queda
  // siempre visible dentro del scroll interno de la grilla.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !selectedKey) return;
    const row = Array.from(container.querySelectorAll<HTMLTableRowElement>("tr[data-line-key]")).find(
      (el) => el.dataset.lineKey === selectedKey
    );
    if (!row) return;
    const cr = container.getBoundingClientRect();
    const rr = row.getBoundingClientRect();
    if (rr.top < cr.top) container.scrollTop -= cr.top - rr.top;
    else if (rr.bottom > cr.bottom) container.scrollTop += rr.bottom - cr.bottom;
  }, [selectedKey, items]);

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        Tocá productos o escaneá un código para armar la venta
      </div>
    );
  }

  return (
    <div ref={containerRef} className="min-h-0 flex-1 overflow-auto rounded-xl border border-border bg-card">
      <table className="w-full border-collapse text-base leading-tight">
        <thead className="sticky top-0 z-10 bg-muted/60 text-[11px] uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="w-8 px-2 py-2 text-right font-semibold">#</th>
            <th className="w-24 px-2 py-2 text-left font-semibold">Código</th>
            <th className="px-2 py-2 text-left font-semibold">Descripción</th>
            <th className="w-32 px-2 py-2 text-right font-semibold">Cantidad</th>
            <th className="w-24 px-2 py-2 text-right font-semibold">Unitario</th>
            <th className="w-28 px-2 py-2 text-right font-semibold">Importe</th>
            <th className="w-8 px-2 py-2 text-right font-semibold" aria-label="Quitar"></th>
          </tr>
        </thead>
        <tbody>
          {items.map((i, idx) => {
            const key = keyOf(i);
            const active = key === selectedKey;
            const isKg = i.unit === "kg";
            const code = codeOf(i) || "—";
            const img = imageOf ? imageOf(i) : null;
            return (
              <tr
                key={key}
                data-line-key={key}
                aria-selected={active}
                title={active ? "Fila activa" : undefined}
                onClick={() => onSelect(key)}
                className={`cursor-pointer border-t border-border ${
                  active ? "bg-primary/5 shadow-[inset_4px_0_0_var(--color-primary)]" : "hover:bg-muted/50"
                }`}
              >
                <td className={`px-2 py-2 text-right tabular-nums ${active ? "font-bold text-primary" : "text-muted-foreground"}`}>
                  {active ? `▶ ${idx + 1}` : idx + 1}
                </td>
                <td className="px-2 py-2 font-mono text-[12px] text-muted-foreground break-all">{code}</td>
                <td className="px-2 py-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {img ? (
                      <ProductImage src={img} name={i.name} alt={i.name} className="h-10 w-10 shrink-0 rounded object-cover" />
                    ) : (
                      <span
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded text-sm font-bold"
                        style={{ backgroundColor: tileColorFor(i.name).bg, color: tileColorFor(i.name).fg }}
                        aria-hidden
                      >
                        {i.name.trim().charAt(0).toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="truncate font-medium">{i.name}</p>
                      <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                        {i.label && <span className="rounded bg-emerald-100 px-1.5 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">🏷️</span>}
                        {isKg && <span className="rounded bg-muted px-1.5">$/kg</span>}
                        {i.manual && <span className="rounded bg-muted px-1.5">manual</span>}
                        {(i.modifiers || []).length > 0 && (
                          <span className="truncate">{(i.modifiers || []).map((m) => m.label).join(", ")}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="px-2 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                  {isKg ? (
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.001"
                        value={i.qty}
                        onChange={(e) => onKg(key, Number(e.target.value))}
                        className="h-10 w-24 rounded-md border border-input bg-background px-1.5 text-center tabular-nums"
                        aria-label={`Peso en kilos de ${i.name}`}
                        data-kg-line={key}
                      />
                      <span className="text-[11px] text-muted-foreground">kg</span>
                      {onPesar && (
                        <button
                          type="button"
                          onClick={() => onPesar(key)}
                          disabled={kgReading}
                          className="h-10 rounded-md bg-primary/10 px-2.5 text-xs font-semibold text-primary hover:bg-primary/20"
                          title="Leer peso de la balanza"
                        >
                          {kgReading ? "…" : "Pesar"}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onQtyDelta(key, -1)}
                        className="h-[35px] w-[35px] rounded-md bg-muted hover:bg-accent"
                        aria-label="Restar"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        value={i.qty}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v > 0) onQtyDelta(key, v - i.qty);
                        }}
                        className="h-[35px] w-14 rounded-md border border-input bg-background text-center tabular-nums"
                        aria-label={`Cantidad de ${i.name}`}
                      />
                      <button
                        type="button"
                        onClick={() => onQtyDelta(key, 1)}
                        className="h-[35px] w-[35px] rounded-md bg-muted hover:bg-accent"
                        aria-label="Sumar"
                      >
                        +
                      </button>
                    </div>
                  )}
                </td>
                <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">
                  {money(i.price)}
                </td>
                <td className="px-2 py-2 text-right font-semibold tabular-nums">{money(lineTotal(i))}</td>
                <td className="px-2 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => onRemove(key)}
                    className="h-[35px] w-[35px] rounded-md text-muted-foreground hover:text-red-600 hover:bg-red-50 text-[20px] leading-none"
                    title={`Quitar ${i.name}`}
                    aria-label={`Quitar ${i.name}`}
                  >
                    ×
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
