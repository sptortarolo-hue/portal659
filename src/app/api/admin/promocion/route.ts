import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin-utils";
import { queryMany, queryOne, query } from "@/lib/db";
import { ACTIVE_ZONES, DEFAULT_ZONE, ZONES } from "@/lib/config";
import { catalogPublicFor } from "@/lib/plans";
import {
  PROMO_CAP,
  PROMO_KINDS,
  PROMO_MOST_ORDERED_DAYS,
  isPromoKind,
  type MostOrderedSuggestion,
  type PromoKind,
  type PromotedItem,
} from "@/lib/promocion";
import type { Plan } from "@/types/database";

const MIGRATION_FILE = "supabase/self-host/migrate-portal-promocion.sql";
const TABLE = "portal_promoted_products";
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Zonas válidas (incluidas las inactivas: se pueden dejar armadas). */
const ZONE_SLUGS = ZONES.map((z) => z.slug);

/**
 * ¿Existe la tabla? Todo el camino es tolerante a la migración sin aplicar:
 * las lecturas devuelven vacío y las escrituras responden 503 nombrando el
 * archivo — el panel muestra el aviso y el resto del portal funciona igual.
 */
async function hasTable(): Promise<boolean> {
  const row = await queryOne<{ n: boolean }>(
    `SELECT to_regclass('public.${TABLE}') IS NOT NULL AS n`
  ).catch(() => null);
  return row?.n === true;
}

// ---------------------------------------------------------------------------
// Lecturas
// ---------------------------------------------------------------------------

/** Fila completa (row + producto + comercio) por zona, ya ordenada. */
async function listByZone(zone: string): Promise<PromotedItem[]> {
  const rows = await queryMany<PromotedItem>(
    `SELECT pp.id, pp.kind, pp.zone, pp.product_id, pp.vendor_id, pp.position, pp.active,
            pp.note, pp.share_text, pp.image_url, pp.created_at,
            json_build_object(
              'id', p.id, 'name', p.name, 'description', p.description,
              'price', (p.price)::float8, 'promo_price', (p.promo_price)::float8,
              'promo_only', p.promo_only, 'image_url', p.image_url, 'category', p.category,
              'unit', p.unit, 'available', p.available, 'featured_today', p.featured_today
            ) AS product,
            json_build_object(
              'id', v.id, 'slug', v.slug, 'store_name', v.store_name, 'vertical', v.vertical,
              'neighborhood', v.neighborhood, 'visibility', v.visibility, 'logo_url', v.logo_url
            ) AS vendor
       FROM portal_promoted_products pp
       JOIN products p ON p.id = pp.product_id
       JOIN vendors v ON v.id = pp.vendor_id
      WHERE pp.zone = $1
      ORDER BY pp.position ASC, pp.created_at ASC`,
    [zone]
  ).catch(() => [] as PromotedItem[]);
  return rows || [];
}

/** Fila completa por id (misma proyección que `listByZone`). */
async function itemById(id: string): Promise<PromotedItem | null> {
  const rows = await queryMany<PromotedItem>(
    `SELECT pp.id, pp.kind, pp.zone, pp.product_id, pp.vendor_id, pp.position, pp.active,
            pp.note, pp.share_text, pp.image_url, pp.created_at,
            json_build_object(
              'id', p.id, 'name', p.name, 'description', p.description,
              'price', (p.price)::float8, 'promo_price', (p.promo_price)::float8,
              'promo_only', p.promo_only, 'image_url', p.image_url, 'category', p.category,
              'unit', p.unit, 'available', p.available, 'featured_today', p.featured_today
            ) AS product,
            json_build_object(
              'id', v.id, 'slug', v.slug, 'store_name', v.store_name, 'vertical', v.vertical,
              'neighborhood', v.neighborhood, 'visibility', v.visibility, 'logo_url', v.logo_url
            ) AS vendor
       FROM portal_promoted_products pp
       JOIN products p ON p.id = pp.product_id
       JOIN vendors v ON v.id = pp.vendor_id
      WHERE pp.id = $1`,
    [id]
  ).catch(() => [] as PromotedItem[]);
  return rows[0] || null;
}

/**
 * Sugerencias "lo más pedido del barrio": la RPC que ya usa la home
 * (ventana de 7 días, filtrada por los barrios de la zona), enriquecida con
 * foto/categoría/disponibilidad y con las listas en las que ya está cada
 * producto (badge "ya promovido" del panel). Líneas manuales de mostrador
 * ("manual:…") nunca entran.
 */
async function suggestions(zone: string): Promise<MostOrderedSuggestion[]> {
  const zoneRow = ZONES.find((z) => z.slug === zone) || DEFAULT_ZONE;
  let rows: Record<string, unknown>[] = [];
  try {
    rows = await queryMany<Record<string, unknown>>(
      `SELECT * FROM get_most_ordered_products($1, $2, $3)`,
      [PROMO_MOST_ORDERED_DAYS, PROMO_CAP, zoneRow.neighborhoods]
    );
  } catch {
    rows = [];
  }
  const clean = (rows || [])
    .filter((r) => typeof r?.product_id === "string" && UUID_RE.test(String(r.product_id)))
    .map((r) => ({
      product_id: String(r.product_id),
      product_name: String(r.product_name || ""),
      total_qty: Number(r.total_qty) || 0,
      store_name: String(r.store_name || ""),
      store_slug: String(r.store_slug || ""),
      store_vertical: String(r.store_vertical || ""),
    }));
  if (clean.length === 0) return [];

  // Foto/categoría/precio/disponibilidad + gate de publicación en una query
  // puntual (la RPC no las trae): las sugerencias sefilteran igual que el
  // POST, así el admin no choca con un error al promover.
  const byId: Record<
    string,
    {
      image_url: string | null;
      category: string | null;
      available: boolean;
      price: number;
      promo_price: number | null;
      visibility: string | null;
      visible: boolean | null;
      vertical: string | null;
      plan_id: string | null;
      plan_status: string | null;
      plan_expires_at: string | null;
      trial_ends_at: string | null;
    }
  > = {};
  try {
    const prods = await queryMany<{
      id: string;
      image_url: string | null;
      category: string | null;
      available: boolean;
      price: number;
      promo_price: number | null;
      visibility: string | null;
      visible: boolean | null;
      vertical: string | null;
      plan_id: string | null;
      plan_status: string | null;
      plan_expires_at: string | null;
      trial_ends_at: string | null;
    }>(
      `SELECT p.id, p.image_url, p.category, p.available,
              (p.price)::float8 AS price, (p.promo_price)::float8 AS promo_price,
              v.visibility, v.visible, v.vertical,
              v.plan_id, v.plan_status, v.plan_expires_at, v.trial_ends_at
         FROM products p JOIN vendors v ON v.id = p.vendor_id
        WHERE p.id = ANY($1)`,
      [clean.map((c) => c.product_id)]
    );
    for (const p of prods || []) {
      byId[p.id] = {
        image_url: p.image_url ?? null,
        category: p.category ?? null,
        available: p.available,
        price: Number(p.price) || 0,
        promo_price: p.promo_price != null ? Number(p.promo_price) : null,
        visibility: p.visibility,
        visible: p.visible,
        vertical: p.vertical,
        plan_id: p.plan_id,
        plan_status: p.plan_status,
        plan_expires_at: p.plan_expires_at,
        trial_ends_at: p.trial_ends_at,
      };
    }
  } catch {
    /* sin foto/categoría: el cliente renderiza el fallback */
  }

  // ¿Ya está promovido en alguna lista de la zona?
  const kindsByProduct: Record<string, PromoKind[]> = {};
  try {
    const promoted = await queryMany<{ product_id: string; kind: string }>(
      `SELECT product_id, kind FROM portal_promoted_products WHERE zone = $1`,
      [zone]
    );
    for (const r of promoted || []) {
      if (!isPromoKind(r.kind) || !UUID_RE.test(r.product_id)) continue;
      (kindsByProduct[r.product_id] ||= []).push(r.kind);
    }
  } catch {
    /* tabla sin migración: sin badges */
  }

  // Misma ley de publicación que el POST: disponible, comercio público y
  // catálogo público (el gratuito vidriera no se sugiere para promover).
  const plansForSuggestions = await queryMany<Plan>(`SELECT * FROM plans`).catch(() => [] as Plan[]);
  return clean
    .filter((c) => {
      const p = byId[c.product_id];
      if (!p?.available) return false;
      const isPublicListing = p.visibility === "public" || (p.visibility == null && p.visible !== false);
      if (!isPublicListing) return false;
      return catalogPublicFor(
        {
          vertical: p.vertical as any,
          plan_id: p.plan_id,
          plan_status: p.plan_status as any,
          plan_expires_at: p.plan_expires_at,
          trial_ends_at: p.trial_ends_at,
          visible: true,
        },
        plansForSuggestions || []
      );
    })
    .map((c) => ({
      ...c,
      image_url: byId[c.product_id]?.image_url ?? null,
      category: byId[c.product_id]?.category ?? null,
      price: byId[c.product_id]?.price ?? 0,
      promo_price: byId[c.product_id]?.promo_price ?? null,
      kinds: kindsByProduct[c.product_id] ?? [],
    }));
}

// ---------------------------------------------------------------------------
// GET (listas + sugerencias, o buscador de productos)
// ---------------------------------------------------------------------------

type SearchRow = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  promo_price: number | null;
  promo_only: boolean | null;
  image_url: string | null;
  category: string | null;
  unit: string | null;
  featured_today: boolean;
  v_slug: string;
  store_name: string;
  vertical: string | null;
  visibility: string | null;
  visible: boolean | null;
  plan_id: string | null;
  plan_status: string | null;
  plan_expires_at: string | null;
  trial_ends_at: string | null;
};

/**
 * Buscador para el modal de alta: productos disponibles de comercios
 * públicos con catálogo público, por nombre / SKU / comercio. Devuelve lo
 * mínimo para la vista previa; el gate de plan se aplica acá (no en el
 * cliente) para que un gratuito vidriera nunca entre.
 */
async function searchProducts(q: string, zone: string) {
  const zoneRow = ZONES.find((z) => z.slug === zone) || DEFAULT_ZONE;
  const like = `%${q.replace(/[%_\\]/g, "")}%`;
  const rows = await queryMany<SearchRow>(
    `SELECT p.id, p.name, p.description,
            (p.price)::float8 AS price, (p.promo_price)::float8 AS promo_price,
            p.promo_only, p.image_url, p.category, p.unit, p.featured_today,
            v.slug AS v_slug, v.store_name, v.vertical, v.visibility, v.visible,
            v.plan_id, v.plan_status, v.plan_expires_at, v.trial_ends_at
       FROM products p JOIN vendors v ON v.id = p.vendor_id
      WHERE p.available = true
        AND v.neighborhood = ANY($1)
        AND (p.name ILIKE $2 OR COALESCE(p.sku, '') ILIKE $2 OR v.store_name ILIKE $2)
      ORDER BY p.created_at DESC
      LIMIT 24`,
    [zoneRow.neighborhoods, like]
  ).catch(() => [] as SearchRow[]);

  // Ya promovidos en la zona (para el badge del resultado).
  const kindsByProduct: Record<string, PromoKind[]> = {};
  try {
    const promoted = await queryMany<{ product_id: string; kind: string }>(
      `SELECT product_id, kind FROM portal_promoted_products WHERE zone = $1`,
      [zone]
    );
    for (const r of promoted || []) {
      if (!isPromoKind(r.kind)) continue;
      (kindsByProduct[r.product_id] ||= []).push(r.kind);
    }
  } catch {
    /* sin migración: sin badges */
  }

  let plans: Plan[] = [];
  try {
    plans = await queryMany<Plan>(`SELECT * FROM plans`);
  } catch {
    plans = [];
  }

  return (rows || [])
    .filter((r) => {
      const isPublicListing = r.visibility === "public" || (r.visibility == null && r.visible !== false);
      return (
        isPublicListing &&
        catalogPublicFor(
          {
            vertical: r.vertical as any,
            plan_id: r.plan_id,
            plan_status: r.plan_status as any,
            plan_expires_at: r.plan_expires_at,
            trial_ends_at: r.trial_ends_at,
            visible: true,
          },
          plans || []
        )
      );
    })
    .map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      price: Number(r.price) || 0,
      promo_price: r.promo_price != null ? Number(r.promo_price) : null,
      promo_only: r.promo_only === true,
      image_url: r.image_url,
      category: r.category,
      unit: r.unit,
      featured_today: r.featured_today === true,
      store_slug: r.v_slug,
      store_name: r.store_name,
      vertical: r.vertical,
      kinds: kindsByProduct[r.id] ?? [],
    }));
}

export async function GET(request: Request) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const params = new URL(request.url).searchParams;
  const zoneParam = params.get("zone");
  const zone = zoneParam && ZONE_SLUGS.includes(zoneParam) ? zoneParam : DEFAULT_ZONE.slug;

  const migration = await hasTable();

  // Modal de alta: ?q= devuelve solo los resultados del buscador.
  const q = (params.get("q") || "").trim();
  if (q.length >= 2) {
    const results = await searchProducts(q, zone);
    return NextResponse.json({ zone, migration, cap: PROMO_CAP, results });
  }

  const [items, sugg] = await Promise.all([
    migration ? listByZone(zone) : Promise.resolve([] as PromotedItem[]),
    suggestions(zone),
  ]);

  return NextResponse.json({
    zone,
    migration,
    cap: PROMO_CAP,
    kinds: [...PROMO_KINDS],
    zones: ACTIVE_ZONES.map((z) => ({ slug: z.slug, name: z.name, active: z.active })),
    items: items || [],
    suggestions: sugg || [],
  });
}

// ---------------------------------------------------------------------------
// POST (agregar)
// ---------------------------------------------------------------------------

type AddBody = {
  kind: unknown;
  productId: unknown;
  zone?: unknown;
  note?: unknown;
  shareText?: unknown;
  imageUrl?: unknown;
};

export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user?.is_admin) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  if (!(await hasTable())) {
    return NextResponse.json({ error: `Falta aplicar ${MIGRATION_FILE}`, code: "migration_pending" }, { status: 503 });
  }

  const body = (await request.json().catch(() => ({}))) as AddBody;
  const kind = body.kind;
  const productId = typeof body.productId === "string" ? body.productId.trim() : "";
  const zone =
    typeof body.zone === "string" && ZONE_SLUGS.includes(body.zone) ? body.zone : DEFAULT_ZONE.slug;

  if (!isPromoKind(kind)) {
    return NextResponse.json({ error: "Tipo de promoción inválido" }, { status: 400 });
  }
  if (!productId || !UUID_RE.test(productId)) {
    return NextResponse.json({ error: "Producto inválido" }, { status: 400 });
  }

  // El producto tiene que existir y ser promocionable: disponible, de un
  // comercio público y con catálogo público (el gratuito vidriera publica
  // solo la ficha: sus productos no pueden colarse en /promocion).
  const row = await queryOne<{
    id: string;
    name: string;
    available: boolean;
    vendor_id: string;
    store_name: string;
    visibility: string | null;
    visible: boolean | null;
    vertical: string | null;
    plan_id: string | null;
    plan_status: string | null;
    plan_expires_at: string | null;
    trial_ends_at: string | null;
  }>(
    `SELECT p.id, p.name, p.available,
            v.id AS vendor_id, v.store_name, v.visibility, v.visible,
            v.vertical, v.plan_id, v.plan_status, v.plan_expires_at, v.trial_ends_at
       FROM products p JOIN vendors v ON v.id = p.vendor_id
      WHERE p.id = $1`,
    [productId]
  );
  if (!row) return NextResponse.json({ error: "El producto no existe" }, { status: 404 });
  if (!row.available) {
    return NextResponse.json({ error: "El producto no está disponible" }, { status: 400 });
  }
  const isPublicListing = row.visibility === "public" || (row.visibility == null && row.visible !== false);
  if (!isPublicListing) {
    return NextResponse.json({ error: "El comercio no es público" }, { status: 400 });
  }
  const plans = await queryMany<Plan>(`SELECT * FROM plans`).catch(() => [] as Plan[]);
  if (!catalogPublicFor(
    {
      vertical: row.vertical as any,
      plan_id: row.plan_id,
      plan_status: row.plan_status as any,
      plan_expires_at: row.plan_expires_at,
      trial_ends_at: row.trial_ends_at,
      visible: true,
    },
    plans || []
  )) {
    return NextResponse.json(
      { error: `${row.store_name} tiene plan gratuito: publica solo la ficha, sin catálogo` },
      { status: 400 }
    );
  }

  // Tope por lista y zona (las pausadas también cuentan: no se llena de basura).
  const countRow = await queryOne<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM portal_promoted_products WHERE kind = $1 AND zone = $2`,
    [kind, zone]
  ).catch(() => null);
  const used = Number(countRow?.n ?? "0");
  if (used >= PROMO_CAP) {
    return NextResponse.json(
      { error: `La lista ya tiene el máximo de ${PROMO_CAP} productos` },
      { status: 409 }
    );
  }

  const note = typeof body.note === "string" ? body.note.trim() || null : null;
  const shareText = typeof body.shareText === "string" ? body.shareText.trim() || null : null;
  const imageUrl = typeof body.imageUrl === "string" ? body.imageUrl.trim() || null : null;
  const position = Number(
    (
      await queryOne<{ n: string }>(
        `SELECT COALESCE(MAX(position), -1)::text AS n FROM portal_promoted_products WHERE kind = $1 AND zone = $2`,
        [kind, zone]
      ).catch(() => null)
    )?.n ?? "-1"
  ) + 1;

  try {
    const created = await queryOne<{ id: string }>(
      `INSERT INTO portal_promoted_products (kind, zone, product_id, vendor_id, position, note, share_text, image_url, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [kind, zone, productId, row.vendor_id, position, note, shareText, imageUrl, user.id]
    );
    const item = created ? await itemById(created.id) : null;
    return NextResponse.json({ item });
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "23505") {
      return NextResponse.json({ error: "Ese producto ya está en esta lista" }, { status: 409 });
    }
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// PATCH (posición / pausa / edición)
// ---------------------------------------------------------------------------

type PatchBody = {
  id: unknown;
  position?: unknown;
  active?: unknown;
  note?: unknown;
  shareText?: unknown;
  imageUrl?: unknown;
};

export async function PATCH(request: Request) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  if (!(await hasTable())) {
    return NextResponse.json({ error: `Falta aplicar ${MIGRATION_FILE}`, code: "migration_pending" }, { status: 503 });
  }

  const body = (await request.json().catch(() => ({}))) as PatchBody;
  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id || !UUID_RE.test(id)) {
    return NextResponse.json({ error: "id es requerido" }, { status: 400 });
  }

  // SET armado con blank list: solo lo que viene en el body (never SQL injection).
  const sets: string[] = ["updated_at = now()"];
  const params: unknown[] = [];
  const add = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (body.position !== undefined) {
    const pos = Number(body.position);
    if (!Number.isFinite(pos) || pos < 0 || pos > 999) {
      return NextResponse.json({ error: "Posición inválida" }, { status: 400 });
    }
    add("position", Math.round(pos));
  }
  if (body.active !== undefined) add("active", body.active === true);
  if (body.note !== undefined) add("note", typeof body.note === "string" ? body.note.trim() || null : null);
  if (body.shareText !== undefined) {
    add("share_text", typeof body.shareText === "string" ? body.shareText.trim() || null : null);
  }
  if (body.imageUrl !== undefined) {
    add("image_url", typeof body.imageUrl === "string" ? body.imageUrl.trim() || null : null);
  }
  if (params.length === 0) {
    return NextResponse.json({ error: "Nada para actualizar" }, { status: 400 });
  }

  params.push(id);
  try {
    await query(
      `UPDATE portal_promoted_products SET ${sets.join(", ")} WHERE id = $${params.length}`,
      params
    );
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  const item = await itemById(id);
  return NextResponse.json({ item });
}

// ---------------------------------------------------------------------------
// DELETE
// ---------------------------------------------------------------------------

export async function DELETE(request: Request) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  if (!(await hasTable())) {
    return NextResponse.json({ error: `Falta aplicar ${MIGRATION_FILE}`, code: "migration_pending" }, { status: 503 });
  }
  const id = (await request.json().catch(() => ({}))) as { id?: unknown };
  const idStr = typeof id.id === "string" ? id.id.trim() : "";
  if (!idStr || !UUID_RE.test(idStr)) {
    return NextResponse.json({ error: "id es requerido" }, { status: 400 });
  }
  await query(`DELETE FROM portal_promoted_products WHERE id = $1`, [idStr]);
  return NextResponse.json({ ok: true });
}