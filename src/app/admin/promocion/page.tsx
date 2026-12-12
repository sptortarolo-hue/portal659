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
  promoShareHref,
  type MostOrderedSuggestion,
  type PromoKind,
  type PromotedItem,
} from "@/lib/promocion";
import {
  promotedItemCaption,
  promotedItemText,
  promotedRailCaption,
  promotedRailText,
  promocionWaLink,
} from "@/lib/promocion-share";
import { promoListCardUrl, promoProductCardUrl, sharePromoCard } from "@/lib/promo-social-share";
import {
  DifusionModal,
  PromoDifusionPanel,
  type DifusionTarget,
} from "@/components/admin/promo-difusion-panel";
import { ZONES } from "@/lib/config";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Flame,
  Instagram,
  Megaphone,
  Pencil,
  Pin,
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

/** Tarjeta de una lista: fijada por el admin o automática. */
type PromoCard = {
  key: string;
  kind: PromoKind;
  auto: boolean;
  promoId: string | null;
  position: number;
  active: boolean;
  note: string | null;
  shareText: string | null;
  imageOverride: string | null;
  product: {
    id: string;
    name: string;
    description: string | null;
    price: number;
    promo_price: number | null;
    promo_only: boolean | null;
    image_url: string | null;
    category: string | null;
    unit: string | null;
    available: boolean;
    featured_today: boolean;
  };
  vendor: {
    id: string;
    slug: string;
    store_name: string;
    vertical: string | null;
    neighborhood: string | null;
    visibility: string | null;
    logo_url: string | null;
  };
};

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
  lists: Record<PromoKind, PromoCard[]>;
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
  // Feedback de compartir en redes (Instagram): la hoja nativa no devuelve
  // nada, y en el fallback hay que avisar que el texto quedó copiado.
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);

  // Difusión (WhatsApp grupos + Instagram): el modal arma los textos con
  // los mismos helpers que el compartir manual (snapshot editable).
  const [difusion, setDifusion] = useState<DifusionTarget | null>(null);

  // Alta
  const [addOpen, setAddOpen] = useState(false);
  const [addKind, setAddKind] = useState<PromoKind>("destacado");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);

  // Edición (solo fijados)
  const [editCard, setEditCard] = useState<PromoCard | null>(null);
  const [editForm, setEditForm] = useState({ note: "", share_text: "", image_url: "" });

  // Borrado (solo fijados)
  const [deleteCard, setDeleteCard] = useState<PromoCard | null>(null);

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

  const lists = data?.lists ?? { destacado: [], mas_vendido: [], recomendado: [] };
  const pinnedOnly = useMemo(() => {
    const map: Record<PromoKind, PromoCard[]> = { destacado: [], mas_vendido: [], recomendado: [] };
    for (const kind of PROMO_KINDS) map[kind] = (lists[kind] ?? []).filter((c) => !c.auto);
    return map;
  }, [lists]);

  // ---- acciones ----

  async function add(kind: PromoKind, productId: string, exclude = false) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/promocion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, productId, zone, active: !exclude }),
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

  async function patch(promoId: string, body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/promocion", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: promoId, ...body }),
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

  async function move(card: PromoCard, dir: -1 | 1) {
    const list = pinnedOnly[card.kind] ?? [];
    const idx = list.findIndex((c) => c.key === card.key);
    const other = list[idx + dir];
    if (!other || !card.promoId || !other.promoId) return;
    await patch(card.promoId, { position: other.position });
    await patch(other.promoId, { position: card.position });
  }

  async function remove() {
    if (!deleteCard?.promoId) return;
    setBusy(true);
    try {
      await fetch("/api/admin/promocion", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: deleteCard.promoId }),
      });
      setDeleteCard(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  function shareCard(card: PromoCard) {
    // Texto propio (si lo cargó el admin) + el link al producto al final:
    // el link NUNCA se pierde, es lo que abre la ficha con la foto.
    const custom = card.shareText?.trim();
    const link = `${siteUrl}${promotedProductHref(card.vendor.slug, card.product.id)}`;
    const text = custom
      ? `${custom}\n\n${link}\n\nPortal 659 — pedí directo al comercio, 0% comisión.`
      : promotedItemText({ item: asItem(card), siteUrl, zoneName });
    window.open(promocionWaLink("", text), "_blank", "noopener");
  }

  function shareRail(kind: PromoKind) {
    const list = (lists[kind] ?? []).filter((c) => c.active);
    const text = promotedRailText({ kind, items: list.map(asItem), siteUrl, zoneName });
    window.open(promocionWaLink("", text), "_blank", "noopener");
  }

  // Instagram / redes: caption sin markdown + la MISMA tarjeta que usa la
  // preview de WhatsApp. sharePromoCard abre la hoja nativa si el navegador
  // puede mandar archivos; si no, copia el texto y abre la imagen para
  // guardarla (nunca deja al admin sin camino).
  async function shareSocial(opts: { imageUrl: string; title: string; text: string; fileName: string }) {
    setShareBusy(true);
    setShareMsg(null);
    try {
      const r = await sharePromoCard(opts);
      setShareMsg(r.message);
    } catch {
      setShareMsg("No se pudo compartir. Probá de nuevo o copiá el texto a mano.");
    } finally {
      setShareBusy(false);
    }
  }

  function shareRailSocial(kind: PromoKind) {
    const list = (lists[kind] ?? []).filter((c) => c.active);
    if (list.length === 0) return;
    const title = `${KIND_LABELS[kind]} en ${zoneName}`;
    shareSocial({
      // formato "ig" → tarjeta vertical 1080x1350 (4:5), la del feed.
      imageUrl: promoListCardUrl({ kind, zone, items: list, siteUrl, formato: "ig" }),
      title,
      text: promotedRailCaption({ kind, items: list.map(asItem), siteUrl, zoneName }),
      fileName: `promo-${kind}-instagram.jpg`,
    });
  }

  function shareCardSocial(card: PromoCard) {
    shareSocial({
      imageUrl: promoProductCardUrl({ productId: card.product.id, siteUrl, formato: "ig" }),
      title: card.product.name,
      text: promotedItemCaption({ item: asItem(card), siteUrl, zoneName }),
      fileName: `promo-${card.product.id}-instagram.jpg`,
    });
  }

  // Difusión: una tarjeta. El texto arranca con el helper estándar (o el
  // propio del admin si lo cargó, con el link al final) y se puede editar
  // en el modal antes de encolar.
  function openDifusionCard(card: PromoCard) {
    const custom = card.shareText?.trim();
    const link = `${siteUrl}${promotedProductHref(card.vendor.slug, card.product.id)}`;
    setDifusion({
      kind: card.kind,
      scope: "item",
      productId: card.product.id,
      title: card.product.name,
      imageUrl: promoProductCardUrl({ productId: card.product.id, siteUrl, formato: "ig" }),
      waTexto: custom
        ? `${custom}\n\n${link}\n\nPortal 659 — pedí directo al comercio, 0% comisión.`
        : promotedItemText({ item: asItem(card), siteUrl, zoneName }),
      igCaption: promotedItemCaption({ item: asItem(card), siteUrl, zoneName }),
    });
  }

  // Difusión: una lista entera (máx. PROMO_CAP productos en la tarjeta).
  function openDifusionLista(kind: PromoKind) {
    const list = (lists[kind] ?? []).filter((c) => c.active);
    if (list.length === 0) return;
    setDifusion({
      kind,
      scope: "lista",
      productId: null,
      title: `${KIND_LABELS[kind]} en ${zoneName}`,
      imageUrl: promoListCardUrl({ kind, zone, items: list, siteUrl, formato: "ig" }),
      waTexto: promotedRailText({ kind, items: list.map(asItem), siteUrl, zoneName }),
      igCaption: promotedRailCaption({ kind, items: list.map(asItem), siteUrl, zoneName }),
    });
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

  function openEdit(card: PromoCard) {
    setEditCard(card);
    setEditForm({
      note: card.note ?? "",
      share_text: card.shareText ?? "",
      image_url: card.imageOverride ?? "",
    });
  }

  async function saveEdit() {
    if (!editCard?.promoId) return;
    // La API PATCH habla camelCase (shareText/imageUrl), no snake.
    await patch(editCard.promoId, {
      note: editForm.note,
      shareText: editForm.share_text,
      imageUrl: editForm.image_url,
    });
    setEditCard(null);
  }

  // El texto de WhatsApp lo arma SIEMPRE el helper compartido (promocion-share.ts):
  // una sola implementación, probada por el check script. El panel solo adapta
  // la forma de la tarjeta a la que espera el helper.
  const asItem = (card: PromoCard): PromotedItem => ({
    id: card.promoId ?? card.key,
    kind: card.kind,
    zone,
    product_id: card.product.id,
    vendor_id: card.product.id,
    position: card.position,
    active: card.active,
    note: card.note,
    share_text: card.shareText,
    image_url: card.imageOverride,
    created_at: "",
    product: card.product,
    vendor: card.vendor,
  });

  const totalPublicados = PROMO_KINDS.reduce((n, k) => n + (lists[k] ?? []).length, 0);

  // La lista con más productos: es la que abre el botón "Ver en la home"
  // (la home no publica las listas como página propia, cada una vive en su
  // sección — ver KIND_HOME_ANCHORS en src/lib/promocion.ts).
  const bestKindForLink: PromoKind =
    (PROMO_KINDS.find((k) => (lists[k] ?? []).length > 0) as PromoKind | undefined) ?? "destacado";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">Promoción del barrio</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Las listas se arman solas con lo que más se vende y lo que los comercios destacan. Podés fijar,
            quitar o reordenar encima, y compartir por WhatsApp.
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
          <a
            href={promoShareHref(bestKindForLink)}
            target="_blank"
            rel="noopener"
            className="text-sm text-primary hover:underline whitespace-nowrap"
          >
            Ver en la home ({totalPublicados})
          </a>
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
            <p className="mt-1">
              Las listas de abajo se arran arregladas igual (automáticas); recién al aplicar se pueden fijar, quitar o compartir cambios.
            </p>
          </div>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {shareMsg && (
        <p className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-foreground" role="status">
          {shareMsg}
        </p>
      )}

      {/* Las tres listas */}
      <div className="grid gap-5 lg:grid-cols-3">
        {PROMO_KINDS.map((kind) => {
          const list = lists[kind] ?? [];
          const pinned = pinnedOnly[kind] ?? [];
          const Icon = KIND_ICONS[kind];
          return (
            <section key={kind} className="rounded-xl border border-border bg-card p-4 sm:p-5 flex flex-col">
              <div className="flex items-start justify-between gap-2 mb-4">
                <div>
                  <h2 className="font-medium text-lg flex items-center gap-2">
                    <Icon className="h-5 w-5 text-primary" />
                    {KIND_LABELS[kind]}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-1">
                    {list.length} publicados ({pinned.length} fijados) · máx {PROMO_CAP} · {KIND_SHORT[kind]}
                  </p>
                </div>
                <div className="flex gap-1">
                  <button
                    onClick={() => shareRail(kind)}
                    disabled={list.filter((c) => c.active).length === 0}
                    className="p-2 rounded hover:bg-muted transition-colors disabled:opacity-30"
                    title="Compartir la lista por WhatsApp"
                  >
                    <Share2 className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => shareRailSocial(kind)}
                    disabled={list.filter((c) => c.active).length === 0 || shareBusy}
                    className="p-2 rounded hover:bg-muted transition-colors disabled:opacity-30"
                    title="Compartir la lista en Instagram / redes"
                  >
                    <Instagram className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => openDifusionLista(kind)}
                    disabled={list.filter((c) => c.active).length === 0}
                    className="p-2 rounded hover:bg-muted transition-colors disabled:opacity-30"
                    title="Difundir la lista (grupos de WhatsApp + Instagram)"
                  >
                    <Megaphone className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => {
                      setAddKind(kind);
                      setAddOpen(true);
                      setQuery("");
                      setResults(null);
                    }}
                    className="p-2 rounded hover:bg-muted transition-colors"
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
                <div className="text-sm text-muted-foreground">
                  <p>
                    {kind === "mas_vendido"
                      ? "Sin ventas suficientes en la zona en los últimos 7 días."
                      : kind === "destacado"
                        ? "Ningún comercio marcó “oferta del día” todavía."
                        : "Todavía no hay productos para recomendar en la zona."}
                  </p>
                  <button
                    onClick={() => {
                      setAddKind(kind);
                      setAddOpen(true);
                    }}
                    className="mt-2 text-primary hover:underline"
                  >
                    Elegir uno a mano
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {list.map((card) => {
                    const pinnedIdx = pinned.findIndex((c) => c.key === card.key);
                    return (
                      <div
                        key={card.key}
                        className={`rounded-lg border border-border p-3 ${card.auto ? "border-dashed" : ""} ${
                          card.active ? "" : "opacity-60"
                        }`}
                      >
                        <div className="flex items-center gap-2 mb-2 flex-wrap">
                          {card.auto ? (
                            <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-muted text-muted-foreground">
                              automático
                            </span>
                          ) : (
                            <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-primary/10 text-primary">
                              {card.active ? "fijado" : "pausado"}
                            </span>
                          )}
                          {card.note && (
                            <span className="text-[10px] text-muted-foreground truncate max-w-[180px]">📝 {card.note}</span>
                          )}
                        </div>
                        <OfferCard
                          preview
                          name={card.product.name}
                          description={card.product.description}
                          price={card.product.price}
                          promoPrice={card.product.promo_price}
                          category={card.product.category}
                          storeName={card.vendor.store_name}
                          storeSlug={card.vendor.slug}
                          offerId={card.product.id}
                          featured={card.product.featured_today}
                          imageUrl={card.imageOverride || card.product.image_url}
                          vertical={card.vendor.vertical}
                        />
                        <div className="flex flex-wrap items-center gap-1 mt-2">
                          {card.auto ? (
                            <>
                              <button
                                disabled={busy}
                                onClick={() => add(card.kind, card.product.id)}
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded text-xs hover:bg-muted transition-colors disabled:opacity-30"
                                title="Fijar: siempre en la lista, aunque deje de venderse"
                              >
                                <Pin className="h-3.5 w-3.5" /> Fijar
                              </button>
                              <button
                                disabled={busy}
                                onClick={() => add(card.kind, card.product.id, true)}
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded text-xs hover:bg-muted transition-colors disabled:opacity-30"
                                title="Quitar: que no vuelva a entrar automáticamente"
                              >
                                <X className="h-3.5 w-3.5" /> Quitar
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                disabled={pinnedIdx <= 0 || busy}
                                onClick={() => move(card, -1)}
                                className="p-2 rounded hover:bg-muted transition-colors disabled:opacity-30"
                                title="Subir"
                              >
                                <ChevronUp className="h-4 w-4" />
                              </button>
                              <button
                                disabled={pinnedIdx < 0 || pinnedIdx >= pinned.length - 1 || busy}
                                onClick={() => move(card, 1)}
                                className="p-2 rounded hover:bg-muted transition-colors disabled:opacity-30"
                                title="Bajar"
                              >
                                <ChevronDown className="h-4 w-4" />
                              </button>
                              <button
                                disabled={busy}
                                onClick={() => card.promoId && patch(card.promoId, { active: !card.active })}
                                className="p-2 rounded hover:bg-muted transition-colors disabled:opacity-30"
                                title={card.active ? "Pausar" : "Activar"}
                              >
                                {card.active ? <Check className="h-4 w-4 text-emerald-600" /> : <X className="h-4 w-4 text-gray-400" />}
                              </button>
                              <button onClick={() => openEdit(card)} className="p-2 rounded hover:bg-muted transition-colors" title="Editar">
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => setDeleteCard(card)}
                                className="p-2 rounded hover:bg-red-50 transition-colors ml-auto"
                                title="Soltar (vuelve a entrar automático)"
                              >
                                <Trash2 className="h-4 w-4 text-red-500" />
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => shareCard(card)}
                            className={`p-2 rounded hover:bg-muted transition-colors ${card.auto ? "ml-auto" : ""}`}
                            title="Compartir por WhatsApp"
                          >
                            <Share2 className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => shareCardSocial(card)}
                            disabled={shareBusy}
                            className="p-2 rounded hover:bg-muted transition-colors disabled:opacity-30"
                            title="Compartir en Instagram / redes"
                          >
                            <Instagram className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => openDifusionCard(card)}
                            className={`p-2 rounded hover:bg-muted transition-colors ${card.auto ? "" : ""}`}
                            title="Difundir (grupos de WhatsApp + Instagram)"
                          >
                            <Megaphone className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Difusión del barrio (grupos de WhatsApp + Instagram) */}
      <PromoDifusionPanel zone={zone} />

      <DifusionModal
        open={difusion !== null}
        onClose={() => setDifusion(null)}
        target={difusion}
        zone={zone}
      />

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
            {(results ?? []).map((r) => (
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

      {/* Modal: editar (solo fijados) */}
      <Modal
        open={!!editCard}
        onClose={() => setEditCard(null)}
        title={editCard ? `Editar — ${editCard.product.name}` : ""}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditCard(null)}>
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
        open={!!deleteCard}
        onClose={() => setDeleteCard(null)}
        onConfirm={remove}
        loading={busy}
        title="Soltar el fijado"
        message={
          deleteCard
            ? `¿Soltar "${deleteCard.product.name}"? Deja de estar fijado y vuelve a entrar solo por la selección automática.`
            : ""
        }
      />
    </div>
  );
}