"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Image as ImageIcon, Sparkles } from "lucide-react";
import { Button, Card, Input } from "@/components/panel-ui";
import type { MxCardStyle, MxDensity, MxProductOverride, MxTemplate } from "@/lib/menu-experience";
import { mxPresetFor } from "@/lib/mx-presets";
import { ProductImage } from "@/components/product-image";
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
  /** Media subida (tabla media): la carta puede mostrar la última aunque hero esté vacío. */
  media?: { id?: string; kind?: string; url?: string }[];
};

const DEFAULT_ORDERING: OrderingMethods = { pickup: false, delivery: false, mesa: true, mostrador: false };

const DEFAULTS: MxState = {
  // Borrador seguro: nada nace publicado. Publicar es un acto explícito.
  enabled: true,
  published: false,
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
  media: [],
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

type SaveStatus = "saved" | "dirty" | "saving" | "error";

/** Payload normalizado tal como se persiste (métodos con defaults completos). */
function normalizeMxState(state: MxState): MxState {
  return { ...state, orderingMethods: { ...DEFAULT_ORDERING, ...state.orderingMethods } };
}

export function MxSetup() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const hydratedRef = useRef(false);
  const lastSavedJsonRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mxRef = useRef<MxState>(DEFAULTS);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [notAvailable, setNotAvailable] = useState(false);
  const [slug, setSlug] = useState<string | null>(null);
  const [storeName, setStoreName] = useState<string | null>(null);
  const [mx, setMx] = useState<MxState>(DEFAULTS);
  mxRef.current = mx;
  const [plan, setPlan] = useState<MxPlanState>({});
  const [ready, setReady] = useState<boolean | null>(null);
  const [navReady, setNavReady] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, MxProductOverride>>({});
  const [products, setProducts] = useState<MxCatalogProduct[]>([]);
  const [step, setStep] = useState<StepId>("tipo");
  const [qrReady, setQrReady] = useState(0);
  const [previewReload, setPreviewReload] = useState(0);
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
        setStoreName(typeof me?.vendor?.store_name === "string" ? me.vendor.store_name : null);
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
        setNavReady(cfg.navReady ?? null);
        setOpen(Boolean(cfg.open));
        setPlan(cfg.plan || {});
        setOverrides(cfg.overrides || {});
        const loaded: MxState = {
          ...DEFAULTS,
          ...(cfg.mx || {}),
          navMode: cfg.mx?.navMode === "carta" ? "carta" : "lista",
          hero: { ...DEFAULTS.hero, ...(cfg.mx?.hero || {}) },
          theme: { ...(cfg.mx?.theme || {}) },
          brand: { ...(cfg.mx?.brand || {}) },
          orderingMethods: { ...DEFAULT_ORDERING, ...(cfg.mx?.orderingMethods || {}) },
        };
        setMx(loaded);
        lastSavedJsonRef.current = JSON.stringify(normalizeMxState(loaded));
        hydratedRef.current = true;
        setSaveStatus("saved");

        if (vendorSlug) {
          const offersRes = await fetch("/api/vendor/offers", { cache: "no-store" });
          const offersData = await offersRes.json().catch(() => ({}));
          setProducts((offersData.offers || []) as MxCatalogProduct[]);
          // Conteo de mesas para el checklist sin tener que abrir el paso Mesas.
          const tablesRes = await fetch("/api/vendor/tables", { cache: "no-store" }).catch(() => null);
          if (tablesRes?.ok) {
            const tablesData = await tablesRes.json().catch(() => ({}));
            setTablesCount(Array.isArray(tablesData.tables) ? tablesData.tables.length : 0);
          }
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
  const mode = mx.mode;

  /** Cada ítem del checklist lleva a su paso (sin depender de la memoria). */
  function goToStepForCheck(id: string) {
    const map: Record<string, StepId> = {
      enabled: "tipo",
      published: "publicar",
      mode: "tipo",
      plan: "tipo",
      catalog: "catalogo",
      tables: "mesas",
      qrs: "mesas",
      online: "tipo",
      hours: "publicar",
      hero: "diseno",
    };
    setStep(map[id] ?? "tipo");
  }

  function updateMx(next: Partial<MxState>) {
    setMx((prev) => ({ ...prev, ...next }));
  }

  function updateHero(next: Partial<MxState["hero"]>) {
    setMx((prev) => ({ ...prev, hero: { ...prev.hero, ...next } }));
  }

  function updateMethods(next: Partial<OrderingMethods>) {
    setMx((prev) => ({ ...prev, orderingMethods: { ...prev.orderingMethods, ...next } }));
  }

  /** Único PUT del wizard: lo usan el autosave (debounce) y las acciones explícitas. */
  async function doPut(payload: MxState, successMsg?: string) {
    setSaving(true);
    setSaveStatus("saving");
    setError("");
    try {
      const res = await fetch("/api/vendor/menu-experience", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveStatus("error");
        setError(data.error || "No se pudo guardar la carta.");
        return;
      }
      lastSavedJsonRef.current = JSON.stringify(payload);
      // Sólo pisar el estado si nadie editó mientras volaba el request.
      if (JSON.stringify(normalizeMxState(mxRef.current)) === JSON.stringify(payload)) {
        setMx(payload);
      }
      setSaveStatus("saved");
      setLastSavedAt(new Date().toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" }));
      if (successMsg) setMsg(successMsg);
    } catch {
      setSaveStatus("error");
      setError("No se pudo guardar la carta.");
    } finally {
      setSaving(false);
    }
  }

  async function save(override: Partial<MxState> = {}) {
    const merged = normalizeMxState({ ...mxRef.current, ...override });
    await doPut(merged, "Carta guardada.");
  }

  // Autosave único: cualquier cambio en el estado se persiste solo (debounce).
  // Publicar NO entra acá: es un acto explícito desde el paso Publicar.
  useEffect(() => {
    if (!hydratedRef.current) return;
    const payload = normalizeMxState(mx);
    const json = JSON.stringify(payload);
    if (json === lastSavedJsonRef.current) {
      setSaveStatus((s) => (s === "saving" ? s : "saved"));
      return;
    }
    setSaveStatus((s) => (s === "saving" ? s : "dirty"));
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => { void doPut(payload); }, 900);
    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mx]);

  async function applyPreset(template: MxTemplate) {
    const p = mxPresetFor(template);
    updateMx({ template, cardStyle: p.cardStyle, density: p.density });
    await save({ template, cardStyle: p.cardStyle, density: p.density });
  }

  async function chooseKind(kind: "salon" | "solo") {
    // La Carta QR es sólo para mesas del salón. El mostrador es el POS.
    const methods: OrderingMethods =
      kind === "salon"
        ? { pickup: false, delivery: false, mesa: true, mostrador: false }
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

  /** Quita la portada subida: limpia el campo hero Y borra la media (si no, el fallback la resucita). */
  async function clearHeroMedia(kind: string, target: "image_url" | "video_url" | "poster_url") {
    setError("");
    setMsg("");
    try {
      const res = await fetch(`/api/vendor/menu-experience/media?kind=${encodeURIComponent(kind)}`, { method: "DELETE" }).catch(() => null);
      if (res && !res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "No se pudo quitar el archivo.");
        return;
      }
      const heroNext = { ...mx.hero, [target]: null };
      updateHero({ [target]: null } as Partial<MxState["hero"]>);
      setMx((prev) => ({ ...prev, media: (prev.media || []).filter((m) => m.kind !== kind) }));
      await save({ hero: heroNext });
      setMsg("Portada quitada.");
    } catch {
      setError("No se pudo quitar el archivo.");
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
        <div className="flex flex-wrap items-center gap-2">
          <span className="ts-body text-muted-foreground" role="status" aria-live="polite">
            {saveStatus === "saving" ? "Guardando…"
              : saveStatus === "dirty" ? "Cambios sin guardar…"
              : saveStatus === "error" ? (
                <button type="button" className="font-semibold text-red-600 underline-offset-2 hover:underline" onClick={() => void doPut(normalizeMxState(mxRef.current))}>
                  No se pudo guardar · Reintentar
                </button>
              )
              : lastSavedAt ? `Guardado ${lastSavedAt}` : "Guardado"}
          </span>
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

      {!loading && !mx.published && visibleProducts > 0 ? (
        <Card variant="flat" padding="md" className="mb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="ts-body-strong">Tu carta ya se armó sola con tus productos</p>
              <p className="ts-body mt-1 text-muted-foreground">
                {visibleProducts} {visibleProducts === 1 ? "producto visible" : "productos visibles"}. Mirala y, si te gusta, publicala: los cambios de precio o stock se reflejan sin reimprimir nada.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {previewUrl ? (
                <a href={previewUrl} target="_blank" rel="noopener noreferrer">
                  <Button variant="secondary">Ver mi carta</Button>
                </a>
              ) : null}
              <Button onClick={() => setStep("publicar")}>Revisar y publicar</Button>
            </div>
          </div>
        </Card>
      ) : null}

      <Card variant="default" padding="sm" className="mb-4">
        <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:overflow-x-auto">
          {STEPS.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              aria-current={step === s.id}
              className={`flex min-w-0 items-center gap-2 rounded-full border px-3 py-2 text-sm ${
                step === s.id ? "border-primary bg-primary/10 font-semibold" : "border-border text-muted-foreground"
              }`}
            >
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary/15 text-[11px] font-bold">
                {i + 1}
              </span>
              <span className="min-w-0 truncate">{s.label}</span>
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

              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <Choice
                  active={mode === "ordering" && mesa}
                  title="Pedir en la mesa"
                  description="El cliente escanea el QR de su mesa, pide desde ahí y el pedido te llega al panel."
                  action="Recomendado"
                  onClick={() => chooseKind("salon")}
                />
                <Choice
                  active={mode === "menu_only"}
                  title="Sólo para mirar"
                  description="El cliente arma su lista en el celular y te la muestra. Nada se envía: el mozo toma la nota."
                  onClick={() => chooseKind("solo")}
                />
              </div>
              <p className="ts-body mt-3 text-muted-foreground">
                La Carta QR es para las mesas del salón: el mostrador se sigue cobrando desde el POS, como siempre.
                Y si el cliente abre la carta sin el QR de su mesa (link general o QR que no identificó la mesa),
                igual puede armar la lista para mostrarle al mozo: nunca queda sólo mirando.
              </p>
            </Card>
          ) : null}

          {step === "catalogo" ? (
            <section className="grid min-w-0 gap-4">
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
            <section className="grid min-w-0 gap-4">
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
            <section className="grid min-w-0 gap-4">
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
                      <TemplatePreview templateId={t.id} products={products} />
                      <p className="ts-body-strong">{t.label}</p>
                      <p className="ts-body mt-1 text-muted-foreground">{t.hint}</p>
                    </button>
                  ))}
                </div>
              </Card>

              <Card variant="default" padding="lg">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="ts-title text-lg">Así se ve tu carta</h3>
                    <p className="ts-body mt-1 text-muted-foreground">
                      Vista previa con tus productos reales. Al tocar una plantilla se guarda al instante; para colores y navegación, guardá el diseño y recargá.
                    </p>
                  </div>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setPreviewReload((n) => n + 1)}>
                    Recargar vista previa
                  </Button>
                </div>
                <div className="mt-4 flex justify-center">
                  <div className="w-full max-w-[375px] overflow-hidden rounded-[28px] border border-border bg-card shadow-sm" style={{ aspectRatio: "375 / 700" }}>
                    {previewUrl ? (
                      <iframe
                        key={previewReload}
                        title="Vista previa de tu carta"
                        src={previewUrl}
                        className="h-full w-full"
                        style={{ border: 0 }}
                        loading="lazy"
                      />
                    ) : (
                      <div className="grid h-full place-items-center p-6 text-center">
                        <p className="ts-body text-muted-foreground">Todavía no hay comercio asociado.</p>
                      </div>
                    )}
                  </div>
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
                    Probala en tu celular: arriba de la categoría queda el botón para volver, y también funciona el botón atrás del navegador.
                  </p>
                )}
                {(mx.navMode ?? "lista") === "carta" && navReady === false ? (
                  <p className="ts-body mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
                    Falta aplicar <code>supabase/self-host/migrate-menu-experience-nav.sql</code>: hasta entonces la carta sigue en modo lista aunque lo elijas acá.
                  </p>
                ) : null}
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
                  <div className="flex flex-wrap gap-2">
                    {(() => {
                      const has = (field: string, kind: string) =>
                        Boolean(mx.hero[field as "image_url" | "video_url" | "poster_url"]) ||
                        (mx.media || []).some((m) => m.kind === kind);
                      return (
                        <>
                          {has("image_url", "hero_image") ? (
                            <Button type="button" variant="ghost" size="sm" onClick={() => clearHeroMedia("hero_image", "image_url")}>Quitar foto</Button>
                          ) : null}
                          {has("video_url", "hero_video") ? (
                            <Button type="button" variant="ghost" size="sm" onClick={() => clearHeroMedia("hero_video", "video_url")}>Quitar video</Button>
                          ) : null}
                          {has("poster_url", "poster") ? (
                            <Button type="button" variant="ghost" size="sm" onClick={() => clearHeroMedia("poster", "poster_url")}>Quitar poster</Button>
                          ) : null}
                        </>
                      );
                    })()}
                  </div>
                  <p className="ts-body text-muted-foreground">
                    Si no subís portada, usamos la foto de tu local. El oscurecimiento es automático para que el texto siempre se lea.
                  </p>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={mx.hero.align === "center"}
                      onChange={(e) => updateHero({ align: e.target.checked ? "center" : "left" })}
                    />
                    Centrar texto de portada
                  </label>
                </div>
              </Card>

              <Card variant="default" padding="lg">
                <h3 className="ts-title text-lg">Colores</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <label className="grid gap-1 text-sm">
                    Modo
                    <select
                      value={mx.theme.mode ?? "light"}
                      onChange={(e) => setMx((m) => ({
                        ...m,
                        // Cambiar de modo limpia fondo/superficie/textos: si quedan los
                        // colores claros guardados, el modo oscuro no se ve jamás.
                        theme: { ...m.theme, mode: e.target.value, background: null, surface: null, text: null, muted: null },
                      }))}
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

              <p className="ts-body text-muted-foreground">El diseño se guarda solo mientras editás (fijate el estado arriba a la derecha).</p>
            </section>
          ) : null}

          {step === "mesas" ? (
            <section className="grid min-w-0 gap-4">
              <Card variant="default" padding="md">
                <h2 className="ts-title text-xl">5. Creá las mesas y sus QR</h2>
                <p className="ts-body mt-1 text-muted-foreground">
                  Cada QR lleva el número de mesa, para que el pedido llegue identificado.
                </p>
              </Card>
              <MxTableQrManager
                slug={slug}
                storeName={storeName}
                canMesas={Boolean(plan.canMesas)}
                onReadyChange={setQrReady}
                onTablesChange={setTablesCount}
              />
            </section>
          ) : null}

          {step === "publicar" ? (
            <section className="grid min-w-0 gap-4">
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
                open={open}
                plan={plan}
                tablesCount={tablesCount}
                visibleProducts={visibleProducts}
                qrReady={qrReady}
                hasHeroMedia={hasHeroMedia}
                onFix={goToStepForCheck}
              />

              <Card variant="default" padding="md">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="ts-body-strong">
                      {mx.enabled && mx.published ? "Tu carta está publicada" : "Tu carta todavía está en borrador"}
                    </p>
                    <p className="ts-body mt-1 text-muted-foreground">
                      {mx.enabled && mx.published
                        ? "Los clientes ya ven esta carta en el link público y en los QR. Si cambiás un precio o un producto, se actualiza solo."
                        : "Sólo vos podés verla en Vista previa. Al publicar, queda visible para tus clientes."}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {mx.published ? (
                      <Button
                        variant="secondary"
                        onClick={() => save({ published: false })}
                        disabled={saving}
                      >
                        Pausar publicación
                      </Button>
                    ) : (
                      <Button onClick={() => save({ enabled: true, published: true })} disabled={saving}>
                        <Sparkles className="h-4 w-4" />
                        {saving ? "Publicando…" : "Publicar mi carta"}
                      </Button>
                    )}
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

/**
 * Miniatura de la plantilla con los productos REALES del comercio: se elige
 * viendo cómo queda, no imaginando el nombre ("Inmersiva" no dice nada).
 */
function TemplatePreview({ templateId, products }: { templateId: MxTemplate; products: MxCatalogProduct[] }) {
  const money = (n: number | string) => `$${Number(n ?? 0).toLocaleString("es-AR")}`;
  const real = products.filter((p) => p.available !== false).slice(0, 3);
  const firstPhoto = real.find((p) => p.image_url) ?? real[0] ?? null;

  if (!real.length) {
    return (
      <div className="mb-3 grid h-24 content-center gap-2 rounded-lg bg-muted/30 p-3" aria-hidden="true">
        <div className="h-3 w-2/3 rounded bg-muted-foreground/20" />
        <div className="h-3 w-1/2 rounded bg-muted-foreground/15" />
        <div className="h-3 w-3/5 rounded bg-muted-foreground/10" />
      </div>
    );
  }

  if (templateId === "immersive-hybrid") {
    return (
      <div className="relative mb-3 h-24 overflow-hidden rounded-lg bg-muted" aria-hidden="true">
        {firstPhoto?.image_url ? (
          <ProductImage src={firstPhoto.image_url} name={firstPhoto.name} category={firstPhoto.category} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : null}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-2 pt-6">
          <p className="truncate text-xs font-bold text-white">{firstPhoto?.name}</p>
          <p className="text-[11px] text-white/80">{firstPhoto ? money(firstPhoto.promo_price ?? firstPhoto.price) : ""}</p>
        </div>
      </div>
    );
  }

  if (templateId === "fast-kitchen") {
    return (
      <div className="mb-3 grid h-24 grid-cols-2 gap-1.5 overflow-hidden rounded-lg bg-muted/20 p-1.5" aria-hidden="true">
        {real.slice(0, 4).map((p) => (
          <div key={p.id} className="overflow-hidden rounded-md bg-card">
            {p.image_url ? <ProductImage src={p.image_url} name={p.name} category={p.category} alt="" className="h-10 w-full object-cover" /> : <div className="h-10 bg-muted" />}
            <p className="truncate px-1.5 py-1 text-[10px] font-semibold">{p.name}</p>
          </div>
        ))}
      </div>
    );
  }

  // editorial / minimal: filas con nombre y precio (editorial sin tarjeta).
  return (
    <div className={`mb-3 grid h-24 content-start gap-1.5 overflow-hidden rounded-lg p-2 ${templateId === "editorial" ? "bg-card" : "bg-muted/20"}`} aria-hidden="true">
      {real.map((p) => (
        <div key={p.id} className={`flex items-center gap-2 ${templateId === "editorial" ? "border-b border-border/60 py-1" : ""}`}>
          {templateId === "minimal" ? (
            p.image_url
              ? <ProductImage src={p.image_url} name={p.name} category={p.category} alt="" className="h-7 w-7 rounded-md object-cover" />
              : <div className="h-7 w-7 rounded-md bg-muted" />
          ) : null}
          <p className="min-w-0 flex-1 truncate text-[11px] font-semibold">{p.name}</p>
          <p className="text-[11px] text-muted-foreground">{money(p.promo_price ?? p.price)}</p>
        </div>
      ))}
    </div>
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