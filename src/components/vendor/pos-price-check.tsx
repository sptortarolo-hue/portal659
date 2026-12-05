"use client";

/**
 * PosPriceCheck — "F5 Ver precio". Solo lectura sobre datos ya cargados
 * (`products` + `variantsMap` + `promo_price` + `pack`). No toca `items`,
 * no crea nada, no llama al servidor. Reutiliza `PosProductSearchResults`
 * (las mismas filas compactas de la búsqueda por nombre inline de POS).
 */
import { useMemo, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { PosProductSearchResults } from "@/components/vendor/pos-product-search-results";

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
        <PosProductSearchResults rows={results} variantsMap={variantsMap} />
        <Button type="button" variant="outline" className="w-full" onClick={onClose}>
          Cerrar
        </Button>
      </div>
    </Modal>
  );
}
