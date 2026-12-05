"use client";

/**
 * PosProductSearch — búsqueda por nombre inline de Mostrador POS.
 * Reemplaza la referencia de teclas SOLO mientras hay query (sin query se
 * muestra `PosShortcutsReference`). No reintroduce tarjetas ni O(n²):
 * `rows` viene ya filtrado/paginado por `searchIndex` en `mostrador.tsx`.
 */
import {
  PosProductSearchResults,
  type PosSearchProduct,
  type PosSearchVariant,
} from "@/components/vendor/pos-product-search-results";

export function PosProductSearch({
  query,
  rows,
  total,
  variantsMap,
  selectedIndex,
  onPick,
  onHighlight,
}: {
  query: string;
  /** Hasta 30 filas (recorte visual). */
  rows: PosSearchProduct[];
  /** Total real de resultados en memoria (para el contador). */
  total: number;
  variantsMap: Record<string, PosSearchVariant[]>;
  selectedIndex: number;
  onPick: (p: PosSearchProduct) => void;
  onHighlight: (index: number) => void;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-2.5" aria-label="Búsqueda de productos por nombre">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h3 className="truncate text-xs font-semibold">Resultados para «{query}»</h3>
        <span className="flex-shrink-0 text-[10px] text-muted-foreground">
          {total} {total === 1 ? "resultado" : "resultados"}
          {rows.length < total ? ` · mostrando ${rows.length}` : ""}
        </span>
      </div>
      <PosProductSearchResults
        rows={rows}
        variantsMap={variantsMap}
        selectedIndex={selectedIndex}
        onPick={onPick}
        onHighlight={onHighlight}
      />
      <p className="mt-1.5 text-[10px] text-muted-foreground">
        ↑↓ elegir · Enter agregar · Esc limpiar
        {total === 0 ? " · Enter para crear el producto" : ""}
      </p>
    </section>
  );
}
