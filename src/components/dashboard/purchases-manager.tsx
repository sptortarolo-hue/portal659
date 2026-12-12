"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { apiJson, getJson } from "@/components/dashboard/shared";
import { CategorySelect, type CategoryOption } from "@/components/dashboard/category-select";
import { ItemPicker, buildItemRows } from "@/components/dashboard/item-picker";
import { normSearch } from "@/lib/search-match";
import { Modal } from "@/components/ui/modal";
import { ProductImage } from "@/components/product-image";
import type { Ingredient, Supplier } from "@/types/database";
import {
  LINE_UNITS,
  RECEIPT_TYPE_LABEL,
  RECEIPT_TYPE_OPTIONS,
  formatMoney,
  unitFactor,
  type IngredientUnit,
} from "@/lib/costing";

// ---------------------------------------------------------------------------
// Compras: formulario de carga rápida (proveedor + líneas con costo neto).
// Al guardar, cada insumo actualiza su costo al ÚLTIMO precio (la API).
// ---------------------------------------------------------------------------
type BuyLine = {
  key: number;
  kind: "ing" | "prod" | "var";
  ingredient_id: string;
  product_id: string;
  variant_id: string;
  qty: string;
  unit: string;
  unit_cost: string;
  total_paid: string;
  expires_at: string;
  skip?: boolean;
  extracted?: {
    description: string;
    unit_price: number;
    unit: string;
    unit_price_net?: number;
    unit_price_total?: number;
    iva_discriminado?: boolean;
  };
};

/** Mezcla lo creado en el momento con la lista del padre, sin duplicar IDs. */
function mergeById<T extends { id: string }>(base: T[], extra: T[]): T[] {
  if (extra.length === 0) return base;
  const ids = new Set(base.map((x) => x.id));
  return [...base, ...extra.filter((x) => !ids.has(x.id))];
}

/** Ítem recién creado desde la compra (para seleccionarlo automáticamente). */
type CreatedItem =
  | { kind: "ing"; item: Ingredient }
  | { kind: "prod"; item: { id: string; name: string; cost_last?: number | null; stock?: number | null } }
  | { kind: "var"; item: { id: string; product_id: string; color: string; talle: string; price: number; stock: number; cost_last?: number | null } };

/** Aviso post-compra: productos/variantes con lista de margen cuyo costo cambió. */
type CostProposalList = {
  listId: string;
  listName: string;
  rule: string;
  pct: number;
  count: number;
  items: { id: string; kind: "product" | "variant"; name: string; oldCost: number | null; newCost: number }[];
};

// ---------------------------------------------------------------------------
// Crear insumo / producto / variante SIN salir de la compra (estilo proveedor).
// Un sheet con los campos mínimos: al guardar, el ítem queda seleccionado
// en la línea y se sigue con cantidad y costo.
// ---------------------------------------------------------------------------
function QuickCreateSheet({
  kind,
  products,
  initial,
  supplierId,
  supplierName,
  lists = [],
  categories = [],
  onCategoryCreated,
  onClose,
  onCreated,
}: {
  kind: BuyLine["kind"];
  products: { id: string; name: string }[];
  initial?: { name: string; cost: string; unit: string };
  supplierId?: string | null;
  supplierName?: string;
  lists?: { id: string; name: string }[];
  categories?: CategoryOption[];
  onCategoryCreated?: (category: CategoryOption) => void;
  onClose: () => void;
  onCreated: (created: CreatedItem) => void;
}) {
  // Insumo.
  const initUnit = initial?.unit || "";
  const [name, setName] = useState(initial?.name || "");
  const [baseUnit, setBaseUnit] = useState(
    kind === "ing" ? (["g", "ml", "u"].includes(initUnit) ? initUnit : "g") : "g"
  );
  const [cost, setCost] = useState(initial?.cost || "");
  const [waste, setWaste] = useState("0");
  const [buyPrice, setBuyPrice] = useState("");
  const [buyQty, setBuyQty] = useState("");
  // Producto.
  const [price, setPrice] = useState("");
  const [unit, setUnit] = useState(initUnit === "kg" ? "kg" : "unidad");
  // Lista de margen elegida al crear el producto (decisión del usuario).
  const [listId, setListId] = useState(lists.length > 0 ? lists[0].id : "");
  const [skipReason, setSkipReason] = useState("");
  // Categoría: vacío = "otras" (igual que el alta historial del catálogo).
  const [category, setCategory] = useState("");
  // Variante.
  const [productId, setProductId] = useState("");
  const [color, setColor] = useState("");
  const [talle, setTalle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const title = kind === "ing" ? "Nuevo insumo" : kind === "prod" ? "Nuevo producto" : "Nueva variante";

  // Buscadores con sugerencias (mismo componente que las líneas de compra).
  const productRows = useMemo(
    () => buildItemRows(products, (p) => ({ id: p.id, label: p.name })),
    [products]
  );
  const listRows = useMemo(
    () => [
      { id: "", label: "Sin lista (precio manual)", hay: "sin lista precio manual" },
      ...buildItemRows(lists, (l) => ({ id: l.id, label: l.name })),
    ],
    [lists]
  );

  function applyBuyHelper() {
    const p = Number(buyPrice);
    const q = Number(buyQty);
    if (p > 0 && q > 0) setCost(String(Math.round((p / q) * 10000) / 10000));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // El Modal usa portal, pero React propaga eventos por el árbol de
    // componentes: sin esto el submit sube al <form> de la compra y la cierra.
    e.stopPropagation();
    setError("");
    if (kind === "ing") {
      if (!name.trim()) return setError("Indicá el nombre del insumo");
      if (!(Number(cost) >= 0)) return setError("Indicá el costo por unidad base");
      setSaving(true);
      const res = await fetch("/api/vendor/ingredients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          base_unit: baseUnit,
          cost_per_unit: Number(cost),
          waste_pct: Number(waste) || 0,
          active: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      setSaving(false);
      if (!res.ok) return setError(data?.error || "No se pudo crear el insumo");
      onCreated({ kind: "ing", item: data.ingredient as Ingredient });
      return;
    }
    if (kind === "prod") {
      if (!name.trim()) return setError("Indicá el nombre del producto");
      // Desde una factura se crea con precio 0 y se completa en el catálogo.
      if (price !== "" && !(Number(price) >= 0)) return setError("Indicá el precio de venta");
      setSaving(true);
      const res = await fetch("/api/vendor/offers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          price: Number(String(price).replace(/\./g, "").replace(",", ".")) || 0,
          unit: unit === "kg" ? "kg" : "unidad",
          stock: 0,
          stock_control: true,
          from_invoice: true,
          cost_last: (() => {
            const n = Number(String(cost).replace(/\./g, "").replace(",", "."));
            return Number.isFinite(n) && n >= 0 ? n : undefined;
          })(),
          supplier_id: supplierId || undefined,
          supplier_name: supplierId ? undefined : supplierName || undefined,
          margin_list_id: listId || undefined,
          price_source: listId ? "lista" : "manual",
          pricing_skipped: listId ? undefined : { list: skipReason.trim() || "Precio manual" },
          category: category || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      setSaving(false);
      if (!res.ok) return setError(data?.error || "No se pudo crear el producto");
      const o = data.offer;
      onCreated({
        kind: "prod",
        item: {
          id: String(o.id),
          name: String(o.name || name),
          cost_last: o.cost_last != null ? Number(o.cost_last) : null,
          stock: o.stock != null ? Number(o.stock) : 0,
        },
      });
      return;
    }
    // Variante: no hay alta unitaria; se relee la lista del producto y se
    // reemplaza completa (mismo contrato PUT del editor de variantes).
    if (!productId) return setError("Elegí el producto al que pertenece");
    if (!color.trim() && !talle.trim()) return setError("Indicá el color o el talle");
    if (!(Number(price) >= 0)) return setError("Indicá el precio");
    setSaving(true);
    const url = `/api/vendor/variants?product_id=${encodeURIComponent(productId)}`;
    const curr = await getJson<{ variants: any[] }>(url);
    if (!curr?.variants) {
      setSaving(false);
      return setError("No se pudieron leer las variantes del producto");
    }
    const list = curr.variants.map((v) => ({
      color: String(v.color || ""),
      talle: String(v.talle || ""),
      price: Number(v.price) || 0,
      promo: v.promo ?? null,
      stock: Number(v.stock) || 0,
      sku: v.sku ?? null,
      cost_last: v.cost_last ?? null,
    }));
    list.push({ color: color.trim(), talle: talle.trim(), price: Number(price), promo: null, stock: 0, sku: null, cost_last: null });
    const r = await apiJson("/api/vendor/variants", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product_id: productId, variants: list }),
    });
    if (!r.ok) {
      setSaving(false);
      return setError(r.error || "No se pudo crear la variante");
    }
    const fresh = await getJson<{ variants: any[] }>(url);
    setSaving(false);
    const createdV =
      (fresh?.variants || []).find(
        (v) => String(v.color || "") === color.trim() && String(v.talle || "") === talle.trim()
      ) || (fresh?.variants || [])[0];
    if (!createdV?.id) {
      // La variante quedó creada: se avisa para elegirla del desplegable.
      return setError("La variante se creó; elegila del desplegable");
    }
    onCreated({
      kind: "var",
      item: {
        id: String(createdV.id),
        product_id: productId,
        color: String(createdV.color || ""),
        talle: String(createdV.talle || ""),
        price: Number(createdV.price) || 0,
        stock: Number(createdV.stock) || 0,
        cost_last: createdV.cost_last != null ? Number(createdV.cost_last) : null,
      },
    });
  }

  return (
    <Modal open onClose={onClose} title={title}>
      <form onSubmit={handleSubmit} className="space-y-3">
        {kind === "ing" && (
          <>
            <div>
              <Label className="text-xs">Nombre</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: Queso mozzarella" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Unidad base</Label>
                <select
                  value={baseUnit}
                  onChange={(e) => setBaseUnit(e.target.value)}
                  className="w-full rounded-lg border border-input bg-background px-2 py-2 text-sm"
                >
                  <option value="g">Peso (g)</option>
                  <option value="ml">Volumen (ml)</option>
                  <option value="u">Unidad</option>
                </select>
              </div>
              <div>
                <Label className="text-xs">Costo por {baseUnit} (sin IVA)</Label>
                <Input type="number" min={0} step="any" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0.00" />
              </div>
            </div>
            <div className="rounded-xl bg-muted/60 p-2.5 space-y-2">
              <p className="text-xs text-muted-foreground">Ayuda: precio de compra ÷ cantidad del envase</p>
              <div className="flex gap-1.5">
                <Input type="number" min={0} step="any" value={buyPrice} onChange={(e) => setBuyPrice(e.target.value)} placeholder="$ compra" />
                <Input type="number" min={0} step="any" value={buyQty} onChange={(e) => setBuyQty(e.target.value)} placeholder={`Cant. (${baseUnit})`} />
                <Button type="button" variant="outline" size="sm" onClick={applyBuyHelper} title="Total ÷ cantidad → costo">=</Button>
              </div>
            </div>
            <div>
              <Label className="text-xs">Merma %</Label>
              <Input type="number" min={0} max={99.99} step="any" value={waste} onChange={(e) => setWaste(e.target.value)} />
            </div>
          </>
        )}
        {kind === "prod" && (
          <>
            <div>
              <Label className="text-xs">Nombre</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: Gaseosa 2,25 L" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Precio de venta (opcional)</Label>
                <Input type="number" min={0} step="any" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0" />
              </div>
              <div>
                <Label className="text-xs">Costo del proveedor</Label>
                <Input type="number" min={0} step="any" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0" />
              </div>
              <div>
                <Label className="text-xs">Unidad de venta</Label>
                <select
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full rounded-lg border border-input bg-background px-2 py-2 text-sm"
                >
                  <option value="unidad">Por unidad</option>
                  <option value="kg">Por kilo</option>
                </select>
              </div>
            </div>
            {kind === "prod" && (
              <CategorySelect
                categories={categories}
                value={category}
                onChange={setCategory}
                onCategoryCreated={onCategoryCreated}
              />
            )}
            {kind === "prod" && (
              <div className="rounded-lg border border-border bg-muted/40 p-2 space-y-1.5">
                <Label className="text-xs">Lista de margen</Label>
                <ItemPicker
                  rows={listRows}
                  value={listId}
                  onChange={setListId}
                  placeholder="Sin lista (precio manual)"
                  ariaLabel="Lista de margen"
                  emptyHint="Sin coincidencias"
                  className="w-full"
                />
                {!listId && (
                  <Input
                    value={skipReason}
                    onChange={(e) => setSkipReason(e.target.value)}
                    placeholder="¿Por qué no usás lista? (opcional)"
                    className="h-8 text-xs"
                  />
                )}
                <p className="text-[11px] text-muted-foreground">
                  La lista define el recargo o margen para calcular el precio de venta.
                </p>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Nace con stock 0 y el costo de la factura; la foto se completa en el catálogo.
            </p>
          </>
        )}
        {kind === "var" && (
          <>
            <div>
              <Label className="text-xs">Producto</Label>
              <ItemPicker
                rows={productRows}
                value={productId}
                onChange={setProductId}
                placeholder="Elegí producto…"
                ariaLabel="Producto de la variante"
                emptyHint="Sin coincidencias · creá el producto desde una línea de tipo Producto"
                className="w-full"
              />
              {products.length === 0 && (
                <p className="text-xs text-amber-600 mt-1">
                  Todavía no hay productos: creá uno desde una línea de tipo Producto y volvé acá.
                </p>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Color</Label>
                <Input value={color} onChange={(e) => setColor(e.target.value)} placeholder="Ej: Rojo" />
              </div>
              <div>
                <Label className="text-xs">Talle</Label>
                <Input value={talle} onChange={(e) => setTalle(e.target.value)} placeholder="Ej: M" />
              </div>
            </div>
            <div>
              <Label className="text-xs">Precio de venta</Label>
              <Input type="number" min={0} step="any" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0" />
            </div>
            <p className="text-xs text-muted-foreground">
              Con al menos color o talle alcanza. Nace con stock 0: la compra suma las unidades de la línea.
            </p>
          </>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-2 pt-1">
          <Button type="submit" disabled={saving} className="flex-1">
            {saving ? "Guardando…" : kind === "ing" ? "Crear insumo" : kind === "prod" ? "Crear producto" : "Crear variante"}
          </Button>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PurchaseForm({
  suppliers,
  ingredients,
  products = [],
  variants = [],
  allowMerchandise = false,
  initial = null,
  ivaRecuperable = null,
  lists = [],
  categories = [],
  onCategoryCreated,
  onIvaChange,
  onSupplierCreated,
  onItemCreated,
  onDone,
  onCancel,
}: {
  suppliers: Supplier[];
  ingredients: Ingredient[];
  products?: { id: string; name: string; cost_last?: number | null; stock?: number | null; sku?: string | null }[];
  variants?: { id: string; product_id: string; color: string; talle: string; price: number; stock: number; cost_last?: number | null }[];
  allowMerchandise?: boolean;
  categories?: CategoryOption[];
  onCategoryCreated?: (category: CategoryOption) => void;
  initial?: {
    supplierId: string;
    newSupplier: string;
    date: string;
    receiptType: string;
    receiptNumber: string;
    lines: BuyLine[];
    keySeq: number;
    attachments: string[];
    extractMsg: string;
    sourceHash: string | null;
    allowDuplicate: boolean;
    duplicateReason: string;
  } | null;
  ivaRecuperable?: boolean | null;
  lists?: { id: string; name: string }[];
  onIvaChange?: (value: boolean) => void;
  onSupplierCreated: () => void;
  /** Creado un insumo/producto/variante sin salir de la compra. */
  onItemCreated: (created: CreatedItem) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [supplierId, setSupplierId] = useState(initial?.supplierId || "");
  const [newSupplier, setNewSupplier] = useState(initial?.newSupplier || "");
  const [date, setDate] = useState(initial?.date || new Date().toISOString().slice(0, 10));
  const [receiptType, setReceiptType] = useState(initial?.receiptType || "ninguno");
  const [receiptNumber, setReceiptNumber] = useState(initial?.receiptNumber || "");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<BuyLine[]>(
    initial?.lines && initial.lines.length > 0
      ? initial.lines
      : [
          { key: 0, kind: (ingredients && ingredients.length > 0) ? "ing" : (allowMerchandise ? "prod" : "ing"), ingredient_id: "", product_id: "", variant_id: "", qty: "", unit: "g", unit_cost: "", total_paid: "", expires_at: "" },
        ]
  );
  const [keySeq, setKeySeq] = useState(initial?.keySeq || 1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [attachments, setAttachments] = useState<string[]>(initial?.attachments || []);
  const [uploading, setUploading] = useState(false);
  const [extractMsg, setExtractMsg] = useState(initial?.extractMsg || "");
  const [allowDuplicate] = useState(initial?.allowDuplicate || false);
  const [duplicateReason] = useState(initial?.duplicateReason || "");
  const [sourceHash] = useState(initial?.sourceHash || null);
  const [ivaState, setIvaState] = useState<boolean>(ivaRecuperable === true);
  // Línea creando ítem nuevo sin salir de la compra (sheet abierto).
  const [creating, setCreating] = useState<{ lineKey: number; kind: BuyLine["kind"] } | null>(null);
  // Aviso post-compra: listas de margen con costo cambiado.
  const [costProposal, setCostProposal] = useState<CostProposalList[] | null>(null);
  const [proposalIncludePromos, setProposalIncludePromos] = useState(false);
  const [proposalPreview, setProposalPreview] = useState<Record<string, { loading?: boolean; error?: string; items?: any[]; skippedNoCost?: number; skippedCombo?: number; applied?: { updated: number; variantsUpdated: number; promosUpdated: number } | null }>>({});

  const ingMap = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);

  // -------------------------------------------------------------------------
  // Buscadores con sugerencias (reemplazan a los <select> con todos los
  // ítems: con miles de productos/variantes el desplegable era inhabilitable).
  // Las filas con su texto normalizado se arman UNA vez por lista y se
  // comparten entre todas las líneas de la compra.
  // -------------------------------------------------------------------------
  const ingRows = useMemo(
    () =>
      buildItemRows(ingredients, (i) => ({
        id: i.id,
        label: i.name,
        hint: `actual $${Number(i.cost_per_unit).toLocaleString("es-AR")}/${i.base_unit}`,
      })),
    [ingredients]
  );

  const productNames = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);

  const prodRows = useMemo(
    () =>
      buildItemRows(products, (p) => ({
        id: p.id,
        label: p.name,
        hint: p.cost_last != null ? `costo $${Number(p.cost_last).toLocaleString("es-AR")}` : undefined,
        extraHay: p.sku ?? undefined,
      })),
    [products]
  );

  const varRows = useMemo(
    () =>
      buildItemRows(variants, (v) => ({
        id: v.id,
        label: [productNames.get(v.product_id), v.color, v.talle].filter(Boolean).join(" · "),
        hint: v.cost_last != null ? `$${Number(v.cost_last).toLocaleString("es-AR")}` : undefined,
      })),
    [variants, productNames]
  );

  // Proveedores: los activos como siempre; si el elegido quedó archivado se lo
  // muestra igual (antes el select lo escondía y parecía no haber proveedor).
  const supplierRows = useMemo(() => {
    const rows = buildItemRows(
      suppliers.filter((s) => s.active !== false),
      (s) => ({ id: s.id, label: s.name })
    );
    const chosen = suppliers.find((s) => s.id === supplierId);
    if (chosen && chosen.active === false) {
      rows.push({ id: chosen.id, label: `${chosen.name} (archivado)`, hay: normSearch(`${chosen.name} archivado`) });
    }
    return rows;
  }, [suppliers, supplierId]);

  function patchLine(key: number, patch: Partial<BuyLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function pickIngredient(key: number, ingredientId: string) {
    const ing = ingMap.get(ingredientId);
    patchLine(key, { ingredient_id: ingredientId, unit: ing ? ing.base_unit : "g" });
  }

  // Ayuda estilo Fudo: total pagado ÷ cantidad → costo por unidad de línea.
  function applyTotalHelper(key: number) {
    const l = lines.find((x) => x.key === key);
    if (!l) return;
    const t = Number(l.total_paid);
    const q = Number(l.qty);
    if (t > 0 && q > 0) patchLine(key, { unit_cost: String(Math.round((t / q) * 10000) / 10000) });
  }

  const preview = lines.map((l) => {
    if (l.skip) return { ing: null, factor: 1, badUnit: false, unitNet: 0, lineTotal: 0 };
    if (l.kind !== "ing") {
      const qty = Math.floor(Number(l.qty)) || 0;
      const unitCost = Number(l.unit_cost) || 0;
      return {
        ing: null, factor: 1, badUnit: false,
        unitNet: unitCost,
        lineTotal: qty * unitCost,
      };
    }
    const ing = ingMap.get(l.ingredient_id);
    const f = ing ? unitFactor(l.unit, ing.base_unit) : null;
    const qty = Number(l.qty) || 0;
    const unitCost = Number(l.unit_cost) || 0;
    return {
      ing,
      factor: f,
      badUnit: !!ing && f === null,
      // Costo neto resultante por unidad BASE (es lo que pisa el costo actual).
      unitNet: f ? unitCost / f : 0,
      lineTotal: qty * unitCost,
    };
  });
  const grand = preview.reduce((s, p) => s + (isFinite(p.lineTotal) ? p.lineTotal : 0), 0);

  function costForLine(l: BuyLine, recover: boolean): number {
    if (!l.extracted) return Number(l.unit_cost) || 0;
    const net = l.extracted.unit_price_net ?? l.extracted.unit_price;
    const total = l.extracted.unit_price_total ?? l.extracted.unit_price;
    return Math.round((recover ? net : total) * 10000) / 10000;
  }

  function applyIva(value: boolean) {
    setIvaState(value);
    setLines((prev) =>
      prev.map((l) => {
        if (!l.extracted) return l;
        const cost = costForLine(l, value);
        return {
          ...l,
          unit_cost: String(cost),
          total_paid: String(Math.round(Number(l.qty || 1) * cost * 100) / 100),
        };
      })
    );
    onIvaChange?.(value);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    let sid: string | null = supplierId || null;
    if (!sid && newSupplier.trim()) {
      const res = await fetch("/api/vendor/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newSupplier.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data?.error || "No se pudo crear el proveedor");
      sid = data.supplier.id;
      onSupplierCreated();
    }
    const clean = lines.filter(
      (l) =>
        !l.skip &&
        (l.kind === "ing"
          ? !!l.ingredient_id && Number(l.qty) > 0 && l.unit_cost !== "" && Number(l.unit_cost) >= 0
          : (l.kind === "prod" ? !!l.product_id : !!l.variant_id) &&
            Math.floor(Number(l.qty)) > 0 && l.unit_cost !== "" && Number(l.unit_cost) >= 0)
    );
    if (clean.length === 0) return setError("Agregá al menos una línea con cantidad y costo");
    if (preview.some((p) => p.badUnit)) return setError("Hay líneas con unidad incompatible");
    setSaving(true);
    const r = await apiJson("/api/vendor/purchases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        supplier_id: sid,
        purchased_at: date || undefined,
        receipt_type: receiptType,
        receipt_number: receiptNumber.trim() || null,
        notes: notes.trim() || null,
        attachment_urls: attachments.length > 0 ? attachments : undefined,
        source_hash: sourceHash || undefined,
        allow_duplicate: allowDuplicate,
        duplicate_reason: duplicateReason || undefined,
        iva_recuperable: ivaState,
        items: clean.map((l) =>
          l.kind === "ing"
            ? {
                ingredient_id: l.ingredient_id,
                qty: Number(l.qty),
                unit: l.unit,
                unit_cost: Number(l.unit_cost),
              }
            : l.kind === "prod"
              ? { product_id: l.product_id, qty: Math.floor(Number(l.qty)), unit_cost: Number(l.unit_cost), expires_at: l.expires_at || null }
              : { variant_id: l.variant_id, qty: Math.floor(Number(l.qty)), unit_cost: Number(l.unit_cost), expires_at: l.expires_at || null }
        ),
      }),
    });
    setSaving(false);
    if (!r.ok) return setError(r.error || "No se pudo guardar");
    const changed = (r as { cost_changed_lists?: CostProposalList[] }).cost_changed_lists;
    if (Array.isArray(changed) && changed.length > 0) {
      setProposalIncludePromos(false);
      setProposalPreview({});
      setCostProposal(changed);
    }
    onDone();
  }

  return (
    <Card className="p-4 border-primary/30">
      <form onSubmit={handleSubmit} className="space-y-3">
        <h4 className="font-medium text-sm">Nueva compra</h4>
      {extractMsg && <p className="text-xs text-muted-foreground">{extractMsg}</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="col-span-2 sm:col-span-1">
            <Label className="text-xs">Proveedor</Label>
            <ItemPicker
              rows={supplierRows}
              value={supplierId}
              onChange={(id) => setSupplierId(id)}
              placeholder="Sin proveedor · escribí para buscar"
              ariaLabel="Proveedor"
              className="w-full"
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <Label className="text-xs">O crear proveedor</Label>
            <Input
              value={newSupplier}
              onChange={(e) => setNewSupplier(e.target.value)}
              placeholder="Nombre del nuevo…"
              disabled={!!supplierId}
            />
          </div>
          <div>
            <Label className="text-xs">Fecha</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <Label className="text-xs">Comprobante</Label>
            <select
              value={receiptType}
              onChange={(e) => setReceiptType(e.target.value)}
              className="w-full rounded-lg border border-input bg-background px-2 py-2 text-sm"
            >
              {RECEIPT_TYPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
          <div>
            <Label className="text-xs">N° comprobante (opcional)</Label>
            <Input value={receiptNumber} onChange={(e) => setReceiptNumber(e.target.value)} placeholder="0001-…" />
          </div>
          <div>
            <Label className="text-xs">Notas (opcional)</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="…" />
          </div>
          <div className="col-span-2">
            <Label className="text-xs">Comprobante (foto o PDF, opcional)</Label>
            <input
              type="file"
              accept="image/*,application/pdf"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setUploading(true);
                setError("");
                const formData = new FormData();
                formData.append("file", file);
                formData.append("folder", "purchases");
                try {
                  const res = await fetch("/api/vendor/upload", { method: "POST", body: formData });
                  const data = await res.json().catch(() => ({}));
                  if (!res.ok) {
                    setError(data?.error || "No se pudo subir el archivo");
                  } else if (data.url) {
                    setAttachments((prev) => [...prev, data.url]);
                  }
                } catch {
                  setError("No se pudo subir el archivo");
                }
                setUploading(false);
                e.target.value = "";
              }}
              className="w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:text-primary-foreground file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-primary/90"
              disabled={uploading}
            />
            {uploading && <p className="text-xs text-muted-foreground mt-1">Subiendo…</p>}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-2">
                {attachments.map((url, i) => (
                  <div key={i} className="relative group">
                    {url.toLowerCase().endsWith(".pdf") ? (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1 rounded-lg border border-border bg-muted px-2 py-1 text-xs text-primary hover:underline"
                      >
                        📄 PDF {i + 1}
                      </a>
                    ) : (
                      <a href={url} target="_blank" rel="noopener noreferrer" className="block">
                        <ProductImage
                          src={url}
                          name={`Comprobante ${i + 1}`}
                          alt={`Comprobante ${i + 1}`}
                          className="h-12 w-12 rounded-lg border border-border object-cover"
                        />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                      className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-red-500 text-white text-xs font-bold leading-none opacity-0 group-hover:opacity-100 transition-opacity"
                      title="Quitar"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {lines.some((l) => l.extracted) && (
          <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-2">
            <p className="text-xs font-medium">¿Recuperás el IVA de esta compra?</p>
            {ivaRecuperable === null ? (
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant={!ivaState ? "default" : "outline"} onClick={() => applyIva(false)}>
                  No recupero — Monotributo / Factura B o C
                </Button>
                <Button type="button" size="sm" variant={ivaState ? "default" : "outline"} onClick={() => applyIva(true)}>
                  Sí, recupero — Factura A
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                <span>{ivaState ? "Recuperás IVA: usamos el costo neto." : "No recuperás IVA: usamos el total pagado."}</span>
                <button
                  type="button"
                  className="underline underline-offset-2"
                  onClick={() => applyIva(!ivaState)}
                >
                  Cambiar
                </button>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              El valor se guarda por comercio y no se vuelve a preguntar.
            </p>
          </div>
        )}

        <div className="space-y-2">
          <Label className="text-xs">Costo de compra (según tu elección de IVA)</Label>
          {lines.map((l, idx) => {
            const ing = ingMap.get(l.ingredient_id);
            const units = ing
              ? LINE_UNITS[ing.base_unit as IngredientUnit] ?? [ing.base_unit]
              : ["mg", "g", "kg", "ml", "cl", "l", "u", "doc"];
            const pv = preview[idx];
            return (
              <div key={l.key} className="rounded-xl border border-border p-2 space-y-1.5">
                {l.extracted && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] text-muted-foreground truncate flex-1 min-w-0" title={l.extracted.description}>
                      📄 {l.extracted.description}
                    </span>
                    <label className="flex items-center gap-1 text-[11px] text-muted-foreground cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={!!l.skip}
                        onChange={(e) => patchLine(l.key, { skip: e.target.checked })}
                        className="h-3.5 w-3.5 accent-lime-500"
                      />
                      Ignorar línea
                    </label>
                  </div>
                )}
                <div className="flex gap-1.5">
                  {allowMerchandise && (
                    <select
                      value={l.kind}
                      onChange={(e) => patchLine(l.key, { kind: e.target.value as BuyLine["kind"], ingredient_id: "", product_id: "", variant_id: "" })}
                      className="rounded-lg border border-input bg-background px-2 py-2 text-sm"
                      title="Tipo de línea"
                    >
                      <option value="ing">Insumo</option>
                      <option value="prod">Producto</option>
                      <option value="var">Variante</option>
                    </select>
                  )}
                  {l.kind === "ing" ? (
                    <ItemPicker
                      rows={ingRows}
                      value={l.ingredient_id}
                      onChange={(id) => pickIngredient(l.key, id)}
                      placeholder="Elegí insumo…"
                      ariaLabel="Insumo de la línea"
                      emptyHint="Sin coincidencias · si no existe, crealo con ＋"
                      className="flex-1 min-w-0"
                    />
                  ) : l.kind === "prod" ? (
                    <ItemPicker
                      rows={prodRows}
                      value={l.product_id}
                      onChange={(id) => patchLine(l.key, { product_id: id })}
                      placeholder="Elegí producto…"
                      ariaLabel="Producto de la línea"
                      emptyHint="Sin coincidencias · si no existe, crealo con ＋"
                      className="flex-1 min-w-0"
                    />
                  ) : (
                    <ItemPicker
                      rows={varRows}
                      value={l.variant_id}
                      onChange={(id) => patchLine(l.key, { variant_id: id })}
                      placeholder="Elegí variante…"
                      ariaLabel="Variante de la línea"
                      emptyHint="Sin coincidencias · si no existe, creala con ＋"
                      className="flex-1 min-w-0"
                    />
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="px-2 text-primary font-bold"
                    onClick={() => setCreating({ lineKey: l.key, kind: l.kind })}
                    title={
                      l.extracted
                        ? `Crear ${l.kind === "ing" ? "insumo" : "producto"} «${l.extracted.description}»`
                        : `Crear ${l.kind === "ing" ? "insumo" : l.kind === "prod" ? "producto" : "variante"} sin salir de la compra`
                    }
                  >
                    {l.extracted ? "＋ Crear" : "+"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-red-600 px-2"
                    onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
                    title="Quitar línea"
                  >
                    ✕
                  </Button>
                </div>
                <div className="flex gap-1.5">
                  <Input
                    type="number" min={0} step="any" placeholder="Cantidad"
                    value={l.qty} onChange={(e) => patchLine(l.key, { qty: e.target.value })}
                    className="flex-1"
                  />
                  {l.kind === "ing" ? (
                    <select
                      value={l.unit}
                      onChange={(e) => patchLine(l.key, { unit: e.target.value })}
                      className="w-20 rounded-lg border border-input bg-background px-1 py-2 text-sm"
                    >
                      {units.map((u) => (
                        <option key={u} value={u}>{u}</option>
                      ))}
                    </select>
                  ) : (
                    <span className="w-20 flex items-center justify-center rounded-lg border border-border bg-muted/50 px-1 py-2 text-sm text-muted-foreground">
                      u.
                    </span>
                  )}
                  <Input
                    type="number" min={0} step="any" placeholder={`Costo x ${l.unit}`}
                    value={l.unit_cost} onChange={(e) => patchLine(l.key, { unit_cost: e.target.value })}
                    className="flex-1"
                    title={`Costo neto por ${l.unit}`}
                  />
                </div>
                <div className="flex gap-1.5 items-center">
                  <Input
                    type="number" min={0} step="any" placeholder="Total pagado (ayuda)"
                    value={l.total_paid} onChange={(e) => patchLine(l.key, { total_paid: e.target.value })}
                    className="flex-1 h-8 text-xs"
                  />
                  <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => applyTotalHelper(l.key)} title="Total ÷ cantidad → costo">=</Button>
                  <span className="text-xs text-muted-foreground tabular-nums flex-shrink-0">
                    = {formatMoney(isFinite(pv.lineTotal) ? pv.lineTotal : 0)}
                  </span>
                </div>
                {l.kind !== "ing" && (
                  <div className="flex items-center gap-2">
                    <Label className="text-xs text-muted-foreground flex-shrink-0">Vence</Label>
                    <Input
                      type="date"
                      value={l.expires_at}
                      onChange={(e) => patchLine(l.key, { expires_at: e.target.value })}
                      className="h-8 text-xs w-auto"
                    />
                    <span className="text-[11px] text-muted-foreground">
                      Se guarda en la ficha del producto
                    </span>
                  </div>
                )}
                {pv.badUnit && (
                  <p className="text-xs text-red-600">Unidad incompatible con “{ing!.base_unit}”.</p>
                )}
                {ing && pv.factor !== null && l.unit_cost !== "" && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    → {formatMoney(pv.unitNet)}/{ing.base_unit} (pisa el actual {formatMoney(Number(ing.cost_per_unit))}/{ing.base_unit})
                  </p>
                )}
                {l.kind !== "ing" && l.unit_cost !== "" && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    → {formatMoney(pv.unitNet)} c/u (entra stock y pisa el costo)
                  </p>
                )}
              </div>
            );
          })}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLines((prev) => [...prev, { key: keySeq, kind: (ingredients && ingredients.length > 0) ? "ing" : (allowMerchandise ? "prod" : "ing"), ingredient_id: "", product_id: "", variant_id: "", qty: "", unit: "g", unit_cost: "", total_paid: "", expires_at: "" }]);
              setKeySeq((k) => k + 1);
            }}
          >
            + Línea
          </Button>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-muted/60 px-3 py-2">
          <span className="text-sm text-muted-foreground">Total compra</span>
          <span className="text-lg font-bold tabular-nums">{formatMoney(grand)}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          Al guardar, el costo se actualiza al último precio{allowMerchandise ? " y la mercadería entra a stock" : " y los platos se recalculan solos"}.
        </p>

        {creating && typeof document !== "undefined" && createPortal(
          <QuickCreateSheet
            kind={creating.kind}
            products={products.map((p) => ({ id: p.id, name: p.name }))}
            initial={(() => {
              const l = lines.find((x) => x.key === creating.lineKey);
              if (!l?.extracted) return undefined;
              const unit = l.extracted.unit;
              return {
                name: l.extracted.description,
                cost: String(costForLine(l, ivaState)),
                unit: unit === "kg" ? "g" : unit === "g" || unit === "ml" || unit === "l" || unit === "u" ? unit : "u",
              };
            })()}
            supplierId={supplierId || null}
            supplierName={newSupplier.trim() || undefined}
            lists={lists}
            categories={categories}
            onCategoryCreated={onCategoryCreated}
            onClose={() => setCreating(null)}
            onCreated={(created) => {
              if (created.kind === "ing") {
                patchLine(creating.lineKey, { ingredient_id: created.item.id, unit: created.item.base_unit });
              } else if (created.kind === "prod") {
                patchLine(creating.lineKey, { product_id: created.item.id, variant_id: "" });
              } else {
                patchLine(creating.lineKey, { variant_id: created.item.id, product_id: "" });
              }
              onItemCreated(created);
              setCreating(null);
            }}
          />,
          document.body
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" disabled={saving} className="flex-1">
            {saving ? "Guardando…" : "Guardar compra"}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            Cancelar
          </Button>
        </div>
      </form>

      {/* Aviso post-compra: productos con lista de margen cuyo costo cambió. */}
      <Modal
        open={!!costProposal}
        onClose={() => setCostProposal(null)}
        title="El costo cambió"
        footer={
          <Button type="button" className="w-full" onClick={() => setCostProposal(null)}>
            Entendido
          </Button>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Compra guardada. Estos productos pertenecen a una lista de margen y su costo cambió — ¿recalculás los
            precios?
          </p>
          <label className="flex items-center gap-2 text-sm cursor-pointer select-none rounded-lg border border-border px-3 py-2">
            <input
              type="checkbox"
              checked={proposalIncludePromos}
              onChange={(e) => {
                setProposalIncludePromos(e.target.checked);
                setProposalPreview({});
              }}
              className="h-4 w-4 accent-lime-500"
            />
            Incluir promos (manteniendo el descuento)
          </label>
          {costProposal?.map((list) => {
            const p = proposalPreview[list.listId];
            const ruleLabel = list.rule === "markup" ? `Recargo +${list.pct}%` : `Margen ${list.pct}%`;
            return (
              <div key={list.listId} className="rounded-xl border border-border p-3 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium">🏷️ {list.listName}</span>
                  <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                    {ruleLabel} · {list.count} {list.count === 1 ? "producto" : "productos"}
                  </span>
                  <span className="flex-1" />
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    disabled={!!p?.loading || !!p?.applied}
                    onClick={async () => {
                      setProposalPreview((prev) => ({ ...prev, [list.listId]: { loading: true } }));
                      try {
                        const res = await fetch(`/api/vendor/margin-lists/${list.listId}/reprice`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ dryRun: true, includePromos: proposalIncludePromos }),
                        });
                        const data = await res.json().catch(() => ({}));
                        if (!res.ok || !data.ok) {
                          setProposalPreview((prev) => ({ ...prev, [list.listId]: { error: data.error || "No se pudo calcular" } }));
                          return;
                        }
                        setProposalPreview((prev) => ({
                          ...prev,
                          [list.listId]: { items: data.items ?? [], skippedNoCost: data.skippedNoCost ?? 0, skippedCombo: data.skippedCombo ?? 0 },
                        }));
                      } catch {
                        setProposalPreview((prev) => ({ ...prev, [list.listId]: { error: "No se pudo calcular" } }));
                      }
                    }}
                  >
                    {p?.loading ? "Calculando…" : "Vista previa"}
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    disabled={!!p?.loading || !!p?.applied}
                    onClick={async () => {
                      setProposalPreview((prev) => ({ ...prev, [list.listId]: { ...prev[list.listId], loading: true } }));
                      try {
                        const res = await fetch(`/api/vendor/margin-lists/${list.listId}/reprice`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ includePromos: proposalIncludePromos }),
                        });
                        const data = await res.json().catch(() => ({}));
                        if (!res.ok || !data.ok) {
                          setProposalPreview((prev) => ({ ...prev, [list.listId]: { ...prev[list.listId], loading: false, error: data.error || "No se pudo aplicar" } }));
                          return;
                        }
                        setProposalPreview((prev) => ({
                          ...prev,
                          [list.listId]: {
                            ...prev[list.listId],
                            loading: false,
                            applied: { updated: data.updated ?? 0, variantsUpdated: data.variantsUpdated ?? 0, promosUpdated: data.promosUpdated ?? 0 },
                          },
                        }));
                      } catch {
                        setProposalPreview((prev) => ({ ...prev, [list.listId]: { ...prev[list.listId], loading: false, error: "No se pudo aplicar" } }));
                      }
                    }}
                  >
                    {p?.applied ? "✓ Recalculada" : "Recalcular"}
                  </Button>
                </div>
                <ul className="text-xs text-muted-foreground space-y-0.5">
                  {list.items.slice(0, 6).map((i) => (
                    <li key={`${i.kind}-${i.id}`} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">{i.name}</span>
                      <span className="tabular-nums whitespace-nowrap">
                        {i.oldCost != null ? `$${Number(i.oldCost).toLocaleString("es-AR")} → ` : ""}${Number(i.newCost).toLocaleString("es-AR")}
                      </span>
                    </li>
                  ))}
                  {list.count > 6 && <li>…y {list.count - 6} más</li>}
                </ul>
                {p?.error && <p className="text-xs text-destructive">{p.error}</p>}
                {p?.applied && (
                  <p className="text-xs text-green-700 dark:text-green-400">
                    ✓ Recalculada: {p.applied.updated} productos
                    {p.applied.variantsUpdated > 0 ? ` + ${p.applied.variantsUpdated} variantes` : ""}
                    {p.applied.promosUpdated > 0 ? ` · ${p.applied.promosUpdated} promos` : ""}.
                  </p>
                )}
                {p?.items && !p.applied && !p.error && (
                  <div className="rounded-lg border border-border max-h-40 overflow-y-auto">
                    <table className="w-full text-[11px]">
                      <tbody>
                        {p.items.slice(0, 20).map((i: any) => (
                          <tr key={`${i.kind}-${i.id}`} className={i.skip ? "opacity-50" : ""}>
                            <td className="p-1.5">{i.name}{i.skip === "no_cost" ? " ⚠️" : i.skip === "combo" ? " 🧩" : ""}</td>
                            <td className="p-1.5 text-right tabular-nums">{Number(i.oldPrice).toLocaleString("es-AR")} → <strong>{i.newPrice != null ? Number(i.newPrice).toLocaleString("es-AR") : "—"}</strong></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="p-1.5 text-[10px] text-muted-foreground border-t border-border">
                      Omite {p.skippedNoCost ?? 0} sin costo · {p.skippedCombo ?? 0} combos
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Modal>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Compras: lista + detalle + borrado (con reversión) + proveedores.
// ---------------------------------------------------------------------------
type PurchaseRow = {
  id: string;
  purchased_at: string;
  receipt_type: string;
  receipt_number: string | null;
  notes: string | null;
  total: number;
  supplier_id: string | null;
  supplier_name: string | null;
  items_count: number;
  attachment_urls?: string[] | null;
};

type PurchaseDetail = {
  purchase: PurchaseRow;
  items: {
    id: string;
    ingredient_id: string | null;
    product_id?: string | null;
    variant_id?: string | null;
    qty: number;
    unit: string;
    unit_cost_net: number;
    line_total: number;
    ingredient_name: string | null;
    ingredient_unit: string | null;
    product_name?: string | null;
    variant_color?: string | null;
    variant_talle?: string | null;
  }[];
};

function SupplierForm({
  initial,
  onDone,
  onCancel,
}: {
  initial?: Supplier | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name || "");
  const [phone, setPhone] = useState(initial?.phone || "");
  const [email, setEmail] = useState(initial?.email || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!name.trim()) return setError("Indicá el nombre");
    setSaving(true);
    const payload = { name: name.trim(), phone: phone.trim() || null, email: email.trim() || null };
    const r = initial
      ? await apiJson(`/api/vendor/suppliers/${initial.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
      : await apiJson("/api/vendor/suppliers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
    setSaving(false);
    if (!r.ok) return setError(r.error || "No se pudo guardar");
    onDone();
  }

  return (
    <Card className="p-3 border-primary/30">
      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
        <div className="flex-1">
          <Label className="text-xs">Nombre</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: Distribuidora Sur" />
        </div>
        <div className="flex-1">
          <Label className="text-xs">Teléfono</Label>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="221…" />
        </div>
        <div className="flex-1">
          <Label className="text-xs">Email (opcional)</Label>
          <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="…" />
        </div>
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={saving}>{saving ? "…" : "Guardar"}</Button>
          <Button type="button" size="sm" variant="outline" onClick={onCancel}>✕</Button>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </form>
    </Card>
  );
}

export function PurchasesManager({
  ingredients,
  search,
  onChanged,
  products = [],
  variants = [],
  allowMerchandise = false,
  highlightPurchaseId = null,
  highlightNonce = 0,
}: {
  ingredients: Ingredient[];
  search: string;
  onChanged: () => void;
  products?: { id: string; name: string; cost_last?: number | null; stock?: number | null; sku?: string | null }[];
  variants?: { id: string; product_id: string; color: string; talle: string; price: number; stock: number; cost_last?: number | null }[];
  allowMerchandise?: boolean;
  /** Compra a abrir/resaltar al llegar desde "Ver origen" del tab Gastos. */
  highlightPurchaseId?: string | null;
  highlightNonce?: number;
}) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [loading, setLoading] = useState(true);
  // Fallback defensivo: si el prop de insumos llega vacío (cache, plan resuelto
  // tarde, o la vista padre no los pasó), los traemos directo para no dejar el
  // selector de insumos vacío en Compras.
  const [fetchedIngredients, setFetchedIngredients] = useState<Ingredient[]>([]);
  useEffect(() => {
    if (ingredients && ingredients.length > 0) return;
    getJson<{ ingredients: Ingredient[] }>("/api/vendor/ingredients").then((d) => {
      if (d?.ingredients && d.ingredients.length > 0) setFetchedIngredients(d.ingredients);
    });
  }, [ingredients]);
  const effectiveIngredients = ingredients && ingredients.length > 0 ? ingredients : fetchedIngredients;
  // Ítems creados sin salir de la compra: se mezclan con las listas de los
  // desplegables (sin duplicar) para que queden seleccionados en la línea y
  // sigan disponibles en la próxima compra.
  const [createdIngredients, setCreatedIngredients] = useState<Ingredient[]>([]);
  const [createdProducts, setCreatedProducts] = useState<{ id: string; name: string; cost_last?: number | null; stock?: number | null }[]>([]);
  const [createdVariants, setCreatedVariants] = useState<{ id: string; product_id: string; color: string; talle: string; price: number; stock: number; cost_last?: number | null }[]>([]);
  const listIngredients = useMemo(() => mergeById(effectiveIngredients, createdIngredients), [effectiveIngredients, createdIngredients]);
  const listProducts = useMemo(() => mergeById(products, createdProducts), [products, createdProducts]);
  const listVariants = useMemo(() => mergeById(variants, createdVariants), [variants, createdVariants]);
  const [showForm, setShowForm] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extractMsg, setExtractMsg] = useState("");
  const [formNonce, setFormNonce] = useState(0);
  const [formInitial, setFormInitial] = useState<{
    supplierId: string;
    newSupplier: string;
    date: string;
    receiptType: string;
    receiptNumber: string;
    lines: BuyLine[];
    keySeq: number;
    attachments: string[];
    extractMsg: string;
    sourceHash: string | null;
    allowDuplicate: boolean;
    duplicateReason: string;
  } | null>(null);
  const [duplicate, setDuplicate] = useState<any | null>(null);
  const [duplicateReason, setDuplicateReason] = useState("");
  const [ivaRecuperable, setIvaRecuperable] = useState<boolean | null>(null);
  const [marginLists, setMarginLists] = useState<{ id: string; name: string }[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [showSuppliers, setShowSuppliers] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | "new" | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detail, setDetail] = useState<PurchaseDetail | null>(null);
  const [msg, setMsg] = useState("");
  // Fila resaltada puntualmente (llegada desde "Ver origen" en Gastos).
  const [highlighted, setHighlighted] = useState<string | null>(null);

  async function handleExtractInvoice(files: File[]) {
    setExtracting(true);
    setExtractMsg("");
    setMsg("");
    const formData = new FormData();
    // Varios archivos = las hojas/fotos de UN comprobante: el servidor los
    // lee (con caché por archivo) y fusiona las líneas en el orden elegido.
    for (const f of files) formData.append("file", f);
    formData.append("folder", "purchases");
    try {
      const res = await fetch("/api/vendor/purchases/extract", { method: "POST", body: formData });
      const text = await res.text();
      let data: any = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: `HTTP ${res.status}: ${text ? text.slice(0, 300) : "(sin body)"}` };
      }
      if (!res.ok) {
        setExtractMsg(data?.error || `Error ${res.status}`);
        return;
      }
      // Mismo archivo que ya es una compra cargada: el servidor cortó antes
      // de la IA (sin extracción ni subida). No abrimos el formulario vacío.
      if (data?.source === "duplicate" && data?.duplicate?.type === "exact_file") {
        setDuplicate(data.duplicate);
        setExtractMsg(
          `Esta factura ya está cargada${data.duplicate.receipt_number ? ` (comprobante ${data.duplicate.receipt_number})` : ""}. No se volvió a leer.`
        );
        return;
      }
      const ex = data?.extracted || {};
      let supplierId = "";
      let newSupplier = "";
      if (ex.supplier_name) {
        const match = suppliers.find((s) => s.name.toLowerCase() === String(ex.supplier_name).toLowerCase());
        if (match) supplierId = match.id;
        else newSupplier = String(ex.supplier_name);
      }
      const extractedItems = Array.isArray(ex.items) ? ex.items : [];
      const newLines: BuyLine[] =
        extractedItems.length > 0
          ? extractedItems.map((it: any, idx: number) => {
              const best = it?.bestMatch;
              let kind: BuyLine["kind"] = "ing";
              let ingredient_id = "";
              let product_id = "";
              let variant_id = "";
              if (best?.kind === "product") {
                kind = "prod";
                product_id = String(best.id);
              } else if (best?.kind === "variant") {
                kind = "var";
                variant_id = String(best.id);
              } else if (best?.kind === "ingredient") {
                kind = "ing";
                ingredient_id = String(best.id);
              } else {
                kind = allowMerchandise ? "prod" : "ing";
              }
              return {
                key: idx,
                kind,
                ingredient_id,
                product_id,
                variant_id,
                qty: it?.qty != null ? String(it.qty) : "",
                unit: kind === "ing" ? String(it?.unit || "g") : "u",
                unit_cost: it?.unit_price != null ? String(it.unit_price) : "",
                total_paid: it?.line_total != null ? String(it.line_total) : "",
                expires_at: "",
                extracted: {
                  description: String(it?.description || ""),
                  unit_price: Number(it?.unit_price) || 0,
                  unit: String(it?.unit || "u"),
                  unit_price_net: it?.unit_price_net != null ? Number(it.unit_price_net) : undefined,
                  unit_price_total: it?.unit_price_total != null ? Number(it.unit_price_total) : undefined,
                  iva_discriminado: it?.iva_discriminado === true,
                },
              };
            })
          : [
              {
                key: 0,
                kind: (ingredients && ingredients.length > 0) ? "ing" : allowMerchandise ? "prod" : "ing",
                ingredient_id: "",
                product_id: "",
                variant_id: "",
                qty: "",
                unit: "g",
                unit_cost: "",
                total_paid: "",
                expires_at: "",
              },
            ];
      // rekey
      const rekeyed = newLines.map((l, i) => ({ ...l, key: i }));
      const low = extractedItems.filter(
        (it: any) => !it?.bestMatch || (it?.confidence != null && Number(it.confidence) < 0.7)
      );
      const providerSuffix =
        data?.source === "cache"
          ? " (leída antes, sin IA)"
          : data?.source === "pdf-text"
            ? " (texto del PDF, sin IA)"
            : data?.usedProvider
              ? ` (IA: ${data.usedProvider})`
              : "";
      const partialNote =
        data?.partial && Array.isArray(data?.errors) && data.errors.length
          ? `${data.errors.join(" ")} Cargá esas líneas a mano. `
          : "";
      const msg =
        extractedItems.length > 0
          ? partialNote +
            `Se leyeron ${extractedItems.length} línea(s). ` +
            (low.length > 0 ? `${low.length} requieren revisión (sin match o baja confianza). ` : "") +
            "Revisá y guardá." +
            providerSuffix
          : partialNote + "No se detectaron líneas. Cargá manualmente." + providerSuffix;

      setFormInitial({
        supplierId: supplierId,
        newSupplier: newSupplier,
        date: ex.purchased_at ? String(ex.purchased_at) : new Date().toISOString().slice(0, 10),
        receiptType: ex.receipt_type ? String(ex.receipt_type) : "ninguno",
        receiptNumber: ex.receipt_number ? String(ex.receipt_number) : "",
        lines: rekeyed,
        keySeq: rekeyed.length + 1,
        attachments: Array.isArray(data?.urls) && data.urls.length ? data.urls : data?.url ? [data.url] : [],
        extractMsg: msg,
        sourceHash: data?.fileHash || null,
        allowDuplicate: false,
        duplicateReason: "",
      });
      setExtractMsg(msg);
      setDuplicate(data?.duplicate || null);
      setDuplicateReason("");
      setFormNonce((n) => n + 1);
      setShowForm(true);
    } catch (e: any) {
      console.error("[purchases/extract] fetch failed", e);
      setExtractMsg(`No se pudo conectar: ${e?.message || e}`);
    } finally {
      setExtracting(false);
    }
  }

  const loadAll = useCallback(async () => {
    const [s, p, me, ml, cats] = await Promise.all([
      getJson<{ suppliers: Supplier[] }>("/api/vendor/suppliers"),
      getJson<{ purchases: PurchaseRow[] }>("/api/vendor/purchases"),
      getJson<{ vendor?: Record<string, any> }>("/api/vendor/me").catch(() => null),
      getJson<{ lists?: { id: string; name: string }[]; ok?: boolean }>("/api/vendor/margin-lists").catch(() => null),
      getJson<{ categories?: CategoryOption[] }>("/api/vendor/categories").catch(() => null),
    ]);
    if (s?.suppliers) setSuppliers(s.suppliers);
    if (p?.purchases) setPurchases(p.purchases);
    if (Array.isArray(ml?.lists)) setMarginLists(ml.lists);
    if (Array.isArray(cats?.categories)) setCategories(cats.categories);
    const iva = me?.vendor?.iva_recuperable;
    setIvaRecuperable(iva === true || iva === false ? !!iva : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Llegada desde "Ver origen" (tab Gastos): abre la compra que generó el
  // gasto, la resalta un rato y la trae a la vista. El nonce hace que dos
  // clics seguidos al mismo origen vuelvan a disparar el resaltado.
  useEffect(() => {
    if (!highlightNonce || !highlightPurchaseId) return;
    openDetail(highlightPurchaseId);
    setHighlighted(highlightPurchaseId);
    const t = window.setTimeout(() => {
      document
        .getElementById(`purchase-${highlightPurchaseId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 200);
    const clear = window.setTimeout(() => setHighlighted(null), 4000);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(clear);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightNonce, highlightPurchaseId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return purchases;
    return purchases.filter(
      (p) =>
        (p.supplier_name || "").toLowerCase().includes(q) ||
        (p.receipt_number || "").toLowerCase().includes(q)
    );
  }, [purchases, search]);

  function fmtDate(iso: string) {
    const [y, m, d] = iso.slice(0, 10).split("-");
    return `${d}/${m}/${y}`;
  }

  async function openDetail(id: string) {
    if (expanded === id) {
      setExpanded(null);
      return;
    }
    setDetail(null);
    setExpanded(id);
    const d = await getJson<PurchaseDetail>(`/api/vendor/purchases/${id}`);
    if (d) {
      setDetail(d);
    } else {
      // Si falla, se colapsa para no mostrar el detalle de otra compra.
      setExpanded(null);
    }
  }

  async function deletePurchase(id: string) {
    if (!window.confirm("¿Borrar esta compra? Los costos vuelven al precio de la compra anterior.")) return;
    const r = await apiJson(`/api/vendor/purchases/${id}`, { method: "DELETE" });
    if (!r.ok) return setMsg(r.error || "No se pudo borrar");
    setMsg("Compra borrada y costos revertidos ✅");
    setExpanded(null);
    await loadAll();
    onChanged();
  }

  async function deleteSupplier(s: Supplier) {
    if (!window.confirm(`¿Borrar “${s.name}”?`)) return;
    const res = await fetch(`/api/vendor/suppliers/${s.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg(data?.error || "No se pudo borrar");
    setMsg(data?.archived ? `“${s.name}” archivado (tiene compras en el historial)` : "Proveedor borrado");
    await loadAll();
  }

  // Creado un ítem desde la compra: entra arriba del desplegable para que
  // quede seleccionado y siga disponible si se abre otra compra.
  function handleItemCreated(created: CreatedItem) {
    if (created.kind === "ing") {
      setCreatedIngredients((prev) => [created.item, ...prev.filter((x) => x.id !== created.item.id)]);
    } else if (created.kind === "prod") {
      setCreatedProducts((prev) => [created.item, ...prev.filter((x) => x.id !== created.item.id)]);
    } else {
      setCreatedVariants((prev) => [created.item, ...prev.filter((x) => x.id !== created.item.id)]);
    }
  }

  if (loading) {
    return (
      <div className="space-y-2">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="h-16 rounded-xl bg-muted animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4 min-w-0 overflow-x-hidden">
      <div className="flex items-center gap-2 flex-wrap">
        <Button size="sm" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Cerrar" : "+ Nueva compra"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={extracting}
          title="Podés elegir varias fotos del mismo comprobante: se leen todas juntas"
          onClick={() => document.getElementById("extract-invoice-input")?.click()}
        >
          {extracting ? "Leyendo…" : "📸 Leer factura"}
        </Button>
        <input
          id="extract-invoice-input"
          type="file"
          accept="image/*,application/pdf"
          multiple
          className="hidden"
          onChange={async (e) => {
            const files = Array.from(e.target.files || []);
            if (files.length) await handleExtractInvoice(files);
            e.target.value = "";
          }}
        />
        <Button size="sm" variant="outline" onClick={() => setShowSuppliers((v) => !v)}>
          🏭 Proveedores ({suppliers.filter((s) => s.active).length})
        </Button>
      </div>
      {extractMsg && <p className="text-xs text-muted-foreground">{extractMsg}</p>}

      {duplicate && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200 space-y-2">
          <p className="font-medium">
            ⚠️ {duplicate.type === "exact_file"
              ? "Este comprobante ya fue registrado"
              : "Hay una compra parecida (no te bloquea)"}
          </p>
          <p className="text-xs">
            {duplicate.reason || (duplicate.type === "exact_file" ? "Es el mismo archivo" : "Mismo proveedor y monto cercano")}.
            {" "}Compra del {duplicate.purchased_at || "—"} · {duplicate.receipt_number || "sin n°"} · ${Number(duplicate.total || 0).toLocaleString("es-AR")}
          </p>
          {duplicate.type !== "exact_file" && (
            <p className="text-xs">Si es una factura nueva, seguí cargando con normalidad.</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={duplicateReason}
              onChange={(e) => setDuplicateReason(e.target.value)}
              placeholder="Motivo (opcional)"
              className="h-8 text-xs max-w-xs"
            />
            <Button
              size="sm"
              onClick={() => {
                setFormInitial((prev) =>
                  prev ? { ...prev, allowDuplicate: true, duplicateReason } : prev
                );
                setFormNonce((n) => n + 1);
                setDuplicate(null);
              }}
            >
              Es nueva, cargar igual
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setDuplicate(null);
                setShowForm(false);
                setFormInitial(null);
                setExtractMsg("");
              }}
            >
              Cancelar
            </Button>
          </div>
        </div>
      )}

      {msg && (
        <div className="flex items-center gap-3 flex-wrap">
          <p className="text-sm text-green-600">{msg}</p>
          <button
            type="button"
            className="text-sm text-primary underline underline-offset-2"
            onClick={() => { window.location.href = "/vendor/precios/asistente"; }}
          >
            Terminar precios →
          </button>
        </div>
      )}

      {showForm && (
        <PurchaseForm
          key={formNonce}
          initial={formInitial}
          suppliers={suppliers}
          ingredients={listIngredients}
          products={listProducts}
          variants={listVariants}
          allowMerchandise={allowMerchandise}
          ivaRecuperable={ivaRecuperable}
          lists={marginLists}
          categories={categories}
          onCategoryCreated={(cat) => setCategories((prev) => [...prev.filter((c) => c.id !== cat.id), cat])}
          onIvaChange={async (value) => {
            setIvaRecuperable(value);
            try {
              await apiJson("/api/vendor/me", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ iva_recuperable: value }),
              });
            } catch { /* best-effort */ }
          }}
          onSupplierCreated={loadAll}
          onItemCreated={handleItemCreated}
          onDone={() => {
            setShowForm(false);
            setMsg("Compra guardada y costos actualizados ✅");
            loadAll();
            onChanged();
          }}
          onCancel={() => setShowForm(false)}
        />
      )}

      {showSuppliers && (
        <Card className="p-3 space-y-2">
          <div className="flex items-center justify-between px-1">
            <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wide">Proveedores</p>
            <Button size="sm" variant="outline" onClick={() => setEditingSupplier("new")}>+ Proveedor</Button>
          </div>
          {editingSupplier && (
            <SupplierForm
              initial={editingSupplier === "new" ? null : editingSupplier}
              onDone={() => {
                setEditingSupplier(null);
                loadAll();
              }}
              onCancel={() => setEditingSupplier(null)}
            />
          )}
          {suppliers.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-3">
              Todavía no hay proveedores. Creá el primero — o se crea solo al cargar una compra.
            </p>
          )}
          {suppliers.map((s) => (
            <div key={s.id} className={`flex items-center gap-2 rounded-xl border border-border p-2.5 ${!s.active ? "opacity-50" : ""}`}>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium truncate">{s.name}</span>
                {s.phone && <span className="block text-xs text-muted-foreground">{s.phone}</span>}
              </span>
              {!s.active && <Badge variant="secondary">Archivado</Badge>}
              <Button size="sm" variant="outline" onClick={() => setEditingSupplier(s)}>Editar</Button>
              <Button size="sm" variant="ghost" className="text-red-600" onClick={() => deleteSupplier(s)}>Borrar</Button>
            </div>
          ))}
        </Card>
      )}

      <Card className="p-3">
        <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wide px-1 mb-2">
          Historial de compras
        </p>
        <div className="space-y-1.5 max-h-[70vh] overflow-y-auto">
          {filtered.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-6">
              Todavía no hay compras. Con la primera, los costos se actualizan solos.
            </p>
          )}
          {filtered.map((p) => (
            <div
              key={p.id}
              id={`purchase-${p.id}`}
              className={`rounded-xl border ${highlighted === p.id ? "border-primary ring-2 ring-primary/30" : "border-border"}`}
            >
              <button
                onClick={() => openDetail(p.id)}
                className="w-full text-left p-2.5 flex items-center gap-2"
              >
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium truncate">
                    {p.supplier_name || "Sin proveedor"}
                  </span>
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {fmtDate(p.purchased_at)} · {RECEIPT_TYPE_LABEL[p.receipt_type] || p.receipt_type}
                    {p.receipt_number ? ` ${p.receipt_number}` : ""} · {p.items_count} ítems
                  </span>
                </span>
                <span className="text-sm font-bold tabular-nums flex-shrink-0">
                  {formatMoney(Number(p.total))}
                </span>
                <span className="text-muted-foreground text-xs flex-shrink-0">{expanded === p.id ? "▲" : "▼"}</span>
              </button>
              {expanded === p.id && detail?.purchase.id === p.id ? (
                <div className="border-t border-border px-2.5 py-2 space-y-1">
                  {detail.items.map((it) => (
                    <div key={it.id} className="flex justify-between gap-2 text-xs tabular-nums">
                      <span className="text-muted-foreground truncate">
                        {it.ingredient_id
                          ? `${it.ingredient_name} · ${Number(it.qty).toLocaleString("es-AR")} ${it.unit} × ${formatMoney(Number(it.unit_cost_net))}/${it.ingredient_unit}`
                          : `${it.variant_id ? `${it.product_name || ""} (${it.variant_color || ""} · ${it.variant_talle || ""})` : it.product_name || "Ítem"} · ${Number(it.qty).toLocaleString("es-AR")} u. × ${formatMoney(Number(it.unit_cost_net))} c/u`}
                      </span>
                      <span className="font-medium flex-shrink-0">{formatMoney(Number(it.line_total))}</span>
                    </div>
                  ))}
                  {p.notes && <p className="text-xs text-muted-foreground italic">{p.notes}</p>}
                  {p.attachment_urls && p.attachment_urls.length > 0 && (
                    <div className="pt-2">
                      <p className="text-xs font-semibold text-muted-foreground mb-1">Comprobantes adjuntos:</p>
                      <div className="flex flex-wrap gap-2">
                        {p.attachment_urls.map((url, i) => (
                          <div key={i}>
                            {url.toLowerCase().endsWith(".pdf") ? (
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-1 rounded-lg border border-border bg-muted px-2 py-1 text-xs text-primary hover:underline"
                              >
                                📄 Ver PDF {i + 1}
                              </a>
                            ) : (
                              <a href={url} target="_blank" rel="noopener noreferrer" className="block">
                                <ProductImage
                                  src={url}
                                  name={`Comprobante ${i + 1}`}
                                  alt={`Comprobante ${i + 1}`}
                                  className="h-16 w-16 rounded-lg border border-border object-cover"
                                />
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="pt-1">
                    <Button size="sm" variant="ghost" className="text-red-600 h-7 text-xs" onClick={() => deletePurchase(p.id)}>
                      Borrar compra (revierte costos)
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground px-2.5 py-2">Cargando detalle…</p>
              )}
            </div>
          ))}
        </div>
      </Card>
      <p className="text-xs text-muted-foreground">
        Cada compra actualiza el costo al último precio neto y deja historial. Borrar una compra revierte los costos a la compra anterior.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Historial de precios de un insumo (variación en el tiempo).
// ---------------------------------------------------------------------------
type PricePoint = {
  purchased_at: string;
  receipt_type: string;
  supplier_name: string | null;
  qty: number;
  unit: string;
  unit_cost_net: number;
  line_total: number;
};

export function PriceHistory({ ingredientId, baseUnit }: { ingredientId: string; baseUnit: string }) {
  const [history, setHistory] = useState<PricePoint[] | null>(null);

  useEffect(() => {
    getJson<{ history: PricePoint[] }>(`/api/vendor/purchases/prices?ingredientId=${ingredientId}`).then(
      (d) => setHistory(d?.history ?? [])
    );
  }, [ingredientId]);

  if (!history || history.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Sin compras registradas todavía. Al cargar una compra, el costo se actualiza solo.
      </p>
    );
  }

  function fmtDate(iso: string) {
    const [y, m, d] = iso.slice(0, 10).split("-");
    return `${d}/${m}`;
  }

  return (
    <div className="rounded-xl bg-muted/60 p-2.5 space-y-1">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Últimas compras</p>
      {history.slice(0, 5).map((h, i) => {
        const older = history[i + 1];
        const prev = older ? Number(older.unit_cost_net) : null;
        const cur = Number(h.unit_cost_net);
        const pct = prev ? ((cur - prev) / prev) * 100 : null;
        return (
          <div key={`${h.purchased_at}-${i}`} className="flex items-center justify-between gap-2 text-xs tabular-nums">
            <span className="text-muted-foreground truncate">
              {fmtDate(h.purchased_at)} · {h.supplier_name || "s/prov."} · {Number(h.qty).toLocaleString("es-AR")} {h.unit}
            </span>
            <span className="flex items-center gap-1.5 flex-shrink-0">
              <span className="font-medium">{formatMoney(cur)}/{baseUnit}</span>
              {pct !== null && Math.abs(pct) >= 0.05 && (
                <Badge className={pct > 0 ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"}>
                  {pct > 0 ? "▲" : "▼"} {Math.abs(pct).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%
                </Badge>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
