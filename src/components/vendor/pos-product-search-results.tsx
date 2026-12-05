"use client";

/**
 * PosProductSearchResults — filas compactas de productos encontrados por
 * nombre/código (NO tarjetas `ProductPickCard`). Compartido por la búsqueda
 * por nombre inline de Mostrador POS y por `PosPriceCheck` (F5, solo lectura).
 * Solo re-presenta datos ya cargados; no calcula ni persiste nada nuevo.
 */
import { useEffect, useRef } from "react";

export type PosSearchVariant = {
  id: string;
  color: string;
  talle: string;
  price: number;
  promo: number | null;
  stock: number;
  sku?: string | null;
};

export type PosSearchProduct = {
  id: string;
  name: string;
  price: number;
  promo_price: number | null;
  available?: boolean;
  category?: string | null;
  sku?: string | null;
  scale_plu?: string | null;
  pack_size?: number | null;
  unit?: string | null;
};

function money(n: number) {
  return `$${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString("es-AR")}`;
}

export function PosProductSearchResults({
  rows,
  variantsMap,
  selectedIndex = -1,
  onPick,
  onHighlight,
}: {
  rows: PosSearchProduct[];
  variantsMap: Record<string, PosSearchVariant[]>;
  /** Fila resaltada (↑/↓). -1 = sin resaltar (solo lectura). */
  selectedIndex?: number;
  /** Agregar a la venta. Si falta, es solo lectura (F5). */
  onPick?: (p: PosSearchProduct) => void;
  onHighlight?: (index: number) => void;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list || selectedIndex < 0) return;
    const row = list.querySelector<HTMLElement>(`[data-search-index="${selectedIndex}"]`);
    if (!row) return;
    const cr = list.getBoundingClientRect();
    const rr = row.getBoundingClientRect();
    if (rr.top < cr.top) list.scrollTop -= cr.top - rr.top;
    else if (rr.bottom > cr.bottom) list.scrollTop += rr.bottom - cr.bottom;
  }, [selectedIndex, rows]);

  if (rows.length === 0) {
    return <p className="py-4 text-center text-xs text-muted-foreground">Sin resultados</p>;
  }

  return (
    <div ref={listRef} className="max-h-72 space-y-1 overflow-auto" role="listbox" aria-label="Productos encontrados">
      {rows.map((p, idx) => {
        const pack = Number.isInteger(Number(p.pack_size)) && Number(p.pack_size) >= 2 ? Math.floor(Number(p.pack_size)) : 1;
        const base = Number(p.promo_price ?? p.price);
        const unit = pack > 1 ? base / pack : base;
        const vs = variantsMap[p.id] || [];
        const active = idx === selectedIndex;
        const code = p.sku || p.scale_plu || "";
        const rowClass = active
          ? "bg-primary/10 outline outline-2 outline-[var(--color-accent)]"
          : "border-border bg-background/40 hover:bg-muted/50";
        const content = (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className={`min-w-0 truncate text-sm font-medium ${active ? "text-primary" : ""}`}>
                {active ? "▶ " : ""}
                {p.name}
              </span>
              <span className="flex flex-shrink-0 items-center gap-1.5 tabular-nums text-sm font-semibold">
                {p.promo_price != null && <span className="text-xs font-normal text-muted-foreground line-through">{money(Number(p.price))}</span>}
                {money(base)}
                {p.unit === "kg" ? " /kg" : ""}
                {onPick && (
                  <span className="rounded-md bg-[var(--color-primary)]/15 px-1.5 py-0.5 text-[11px] font-bold text-[var(--color-primary)]" aria-hidden>
                    ＋
                  </span>
                )}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {p.category ? `${p.category} · ` : ""}
              {code ? `cód ${code}` : ""}
              {pack > 1 ? ` · pack x${pack} · c/u ${money(unit)}` : ""}
            </p>
            {vs.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {vs.slice(0, 12).map((v) => (
                  <span key={v.id} className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                    {[v.color, v.talle].filter(Boolean).join(" · ") || "Único"}: {money(v.promo ?? v.price)}
                  </span>
                ))}
              </div>
            )}
          </>
        );
        return onPick ? (
          <button
            key={p.id}
            type="button"
            data-search-index={idx}
            aria-selected={active}
            onClick={() => onPick(p)}
            onMouseEnter={() => onHighlight?.(idx)}
            className={`w-full rounded-lg border px-2.5 py-2 text-left ${rowClass}`}
          >
            {content}
          </button>
        ) : (
          <div key={p.id} data-search-index={idx} aria-selected={active} className={`rounded-lg border px-2.5 py-2 ${rowClass}`}>
            {content}
          </div>
        );
      })}
    </div>
  );
}
