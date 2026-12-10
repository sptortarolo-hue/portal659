import { NextResponse } from "next/server";
import { gateRequest, gateError } from "@/lib/subscription-gate";
import { hasTable, getPool, queryOne } from "@/lib/db";
import { MxMigrationError } from "@/lib/menu-experience-server";
import { mxVerticalEnabled } from "@/lib/menu-experience";

export const dynamic = "force-dynamic";

function poolTx() {
  const pool = getPool();
  return { query: async <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => (await pool.query(sql, params)).rows as T[] };
}

/** F5/F7 — overrides por producto (sin duplicar precio/catálogo). */
export async function PATCH(request: Request, ctx: { params: Promise<{ productId: string }> }) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (gate.staffRole === "delivery" || gate.staffRole === "staff") return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  const { productId } = await ctx.params;
  const vendorId = gate.vendor.id;
  if (!mxVerticalEnabled((gate.vendor as { vertical?: string | null }).vertical ?? null)) return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 403 });

  // producto del comercio
  const prod = await queryOne<{ id: string }>(`SELECT id FROM products WHERE id = $1 AND vendor_id = $2 LIMIT 1`, [productId, vendorId]);
  if (!prod) return NextResponse.json({ error: "Producto no encontrado" }, { status: 404 });

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "JSON inválido" }, { status: 400 }); }

  try {
    if (!(await hasTable(poolTx(), "menu_experience_product"))) throw new MxMigrationError();

    // PATCH semántico: campo ausente = no tocar; `null` explícito = limpiar.
    // (Antes se pisaban badge/foto/ingredientes/sort al togglear otro campo.)
    const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k);
    const existing = await queryOne<Record<string, unknown>>(
      `SELECT featured, recommended, badge, sort, hidden_in_mx, hero_image_url, hero_video_url, gallery_json, ingredients, allergens
         FROM menu_experience_product WHERE vendor_id = $1 AND product_id = $2 LIMIT 1`,
      [vendorId, productId]
    );
    const strOrNull = (v: unknown) => (typeof v === "string" ? v : null);
    const merged = {
      featured: has("featured") && typeof body.featured === "boolean" ? body.featured : existing?.featured === true,
      recommended: has("recommended") && typeof body.recommended === "boolean" ? body.recommended : existing?.recommended === true,
      badge: has("badge") ? strOrNull(body.badge) : (existing?.badge as string | null) ?? null,
      sort: has("sort") && typeof body.sort === "number" ? body.sort : Number(existing?.sort ?? 0) || 0,
      hiddenInMx:
        (has("hiddenInMx") && typeof body.hiddenInMx === "boolean" ? body.hiddenInMx : null) ??
        (has("hidden_in_mx") && typeof body.hidden_in_mx === "boolean" ? body.hidden_in_mx : existing?.hidden_in_mx === true),
      heroImageUrl: has("heroImageUrl") ? strOrNull(body.heroImageUrl) : has("hero_image_url") ? strOrNull(body.hero_image_url) : (existing?.hero_image_url as string | null) ?? null,
      heroVideoUrl: has("heroVideoUrl") ? strOrNull(body.heroVideoUrl) : has("hero_video_url") ? strOrNull(body.hero_video_url) : (existing?.hero_video_url as string | null) ?? null,
      galleryJson: has("galleryJson") ? body.galleryJson ?? null : existing?.gallery_json ?? null,
      ingredients: has("ingredients") ? strOrNull(body.ingredients) : (existing?.ingredients as string | null) ?? null,
      allergens: has("allergens") && Array.isArray(body.allergens)
        ? body.allergens.filter((x): x is string => typeof x === "string")
        : Array.isArray(existing?.allergens) ? (existing.allergens as string[]) : [],
    };

    const row = await queryOne<Record<string, unknown>>(
      `INSERT INTO menu_experience_product
         (vendor_id, product_id, featured, recommended, badge, sort, hidden_in_mx, hero_image_url, hero_video_url, gallery_json, ingredients, allergens, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,now())
       ON CONFLICT (vendor_id, product_id) DO UPDATE SET
         featured=EXCLUDED.featured, recommended=EXCLUDED.recommended, badge=EXCLUDED.badge,
         sort=EXCLUDED.sort, hidden_in_mx=EXCLUDED.hidden_in_mx,
         hero_image_url=EXCLUDED.hero_image_url, hero_video_url=EXCLUDED.hero_video_url,
         gallery_json=EXCLUDED.gallery_json, ingredients=EXCLUDED.ingredients, allergens=EXCLUDED.allergens,
         updated_at=now()
       RETURNING *`,
      [
        vendorId, productId,
        merged.featured, merged.recommended, merged.badge, merged.sort, merged.hiddenInMx,
        merged.heroImageUrl, merged.heroVideoUrl,
        merged.galleryJson != null ? JSON.stringify(merged.galleryJson) : null,
        merged.ingredients, merged.allergens,
      ]
    );
    return NextResponse.json({ product: row });
  } catch (e) {
    if (e instanceof MxMigrationError) return NextResponse.json({ error: e.message }, { status: 503 });
    throw e;
  }
}
