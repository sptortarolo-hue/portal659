"use client";

import { useEffect, useMemo, useState } from "react";
import { Image as ImageIcon, Save, Search, Upload } from "lucide-react";
import { ProductImage } from "@/components/product-image";
import { Badge, Button, Card, Input } from "@/components/panel-ui";
import type { MxProductOverride } from "@/lib/menu-experience";

export type MxCatalogProduct = {
  id: string;
  name: string;
  category?: string | null;
  price: number | string;
  promo_price?: number | string | null;
  image_url?: string | null;
  description?: string | null;
  available?: boolean;
  online_available?: boolean;
  stock?: number | null;
  stock_control?: boolean;
};

type Product = MxCatalogProduct;

type Props = {
  products: Product[];
  overrides: Record<string, MxProductOverride>;
  disabled?: boolean;
  disabledMessage?: string;
  onOverridesChange?: (overrides: Record<string, MxProductOverride>) => void;
};

const money = (n: number | string) => `$${Number(n ?? 0).toLocaleString("es-AR")}`;
const norm = (s: string | null | undefined) =>
  (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

function isHidden(p: Product, o?: MxProductOverride) {
  return o?.hiddenInMx === true || p.online_available === false || p.available === false;
}

/** Páginas al dibujar: con miles de productos el panel se arrastraba. */
const PAGE = 50;

export function MxCatalogManager({ products, overrides, disabled = false, disabledMessage, onOverridesChange }: Props) {
  const [rows, setRows] = useState<Record<string, MxProductOverride>>(overrides);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [draft, setDraft] = useState({
    badge: "",
    sort: 0,
    ingredients: "",
    allergens: "",
    heroImageUrl: "",
  });

  const [lastOverrides, setLastOverrides] = useState(overrides);
  if (overrides !== lastOverrides) {
    setLastOverrides(overrides);
    setRows(overrides);
  }

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(""), 3500);
    return () => clearTimeout(t);
  }, [msg]);

  const categories = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) {
      const name = p.category?.trim() || "Sin categoría";
      map.set(name, (map.get(name) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [products]);

  const filtered = useMemo(() => {
    const q = norm(query);
    return products.filter((p) => {
      if (cat && (p.category?.trim() || "Sin categoría") !== cat) return false;
      if (!q) return true;
      return (
        norm(p.name).includes(q) ||
        norm(p.description).includes(q) ||
        norm(p.category).includes(q) ||
        norm(rows[p.id]?.ingredients).includes(q)
      );
    });
  }, [products, query, cat, rows]);

  // Volver a la primera página al cambiar búsqueda/categoría (patrón derived-state).
  const filterKey = `${query}|${cat ?? ""}`;
  const [lastFilterKey, setLastFilterKey] = useState(filterKey);
  if (filterKey !== lastFilterKey) {
    setLastFilterKey(filterKey);
    setShown(PAGE);
  }
  const paged = filtered.slice(0, shown);

  const visibleCount = useMemo(
    () => products.filter((p) => !isHidden(p, rows[p.id])).length,
    [products, rows]
  );

  /** Ocultos por el eje MX (`hidden_in_mx`): los únicos que "Mostrar todo" puede devolver. */
  const hiddenMxCount = useMemo(
    () => products.filter((p) => rows[p.id]?.hiddenInMx === true).length,
    [products, rows]
  );

  async function patch(p: Product, body: Record<string, unknown>, successMsg?: string) {
    if (disabled) return;
    setBusyId(p.id);
    setMsg("");
    try {
      const res = await fetch(`/api/vendor/menu-experience/product/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(data.error || `No se pudo actualizar ${p.name}`);
        return;
      }
      setRows((prev) => {
        const next = { ...prev, [p.id]: { ...prev[p.id], ...body } as MxProductOverride };
        onOverridesChange?.(next);
        return next;
      });
      if (successMsg) setMsg(successMsg);
    } catch {
      setMsg(`No se pudo actualizar ${p.name}`);
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(p: Product) {
    const o = rows[p.id];
    setEditingId(p.id);
    setDraft({
      badge: o?.badge ?? "",
      sort: o?.sort ?? 0,
      ingredients: o?.ingredients ?? "",
      allergens: (o?.allergens ?? []).join(", "),
      heroImageUrl: o?.heroImageUrl ?? "",
    });
  }

  async function saveEdit(p: Product) {
    await patch(p, {
      badge: draft.badge.trim() || null,
      sort: Number(draft.sort) || 0,
      ingredients: draft.ingredients.trim() || null,
      allergens: draft.allergens.split(",").map((s) => s.trim()).filter(Boolean),
      heroImageUrl: draft.heroImageUrl.trim() || null,
    }, `${p.name} actualizado`);
    setEditingId(null);
  }

  /** Refrescar overrides desde el servidor (una sola fuente) tras un bulk. */
  async function refreshOverrides() {
    const cfg = await fetch("/api/vendor/menu-experience", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    const fresh = (cfg.overrides || {}) as Record<string, MxProductOverride>;
    setRows(fresh);
    onOverridesChange?.(fresh);
  }

  async function hideOutOfStock() {
    if (disabled || bulkBusy) return;
    setBulkBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/vendor/menu-experience/hide-out-of-stock", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(data.error || "No se pudieron ocultar los sin stock.");
        return;
      }
      const hiddenIds: string[] = Array.isArray(data.ids) ? data.ids : [];
      if (!hiddenIds.length) {
        setMsg("No hay productos visibles con stock 0.");
        return;
      }
      await refreshOverrides();
      setMsg(`${hiddenIds.length} productos sin stock quedaron ocultos.`);
    } catch {
      setMsg("No se pudieron ocultar los sin stock.");
    } finally {
      setBulkBusy(false);
    }
  }

  /** Contrapartida bulk: devuelve a la carta todo lo oculto en MX (ver endpoint). */
  async function showAllHidden() {
    if (disabled || bulkBusy) return;
    setBulkBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/vendor/menu-experience/show-all-hidden", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(data.error || "No se pudieron mostrar los productos ocultos.");
        return;
      }
      const shownIds: string[] = Array.isArray(data.ids) ? data.ids : [];
      if (!shownIds.length) {
        setMsg("No hay productos ocultos en la carta.");
        return;
      }
      await refreshOverrides();
      setMsg(`${shownIds.length} productos volvieron a mostrarse en la carta.`);
    } catch {
      setMsg("No se pudieron mostrar los productos ocultos.");
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <Card variant="default" padding="md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="ts-caption text-muted-foreground">Productos publicados</p>
            <p className="ts-title text-2xl">
              {visibleCount} de {products.length}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={hideOutOfStock} disabled={disabled || bulkBusy}>
              Ocultar sin stock
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={showAllHidden}
              disabled={disabled || bulkBusy || hiddenMxCount === 0}
              title={hiddenMxCount === 0 ? "No hay productos ocultos en la carta" : "Vuelve a mostrar todo lo oculto en la carta (no reactiva productos no disponibles u offline del catálogo)"}
            >
              {bulkBusy ? "…" : hiddenMxCount > 0 ? `Mostrar todo (${hiddenMxCount})` : "Mostrar todo"}
            </Button>
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar plato, descripción o ingrediente"
          icon={<Search className="h-4 w-4" />}
          wrapClassName="min-w-[240px] flex-1"
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setCat(null)}
          className={`rounded-full border px-3 py-1 text-sm ${cat === null ? "border-primary bg-primary/10 font-semibold" : "border-border text-muted-foreground"}`}
        >
          Todas ({products.length})
        </button>
        {categories.map(([name, count]) => (
          <button
            key={name}
            type="button"
            onClick={() => setCat(name)}
            className={`rounded-full border px-3 py-1 text-sm ${cat === name ? "border-primary bg-primary/10 font-semibold" : "border-border text-muted-foreground"}`}
          >
            {name} ({count})
          </button>
        ))}
      </div>

      {disabled && disabledMessage ? (
        <Card variant="flat" padding="md">
          <p className="ts-body text-amber-700">{disabledMessage}</p>
        </Card>
      ) : null}

      {msg ? (
        <Card variant="flat" padding="sm">
          <p className="ts-body">{msg}</p>
        </Card>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {paged.map((p) => {
          const o = rows[p.id];
          const hiddenMx = o?.hiddenInMx === true;
          const notOnline = p.online_available === false;
          const notAvail = p.available === false;
          const out = p.stock_control === true && Number(p.stock ?? 0) <= 0;
          return (
            <Card key={p.id} variant="interactive" padding="none">
              <div className="grid gap-3 p-4">
                <div className="flex gap-3">
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-md bg-muted">
                    <ProductImage
                      src={o?.heroImageUrl || p.image_url}
                      name={p.name}
                      alt={p.name}
                      className="h-full w-full"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1">
                      <p className="ts-body-strong truncate">{p.name}</p>
                      {o?.featured ? <Badge tone="warning">Destacado</Badge> : null}
                      {o?.recommended ? <Badge tone="success">Recomendado</Badge> : null}
                      {o?.badge ? <Badge tone="info">{o.badge}</Badge> : null}
                      {hiddenMx ? <Badge tone="neutral">Oculta en carta</Badge> : null}
                      {notOnline ? <Badge tone="neutral">No se vende online</Badge> : null}
                      {notAvail ? <Badge tone="neutral">No disponible</Badge> : null}
                      {out ? <Badge tone="warning">Stock 0</Badge> : null}
                      {p.promo_price != null ? <Badge tone="danger">Promo</Badge> : null}
                    </div>
                    <p className="ts-caption mt-1">{p.category || "Sin categoría"}</p>
                    <p className="ts-body-strong mt-1">{money(p.promo_price ?? p.price)}</p>
                  </div>
                </div>

                {p.description ? <p className="ts-body text-muted-foreground">{p.description}</p> : null}

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant={hiddenMx ? "primary" : "secondary"}
                    onClick={() => patch(p, { hiddenInMx: !hiddenMx }, hiddenMx ? `${p.name} ahora se muestra` : `${p.name} quedó oculto`)}
                    disabled={disabled || busyId === p.id || notAvail || notOnline}
                  >
                    {notAvail ? "No disponible" : notOnline ? "No se vende online" : hiddenMx ? "Mostrar en carta" : "Ocultar de la carta"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => patch(p, { recommended: !(o?.recommended ?? false) })}
                    disabled={disabled || busyId === p.id}
                  >
                    {o?.recommended ? "Quitar recomendado" : "Recomendar"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => patch(p, { featured: !(o?.featured ?? false) })}
                    disabled={disabled || busyId === p.id}
                  >
                    {o?.featured ? "Quitar destacado" : "Destacar"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => (editingId === p.id ? setEditingId(null) : startEdit(p))}
                    disabled={disabled || busyId === p.id}
                  >
                    {editingId === p.id ? "Cerrar edición" : "Editar detalle"}
                  </Button>
                </div>

                {editingId === p.id ? (
                  <div className="grid gap-2 rounded-md border border-border bg-muted/40 p-3">
                    <Input
                      value={draft.badge}
                      onChange={(e) => setDraft({ ...draft, badge: e.target.value })}
                      placeholder="Badge (Nuevo, Más pedido…)"
                    />
                    <div className="grid gap-2 sm:grid-cols-[120px_1fr]">
                      <Input
                        type="number"
                        value={draft.sort}
                        onChange={(e) => setDraft({ ...draft, sort: Number(e.target.value) || 0 })}
                        placeholder="Orden"
                      />
                      <Input
                        value={draft.ingredients}
                        onChange={(e) => setDraft({ ...draft, ingredients: e.target.value })}
                        placeholder="Ingredientes"
                      />
                    </div>
                    <Input
                      value={draft.allergens}
                      onChange={(e) => setDraft({ ...draft, allergens: e.target.value })}
                      placeholder="Alérgenos separados por coma"
                    />
                    <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                      <Input
                        value={draft.heroImageUrl}
                        onChange={(e) => setDraft({ ...draft, heroImageUrl: e.target.value })}
                        placeholder="Foto destacada URL (opcional)"
                      />
                      <label className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-md border border-border bg-card px-3 text-sm font-medium hover:bg-muted">
                        <Upload className="h-4 w-4" />
                        Subir foto
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            setBusyId(p.id);
                            setMsg("");
                            try {
                              const form = new FormData();
                              form.append("file", file);
                              form.append("kind", "hero_image");
                              form.append("folder", "menu-experience");
                              form.append("productId", p.id);
                              const res = await fetch("/api/vendor/menu-experience/media", { method: "POST", body: form });
                              const data = await res.json().catch(() => ({}));
                              if (!res.ok || !data.url) {
                                setMsg(data.error || "No se pudo subir la foto");
                                return;
                              }
                              setDraft((d) => ({ ...d, heroImageUrl: data.url as string }));
                              setMsg("Foto subida. Guardá el detalle del plato.");
                            } catch {
                              setMsg("No se pudo subir la foto");
                            } finally {
                              setBusyId(null);
                              e.target.value = "";
                            }
                          }}
                        />
                      </label>
                    </div>
                    <div className="flex justify-end">
                      <Button size="sm" onClick={() => saveEdit(p)} disabled={disabled || busyId === p.id}>
                        <Save className="h-4 w-4" />
                        Guardar detalle
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            </Card>
          );
        })}
      </div>

      {filtered.length > shown ? (
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
            Ver más ({filtered.length - shown} más)
          </Button>
        </div>
      ) : null}

      {!filtered.length ? (
        <Card variant="flat" padding="lg">
          <div className="grid place-items-center gap-2 text-center">
            <ImageIcon className="h-8 w-8 text-muted-foreground" />
            <p className="ts-body-strong">No encontramos platos para este filtro.</p>
            <p className="ts-body text-muted-foreground">Probá con otra búsqueda o elegí “Todas”.</p>
          </div>
        </Card>
      ) : null}
    </div>
  );
}