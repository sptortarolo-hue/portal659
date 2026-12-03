"use client";

/**
 * PosPriceCheck — "F5 Ver precio". Solo lectura sobre datos ya cargados
 * (`products` + `variantsMap` + `promo_price` + `pack`). No toca `items`,
 * no crea nada, no llama al servidor.
 */
import { useMemo, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";

type Variant = { id: string; color: string; talle: string; price: number; promo: number | null; stock: number; sku?: string | null };
type Prod = {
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

export function PosPriceCheck({
  open,
  onClose,
  products,
  variantsMap,
}: {
  open: boolean;
  onClose: () => void;
  products: Prod[];
  variantsMap: Record<string, Variant[]>;
}) {
  const [q, setQ] = useState("");
  const results = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = products.filter((p) => p.available !== false);
    if (!query) return list.slice(0, 30);
    return list
      .filter(
        (p) =>
          p.name.toLowerCase().includes(query) ||
          (p.sku || "").toLowerCase() === query ||
          (p.sku || "").toLowerCase().includes(query) ||
          (p.scale_plu || "").toLowerCase().includes(query) ||
          (variantsMap[p.id] || []).some((v) => (v.sku || "").toLowerCase() === query)
      )
      .slice(0, 30);
  }, [q, products, variantsMap]);

  if (!open) return null;

  return (
    <Modal open onClose={onClose} title="F5 · Ver precio" size="sm" zIndex={85}>
      <div className="space-y-2">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Código / SKU / nombre…"
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
        />
        <div className="max-h-72 space-y-1 overflow-auto">
          {results.map((p) => {
            const pack = Number.isInteger(Number(p.pack_size)) && Number(p.pack_size) >= 2 ? Math.floor(Number(p.pack_size)) : 1;
            const base = Number(p.promo_price ?? p.price);
            const unit = pack > 1 ? base / pack : base;
            const vs = variantsMap[p.id] || [];
            return (
              <div key={p.id} className="rounded-lg border border-border px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{p.name}</span>
                  <span className="tabular-nums text-sm font-semibold">
                    {p.promo_price != null && <span className="mr-1 text-xs text-muted-foreground line-through">{money(Number(p.price))}</span>}
                    {money(base)}
                    {p.unit === "kg" ? " /kg" : ""}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {p.category ? `${p.category} · ` : ""}
                  {p.sku ? `cód ${p.sku}` : ""}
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
              </div>
            );
          })}
          {results.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">Sin resultados</p>}
        </div>
        <Button type="button" variant="outline" className="w-full" onClick={onClose}>
          Cerrar
        </Button>
      </div>
    </Modal>
  );
}
