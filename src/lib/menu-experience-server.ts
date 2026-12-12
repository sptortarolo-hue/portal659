/**
 * MENU EXPERIENCE — server-only. Nunca importar desde Client Components.
 * Todo se scopea por `vendor_id`. Sin RLS: cada query `WHERE vendor_id = $1`.
 * Tolerante a migración sin aplicar (`hasTable`/`hasColumn`): si falta
 * `menu_experience*` responde 503 nombrando `migrate-menu-experience.sql`
 * (ver `mxRequireMigration`); el resto funciona como `/carta`.
 */
import { queryOne, queryMany, hasTable, hasColumn, type Tx } from "@/lib/db";
import { getPool } from "@/lib/db";
import { loadCartaData, type CartaData } from "@/lib/carta-data";
import { catalogPublicFor, resolveVendorPlan, type EffectivePlan } from "@/lib/plans";
import type { Plan, Vendor } from "@/types/database";
import { isStoreOpen } from "@/lib/open-hours";
import { canPreviewVendor, isPreviewTokenValid, type PreviewActor, type PreviewVendor } from "@/lib/preview";
import {
  resolveMxConfig, defaultMxConfig, mxOrderedCategories, mxFeaturedIds,
  sanitizeMxSections, MX_SECTION_OTHERS, MX_NAV_DEFAULT, sanitizePublicProduct, mxSkinIdOf,
  type MenuExperienceConfig, type MxProductOverride, type MxProduct, type MxContext, type MxNavMode,
} from "@/lib/menu-experience";

const MIGRATION_FILE = "migrate-menu-experience.sql";

export class MxMigrationError extends Error {
  constructor() { super(`Falta aplicar supabase/self-host/${MIGRATION_FILE}`); this.name = "MxMigrationError"; }
}

export class MxNotFoundError extends Error {
  constructor(message = "Comercio no encontrado") { super(message); this.name = "MxNotFoundError"; }
}

/** La carta existe pero está en borrador/pausada: no es pública. */
export class MxNotPublishedError extends Error {
  constructor() { super("La carta todavía no está publicada"); this.name = "MxNotPublishedError"; }
}

/** Token de preview usable (`?preview=1` solo vale con sesión dueña/admin). */
export function mxPreviewTokenParam(raw: string | string[] | null | undefined): string | null {
  const t = Array.isArray(raw) ? raw[0] : raw;
  return typeof t === "string" && t.trim() && t.trim() !== "1" ? t.trim() : null;
}

/**
 * ¿Quién puede ver una carta NO publicada? Dueño, admin o token de preview
 * válido del comercio. Nunca un `?preview=1` anónimo: eso filtraba cualquier
 * borrador (y comercios ocultos) a quien adivinara la URL.
 */
export function isMxPreviewAuthorized(
  vendor: Record<string, unknown>,
  actor: PreviewActor,
  tokenParam?: string | null
): boolean {
  if (actor?.isAdmin) return true;
  const ownerId = typeof vendor.user_id === "string" ? vendor.user_id : null;
  if (actor && ownerId && actor.userId === ownerId) return true;
  const token = mxPreviewTokenParam(tokenParam ?? undefined);
  if (!token) return false;
  return isPreviewTokenValid(vendor as unknown as PreviewVendor, token);
}

/** Visibilidad del comercio (pública/privada/oculta) con el mismo criterio que el micrositio. */
export function canViewMxVendor(vendor: Record<string, unknown>, actor: PreviewActor, tokenParam?: string | null): boolean {
  return canPreviewVendor({
    vendor: vendor as unknown as PreviewVendor,
    actor,
    tokenParam: mxPreviewTokenParam(tokenParam ?? undefined),
  });
}

/** Simple pool-as-tx shim para `hasTable`/`hasColumn`. */
function poolTx(): Tx {
  const pool = getPool();
  return {
    query: async <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => (await pool.query(sql, params)).rows as T[],
    queryOne: async <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => ((await pool.query(sql, params)).rows[0] as T | undefined),
    queryVoid: async (sql: string, params?: unknown[]) => { await pool.query(sql, params); },
  };
}

export async function mxTablesReady(): Promise<boolean> {
  try {
    return await hasTable(poolTx(), "menu_experience");
  } catch { return false; }
}

export function mxRequireMigration(): never { throw new MxMigrationError(); }

/* ------------------------------------------------------------------ */

export type MxVendorRow = Record<string, unknown> & { id: string; slug: string | null; vertical: string | null };

export async function loadVendorBySlug(slug: string): Promise<MxVendorRow | null> {
  const v = await queryOne<MxVendorRow>(`SELECT * FROM vendors WHERE slug = $1 LIMIT 1`, [slug]);
  return v ?? null;
}

export async function loadMxConfig(vendorId: string, vertical?: string | null): Promise<MenuExperienceConfig> {
  if (!(await mxTablesReady())) return defaultMxConfig(vendorId, vertical);
  try {
    const row = await queryOne<Record<string, unknown>>(`SELECT * FROM menu_experience WHERE vendor_id = $1 LIMIT 1`, [vendorId]);
    const base = resolveMxConfig(row as never, vendorId, vertical);
    let media: unknown[] = [];
    try {
      if (await hasTable(poolTx(), "menu_experience_media")) {
        media = await queryMany<Record<string, unknown>>(
          `SELECT * FROM menu_experience_media WHERE vendor_id = $1 ORDER BY created_at DESC LIMIT 100`, [vendorId]
        ).catch(() => []);
      }
    } catch { /* mx.media best-effort */ }
    return { ...base, media };
  } catch { return defaultMxConfig(vendorId, vertical); }
}

export async function loadMxProductOverrides(vendorId: string): Promise<Record<string, MxProductOverride>> {
  const out: Record<string, MxProductOverride> = {};
  if (!(await mxTablesReady())) return out;
  try {
    if (!(await hasTable(poolTx(), "menu_experience_product"))) return out;
    const rows = await queryMany<Record<string, unknown>>(`SELECT * FROM menu_experience_product WHERE vendor_id = $1`, [vendorId]);
    for (const r of rows || []) {
      const productId = String(r.product_id);
      out[productId] = {
        vendorId: String(r.vendor_id ?? vendorId),
        productId,
        featured: r.featured === true,
        recommended: r.recommended === true,
        badge: typeof r.badge === "string" ? r.badge : null,
        sort: Number(r.sort) || 0,
        hiddenInMx: r.hidden_in_mx === true,
        heroImageUrl: typeof r.hero_image_url === "string" ? r.hero_image_url : null,
        heroVideoUrl: typeof r.hero_video_url === "string" ? r.hero_video_url : null,
        galleryJson: Array.isArray(r.gallery_json) ? (r.gallery_json as unknown[]) : null,
        ingredients: typeof r.ingredients === "string" ? r.ingredients : null,
        allergens: Array.isArray(r.allergens) ? (r.allergens as unknown[]).filter((x): x is string => typeof x === "string") : [],
      };
    }
  } catch { /* ignore */ }
  return out;
}

/* ------------------------------------------------------------------ */
/* Sanitizar producto público: NUNCA cost_* / margin / supplier / mp   */
/* ------------------------------------------------------------------ */

// La sanitización vive en el módulo puro (testeable sin Next/pg).
export { sanitizePublicProduct };

/** Allowlist de variante pública: la carta usa precio/stock/color/talle, nada de costos. */
const PUBLIC_VARIANT_KEYS = [
  "id", "product_id", "color", "talle", "price", "promo", "stock", "sku", "position",
] as const;

function pickPublicVariant(v: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of PUBLIC_VARIANT_KEYS) if (k in v) out[k] = v[k];
  return out;
}

/** Allowlist de imagen pública. */
const PUBLIC_IMAGE_KEYS = ["id", "product_id", "image_url", "color", "position"] as const;

function pickPublicImage(v: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of PUBLIC_IMAGE_KEYS) if (k in v) out[k] = v[k];
  return out;
}

function sanitizeByProduct<T extends Record<string, unknown>>(
  map: Record<string, unknown[]> | undefined,
  visibleIds: Set<string>,
  pick: (row: Record<string, unknown>) => T
): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const [pid, rows] of Object.entries(map || {})) {
    if (!visibleIds.has(pid)) continue;
    out[pid] = (rows || []).map((r) => pick(r as Record<string, unknown>));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Mesa: identidad server-side (tables + vendor_id)                    */
/* ------------------------------------------------------------------ */

export type MxTable = { id: string; vendorId: string; name: string; status: string };

export async function validateMxTable(vendorId: string, tableId: string | null | undefined, tableToken?: string | null): Promise<MxTable | null> {
  if (!tableId || typeof tableId !== "string") return null;
  // El QR es la credencial de la mesa: sin token no hay mesa, aunque se
  // conozca el UUID (un link capturado con `?table=` pelado no puede ordenar).
  if (!tableToken || typeof tableToken !== "string") return null;
  try {
    const row = await queryOne<{ id: string; vendor_id: string; name: string; status: string }>(
      `SELECT id, vendor_id, name, status FROM tables WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
      [tableId.trim(), vendorId]
    );
    if (!row) return null;
    // Firma + vendor + table (no confiar en id público).
    const { verifyMxTableToken } = await import("@/lib/mx-table-token");
    const ok = await verifyMxTableToken(tableToken, vendorId, row.id);
    if (!ok) return null;
    return { id: row.id, vendorId: row.vendor_id, name: row.name, status: row.status };
  } catch { return null; }
}

/* ------------------------------------------------------------------ */
/* Modelo público                                                      */
/* ------------------------------------------------------------------ */

export type MxPublicModel = {
  vendor: Record<string, unknown>;
  mx: MenuExperienceConfig;
  /** Navegación de la carta: 'lista' (chips + secciones) o 'carta' (grilla → productos). */
  navMode: MxNavMode;
  catalogPublic: boolean;
  ordering: boolean;
  open: boolean | null;
  methods: { pickup: boolean; delivery: boolean; mesa: boolean; mostrador: boolean };
  hours: string | null;
  vertical: string | null;
  products: Record<string, unknown>[];
  categories: { id: string; name: string; position: number }[];
  sections: CartaData["sections"];
  promos: unknown[];
  featuredIds: string[];
  modifiersByProduct: Record<string, unknown[]>;
  variantsByProduct: Record<string, unknown[]>;
  /** Combo → componentes (combo_items de combos visibles), para armar en la ficha. */
  comboMembersByProduct: Record<string, { product_id: string; name: string; qty: number }[]>;
  imagesByProduct: Record<string, unknown[]>;
  overrides: Record<string, MxProductOverride>;
  table: MxTable | null;
  context: MxContext;
};

export async function buildMxPublicModel(opts: {
  vendor: MxVendorRow;
  context: MxContext;
  /**
   * Preview AUTORIZADO (dueño/admin/token válido), ya resuelto por el caller
   * con `isMxPreviewAuthorized`. Un simple `?preview=1` anónimo NO alcanza.
   * `preview` (legacy) se ignora a propósito: era la puerta del filtro.
   */
  previewAuthorized?: boolean;
  preview?: boolean;
  /** Planes ya cargados por el caller (evita la segunda query por request). */
  plans?: Plan[];
}): Promise<MxPublicModel> {
  const vendor = opts.vendor;
  const vertical = (vendor.vertical as string | null) ?? null;
  const vendorId = vendor.id;
  const mx = await loadMxConfig(vendorId, vertical);

  // Publicar tiene que significar algo: sin enabled+published sólo entra
  // quien está autorizado a previsualizar.
  if (!(mx.enabled && mx.published) && opts.previewAuthorized !== true) {
    throw new MxNotPublishedError();
  }
  const plans = opts.plans ?? (await queryMany<Plan>(`SELECT * FROM plans ORDER BY sort ASC`).catch(() => [] as Plan[]));

  const isPublicListing = (vendor as { visibility?: string | null }).visibility === "public" ||
    ((vendor as { visibility?: unknown }).visibility == null && (vendor as { visible?: boolean | null }).visible !== false);
  const catalogPublic = catalogPublicFor({ ...(vendor as unknown as Vendor), visible: isPublicListing }, plans || []);
  const plan = resolveVendorPlan(vendor as unknown as Vendor, plans || []) as EffectivePlan;

  const carta = await loadCartaData(vendorId, /*isCatalog*/ vertical === "moda" || vertical === "comercio", catalogPublic);
  const overrides = await loadMxProductOverrides(vendorId);

  // productos públicos: disponibles, no ocultos en MX, no `online_available=false`, sanitizados
  const products = (carta.offers || [])
    .filter((p: any) => p?.available !== false)
    .filter((p: any) => p?.online_available !== false)
    .filter((p: any) => !overrides[String(p.id)]?.hiddenInMx)
    .map((p: any) => sanitizePublicProduct({ ...p, ...(overrides[String(p.id)] ? { mx: publicOverride(overrides[String(p.id)]) } : {}) }));

  // Combos: componentes de los combos visibles (combo_items) para armarlos
  // en la ficha igual que el micrositio. Se marca `mx_combo` para que la UI
  // no ofrezca quick-add directo (necesita armado). Tolerante a la migración
  // sin aplicar. Las variantes de los miembros se suman más abajo.
  const comboMembersByProduct: Record<string, { product_id: string; name: string; qty: number }[]> = {};
  const comboMemberIds = new Set<string>();
  try {
    if (await hasTable(poolTx(), "combo_items") && products.length) {
      const comboRows = await queryMany<{
        combo_product_id: string; member_product_id: string; qty: number; member_name: string;
      }>(
        `SELECT ci.combo_product_id, ci.member_product_id, ci.qty, p.name AS member_name
           FROM combo_items ci
           JOIN products p ON p.id = ci.member_product_id
          WHERE ci.vendor_id = $1 AND ci.combo_product_id = ANY($2::uuid[])
          ORDER BY ci.combo_product_id, ci.position`,
        [vendorId, products.map((p) => String(p.id))]
      ).catch(() => []);
      for (const r of comboRows || []) {
        const comboId = String(r.combo_product_id);
        (comboMembersByProduct[comboId] ||= []).push({
          product_id: String(r.member_product_id),
          name: String(r.member_name ?? ""),
          qty: Math.max(1, Math.floor(Number(r.qty) || 1)),
        });
        comboMemberIds.add(String(r.member_product_id));
      }
      if (Object.keys(comboMembersByProduct).length) {
        for (const p of products) {
          if (comboMembersByProduct[String(p.id)]?.length) (p as Record<string, unknown>).mx_combo = true;
        }
      }
    }
  } catch { /* sin combos: comportamiento anterior */ }

  const featuredIds = mxFeaturedIds(products as MxProduct[], mx, overrides);

  const cats = (carta.cats || []).map((c: any) => ({ id: String(c.id ?? ""), name: String(c.name ?? ""), position: Number(c.position) || 0 }));
  const categories = mxOrderedCategories(cats, mx);

  // La lista pública es la MISMA que ve la carta artefactos: `sections`/`promos`
  // no pueden arrastrar productos ocultos en MX ni campos internos del catálogo.
  const visibleProducts = new Map(products.map((p) => [String(p.id), p]));
  const categoryOrder = new Map<string, number>();
  categories.forEach((c, i) => categoryOrder.set(String(c.name ?? "").toLowerCase().trim(), i));

  // Secciones propias del comercio (presentación, ajenas al catálogo). Si las
  // hay, mandan ellas; si no, la carta usa las categorías del catálogo como hoy.
  const customSections = sanitizeMxSections(mx.sections, new Set(visibleProducts.keys()));

  let sections: CartaData["sections"];
  if (customSections.length) {
    sections = customSections.map((s) => ({
      name: s.name,
      items: s.items.map((id) => visibleProducts.get(id) as MxProduct),
    }));
    // Bucket "Otros": lo que el comercio no asignó NO desaparece de la carta.
    const assigned = new Set(customSections.flatMap((s) => s.items));
    const others = products.filter((p) => !assigned.has(String(p.id)));
    if (others.length) sections.push({ name: MX_SECTION_OTHERS, items: others as MxProduct[] });
  } else {
    sections = (carta.sections || [])
      .map((section) => ({
        name: section.name,
        items: (section.items || [])
          .filter((item) => visibleProducts.has(String(item.id)))
          .map((item) => visibleProducts.get(String(item.id)) as MxProduct),
      }))
      .filter((section) => section.items.length > 0)
      .sort((a, b) => {
        const ai = categoryOrder.get(String(a.name).toLowerCase().trim()) ?? Number.MAX_SAFE_INTEGER;
        const bi = categoryOrder.get(String(b.name).toLowerCase().trim()) ?? Number.MAX_SAFE_INTEGER;
        return ai - bi;
      });
  }
  // Promos: los productos YA sanitizados/visibles (nunca el objeto crudo del catálogo).
  const promos = (carta.promos || [])
    .map((item) => visibleProducts.get(String(item.id)))
    .filter((p): p is MxProduct => Boolean(p));

  // Mapas por producto: sólo visibles y con allowlist (variantes/imágenes sin costos).
  const visibleIds = new Set(visibleProducts.keys());
  const modifiersByProduct = sanitizeByProduct(carta.modifiersByProduct, visibleIds, (r) => ({
    id: r.id as string,
    product_id: r.product_id as string,
    group_name: r.group_name as string,
    options: (r.options as unknown[]) ?? [],
    required: r.required === true,
    max_selections: r.max_selections as number,
    min_selections: (r.min_selections as number | null) ?? null,
    is_variant: r.is_variant === true,
    price_mode: (r.price_mode as string | null) ?? null,
    position: r.position as number,
  }));
  const variantsByProduct = sanitizeByProduct(carta.variantsByProduct, visibleIds, pickPublicVariant);
  // Variantes de COMPONENTES de combo que no son productos visibles de la
  // carta (la carta-data sólo las trae para has_variants visibles): sin esto
  // el armado por unidad no tiene qué elegir. Misma allowlist pública.
  const missingMemberIds = [...comboMemberIds].filter((id) => !(variantsByProduct[id]?.length));
  if (missingMemberIds.length) {
    try {
      const memberVariantRows = await queryMany<Record<string, unknown>>(
        `SELECT * FROM product_variants WHERE product_id = ANY($1::uuid[]) ORDER BY position ASC`,
        [missingMemberIds]
      ).catch(() => []);
      for (const r of memberVariantRows || []) {
        const pid = String(r.product_id ?? "");
        if (!pid) continue;
        (variantsByProduct[pid] ||= []).push(pickPublicVariant(r));
      }
    } catch { /* sin variantes de miembros: el combo se pide tal cual */ }
  }
  const imagesByProduct = sanitizeByProduct(carta.imagesByProduct, visibleIds, pickPublicImage);

  // Overrides públicos: sólo visibles y sólo los campos de presentación.
  const publicOverrides: Record<string, MxProductOverride> = {};
  for (const p of products) {
    const o = overrides[String(p.id)];
    if (o) publicOverrides[String(p.id)] = publicOverride(o) as unknown as MxProductOverride;
  }

  // ALCANCE DE LA CARTA QR: sólo venta en mesas del salón. No hay mostrador,
  // pickup ni delivery en MX (eso es el POS / el micrositio). `menu_only` es
  // carta de visor + lista informativa para el mozo: nunca ordering.
  const mesaOrdering = mx.mode !== "menu_only" && mx.orderingMethods.mesa === true &&
    mx.enabled === true && mx.published === true && plan.can("mesas") === true;
  const orderingHours = mx.hoursOverride ?? (vendor.hours as string | null) ?? null;
  const storeOpen = isStoreOpen({ hours: orderingHours, open_override: (vendor.open_override as boolean | null) ?? null });
  const acceptOrdersWhenClosed = (vendor as { accept_orders_when_closed?: boolean }).accept_orders_when_closed === true;
  const ordering = mesaOrdering && (storeOpen || acceptOrdersWhenClosed);
  const methods = {
    pickup: false,
    delivery: false,
    mesa: mx.orderingMethods.mesa && plan.can("mesas") === true,
    mostrador: false,
  };

  const table = await validateMxTable(vendorId, opts.context.table, opts.context.tableToken);

  // no exponer campos sensibles de vendor
  const vendorBrief = publicVendorBrief(vendor);

  return {
    vendor: vendorBrief,
    mx,
    // El modelo público manda 'lista' si la migración no está aplicada.
    navMode: mx.navMode ?? MX_NAV_DEFAULT,
    catalogPublic,
    ordering,
    open: storeOpen,
    methods,
    hours: orderingHours,
    vertical,
    products,
    categories,
    sections,
    promos,
    featuredIds: [...featuredIds],
    modifiersByProduct,
    variantsByProduct,
    comboMembersByProduct,
    imagesByProduct,
    overrides: publicOverrides,
    table,
    context: opts.context,
  };
}

function publicOverride(o: MxProductOverride) {
  return { featured: o.featured, recommended: o.recommended, badge: o.badge, heroImageUrl: o.heroImageUrl, heroVideoUrl: o.heroVideoUrl, ingredients: o.ingredients, allergens: o.allergens };
}

const VENDOR_OMIT = [
  "mp_access_token", "mp_refresh_token", "mp_public_key", "mp_user_id", "mp_expires_at", "mp_connected_at",
  "stripe_account_id", "stripe_connected_at", "fiscal_cert", "fiscal_key", "fiscal_env", "cuit",
  "preview_token", "preview_token_expires_at", "print_token", "user_id", "is_admin",
  "transfer_alias", "transfer_cbu", "transfer_holder", "transfer_qr_url", "bank_accounts",
];

export function publicVendorBrief(vendor: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(vendor)) {
    if (VENDOR_OMIT.includes(k)) continue;
    if (k.startsWith("mp_") || k.startsWith("fiscal_") || k.startsWith("print_") || k.startsWith("stripe_")) continue;
    out[k] = val;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */

export type MxWriteInput = Partial<Pick<MenuExperienceConfig,
  "enabled" | "published" | "mode" | "template" | "cardStyle" | "density" | "orderingMethods" | "navMode" |
  "sections" | "featured" | "categoryOrder" | "promoIds" | "hero" | "theme" | "brand" | "hoursOverride" | "qr" | "locale">>;

/** Modo de navegación válido (por si llega basura desde el cliente). */
function safeNavMode(raw: unknown): MxNavMode {
  return raw === "carta" ? "carta" : MX_NAV_DEFAULT;
}

export async function upsertMxConfig(vendorId: string, input: MxWriteInput, vertical?: string | null): Promise<MenuExperienceConfig> {
  if (!(await mxTablesReady())) mxRequireMigration();
  const current = await loadMxConfig(vendorId, vertical);
  // Las secciones y el modo de navegación se sanean acá: es el único punto por
  // el que entran a la base (la API y cualquier otro llamador pasan por acá).
  const safeInput: MxWriteInput = {
    ...input,
    ...(input.sections !== undefined ? { sections: sanitizeMxSections(input.sections) } : {}),
    ...(input.navMode !== undefined ? { navMode: safeNavMode(input.navMode) } : {}),
    // La marca se mezcla con la guardada (un cliente sin el campo no la borra)
    // y el skin se valida contra el registro de presets.
    ...(input.brand !== undefined
      ? { brand: { ...current.brand, ...input.brand, skin: mxSkinIdOf(input.brand.skin) ?? current.brand.skin } }
      : {}),
  };
  const merged: MenuExperienceConfig = { ...current, ...safeInput, vendorId };
  // `nav_mode` es de una migración posterior: si la columna no existe todavía,
  // se guarda sin ella (la carta sigue en 'lista' y el panel avisa al guardar).
  const hasNavMode = await hasColumn(poolTx(), "menu_experience", "nav_mode");
  const navCols = hasNavMode ? ", nav_mode" : "";
  const navVals = hasNavMode ? ", $" + 19 : "";
  const navSet = hasNavMode ? ", nav_mode=EXCLUDED.nav_mode" : "";
  await queryOne(
    `INSERT INTO menu_experience
       (vendor_id, enabled, published, mode, template, card_style, density, ordering_methods${navCols}, sections, featured, category_order, promo_ids, hero, theme, brand, hours_override, qr, locale, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb${navVals},$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb,$16,$17::jsonb,$18, now())
     ON CONFLICT (vendor_id) DO UPDATE SET
       enabled=EXCLUDED.enabled, published=EXCLUDED.published, mode=EXCLUDED.mode, template=EXCLUDED.template,
       card_style=EXCLUDED.card_style, density=EXCLUDED.density, ordering_methods=EXCLUDED.ordering_methods${navSet},
       sections=EXCLUDED.sections, featured=EXCLUDED.featured, category_order=EXCLUDED.category_order,
       promo_ids=EXCLUDED.promo_ids, hero=EXCLUDED.hero, theme=EXCLUDED.theme, brand=EXCLUDED.brand,
       hours_override=EXCLUDED.hours_override, qr=EXCLUDED.qr, locale=EXCLUDED.locale, updated_at=now()
     RETURNING *`,
    [
      vendorId, merged.enabled, merged.published, merged.mode, merged.template, merged.cardStyle, merged.density,
      JSON.stringify(merged.orderingMethods),
      JSON.stringify(merged.sections), JSON.stringify(merged.featured),
      JSON.stringify(merged.categoryOrder), JSON.stringify(merged.promoIds), JSON.stringify(merged.hero),
      JSON.stringify(merged.theme), JSON.stringify(merged.brand), merged.hoursOverride, JSON.stringify(merged.qr), merged.locale,
      // nav_mode va AL FINAL ($19): insertarlo en el medio corre todos los $n.
      ...(hasNavMode ? [merged.navMode] : []),
    ]
  );
  return loadMxConfig(vendorId, vertical);
}
