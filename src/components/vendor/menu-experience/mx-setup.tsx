"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, Image as ImageIcon, Save, Sparkles } from "lucide-react";
import { Button, Card, Input } from "@/components/panel-ui";
import type { MxCardStyle, MxDensity, MxProductOverride, MxTemplate } from "@/lib/menu-experience";
import { mxPresetFor } from "@/lib/mx-presets";
import { MxCatalogManager, type MxCatalogProduct } from "./mx-catalog-manager";
import { MxSectionsManager } from "./mx-sections-manager";
import { MxTableQrManager } from "./mx-table-qr-manager";
import { MxReadinessChecklist, type MxPlanState } from "./mx-readiness-checklist";

type MxMode = "menu_only" | "ordering" | "both";
type OrderingMethods = { pickup: boolean; delivery: boolean; mesa: boolean; mostrador: boolean };


type MxState = {
  enabled: boolean;
  published: boolean;
  mode: MxMode;
  template: MxTemplate;
  cardStyle: MxCardStyle;
  density: MxDensity;
  hero: {
    title?: string | null;
    subtitle?: string | null;
    cta?: string | null;
    image_url?: string | null;
    video_url?: string | null;
    poster_url?: string | null;
    overlay?: number | null;
    align?: "left" | "center" | null;
  };
  theme: Partial<Record<"mode" | "primary" | "accent" | "background" | "surface" | "text" | "muted", string | null>>;
  orderingMethods: OrderingMethods;
  hoursOverride?: string | null;
  locale?: string | null;
  brand?: { logo_url?: string | null; cover_url?: string | null };
  promoIds?: string[];
  categoryOrder?: string[];
  /** Secciones propias de la carta ([{id, name, items:[productIds]}]). */
  sections?: unknown[];
  /** Navegación: lista (chips + secciones) o carta (grilla de categorías). */
  navMode?: "lista" | "carta";
};

const DEFAULT_ORDERING: OrderingMethods = { pickup: false, delivery: false, mesa: true, mostrador: false };

const DEFAULTS: MxState = {
  enabled: true,
  published: true,
  mode: "ordering",
  template: "immersive-hybrid",
  cardStyle: "overlay",
  density: "comfortable",
  hero: { title: "", subtitle: "", cta: "", image_url: "", video_url: "", poster_url: "", overlay: 0.45, align: "left" },
  theme: {},
  orderingMethods: DEFAULT_ORDERING,
  hoursOverride: null,
  locale: "es-AR",
  brand: {},
  promoIds: [],
  categoryOrder: [],
  sections: [],
  navMode: "lista",
};

const TEMPLATES: { id: MxTemplate; label: string; hint: string }[] = [
  { id: "immersive-hybrid", label: "Inmersiva", hint: "Foto grande, carta visual y moderna." },
  { id: "editorial", label: "Editorial", hint: "Tipografía elegante y lectura cómoda." },
  { id: "minimal", label: "Minimal", hint: "Simple, rápida y liviana." },
  { id: "fast-kitchen", label: "Rápida", hint: "Ideal para pedir en la mesa en segundos." },
];

const STEPS = [
  { id: "tipo", label: "Tipo de carta" },
  { id: "catalogo", label: "Catálogo" },
  { id: "secciones", label: "Secciones" },
  { id: "diseno", label: "Diseño" },
  { id: "mesas", label: "Mesas y QR" },
  { id: "publicar", label: "Publicar" },
] as const;

type StepId = (typeof STEPS)[number]["id"];

export function MxSetup() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [notAvailable, setNotAvailable] = useState(false);
  const [slug, setSlug] = useState<string | null>(null);
  const [mx, setMx] = useState<MxState>(DEFAULTS);
  const [plan, setPlan] = useState<MxPlanState>({});
  const [ready, setReady] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, MxProductOverride>>({});
  const [products, setProducts] = useState<MxCatalogProduct[]>([]);
  const [step, setStep] = useState<StepId>("tipo");
  const [qrReady, setQrReady] = useState(0);
  const [tablesCount, setTablesCount] = useState(0);
  const [uploading, setUploading] = useState<{ [k: string]: boolean }>({});

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(""), 3500);
    return () => clearTimeout(t);
  }, [msg]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      setError("");
      try {
        const me = await fetch("/api/vendor/me", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
        const vendorSlug = me?.vendor?.slug ?? null;
        setSlug(vendorSlug);
        const vertical = String(me?.vendor?.vertical ?? "").toLowerCase();
        if (vertical && vertical !== "gastronomia") {
          setNotAvailable(true);
          setLoading(false);
          return;
        }

        const cfgRes = await fetch("/api/vendor/menu-experience", { cache: "no-store" });
        const cfg = await cfgRes.json().catch(() => ({}));
        if (!cfgRes.ok) {
          setError(cfg.error || "No se pudo cargar la configuración de la carta.");
          setLoading(false);
          return;
        }
        setReady(cfg.ready ?? null);
        setOpen(Boolean(cfg.open));
        setPlan(cfg.plan || {});
        setOverrides(cfg.overrides || {});
        setMx({
          ...DEFAULTS,
          ...(cfg.mx || {}),
          navMode: cfg.mx?.navMode === "carta" ? "carta" : "lista",
          hero: { ...DEFAULTS.hero, ...(cfg.mx?.hero || {}) },
          theme: { ...(cfg.mx?.theme || {}) },
          brand: { ...(cfg.mx?.brand || {}) },
          orderingMethods: { ...DEFAULT_ORDERING, ...(cfg.mx?.orderingMethods || {}) },
        });

        if (vendorSlug) {
          const offersRes = await fetch("/api/vendor/offers", { cache: "no-store" });
          const offersData = await offersRes.json().catch(() => ({}));
          setProducts((offersData.offers || []) as MxCatalogProduct[]);
        }
      } catch {
        setError("No se pudo cargar la carta QR.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const visibleProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          p.available !== false &&
          p.online_available !== false &&
          overrides[p.id]?.hiddenInMx !== true
      ).length,
    [products, overrides]
  );

  const hasHeroMedia = Boolean(mx.hero.video_url || mx.hero.image_url || mx.hero.poster_url || mx.brand?.cover_url);
  const mesa = mx.orderingMethods.mesa;
  const mostrador = mx.orderingMethods.mostrador;
  const mode = mx.mode;

  function updateMx(next: Partial<MxState>) {
    setMx((prev) => ({ ...prev, ...next }));
  }

  function updateHero(next: Partial<MxState["hero"]>) {
    setMx((prev) => ({ ...prev, hero: { ...prev.hero, ...next } }));
  }

  function updateMethods(next: Partial<OrderingMethods>) {
    setMx((prev) => ({ ...prev, orderingMethods: { ...prev.orderingMethods, ...next } }));
  }

  async function save(override: Partial<MxState> = {}) {
    setSaving(true);
    setError("");
    setMsg("");
    try {
      const next: MxState = { ...mx, ...override };
      const merged: MxState = {
        ...next,
        orderingMethods: { ...DEFAULT_ORDERING, ...next.orderingMethods },
      };
      const res = await fetch("/api/vendor/menu-experience", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(merged),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo guardar la carta.");
        return;
      }
      setMx(merged);
      setMsg("Carta guardada.");
    } catch {
      setError("No se pudo guardar la carta.");
    } finally {
      setSaving(false);
    }
  }

  async function applyPreset(template: MxTemplate) {
    const p = mxPresetFor(template);
    updateMx({ template, cardStyle: p.cardStyle, density: p.density });
    setMsg("Plantilla aplicada. Guardá para publicarla.");
  }

  async function chooseKind(kind: "salon" | "mostrador" | "solo") {
    const methods: OrderingMethods =
      kind === "salon"
        ? { pickup: false, delivery: false, mesa: true, mostrador: false }
        : kind === "mostrador"
          ? { pickup: false, delivery: false, mesa: false, mostrador: true }
          : { pickup: false, delivery: false, mesa: false, mostrador: false };
    const mode: MxMode = kind === "solo" ? "menu_only" : "ordering";
    updateMx({ mode, orderingMethods: methods });
    await save({ mode, orderingMethods: methods });
  }

  async function uploadMedia(file: File | undefined, kind: string, target: "image_url" | "video_url" | "poster_url") {
    if (!file) return;
    setUploading((u) => ({ ...u, [target]: true }));
    setError("");
    setMsg("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", kind);
      form.append("folder", "menu-experience");
      const res = await fetch("/api/vendor/menu-experience/media", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        setError(data.error || "No se pudo subir el archivo.");
        return;
      }
      updateHero({ [target]: data.url as string } as Partial<MxState["hero"]>);
      setMsg("Archivo subido. Guardá la carta.");
    } catch {
      setError("No se pudo subir el archivo.");
    } finally {
      setUploading((u) => ({ ...u, [target]: false }));
    }
  }

  const previewUrl = slug ? `/menu/${slug}?preview=1` : null;
  const publicUrl = slug ? `/menu/${slug}` : null;

  if (notAvailable) {
    return (
      <main className="ts-ui app-ui mx-auto max-w-3xl p-6">
        <h1 className="ts-title text-2xl">Carta QR no disponible</h1>
        <p className="ts-body text-muted-foreground">
          La Carta QR de salón está disponible para Gastronomía. Tu comercio tiene otro rubro.
        </p>
      </main>
    );
  }

  return (
    <main className="ts-ui app-ui mx-auto max-w-[1180px] p-4 md:p-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="ts-caption text-muted-foreground">Menú Experience · Carta QR de salón</p>
          <h1 className="ts-title text-3xl">Creá tu carta QR sin mesero</h1>
          <p className="ts-body mt-1 max-w-2xl text-muted-foreground">
            Armás la carta con tus productos reales, generás los QR de tus mesas y publicás en minutos.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {previewUrl ? (
            <a href={previewUrl} target="_blank" rel="noopener noreferrer">
              <Button variant="secondary">Vista previa real</Button>
            </a>
          ) : null}
          {publicUrl ? (
            <a href={publicUrl} target="_blank" rel="noopener noreferrer">
              <Button variant="ghost">Ver pública</Button>
            </a>
          ) : null}
        </div>
      </div>

      {ready === false ? (
        <Card variant="flat" padding="md" className="mb-4">
          <p className="ts-body text-amber-700">
            Falta aplicar la migración <code>supabase/self-host/migrate-menu-experience.sql</code>. Sin eso no se puede
            guardar la Carta QR.
          </p>
        </Card>
      ) : null}
      {error ? (
        <Card variant="flat" padding="md" className="mb-4">
          <p className="ts-body text-red-700">{error}</p>
        </Card>
      ) : null}
      {msg ? (
        <Card variant="flat" padding="sm" className="mb-4">
          <p className="ts-body">{msg}</p>
        </Card>
      ) : null}

      <Card variant="default" padding="sm" className="mb-4">
        <div className="flex gap-2 overflow-x-auto">
          {STEPS.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              aria-current={step === s.id}
              className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-2 text-sm ${
                step === s.id ? "border-primary bg-primary/10 font-semibold" : "border-border text-muted-foreground"
              }`}
            >
              <span className="grid h-5 w-5 place-items-center rounded-full bg-primary/15 text-[11px] font-bold">
                {i + 1}
              </span>
              {s.label}
            </button>
          ))}
        </div>
      </Card>

      {loading ? (
        <Card variant="flat" padding="lg">
          <p className="ts-body text-muted-foreground">Cargando tu carta…</p>
        </Card>
      ) : (
        <>
          {step === "tipo" ? (
            <Card variant="default" padding="lg">
              <h2 className="ts-title text-xl">1. Elegí cómo funciona tu carta</h2>
              <p className="ts-body mt-1 text-muted-foreground">
                Después podés cambiar esto. La opción recomendada para salón es pedido por mesa.
              </p>

              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <Choice
                  active={mode === "ordering" && mesa}
                  title="Carta QR para mesas"
                  description="El cliente escanea, mira el menú y pide desde su mesa."
                  action="Recomendado"
                  onClick={() => chooseKind("salon")}
                />
                <Choice
                  active={mode === "ordering" && mostrador && !mesa}
                  title="Carta QR para mostrador"
                  description="Pedidos sin mesa, para retirar o coordinar."
                  onClick={() => chooseKind("mostrador")}
                />
                <Choice
                  active={mode === "menu_only"}
                  title="Solo carta visual"
                  description="El cliente mira el menú, pero no pide desde la carta."
                  onClick={() => chooseKind("solo")}
                />
              </div>

              <div className="mt-6 grid gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={mesa}
                    onChange={(e) => updateMethods({ mesa: e.target.checked })}
                  />
                  Mantener pedido por mesa / QR
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={mostrador}
                    onChange={(e) => updateMethods({ mostrador: e.target.checked })}
                  />
                  Mantener pedido por mostrador
                </label>
                <div className="flex justify-end">
                  <Button onClick={() => save()} disabled={saving}>
                    <Save className="h-4 w-4" />
                    {saving ? "Guardando…" : "Guardar tipo"}
                  </Button>
                </div>
              </div>
            </Card>
          ) : null}

          {step === "catalogo" ? (
            <section className="grid gap-4">
              <Card variant="default" padding="md">
                <h2 className="ts-title text-xl">2. Armá tu carta</h2>
                <p className="ts-body mt-1 text-muted-foreground">
                  Usamos tus productos reales. Acá sólo decidís qué se muestra y enriquecés la ficha.
                </p>
              </Card>
              <MxCatalogManager
                products={products}
                overrides={overrides}
                onOverridesChange={setOverrides}
                disabled={ready === false}
                disabledMessage={
                  ready === false ? "Aplicá la migración de MENU EXPERIENCE para guardar cambios por plato." : undefined
                }
              />
            </section>
          ) : null}

          {step === "secciones" ? (
            <section className="grid gap-4">
              <Card variant="default" padding="md">
                <h2 className="ts-title text-xl">3. Secciones de la carta</h2>
                <p className="ts-body mt-1 text-muted-foreground">
                  Ordená el menú como lo leen tus clientes: agrupá productos tuyos en secciones propias
                  (“Cafetería”, “Para compartir”). No toca el catálogo ni los precios.
                </p>
              </Card>
              <MxSectionsManager
                products={products}
                overrides={overrides}
                sections={mx.sections ?? []}
                disabled={ready === false}
                disabledMessage={
                  ready === false ? "Aplicá la migración de MENU EXPERIENCE para guardar las secciones." : undefined
                }
                onSave={async (sections) => {
                  updateMx({ sections });
                  await save({ sections });
                }}
              />
            </section>
          ) : null}

          {step === "diseno" ? (
            <section className="grid gap-4">
              <Card variant="default" padding="lg">
                <h2 className="ts-title text-xl">4. Elegí el diseño</h2>
                <p className="ts-body mt-1 text-muted-foreground">
                  Cuatro estructuras distintas, creadas para móvil y para lectura rápida en mesa.
                </p>
                <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  {TEMPLATES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => applyPreset(t.id)}
                      className={`rounded-lg border p-4 text-left transition ${
                        mx.template === t.id ? "border-primary bg-primary/10" : "border-border hover:border-primary/50"
                      }`}
                    >
                      <p className="ts-body-strong">{t.label}</p>
                      <p className="ts-body mt-1 text-muted-foreground">{t.hint}</p>
                    </button>
                  ))}
                </div>
              </Card>

              <Card variant="default" padding="lg">
                <h3 className="ts-title text-lg">Cómo se navega la carta</h3>
                <p className="ts-body mt-1 text-muted-foreground">
                  Elegí si el cliente ve primero las categorías o la carta completa. La búsqueda siempre busca en todo el menú.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => updateMx({ navMode: "lista" })}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      (mx.navMode ?? "lista") === "lista" ? "border-primary bg-primary/10" : "border-border hover:bg-muted/40"
                    }`}
                    aria-pressed={(mx.navMode ?? "lista") === "lista"}
                  >
                    <p className="ts-body-strong">Lista única</p>
                    <p className="ts-body mt-1 text-muted-foreground">
                      Buscador arriba, chips de categoría y todos los productos en una sola página. Es la carta clásica.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateMx({ navMode: "carta" })}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      (mx.navMode ?? "lista") === "carta" ? "border-primary bg-primary/10" : "border-border hover:bg-muted/40"
                    }`}
                    aria-pressed={(mx.navMode ?? "lista") === "carta"}
                  >
                    <p className="ts-body-strong">Por categorías</p>
                    <p className="ts-body mt-1 text-muted-foreground">
                      Primero una grilla de categorías; al entrar, los productos de esa categoría y un botón para volver.
                    </p>
                  </button>
                </div>
                {(mx.navMode ?? "lista") === "carta" && (
                  <p className="ts-body mt-3 rounded-md bg-muted/40 px-3 py-2 text-sm">
                    Probala en tu celular: en el pie de la carta queda el botón para volver, y también funciona el botón atrás del navegador.
                  </p>
                )}
              </Card>

              <Card variant="default" padding="lg">
                <h3 className="ts-title text-lg">Portada</h3>
                <div className="mt-3 grid gap-3">
                  <Input
                    value={mx.hero.title ?? ""}
                    onChange={(e) => updateHero({ title: e.target.value || null })}
                    placeholder="Título principal"
                  />
                  <Input
                    value={mx.hero.subtitle ?? ""}
                    onChange={(e) => updateHero({ subtitle: e.target.value || null })}
                    placeholder="Bajada"
                  />
                  <Input
                    value={mx.hero.cta ?? ""}
                    onChange={(e) => updateHero({ cta: e.target.value || null })}
                    placeholder="Texto del botón (ej: Ver la carta)"
                  />
                  <div className="grid gap-2 sm:grid-cols-3">
                    <UploadBox label="Subir foto" accept="image/*" loading={uploading.image_url} onChange={(f) => uploadMedia(f, "hero_image", "image_url")} />
                    <UploadBox label="Subir video" accept="video/mp4,video/webm,video/quicktime" loading={uploading.video_url} onChange={(f) => uploadMedia(f, "hero_video", "video_url")} />
                    <UploadBox label="Subir poster" accept="image/*" loading={uploading.poster_url} onChange={(f) => uploadMedia(f, "poster", "poster_url")} />
                  </div>
                  <Input
                    value={mx.hero.image_url ?? ""}
                    onChange={(e) => updateHero({ image_url: e.target.value || null })}
                    placeholder="URL de foto (opcional)"
                  />
                  <Input
                    value={mx.hero.video_url ?? ""}
                    onChange={(e) => updateHero({ video_url: e.target.value || null })}
                    placeholder="URL de video (opcional)"
                  />
                  <Input
                    value={mx.hero.poster_url ?? ""}
                    onChange={(e) => updateHero({ poster_url: e.target.value || null })}
                    placeholder="URL de poster (opcional)"
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1 text-sm">
                      Oscurecimiento portada (0–1)
                      <Input
                        type="number"
                        min={0}
                        max={1}
                        step={0.05}
                        value={String(mx.hero.overlay ?? 0.45)}
                        onChange={(e) => updateHero({ overlay: Number(e.target.value) || 0 })}
                      />
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={mx.hero.align === "center"}
                        onChange={(e) => updateHero({ align: e.target.checked ? "center" : "left" })}
                      />
                      Centrar texto de portada
                    </label>
                  </div>
                </div>
              </Card>

              <Card variant="default" padding="lg">
                <h3 className="ts-title text-lg">Colores</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <label className="grid gap-1 text-sm">
                    Modo
                    <select
                      value={mx.theme.mode ?? "light"}
                      onChange={(e) => setMx((m) => ({ ...m, theme: { ...m.theme, mode: e.target.value } }))}
                      className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                    >
                      <option value="light">Claro</option>
                      <option value="dark">Oscuro</option>
                      <option value="brand">Marca</option>
                    </select>
                  </label>
                  <ColorField label="Color principal" value={mx.theme.primary ?? ""} onChange={(v) => setMx((m) => ({ ...m, theme: { ...m.theme, primary: v || null } }))} />
                  <ColorField label="Color acento" value={mx.theme.accent ?? ""} onChange={(v) => setMx((m) => ({ ...m, theme: { ...m.theme, accent: v || null } }))} />
                  <ColorField label="Fondo" value={mx.theme.background ?? ""} onChange={(v) => setMx((m) => ({ ...m, theme: { ...m.theme, background: v || null } }))} />
                </div>
              </Card>

              <div className="flex justify-end">
                <Button onClick={() => save()} disabled={saving}>
                  <Save className="h-4 w-4" />
                  {saving ? "Guardando…" : "Guardar diseño"}
                </Button>
              </div>
            </section>
          ) : null}

          {step === "mesas" ? (
            <section className="grid gap-4">
              <Card variant="default" padding="md">
                <h2 className="ts-title text-xl">5. Creá las mesas y sus QR</h2>
                <p className="ts-body mt-1 text-muted-foreground">
                  Cada QR lleva el número de mesa, para que el pedido llegue identificado.
                </p>
              </Card>
              <MxTableQrManager
                slug={slug}
                canMesas={Boolean(plan.canMesas)}
                onReadyChange={setQrReady}
                onTablesChange={setTablesCount}
              />
            </section>
          ) : null}

          {step === "publicar" ? (
            <section className="grid gap-4">
              <Card variant="default" padding="lg">
                <h2 className="ts-title text-xl">6. Revisá y publicá</h2>
                <p className="ts-body mt-1 text-muted-foreground">
                  Si hay un punto rojo, la carta no funciona completa para el cliente.
                </p>
              </Card>

              <MxReadinessChecklist
                enabled={mx.enabled}
                published={mx.published}
                mode={mx.mode}
                mesa={mesa}
                mostrador={mostrador}
                open={open}
                plan={plan}
                tablesCount={tablesCount}
                visibleProducts={visibleProducts}
                qrReady={qrReady}
                hasHeroMedia={hasHeroMedia}
              />

              <Card variant="default" padding="md">
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={mx.enabled} onChange={(e) => updateMx({ enabled: e.target.checked })} />
                    Carta habilitada
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={mx.published} onChange={(e) => updateMx({ published: e.target.checked })} />
                    Publicar
                  </label>
                  <div className="flex justify-end">
                    <Button onClick={() => save()} disabled={saving}>
                      <Sparkles className="h-4 w-4" />
                      {saving ? "Publicando…" : "Guardar y publicar"}
                    </Button>
                  </div>
                </div>
              </Card>

              <Card variant="default" padding="lg">
                <details>
                  <summary className="ts-body-strong cursor-pointer">Avanzado</summary>
                  <div className="mt-4 grid gap-3">
                    <label className="grid gap-1 text-sm">
                      Horarios propios (si vacío usa los del comercio)
                      <Input
                        value={mx.hoursOverride ?? ""}
                        onChange={(e) => updateMx({ hoursOverride: e.target.value || null })}
                        placeholder="mar: 08:30-12:30 y 16:30-21:00"
                      />
                    </label>
                    <label className="grid gap-1 text-sm">
                      Idioma
                      <Input value={mx.locale ?? "es-AR"} onChange={(e) => updateMx({ locale: e.target.value || null })} />
                    </label>
                    <label className="grid gap-1 text-sm">
                      Logo URL
                      <Input
                        value={mx.brand?.logo_url ?? ""}
                        onChange={(e) => setMx((m) => ({ ...m, brand: { ...m.brand, logo_url: e.target.value || null } }))}
                      />
                    </label>
                    <label className="grid gap-1 text-sm">
                      Cover URL
                      <Input
                        value={mx.brand?.cover_url ?? ""}
                        onChange={(e) => setMx((m) => ({ ...m, brand: { ...m.brand, cover_url: e.target.value || null } }))}
                      />
                    </label>
                    <label className="grid gap-1 text-sm">
                      IDs de promociones destacadas (una por línea)
                      <textarea
                        value={(mx.promoIds ?? []).join("\n")}
                        onChange={(e) => updateMx({ promoIds: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })}
                        className="min-h-[70px] rounded-md border border-input bg-background p-2 text-xs"
                      />
                    </label>
                    <label className="grid gap-1 text-sm">
                      Orden de categorías (ids, una por línea)
                      <textarea
                        value={(mx.categoryOrder ?? []).join("\n")}
                        onChange={(e) => updateMx({ categoryOrder: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })}
                        className="min-h-[70px] rounded-md border border-input bg-background p-2 text-xs"
                      />
                    </label>
                  </div>
                </details>
              </Card>
            </section>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                const idx = STEPS.findIndex((s) => s.id === step);
                if (idx > 0) setStep(STEPS[idx - 1].id);
              }}
              disabled={step === STEPS[0].id}
            >
              Anterior
            </Button>
            <Button
              onClick={() => {
                const idx = STEPS.findIndex((s) => s.id === step);
                if (idx < STEPS.length - 1) setStep(STEPS[idx + 1].id);
              }}
              disabled={step === STEPS[STEPS.length - 1].id}
            >
              Siguiente
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </>
      )}
    </main>
  );
}

function Choice({
  active,
  title,
  description,
  action,
  onClick,
}: {
  active: boolean;
  title: string;
  description: string;
  action?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border p-4 text-left transition ${
        active ? "border-primary bg-primary/10" : "border-border hover:border-primary/50"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="ts-body-strong">{title}</p>
        {active ? <Check className="h-4 w-4 text-primary" /> : null}
      </div>
      <p className="ts-body mt-1 text-muted-foreground">{description}</p>
      {action ? (
        <p className="ts-caption mt-2 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-1 text-primary">
          <Sparkles className="h-3 w-3" />
          {action}
        </p>
      ) : null}
    </button>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const valid = /^#[0-9a-fA-F]{3}$|^#[0-9a-fA-F]{6}$/.test(value);
  return (
    <label className="grid gap-1 text-sm">
      {label}
      <span className="flex items-center gap-2">
        <input
          type="color"
          value={valid ? value : "#000000"}
          onChange={(e) => onChange(e.target.value)}
          className="h-10 w-12 rounded-md border border-border bg-background"
          aria-label={`${label} selector`}
        />
        <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="#000000" />
      </span>
    </label>
  );
}

function UploadBox({
  label,
  accept,
  loading,
  onChange,
}: {
  label: string;
  accept: string;
  loading?: boolean;
  onChange: (file: File | undefined) => void;
}) {
  return (
    <label className="grid h-10 cursor-pointer place-items-center rounded-md border border-border bg-card text-sm font-medium hover:bg-muted">
      <span className="flex items-center gap-2">
        <ImageIcon className="h-4 w-4" />
        {loading ? "Subiendo…" : label}
      </span>
      <input
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          onChange(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </label>
  );
}