"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import DeleteConfirmModal from "@/components/admin/delete-confirm-modal";
import { OfferCard } from "@/components/offers/offer-card";
import {
  KIND_LABELS,
  KIND_SHORT,
  PROMO_CAP,
  PROMO_KINDS,
  promotedProductHref,
  type MostOrderedSuggestion,
  type PromoKind,
  type PromotedItem,
} from "@/lib/promocion";
import { promotedItemText, promotedRailText, promocionWaLink } from "@/lib/promocion-share";
import { ZONES } from "@/lib/config";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Flame,
  Pencil,
  Plus,
  Search,
  Share2,
  Sparkles,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";

const ZONE_NAMES: Record<string, string> = Object.fromEntries(ZONES.map((z) => [z.slug, z.name]));
const ZONE_KEY = "portal659-promocion-zone";

type ZoneOption = { slug: string; name: string; active: boolean };

type SearchResult = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  promo_price: number | null;
  promo_only: boolean;
  image_url: string | null;
  category: string | null;
  unit: string | null;
  featured_today: boolean;
  store_slug: string;
  store_name: string;
  vertical: string | null;
  kinds: PromoKind[];
};

type Data = {
  zone: string;
  migration: boolean;
  cap: number;
  zones: ZoneOption[];
  items: PromotedItem[];
  suggestions: MostOrderedSuggestion[];
};

const KIND_ICONS = {
  destacado: Sparkles,
  mas_vendido: Flame,
  recomendado: ThumbsUp,
} as const;

export default function AdminPromocionPage() {
  const [zone, setZone] = useState<string>(ZONES[0].slug);
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Alta
  const [addOpen, setAddOpen] = useState(false);
  const [addKind, setAddKind] = useState<PromoKind>("destacado");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);

  // Edición
  const [editItem, setEditItem] = useState<PromotedItem | null>(null);
  const [editForm, setEditForm] = useState({ note: "", share_text: "", image_url: "" });

  // Borrado
  const [deleteItem, setDeleteItem] = useState<PromotedItem | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(ZONE_KEY);
      if (saved && ZONES.some((z) => z.slug === saved)) setZone(saved);
    } catch {
      /* storage bloqueado: default */
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/promocion?zone=${encodeURIComponent(zone)}`);
      const json = await res.json();
      if (json.error) {
        setError(json.error);
        return;
      }
      setData(json as Data);
    } catch {
      setError("No se pudo cargar la sección");
    } finally {
      setLoading(false);
    }
  }, [zone]);

  useEffect(() => {
    load();
  }, [load]);

  function pickZone(next: string) {
    setZone(next);
    try {
      window.localStorage.setItem(ZONE_KEY, next);
    } catch {
      /* noop */
    }
  }

  const siteUrl = typeof window !== "undefined" ? window.location.origin : "";
  const zoneName = ZONE_NAMES[zone] || "";

  const items = data?.items ?? [];
  const byKind = useMemo(() => {
    const map: Record<PromoKind, PromotedItem[]> = { destacado: [], mas_vendido: [], recomendado: [] };
    for (const it of [...items].sort((a, b) => a.position - b.position)) map[it.kind]?.push(it);
    return map;
  }, [items]);

  const promotedIds = useMemo(
    () => new Set(items.map((i) => i.product_id)),
    [items]
  );

  // ---- acciones ----

  async function add(kind: PromoKind, productId: string) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/promocion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, productId, zone }),
      });
      const json = await res.json();
      if (json.error) {
        setError(json.error);
        return;
      }
      setAddOpen(false);
      setQuery("");
      setResults(null);
      await load();
    } catch {
      setError("No se pudo agregar");
    } finally {
      setBusy(false);
    }
  }

  async function patch(id: string, body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/promocion", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...body }),
      });
      const json = await res.json();
      if (json.error) {
        setError(json.error);
        return;
      }
      await load();
    } catch {
      setError("No se pudo guardar");
    } finally {
      setBusy(false);
    }
  }

  async function move(item: PromotedItem, dir: -1 | 1) {
    const list = byKind[item.kind] ?? [];
    const idx = list.findIndex((i) => i.id === item.id);
    const other = list[idx + dir];
    if (!other) return;
    await patch(item.id, { position: other.position });
    await patch(other.id, { position: item.position });
  }

  async function remove() {
    if (!deleteItem) return;
    setBusy(true);
    try {
      await fetch("/api/admin/promocion", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: deleteItem.id }),
      });
      setDeleteItem(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  function shareItem(item: PromotedItem) {
    // Texto propio (si lo cargó el admin) + el link al producto al final:
    // el link NUNCA se pierde, es lo que abre la ficha con la foto.
    const custom = item.share_text?.trim();
    const link = `${siteUrl}${promotedProductHref(item.vendor.slug, item.product.id)}`;
    const text = custom
      ? `${custom}\n\n${link}\n\nPortal 659 — pedí directo al comercio, 0% comisión.`
      : promotedItemText({ item, siteUrl, zoneName });
    window.open(promocionWaLink("", text), "_blank", "noopener");
  }

  function shareRail(kind: PromoKind) {
    const list = (byKind[kind] ?? []).filter((i) => i.active);
    const text = promotedRailText({ kind, items: list, siteUrl, zoneName });
    window.open(promocionWaLink("", text), "_blank", "noopener");
  }

  async function runSearch(q: string) {
    setQuery(q);
    if (q.trim().length < 2) {
      setResults(null);
      return;
    }
    setSearching(true);
    try {
      const res = await fetch(
        `/api/admin/promocion?zone=${encodeURIComponent(zone)}&q=${encodeURIComponent(q.trim())}`
      );
      const json = await res.json();
      setResults((json.results ?? []) as SearchResult[]);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  }

  function openEdit(item: PromotedItem) {
    setEditItem(item);
    setEditForm({
      note: item.note ?? "",
      share_text: item.share_text ?? "",
      image_url: item.image_url ?? "",
    });
  }

  async function saveEdit() {
    if (!editItem) return;
    await patch(editItem.id, editForm);
    setEditItem(null);
  }

  const total = items.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">Promoción del barrio</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Elegí productos de los comercios para compartir en WhatsApp y mostrar en{" "}
            <a href="/promocion" target="_blank" rel="noopener" className="text-primary hover:underline">
              /promocion
            </a>
            . Se ven igual que en la página.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Label className="text-xs text-muted-foreground whitespace-nowrap">Zona</Label>
          <select
            className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            value={zone}
            onChange={(e) => pickZone(e.target.value)}
          >
            {ZONES.map((z) => (
              <option key={z.slug} value={z.slug}>
                {z.name}
                {z.active ? "" : " (inactiva)"}
              </option>
            ))}
          </select>
          <span className="text-sm text-muted-foreground whitespace-nowrap">{total} productos</span>
        </div>
      </div>

      {data && !data.migration && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="h-5 w-5 flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">Falta aplicar la migración</p>
            <p className="mt-1">
              Corré en el contenedor:{" "}
              <code className="rounded bg-amber-100 px-1.5 py-0.5 text-xs">
                docker exec -i portal659-db psql -U portal659 -d portal659 {"<"} supabase/self-host/migrate-portal-promocion.sql
              </code>
            </p>
            <p className="mt-1">Las sugerencias de abajo funcionan igual; recién al aplicar se pueden guardar las listas.</p>
          </div>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {/* Sugerencias: lo más pedido del barrio */}
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="font-medium text-lg flex items-center gap-2">
              <Flame className="h-5 w-5 text-primary" />
              Lo más pedido del barrio
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              Top de ventas de los últimos 7 días en {zoneName}. Un toque y queda promovido.
            </p>
          </div>
        </div>
        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-52 rounded-xl bg-muted animate-pulse" />
            ))}
          </div>
        ) : (data?.suggestions ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay ventas suficientes en la zona.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {(data?.suggestions ?? []).map((s) => (
              <div key={s.product_id} className="space-y-2">
                <OfferCard
                  preview
                  name={s.product_name}
                  description={null}
                  price={Number(s.price) || 0}
                  promoPrice={s.promo_price ?? null}
                  category={s.category ?? null}
                  storeName={s.store_name}
                  storeSlug={s.store_slug}
                  imageUrl={s.image_url ?? null}
                  vertical={s.store_vertical}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">{s.total_qty} vendidos</span>
                  {s.kinds && s.kinds.length > 0 ? (
                    <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-primary/10 text-primary">
                      Ya en {s.kinds.map((k) => KIND_LABELS[k]).join(" · ")}
                    </span>
                  ) : (
                    <div className="flex gap-1">
                      <button
                        disabled={busy}
                        onClick={() => add("destacado", s.product_id)}
                        className="p-1.5 rounded hover:bg-muted transition-colors disabled:opacity-40"
                        title="Destacar"
                      >
                        <Sparkles className="h-4 w-4" />
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => add("recomendado", s.product_id)}
                        className="p-1.5 rounded hover:bg-muted transition-colors disabled:opacity-40"
                        title="Recomendar del barrio"
                      >
                        <ThumbsUp className="h-4 w-4" />
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => add("mas_vendido", s.product_id)}
                        className="p-1.5 rounded hover:bg-muted transition-colors disabled:opacity-40"
                        title="Fijar en Más vendidos"
                      >
                        <Flame className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Las tres listas */}
      <div className="grid gap-5 lg:grid-cols-3">
        {PROMO_KINDS.map((kind) => {
          const list = byKind[kind] ?? [];
          const Icon = KIND_ICONS[kind];
          return (
            <section key={kind} className="rounded-xl border border-border bg-card p-5 flex flex-col">
              <div className="flex items-start justify-between gap-2 mb-4">
                <div>
                  <h2 className="font-medium text-lg flex items-center gap-2">
                    <Icon className="h-5 w-5 text-primary" />
                    {KIND_LABELS[kind]}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-1">
                    {list.length} de {PROMO_CAP} · {KIND_SHORT[kind]}
                  </p>
                </div>
                <div className="flex gap-1">
                  <button
                    onClick={() => shareRail(kind)}
                    disabled={list.filter((i) => i.active).length === 0}
                    className="p-1.5 rounded hover:bg-muted transition-colors disabled:opacity-30"
                    title="Compartir la lista por WhatsApp"
                  >
                    <Share2 className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => {
                      setAddKind(kind);
                      setAddOpen(true);
                      setQuery("");
                      setResults(null);
                    }}
                    className="p-1.5 rounded hover:bg-muted transition-colors"
                    title="Agregar producto"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="space-y-3">
                  {[...Array(2)].map((_, i) => (
                    <div key={i} className="h-52 rounded-xl bg-muted animate-pulse" />
                  ))}
                </div>
              ) : list.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin productos todavía.</p>
              ) : (
                <div className="space-y-3">
                  {list.map((item, idx) => (
                    <div
                      key={item.id}
                      className={`rounded-lg border border-border p-3 ${item.active ? "" : "opacity-60"}`}
                    >
                      <OfferCard
                        preview
                        name={item.product.name}
                        description={item.product.description}
                        price={item.product.price}
                        promoPrice={item.product.promo_price}
                        category={item.product.category}
                        storeName={item.vendor.store_name}
                        storeSlug={item.vendor.slug}
                        offerId={item.product.id}
                        featured={item.product.featured_today}
                        imageUrl={item.image_url || item.product.image_url}
                        vertical={item.vendor.vertical}
                      />
                      {item.note && (
                        <p className="text-[11px] text-muted-foreground mt-2 line-clamp-2">📝 {item.note}</p>
                      )}
                      <div className="flex items-center gap-1 mt-2">
                        <button
                          disabled={idx === 0 || busy}
                          onClick={() => move(item, -1)}
                          className="p-1.5 rounded hover:bg-muted transition-colors disabled:opacity-30"
                          title="Subir"
                        >
                          <ChevronUp className="h-4 w-4" />
                        </button>
                        <button
                          disabled={idx === list.length - 1 || busy}
                          onClick={() => move(item, 1)}
                          className="p-1.5 rounded hover:bg-muted transition-colors disabled:opacity-30"
                          title="Bajar"
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => patch(item.id, { active: !item.active })}
                          className="p-1.5 rounded hover:bg-muted transition-colors disabled:opacity-30"
                          title={item.active ? "Pausar" : "Activar"}
                        >
                          {item.active ? <Check className="h-4 w-4 text-emerald-600" /> : <X className="h-4 w-4 text-gray-400" />}
                        </button>
                        <button onClick={() => shareItem(item)} className="p-1.5 rounded hover:bg-muted transition-colors" title="Compartir por WhatsApp">
                          <Share2 className="h-4 w-4" />
                        </button>
                        <button onClick={() => openEdit(item)} className="p-1.5 rounded hover:bg-muted transition-colors" title="Editar">
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => setDeleteItem(item)}
                          className="p-1.5 rounded hover:bg-red-50 transition-colors ml-auto"
                          title="Quitar de la lista"
                        >
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Modal: agregar producto */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={`Agregar a ${KIND_LABELS[addKind]}`}
        size="lg"
        footer={
          <Button variant="outline" onClick={() => setAddOpen(false)}>
            Cerrar
          </Button>
        }
      >
        <div className="space-y-4">
          <div>
            <Label>Lista</Label>
            <select
              className="mt-1.5 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={addKind}
              onChange={(e) => setAddKind(e.target.value as PromoKind)}
            >
              {PROMO_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label>Buscar producto</Label>
            <div className="relative mt-1.5">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-10"
                placeholder="Nombre, SKU o comercio…"
                value={query}
                onChange={(e) => runSearch(e.target.value)}
              />
            </div>
            <p className="text-xs text-muted-foreground mt-1.5">
              Solo productos disponibles de comercios públicos con catálogo publicado.
            </p>
          </div>
          {searching && <p className="text-sm text-muted-foreground">Buscando…</p>}
          {!searching && results && results.length === 0 && (
            <p className="text-sm text-muted-foreground">Sin resultados.</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {(results ?? [])
              .filter((r) => !promotedIds.has(r.id))
              .map((r) => (
                <div key={r.id} className="space-y-2">
                  <OfferCard
                    preview
                    name={r.name}
                    description={r.description}
                    price={r.price}
                    promoPrice={r.promo_price}
                    category={r.category}
                    storeName={r.store_name}
                    storeSlug={r.store_slug}
                    offerId={r.id}
                    featured={r.featured_today}
                    imageUrl={r.image_url}
                    vertical={r.vertical}
                  />
                  <Button size="sm" className="w-full" disabled={busy} onClick={() => add(addKind, r.id)}>
                    <Plus className="h-4 w-4 mr-1" /> Agregar
                  </Button>
                </div>
              ))}
          </div>
        </div>
      </Modal>

      {/* Modal: editar */}
      <Modal
        open={!!editItem}
        onClose={() => setEditItem(null)}
        title={editItem ? `Editar — ${editItem.product.name}` : ""}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditItem(null)}>
              Cancelar
            </Button>
            <Button disabled={busy} onClick={saveEdit}>
              Guardar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <Label>Nota interna (solo el panel)</Label>
            <Textarea
              className="mt-1.5"
              rows={2}
              placeholder="Ej: pidió el dueño que salga primero"
              value={editForm.note}
              onChange={(e) => setEditForm({ ...editForm, note: e.target.value })}
            />
          </div>
          <div>
            <Label>Texto propio de WhatsApp (vacío = el estándar)</Label>
            <Textarea
              className="mt-1.5"
              rows={3}
              placeholder="Ej: ¡Probá las empanadas de Doña Nely! 👇"
              value={editForm.share_text}
              onChange={(e) => setEditForm({ ...editForm, share_text: e.target.value })}
            />
            <p className="text-xs text-muted-foreground mt-1">El link al producto se agrega solo al final.</p>
          </div>
          <div>
            <Label>Foto propia (URL, vacío = la del producto)</Label>
            <Input
              className="mt-1.5"
              placeholder="https://…"
              value={editForm.image_url}
              onChange={(e) => setEditForm({ ...editForm, image_url: e.target.value })}
            />
          </div>
        </div>
      </Modal>

      <DeleteConfirmModal
        open={!!deleteItem}
        onClose={() => setDeleteItem(null)}
        onConfirm={remove}
        loading={busy}
        title="Quitar de la promoción"
        message={
          deleteItem
            ? `¿Sacar "${deleteItem.product.name}" de ${KIND_LABELS[deleteItem.kind]}? El producto no se borra.`
            : ""
        }
      />
    </div>
  );
}