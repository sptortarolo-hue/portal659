/**
 * MENU EXPERIENCE — motor reutilizable, 100% client-safe (sin imports server).
 *
 * Módulo independiente `/menu/[slug]` con diseño IMMERSIVE HYBRID · MODALIDAD BOTH.
 * NO duplica catálogo ni lógica comercial: precio/stock/cantidad/modificadores
 * se revalidan SIEMPRE server-side con `resolveOrderPricing` + `createOrder`.
 * Acá sólo: tipos, defaults, saneamiento de config y `orderingEnabled`.
 *
 * Reusa: `cartelPalette`, `VERTICALS`, `isPromoListed/isValidPromo/discountOf`.
 */
import { cartelPalette, type CartelPalette } from "@/lib/cartel";
import { VERTICALS } from "@/lib/config";
import { isPromoListed, isValidPromo, discountOf } from "@/lib/promo";

/* ------------------------------------------------------------------ */
/* Tipos                                                               */
/* ------------------------------------------------------------------ */

export type MxMode = "menu_only" | "ordering" | "both";
export type MxTemplate = "immersive-hybrid" | "editorial" | "minimal" | "fast-kitchen";
export type MxCardStyle = "overlay" | "split" | "stacked" | "minimal";
export type MxDensity = "comfortable" | "compact";
/**
 * Navegación de la carta:
 * - `lista`: buscador + chips de categoría + secciones apiladas (la de siempre).
 * - `carta`: grilla de categorías primero y productos después, con volver.
 */
export type MxNavMode = "lista" | "carta";
export const MX_NAV_MODES: MxNavMode[] = ["lista", "carta"];
export const MX_NAV_DEFAULT: MxNavMode = "lista";

export type MxOrderingMethods = { pickup: boolean; delivery: boolean; mesa: boolean; mostrador: boolean };

export type MxHero = {
  title: string | null;
  subtitle: string | null;
  cta: string | null;
  image_url: string | null;
  video_url: string | null;
  poster_url: string | null;
  media_type: "image" | "video" | null;
  overlay: number; // 0..1
  align: "left" | "center";
};

export type MxTheme = {
  mode: "light" | "dark" | "brand";
  primary: string;
  accent: string;
  background: string;
  surface: string;
  text: string;
  muted: string;
  radius: string;
  fontDisplay: string | null;
  fontBody: string | null;
  shadow: string;
};

/**
 * Skin visual del comercio: preset CSS + copy propio, elegido por configuración
 * (`brand.skin`), NUNCA por slug. `null` = tema genérico del rubro/plantilla.
 * La identidad de un comercio con skin se siembra en su fila (tema/hero/brand);
 * acá sólo vive el registro de presets conocidos.
 */
export const MX_SKIN_IDS = ["azahar"] as const;
export type MxSkinId = (typeof MX_SKIN_IDS)[number];

export function mxSkinIdOf(raw: unknown): MxSkinId | null {
  return typeof raw === "string" && (MX_SKIN_IDS as readonly string[]).includes(raw)
    ? (raw as MxSkinId)
    : null;
}

/** Clase CSS del preset (scoped; el nombre es histórico del primer skin). */
export const MX_SKIN_CLASS: Record<MxSkinId, string> = { azahar: "mx-azahar" };

export function mxSkinClass(skin: MxSkinId | null | undefined): string | null {
  return skin ? MX_SKIN_CLASS[skin] : null;
}

export type MxSkinCopy = {
  searchPlaceholder?: string;
  featuredKicker?: string;
  catalogKicker?: string;
  catalogTitle?: string;
  catalogText?: string;
};

/** Copy propio de cada skin (el hero va por `hero` config sembrada, no acá). */
export const MX_SKIN_COPY: Partial<Record<MxSkinId, MxSkinCopy>> = {
  azahar: {
    searchPlaceholder: "Buscar café, desayuno, merienda…",
    featuredKicker: "Selección de la casa",
    catalogKicker: "Carta completa",
    catalogTitle: "Elegí tu momento",
    catalogText: "Café, desayunos, meriendas y especialidades con fotos y precios reales.",
  },
};

export function mxSkinCopy(skin: MxSkinId | null | undefined): MxSkinCopy {
  return (skin && MX_SKIN_COPY[skin]) || {};
}

/** ¿El preset usa el renderer de imagen propio (MxImage) en vez del compartido? */
export function mxSkinUsesMxImage(skin: MxSkinId | null | undefined): boolean {
  return skin === "azahar";
}

export type MxBrand = {
  logo_url: string | null;
  cover_url: string | null;
  /** Skin visual del comercio (preset CSS/copy); null = genérico. */
  skin: MxSkinId | null;
};

/**
 * Sección propia de la carta: agrupamiento de PRESENTACIÓN, armado por el
 * comercio en el panel y ajeno a las categorías del catálogo (que son la verdad
 * del POS/mostrador). Ej.: "Cafetería", "Para compartir", "Los más pedidos".
 *
 * No bifurca el catálogo: sólo referencia productos por id. Si no hay secciones
 * propias, la carta usa las categorías del catálogo como hoy.
 */
export type MxSectionDef = {
  id: string;
  /** Nombre visible en la carta (≤ 40 chars). */
  name: string;
  /** Ids de productos en el orden elegido. */
  items: string[];
};

/** Topes: cantidad de secciones y de productos por sección. */
export const MX_SECTION_MAX = 20;
export const MX_SECTION_ITEMS_MAX = 300;
/** Bucket para productos que el comercio no asignó a ninguna sección. */
export const MX_SECTION_OTHERS = "Otros";

export type MenuExperienceConfig = {
  vendorId: string;
  enabled: boolean;
  published: boolean;
  mode: MxMode;
  template: MxTemplate;
  cardStyle: MxCardStyle;
  density: MxDensity;
  orderingMethods: MxOrderingMethods;
  /** Navegación de la carta (migrate-menu-experience-nav.sql). */
  navMode: MxNavMode;
  sections: unknown[];
  featured: unknown[];
  categoryOrder: string[];
  promoIds: string[];
  hero: MxHero;
  theme: MxTheme;
  brand: MxBrand;
  hoursOverride: string | null;
  qr: Record<string, unknown>;
  locale: string;
  /** Media propia del módulo (`menu_experience_media`); no duplica catálogo. */
  media: unknown[];
};

/** Fila cruda de `menu_experience`. */
export type MenuExperienceRow = {
  vendor_id?: string;
  enabled?: boolean | null;
  published?: boolean | null;
  mode?: string | null;
  template?: string | null;
  card_style?: string | null;
  density?: string | null;
  ordering_methods?: unknown;
  nav_mode?: string | null;
  sections?: unknown;
  featured?: unknown;
  category_order?: unknown;
  promo_ids?: unknown;
  hero?: unknown;
  theme?: unknown;
  brand?: unknown;
  hours_override?: string | null;
  qr?: unknown;
  locale?: string | null;
};

export type MxProductOverride = {
  vendorId: string;
  productId: string;
  featured: boolean;
  recommended: boolean;
  badge: string | null;
  sort: number;
  hiddenInMx: boolean;
  heroImageUrl: string | null;
  heroVideoUrl: string | null;
  galleryJson: unknown[] | null;
  ingredients: string | null;
  allergens: string[];
};

/* ------------------------------------------------------------------ */
/* Defaults                                                            */
/* ------------------------------------------------------------------ */

export const MX_DEFAULT_TEMPLATE: MxTemplate = "immersive-hybrid";
export const MX_MODES: MxMode[] = ["menu_only", "ordering", "both"];
export const MX_TEMPLATES: MxTemplate[] = ["immersive-hybrid", "editorial", "minimal", "fast-kitchen"];
/** Backwards compatibility for existing database values; not exposed in the admin. */
export const MX_TEMPLATE_ALIASES: Record<string, MxTemplate> = {
  cinematic: "immersive-hybrid",
  "night-lounge": "immersive-hybrid",
  bold: "editorial",
  "color-pop": "editorial",
  "tasting-menu": "minimal",
  "clean-grid": "minimal",
  "mesa-qr": "fast-kitchen",
};
export const MX_CARD_STYLES: MxCardStyle[] = ["overlay", "split", "stacked", "minimal"];

const DEFAULT_HERO: MxHero = {
  title: null, subtitle: null, cta: null, image_url: null, video_url: null,
  poster_url: null, media_type: null, overlay: 0.45, align: "left",
};

export const MX_DEFAULT_THEME: Omit<MxTheme, "primary" | "accent" | "background" | "surface" | "text" | "muted"> = {
  mode: "light", radius: "16px", fontDisplay: null, fontBody: null, shadow: "0 8px 30px rgba(0,0,0,0.12)",
};

/* ------------------------------------------------------------------ */
/* Saneamiento (nunca inyectar CSS/HTML; nunca tocar otros comercios)  */
/* ------------------------------------------------------------------ */

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_RE = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+))?\s*\)$/;
const SAFE_FONT_RE = /^[A-Za-z0-9 ,'"_-]{1,80}$/;
const SAFE_URL_RE = /^https?:\/\//i;

/** Color saneado; fallback si no es hex/rgb. */
export function safeColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const v = value.trim();
  if (HEX_RE.test(v) || RGB_RE.test(v)) return v;
  return fallback;
}

export function safeFont(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return SAFE_FONT_RE.test(v) ? v : null;
}

/** URL saneada: http(s) o relativa `/uploads`; nunca `javascript:`/`data:`. */
export function safeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (v === "") return null;
  if (v.startsWith("/uploads/") || v.startsWith("/icons/") || v.startsWith("/logo")) return v;
  if (SAFE_URL_RE.test(v)) return v;
  return null;
}

function clamp01(n: unknown, fallback: number): number {
  const x = Number(n);
  if (!Number.isFinite(x)) return fallback;
  return Math.min(1, Math.max(0, x));
}

function strList(value: unknown, max = 50): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()).slice(0, max);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Sanea las secciones propias de la carta. Reglas:
 * - nombre obligatorio (≤40, sin espacios de más); sin nombre se descarta;
 * - `items` sólo ids string; se podan a MX_SECTION_ITEMS_MAX;
 * - un producto aparece UNA sola vez en toda la carta (gana la primera
 *   sección que lo declara) — nada se duplica en la lista pública;
 * - secciones vacías se caen (no tiene sentido mostrarlas);
 * - tope MX_SECTION_MAX secciones.
 *
 * `validIds` (opcional) restringe a productos que existan de verdad: el panel
 * lo usa para no guardar referencias colgadas a productos borrados.
 */
export function sanitizeMxSections(raw: unknown, validIds?: Set<string> | null): MxSectionDef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: MxSectionDef[] = [];
  for (const entry of raw.slice(0, MX_SECTION_MAX)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const s = entry as { id?: unknown; name?: unknown; items?: unknown };
    const name = typeof s.name === "string" ? s.name.trim().replace(/\s+/g, " ").slice(0, 40) : "";
    if (!name) continue;
    const items: string[] = [];
    if (Array.isArray(s.items)) {
      for (const it of s.items) {
        if (typeof it !== "string" || !it.trim()) continue;
        const id = it.trim();
        if (validIds && !validIds.has(id)) continue;
        if (seen.has(id)) continue;
        seen.add(id);
        items.push(id);
        if (items.length >= MX_SECTION_ITEMS_MAX) break;
      }
    }
    if (!items.length) continue;
    const id = typeof s.id === "string" && s.id.trim() ? s.id.trim().slice(0, 60) : `s${out.length + 1}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
    out.push({ id, name, items });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Paleta fallback por vertical                                        */
/* ------------------------------------------------------------------ */

export function mxVerticalPalette(vertical?: string | null): CartelPalette {
  return cartelPalette(vertical);
}

function verticalName(vertical?: string | null): string {
  return VERTICALS.find((v) => v.slug === vertical)?.name || "Comercio";
}

/* ------------------------------------------------------------------ */
/* resolveMxConfig                                                     */
/* ------------------------------------------------------------------ */

export function resolveMxTheme(raw: unknown, vertical?: string | null): MxTheme {
  const o = obj(raw);
  const pal = mxVerticalPalette(vertical);
  const dark = (typeof o.mode === "string" && o.mode === "dark");
  const background = safeColor(o.background, dark ? "#0b1020" : "#ffffff");
  const surface = safeColor(o.surface, dark ? "#101623" : "#f5f6f8");
  const text = safeColor(o.text, dark ? "#f5f6f8" : "#101623");
  const muted = safeColor(o.muted, dark ? "#9aa4b2" : "#667085");
  return {
    mode: (o.mode === "dark" || o.mode === "brand" || o.mode === "light") ? o.mode : "light",
    primary: safeColor(o.primary, pal.hex),
    accent: safeColor(o.accent, pal.dark),
    background,
    surface,
    text,
    muted,
    radius: typeof o.radius === "string" && /^\d{1,3}px$/.test(o.radius.trim()) ? o.radius.trim() : MX_DEFAULT_THEME.radius,
    fontDisplay: safeFont(o.fontDisplay),
    fontBody: safeFont(o.fontBody),
    shadow: typeof o.shadow === "string" && o.shadow.length <= 120 ? o.shadow : MX_DEFAULT_THEME.shadow,
  };
}

function resolveHero(raw: unknown): MxHero {
  const o = obj(raw);
  return {
    title: typeof o.title === "string" && o.title.trim() ? o.title.trim().slice(0, 120) : null,
    subtitle: typeof o.subtitle === "string" && o.subtitle.trim() ? o.subtitle.trim().slice(0, 240) : null,
    cta: typeof o.cta === "string" && o.cta.trim() ? o.cta.trim().slice(0, 60) : null,
    image_url: safeUrl(o.image_url),
    video_url: safeUrl(o.video_url),
    poster_url: safeUrl(o.poster_url),
    media_type: o.media_type === "video" ? "video" : o.media_type === "image" ? "image" : null,
    overlay: clamp01(o.overlay, DEFAULT_HERO.overlay),
    align: o.align === "center" ? "center" : "left",
  };
}

export function resolveMxConfig(row: MenuExperienceRow | null | undefined, vendorId: string, vertical?: string | null): MenuExperienceConfig {
  const r = obj(row) as MenuExperienceRow;
  const mode: MxMode = (MX_MODES as string[]).includes(String(r.mode)) ? (r.mode as MxMode) : "both";
  const rawTemplate = String(r.template ?? "");
  const template: MxTemplate = (MX_TEMPLATES as string[]).includes(rawTemplate)
    ? rawTemplate as MxTemplate
    : MX_TEMPLATE_ALIASES[rawTemplate] ?? MX_DEFAULT_TEMPLATE;
  const cardStyle: MxCardStyle = (MX_CARD_STYLES as string[]).includes(String(r.card_style)) ? (r.card_style as MxCardStyle) : "overlay";
  const om = obj(r.ordering_methods);
  const brand = obj(r.brand);
  return {
    vendorId,
    enabled: r.enabled === true,
    published: r.published === true,
    mode,
    template,
    cardStyle,
    density: r.density === "compact" ? "compact" : "comfortable",
    orderingMethods: {
      pickup: om.pickup !== false,
      delivery: om.delivery !== false,
      mesa: om.mesa === true,
      mostrador: om.mostrador === true,
    },
    navMode: typeof r.nav_mode === "string" && MX_NAV_MODES.includes(r.nav_mode as MxNavMode)
      ? (r.nav_mode as MxNavMode)
      : MX_NAV_DEFAULT,
    sections: asArray(r.sections),
    featured: asArray(r.featured),
    categoryOrder: strList(r.category_order, 200),
    promoIds: strList(r.promo_ids, 50),
    hero: resolveHero(r.hero),
    theme: resolveMxTheme(r.theme, vertical),
    brand: {
      logo_url: safeUrl(brand.logo_url),
      cover_url: safeUrl(brand.cover_url),
      skin: mxSkinIdOf(brand.skin),
    },
    hoursOverride: typeof r.hours_override === "string" && r.hours_override.trim() ? r.hours_override.trim() : null,
    qr: obj(r.qr),
    locale: typeof r.locale === "string" && r.locale ? r.locale : "es-AR",
    media: asArray((r as { media?: unknown }).media),
  };
}

/** Config por defecto (sin fila en `menu_experience`). */
export function defaultMxConfig(vendorId: string, vertical?: string | null): MenuExperienceConfig {
  return resolveMxConfig(null, vendorId, vertical);
}

/* ------------------------------------------------------------------ */
/* Gating                                                              */
/* ------------------------------------------------------------------ */

export type MxVendorBrief = {
  vertical?: string | null;
  accepts_online_orders?: boolean | null;
};

/**
 * ¿Está ordering habilitado? `mode !== menu_only` + `can('cart')`/`vendorSellsOnline`
 * resuelto por el caller (server re-valida igual). `vendorSellsOnline` se pasa
 * ya computado para no importar `pg`. `menu_only` SIEMPRE apaga ordering.
 * MENU EXPERIENCE solo para gastronomía por ahora (`mxVerticalEnabled`).
 */
export function mxOrderingEnabled(opts: {
  mode: MxMode;
  canCart: boolean;                 // `vendorSellsOnline(...)` o `can('cart') && accepts_online_orders!==false`
  vendorSellsOnline?: boolean | null;
  published?: boolean;
  enabled?: boolean;
  vertical?: string | null;
}): boolean {
  if (opts.mode === "menu_only") return false;
  if (opts.published === false || opts.enabled === false) return false;
  if (opts.vertical != null && !mxVerticalEnabled(opts.vertical)) return false;
  if (opts.vendorSellsOnline != null) return opts.vendorSellsOnline === true;
  return opts.canCart === true;
}

/** MENU EXPERIENCE: único rubro habilitado por ahora = gastronomía. */
export const MX_ONLY_VERTICAL = "gastronomia";

/** ¿Este rubro puede usar MENU EXPERIENCE? Hoy solo `gastronomia`. */
export function mxVerticalEnabled(vertical?: string | null): boolean {
  return (vertical || "").toLowerCase() === MX_ONLY_VERTICAL;
}

/** Compat: vertical con carrito + experiencia habilitada. Hoy = gastronomía. */
export function mxCartVertical(vertical?: string | null): boolean {
  return mxVerticalEnabled(vertical);
}

/* ------------------------------------------------------------------ */
/* Productos / destacados / promos / categorías                        */
/* ------------------------------------------------------------------ */

export type MxProduct = Record<string, unknown> & {
  id: string;
  name?: string;
  category?: string | null;
  featured_today?: boolean | null;
  promo_price?: number | string | null;
  promo_only?: boolean | null;
  price?: number | string | null;
  available?: boolean | null;
};

export function isMxPromo(p: unknown): boolean {
  return isPromoListed(p as { price: number | string | null; promo_price: number | string | null; promo_only?: boolean | null });
}

export function isMxValidPromo(p: unknown): boolean {
  return isValidPromo(p as { price: number | string | null; promo_price: number | string | null });
}

export function mxDiscount(p: unknown): number {
  return discountOf(p as { price: number | string | null; promo_price: number | string | null });
}

/**
 * Destacados (rail de portada): `featured_today` del catálogo, override
 * `featured` del gestor MX y la lista explícita `mx.featured`.
 * OJO: `promoIds` NO entra acá (las promos tienen su propio rail desde
 * `carta.promos`); meterlos mezclaba dos conceptos con un solo nombre.
 * El badge "Recomendado" es otra cosa: `ov.recommended` (ver tarjetas).
 */
export function mxFeaturedIds(products: MxProduct[], mx: MenuExperienceConfig, overrides: Record<string, MxProductOverride>): Set<string> {
  const ids = new Set<string>();
  for (const p of products) {
    if (p.featured_today === true) ids.add(String(p.id));
    const ov = overrides[String(p.id)];
    if (ov?.featured === true) ids.add(String(p.id));
  }
  // mx.featured explícito gana
  for (const f of mx.featured) {
    const o = obj(f);
    const id = o.id != null ? String(o.id) : (typeof f === "string" ? f : null);
    if (id) ids.add(id);
  }
  return ids;
}

/** Orden de categorías: `mx.categoryOrder` + `vendor_categories.position`. */
export function mxOrderedCategories<T extends { id?: string; name?: string; position?: number }>(
  cats: T[], mx: MenuExperienceConfig
): T[] {
  const byId = new Map(cats.map((c) => [String(c.id ?? ""), c]));
  const ordered: T[] = [];
  const seen = new Set<string>();
  for (const id of mx.categoryOrder) {
    const c = byId.get(id);
    if (c && !seen.has(id)) { ordered.push(c); seen.add(id); }
  }
  const rest = cats
    .filter((c) => !seen.has(String(c.id ?? "")))
    .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
  return [...ordered, ...rest];
}

export function mxVerticalName(vertical?: string | null): string { return verticalName(vertical); }

/* ------------------------------------------------------------------ */
/* Contexto QR                                                         */
/* ------------------------------------------------------------------ */

export type MxContext = {
  table: string | null;      // ?table= / ?mesa=
  source: string | null;     // ?src= / ?mode=  general|mesa|mostrador|campaign
  campaign: string | null;   // ?campaign= / ?ref=
  category: string | null;   // ?category=
  product: string | null;    // ?product=
  tableToken: string | null; // ?tableToken= (token seguro; `tables.id + vendor_id` se revalida igual)
};

export function parseMxContext(params: Record<string, string | string[] | undefined>): MxContext {
  const one = (v: string | string[] | undefined, max = 120): string | null => {
    const s = Array.isArray(v) ? v[0] : v;
    if (typeof s !== "string") return null;
    const t = s.trim();
    return t ? t.slice(0, max) : null;
  };
  return {
    table: one(params.table) ?? one(params.mesa),
    source: one(params.src) ?? one(params.mode),
    campaign: one(params.campaign) ?? one(params.ref),
    category: one(params.category),
    product: one(params.product),
    // El token de mesa es JWT: no se puede recortar a 120 chars.
    tableToken: one(params.tableToken, 2048) ?? one(params.table_token, 2048),
  };
}

/** Etiqueta de mesa legible: evita “Mesa Mesa 1” pero tampoco ensucia nombres propios. */
export function mesaNameLabel(name?: string | null): string | null {
  const clean = (name ?? "").trim();
  if (!clean) return null;
  if (/^mesa\b/i.test(clean)) return clean;
  // Los nombres propios (“Patio 2”) se muestran tal cual; sólo un número
  // desnudo recibe el prefijo para que el cliente entienda de qué se trata.
  if (/^\d+$/.test(clean)) return `Mesa ${clean}`;
  return clean;
}

/** No exponer campos sensibles en API pública. */
export const MX_PUBLIC_PRODUCT_OMIT = [
  "cost_last", "cost_avg", "packaging_cost", "packaging_lines", "margin_list_id",
  "supplier_id", "cost", "price_source", "pricing_skipped",
] as const;

/**
 * Claves que NUNCA salen en el payload público, en ningún nivel de
 * anidamiento (las presentaciones hijas viajan adentro del producto).
 * La carta no dibuja presentaciones: no se envían.
 */
const PUBLIC_SENSITIVE_KEYS = new Set<string>([
  ...MX_PUBLIC_PRODUCT_OMIT,
  "_comboDefs", "_comboVariants",
  "presentations",
]);

function stripSensitiveDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSensitiveDeep);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (PUBLIC_SENSITIVE_KEYS.has(k)) continue;
      out[k] = stripSensitiveDeep(v);
    }
    return out;
  }
  return value;
}

/** Producto público: sin costos/proveedor/margen en ningún nivel anidado. */
export function sanitizePublicProduct(p: Record<string, unknown>): Record<string, unknown> {
  return stripSensitiveDeep(p) as Record<string, unknown>;
}
