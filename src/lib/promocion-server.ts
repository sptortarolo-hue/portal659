import { queryMany } from "@/lib/db";
import { ZONES } from "@/lib/config";
import { catalogPublicFor } from "@/lib/plans";
import { fetchRankStats, pickDiverseByGroup, type VendorRankStats } from "@/lib/ranking";
import {
  PROMO_CAP,
  PROMO_KINDS,
  PROMO_MOST_ORDERED_DAYS,
  isPromoKind,
  type PromoKind,
} from "./promocion.ts";
import type { Plan } from "@/types/database";

/**
 * Motor de la Promoción del barrio (server-only).
 *
 * UNA fuente para las superficies que muestran estas listas: el panel admin
 * (`/admin/promocion`), las secciones de la HOME (el destino de los links
 * compartidos) y la tarjeta og (`/api/share/promocion`) calculan la MISMA
 * selección, así lo que se ve en el panel es lo que se ve en la home y lo
 * que se comparte.
 *
 * Modelo de cada lista:
 *   - FIJADOS: filas activas de `portal_promoted_products` (las eligió el
 *     admin: se reordenan, se pausan, se editan).
 *   - AUTOMÁTICOS: relleno derivado, sin tocar la base:
 *       destacado    → productos marcados "oferta del día" por los propios
 *                      comercios (1 por comercio);
 *       mas_vendido  → top vivo de ventas de 7 días (RPC de la home);
 *       recomendado  → surtido 1 por comercio, ordenado por ventas de 30
 *                      días del comercio (y su rating al empate).
 *   - EXCLUIDOS: filas INACTIVAS de la tabla: el producto no entra ni
 *     automático ("quitar" de un automático) ni manual.
 *
 * Todo tolerante a la migración sin aplicar: si la tabla no existe, no hay
 * fijados ni excluidos y las listas salen 100% automáticas (el panel avisa
 * que no se pueden guardar cambios).
 */

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

type PromoProduct = {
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

type PromoVendor = {
  id: string;
  slug: string;
  store_name: string;
  vertical: string | null;
  neighborhood: string | null;
  visibility: string | null;
  logo_url: string | null;
};

type VendorGateFields = {
  visible: boolean | null;
  plan_id: string | null;
  plan_status: string | null;
  plan_expires_at: string | null;
  trial_ends_at: string | null;
};

/** Fila de la tabla + datos del producto/comercio (igual proyección que el panel). */
export type PromotedRowFull = {
  id: string;
  kind: string;
  zone: string;
  product_id: string;
  vendor_id: string;
  position: number;
  active: boolean;
  note: string | null;
  share_text: string | null;
  image_url: string | null;
  created_at: string;
  product: PromoProduct;
  vendor: PromoVendor & VendorGateFields;
};

/** Tarjeta tal como se ve en las tres superficies. */
export type PromoCard = {
  /** key estable por lista (id del producto). */
  key: string;
  /** Lista a la que pertenece (para las acciones del panel). */
  kind: PromoKind;
  /** true = relleno automático; false = fijado por el admin. */
  auto: boolean;
  /** Id de la fila (solo fijados: para editar/pausar/borrar). */
  promoId: string | null;
  position: number;
  active: boolean;
  note: string | null;
  shareText: string | null;
  imageOverride: string | null;
  product: PromoProduct;
  vendor: PromoVendor;
};

export type PromocionData = {
  zone: string;
  /** Filas crudas de la tabla (para el panel: incluye excluidos). */
  rows: PromotedRowFull[];
  lists: Record<PromoKind, PromoCard[]>;
  /** Traza interna (modo debug de la tarjeta): qué entró y qué salió. */
  diag: {
    plansCount: number;
    hoods: string[];
    cap: number;
    perKind: Record<string, number>;
    rowsCount: number;
  };
};

async function loadPlans(): Promise<Plan[]> {
  return queryMany<Plan>(`SELECT * FROM plans`).catch(() => [] as Plan[]);
}

/**
 * ¿El producto puede publicarse? Mismo gate que la home y el POST del panel:
 * disponible, comercio público y catálogo público (el gratuito vidriera
 * publica solo la ficha).
 */
function isPublishable(
  p: { available: boolean },
  v: {
    visibility: string | null;
    visible?: boolean | null;
    vertical: string | null;
    plan_id: string | null;
    plan_status: string | null;
    plan_expires_at: string | null;
    trial_ends_at: string | null;
  },
  plans: Plan[]
): boolean {
  if (!p.available) return false;
  const isPublicListing = v.visibility === "public" || (v.visibility == null && v.visible !== false);
  if (!isPublicListing) return false;
  // OJO: se pasa el `visible` REAL (no true). `resolveVendorPlan` tiene una
  // rama de preview (visible === false -> catalogPublic true) que la home
  // si toma: con `visible: true` hardcodeado quedaban afuera comercios como
  // la pollajeria y el listado no era el mismo que el de la home.
  return catalogPublicFor(
    {
      vertical: v.vertical as any,
      plan_id: v.plan_id,
      plan_status: v.plan_status as any,
      plan_expires_at: v.plan_expires_at,
      trial_ends_at: v.trial_ends_at,
      visible: v.visible ?? null,
    },
    plans
  );
}

/** Columnas compartidas por las dos búsquedas de candidatos. */
const CANDIDATE_SELECT = `
  SELECT p.id AS p_id, p.name, p.description,
         (p.price)::float8 AS price, (p.promo_price)::float8 AS promo_price,
         p.promo_only, p.image_url, p.category, p.unit, p.available, p.featured_today,
         p.neighborhood AS p_neighborhood,
         v.id AS v_id, v.slug, v.store_name, v.vertical, v.neighborhood,
         v.visibility, v.logo_url,
         v.visible, v.plan_id, v.plan_status, v.plan_expires_at, v.trial_ends_at
    FROM products p JOIN vendors v ON v.id = p.vendor_id
`;

type CandidateRow = {
  p_id: string;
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
  p_neighborhood: string | null;
  v_id: string;
  slug: string;
  store_name: string;
  vertical: string | null;
  neighborhood: string | null;
  visibility: string | null;
  logo_url: string | null;
} & VendorGateFields;

type Candidate = { product: PromoProduct; vendor: PromoVendor & VendorGateFields };

/** Fila SQL -> candidato (una sola forma, la usan los dos caminos). */
function mapCandidate(r: CandidateRow): Candidate {
  return {
    product: {
      id: r.p_id,
      name: r.name,
      description: r.description,
      price: r.price,
      promo_price: r.promo_price,
      promo_only: r.promo_only,
      image_url: r.image_url,
      category: r.category,
      unit: r.unit,
      available: r.available,
      featured_today: r.featured_today,
    },
    vendor: {
      id: r.v_id,
      slug: r.slug,
      store_name: r.store_name,
      vertical: r.vertical,
      neighborhood: r.neighborhood,
      visibility: r.visibility,
      logo_url: r.logo_url,
      visible: r.visible,
      plan_id: r.plan_id,
      plan_status: r.plan_status,
      plan_expires_at: r.plan_expires_at,
      trial_ends_at: r.trial_ends_at,
    },
  };
}

/**
 * Pool de candidatos de la zona (disponibles, más nuevos primero). Es la
 * fuente de "Destacados" (los que marcaron oferta del día) y del surtido de
 * "Recomendados".
 *
 * OJO con el ORDER BY created_at DESC + LIMIT: si la zona tiene muchos
 * productos nuevos de comercios en plan gratuito (vidriera, que no publican
 * catálogo), la primera página puede traer SOLO productos que el gate
 * descarta y la lista queda vacía. Por eso el llamador pagina hasta juntar
 * candidatos publicables (ver `candidatePool`).
 *
 * NO sirve para "Más vendidos": el top de ventas puede ser de productos
 * viejos, fuera del pool — para eso está `candidateByIds`.
 */
async function candidateProducts(hoods: string[], featuredOnly = false, offset = 0, limit = 300): Promise<Candidate[]> {
  const rows = await queryMany<CandidateRow>(
    `${CANDIDATE_SELECT}
      WHERE p.available = true AND v.neighborhood = ANY($1)
        ${featuredOnly ? "AND p.featured_today = true" : ""}
      ORDER BY (v.visibility = 'public') DESC,
               (v.plan_status IN ('active', 'trial')) DESC,
               p.created_at DESC
      LIMIT ${Math.max(1, Math.min(500, limit))} OFFSET ${Math.max(0, offset)}`,
    [hoods]
  ).catch(() => [] as CandidateRow[]);
  return (rows || []).map(mapCandidate);
}

/**
 * Candidatos publicables de la zona, paginando el pool hasta juntar
 * `need` (o quedarse sin productos). Evita que una zona con muchos
 * productos nuevos no publicables deje la lista vacía.
 */
async function candidatePool(
  hoods: string[],
  plans: Plan[],
  opts: { need: number; featuredOnly?: boolean; skipIds?: Set<string>; maxPages?: number }
): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const pages = opts.maxPages ?? 8;
  for (let page = 0; page < pages && out.length < opts.need; page++) {
    const batch = await candidateProducts(hoods, opts.featuredOnly ?? false, page * 300, 300);
    if (batch.length === 0) break;
    for (const c of batch) {
      if (out.length >= opts.need) break;
      if (seen.has(c.product.id)) continue;
      seen.add(c.product.id);
      if (opts.skipIds?.has(c.product.id)) continue;
      if (!isPublishable(c.product, c.vendor, plans)) continue;
      out.push(c);
    }
  }
  return out;
}

/** Los mismos candidatos pero por id EXACTO (sin LIMIT de "los más nuevos"). */
async function candidateByIds(ids: string[]): Promise<Candidate[]> {
  if (ids.length === 0) return [];
  const rows = await queryMany<CandidateRow>(
    `${CANDIDATE_SELECT}
      WHERE p.id = ANY($1) AND p.available = true`,
    [ids]
  ).catch(() => [] as CandidateRow[]);
  return (rows || []).map(mapCandidate);
}

/**
 * Listas de una zona: fijados + automáticos, ya capeados y ordenados.
 * `cap` limita el total por lista (default PROMO_CAP).
 */
export async function loadPromocionLists(zoneSlug: string, hoods: string[], cap = PROMO_CAP): Promise<PromocionData> {
  // 1) Filas de la tabla (tolerante a migración sin aplicar).
  let rows: PromotedRowFull[] = [];
  try {
    rows = await queryMany<PromotedRowFull>(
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
                'neighborhood', v.neighborhood, 'visibility', v.visibility, 'logo_url', v.logo_url,
                'visible', v.visible, 'plan_id', v.plan_id, 'plan_status', v.plan_status,
                'plan_expires_at', v.plan_expires_at, 'trial_ends_at', v.trial_ends_at
              ) AS vendor
         FROM portal_promoted_products pp
         JOIN products p ON p.id = pp.product_id
         JOIN vendors v ON v.id = pp.vendor_id
        WHERE pp.zone = $1
        ORDER BY pp.kind, pp.position ASC, pp.created_at ASC`,
      [zoneSlug]
    );
  } catch {
    rows = [];
  }
  rows = rows || [];
  const plans = await loadPlans();

  const pinnedByKind: Record<PromoKind, PromotedRowFull[]> = { destacado: [], mas_vendido: [], recomendado: [] };
  const excludedByKind: Record<PromoKind, Set<string>> = {
    destacado: new Set(),
    mas_vendido: new Set(),
    recomendado: new Set(),
  };
  for (const r of rows) {
    if (!isPromoKind(r.kind)) continue;
    if (r.active) {
      if (isPublishable(r.product, r.vendor, plans)) pinnedByKind[r.kind].push(r);
      continue;
    }
    // Fila inactiva = excluido: no entra ni automático.
    excludedByKind[r.kind].add(r.product_id);
  }

  const toCard = (kind: PromoKind, r: PromotedRowFull): PromoCard => ({
    key: r.product_id,
    kind,
    auto: false,
    promoId: r.id,
    position: r.position,
    active: r.active,
    note: r.note,
    shareText: r.share_text,
    imageOverride: r.image_url,
    product: r.product,
    vendor: r.vendor,
  });

  const autoCard = (kind: PromoKind, product: PromoProduct, vendor: PromoVendor): PromoCard => ({
    key: product.id,
    kind,
    auto: true,
    promoId: null,
    position: 0,
    active: true,
    note: null,
    shareText: null,
    imageOverride: null,
    product,
    vendor,
  });

  const lists: Record<PromoKind, PromoCard[]> = { destacado: [], mas_vendido: [], recomendado: [] };
  for (const kind of PROMO_KINDS) {
    lists[kind] = pinnedByKind[kind].map((r) => toCard(kind, r));
  }

  // --- Destacados automáticos: la "oferta del día" de los comercios ---
  {
    const kind: PromoKind = "destacado";
    const taken = new Set(lists[kind].map((c) => c.key));
    const excluded = excludedByKind[kind];
    const room = cap - lists[kind].length;
    if (room > 0) {
      const skip = new Set<string>([...taken, ...excluded]);
      const cands = await candidatePool(hoods, plans, { need: cap, featuredOnly: true, skipIds: skip });
      // La home arma "La oferta del día" igual: 1 por comercio y SIN
      // verticales de servicio (esos tienen su propia sección).
      const sinServicio = cands.filter((c) => c.vendor.vertical !== "servicio");
      // 1 por comercio (que un solo local no llene la lista).
      const seenVendor = new Set(lists[kind].map((c) => c.vendor.id));
      for (const { product, vendor } of sinServicio) {
        if (lists[kind].length >= cap) break;
        if (seenVendor.has(vendor.id)) continue;
        seenVendor.add(vendor.id);
        lists[kind].push(autoCard(kind, product, vendor));
      }
    }
  }

  // --- Más vendidos automáticos: top vivo de ventas de la semana ---
  {
    const kind: PromoKind = "mas_vendido";
    const taken = new Set(lists[kind].map((c) => c.key));
    const excluded = excludedByKind[kind];
    const room = cap - lists[kind].length;
    if (room > 0) {
      try {
        const auto = await queryMany<Record<string, unknown>>(
          `SELECT * FROM get_most_ordered_products($1, $2, $3)`,
          [PROMO_MOST_ORDERED_DAYS, room * 2, hoods]
        );
        const ids = [...new Set((auto || []).map((a) => String(a?.product_id || "")))]
          .filter((id) => UUID_RE.test(id) && !taken.has(id) && !excluded.has(id))
          .slice(0, room * 2);
        if (ids.length > 0) {
          // Por id EXACTO: el top de ventas puede ser de productos viejos,
          // fuera del pool de "los más nuevos" (bug: la lista salía vacía).
          const byId = new Map((await candidateByIds(ids)).map((c) => [c.product.id, c]));
          for (const id of ids) {
            if (lists[kind].length >= cap) break;
            const hit = byId.get(id);
            if (!hit || !isPublishable(hit.product, hit.vendor, plans)) continue;
            lists[kind].push(autoCard(kind, hit.product, hit.vendor));
          }
        }
      } catch {
        /* RPC caída: quedan solo los fijados */
      }
    }
  }

  // --- Recomendados automáticos: EL MISMO listado que la home ---
  {
    const kind: PromoKind = "recomendado";
    const taken = new Set(lists[kind].map((c) => c.key));
    const excluded = excludedByKind[kind];
    const room = cap - lists[kind].length;
    if (room > 0) {
      // Réplica exacta de la sección "Productos recomendados" de la home
      // (ver homeRecomendados). Sin top-up ni pool recortado: si la home
      // muestra N, acá se muestran los mismos N (más los fijados del admin
      // arriba y sin los excluidos).
      const skip = new Set<string>([...taken, ...excluded]);
      const cands = await homeRecomendados(hoods, plans, { limit: room, skipIds: skip });
      for (const c of cands) lists[kind].push(autoCard(kind, c.product, c.vendor));
    }
  }

  // Traza interna (solo para el modo debug de la tarjeta): qué recibió el
  // motor y qué produjo cada lista. Con esto se ve si el problema es el
  // pool, el score, el picker o el `cap`.
  const diag = {
    plansCount: plans.length,
    hoods,
    cap,
    perKind: Object.fromEntries(PROMO_KINDS.map((k) => [k, lists[k].length])),
    rowsCount: rows.length,
  };
  return { zone: zoneSlug, rows, lists, diag };
}

/**
 * "Recomendados del barrio" IGUAL que la home.
 *
 * La home arma su sección con TODOS los productos de la zona (sin LIMIT),
 * excluyendo los que ya están en "Ofertas del día" (`featured_today`) y los
 * verticales de servicio, ordenados por pedidos de 30 días del comercio y
 * diversificados 1 por comercio (`src/app/page.tsx`). Acá se replica tal
 * cual -misma query, mismos filtros, mismo score, mismo picker- para que
 * la lista del panel y la tarjeta compartida muestren lo mismo que la
 * sección de la home. La diferencia esperada son solo los fijados del admin
 * (arriba) y los excluidos (afuera).
 */
async function homeRecomendados(
  hoods: string[],
  plans: Plan[],
  opts: { limit: number; skipIds?: Set<string>; maxPerGroup?: number }
): Promise<Candidate[]> {
  // Sin LIMIT: el home lee TODOS los productos de la zona. Un pool
  // "recortado" es justo lo que dejaba la lista vacía.
  // MISMISMO orden que la home (ORDER BY featured_today DESC, created_at
  // DESC): sin esto, dos productos del mismo comercio —que tienen el mismo
  // score, porque el score es por comercio— salen en el orden que devuelva
  // Postgres y se eligen OTROS productos de ese comercio.
  //
  // OJO: el comentario va ACA afuera, NUNCA dentro del string del SQL: un
  // `// ...` dentro de la query la hace inválida, Postgres la rechaza y el
  // `.catch` de abajo devolvía vacío → la lista entera en 0.
  const rows = await queryMany<CandidateRow>(
    `${CANDIDATE_SELECT}
      WHERE p.neighborhood = ANY($1) AND p.available = true AND v.visibility = 'public'
        AND (COALESCE(to_jsonb(v)->>'carta_visibility', 'public') = 'public' OR p.featured_today = true)
      ORDER BY p.featured_today DESC, p.created_at DESC`,
    [hoods]
  ).catch(() => [] as CandidateRow[]);

  // Mismos filtros que la home (los aplica en JS sobre el listado cargado):
  // fuera "oferta del día", fuera servicio, fuera lo que no publica catálogo.
  const cands = (rows || [])
    .map(mapCandidate)
    .filter(
      (c) =>
        c.product.featured_today !== true &&
        c.vendor.vertical !== "servicio" &&
        !opts.skipIds?.has(c.product.id) &&
        isPublishable(c.product, c.vendor, plans)
    );
  if (cands.length === 0) return [];

  // Score = pedidos de 30 días del comercio (igual que la home: sinRating,
  // sin multiplicadores).
  const vendorIds = [...new Set(cands.map((c) => c.vendor.id))];
  const stats = await fetchRankStats(vendorIds).catch(() => ({}) as Record<string, VendorRankStats>);
  const scored = cands
    .map((c) => ({ c, score: stats[c.vendor.id]?.orders30d ?? 0 }))
    .sort((a, b) => b.score - a.score);

  return pickDiverseByGroup(scored, {
    limit: opts.limit,
    maxPerGroup: opts.maxPerGroup ?? 1,
    keyFn: (x) => x.c.vendor.id,
  }).map((d) => d.c);
}

/**
 * Diagnóstico del pool de "Recomendados" (para el modo debug de la tarjeta):
 * cuántos productos trae la query replica de la home y en qué filtro se
 * pierden. Sin esto, un 0 en la lista no se puede explicar.
 */
export async function homePoolDiag(hoods: string[], plans: Plan[]): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { hoods };
  try {
    const rows = await queryMany<CandidateRow>(
      `${CANDIDATE_SELECT}
        WHERE p.neighborhood = ANY($1) AND p.available = true AND v.visibility = 'public'
          AND (COALESCE(to_jsonb(v)->>'carta_visibility', 'public') = 'public' OR p.featured_today = true)`,
      [hoods]
    );
    const cands = (rows || []).map(mapCandidate);
    out.rows = cands.length;
    out.sinFeatured = cands.filter((c) => c.product.featured_today !== true).length;
    out.sinServicio = cands.filter((c) => c.product.featured_today !== true && c.vendor.vertical !== "servicio").length;
    out.publicables = cands.filter(
      (c) => c.product.featured_today !== true && c.vendor.vertical !== "servicio" && isPublishable(c.product, c.vendor, plans)
    ).length;
    out.sinPlan = cands.filter((c) => c.vendor.plan_id == null || c.vendor.plan_status == null).length;
    // Traza del flujo EXACTO de homeRecomendados (mismo score, mismo picker)
    // para ver en qué paso se va a cero.
    try {
      const vendorIds = [...new Set(cands.map((c) => c.vendor.id))];
      const stats = await fetchRankStats(vendorIds).catch(() => ({}) as Record<string, VendorRankStats>);
      const scored = cands
        .map((c) => ({ c, score: stats[c.vendor.id]?.orders30d ?? 0 }))
        .sort((a, b) => b.score - a.score);
      const picked = pickDiverseByGroup(scored, {
        limit: 12,
        maxPerGroup: 1,
        keyFn: (x) => x.c.vendor.id,
      });
      out.flow = {
        vendors: vendorIds.length,
        scored: scored.length,
        picked: picked.length,
        sampleVendorIds: vendorIds.slice(0, 3),
      };
    } catch (e) {
      out.flowError = e instanceof Error ? e.message : String(e);
    }
    // Muestra de los primeros candidatos (para ver si la SQL trae algo).
    out.sample = cands.slice(0, 5).map((c) => ({
      id: c.product.id,
      name: c.product.name,
      featured: c.product.featured_today,
      vendor: c.vendor.store_name,
      vertical: c.vendor.vertical,
      p_neighborhood: (c.product as { neighborhood?: string | null }).neighborhood ?? null,
      v_neighborhood: c.vendor.neighborhood,
      plan_status: c.vendor.plan_status,
      plan_id: c.vendor.plan_id,
    }));
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  return out;
}

/** Zona válida (cualquiera de las definidas, activa o no). */
export function resolvePromoZone(slug: string | null | undefined): { slug: string; neighborhoods: string[]; name: string } {
  const zone = ZONES.find((z) => z.slug === slug) || ZONES[0];
  return { slug: zone.slug, name: zone.name, neighborhoods: zone.neighborhoods };
}