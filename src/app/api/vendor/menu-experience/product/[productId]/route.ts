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
    const row = await queryOne<Record<string, unknown>>(
      `INSERT INTO menu_experience_product
         (vendor_id, product_id, featured, recommended, badge, sort, hidden_in_mx, hero_image_url, hero_video_url, gallery_json, ingredients, allergens, updated_at)
       VALUES ($1,$2,COALESCE($3,false),COALESCE($4,false),$5,COALESCE($6,0),COALESCE($7,false),$8,$9,$10::jsonb,$11,COALESCE($12,'{}'::text[]),now())
       ON CONFLICT (vendor_id, product_id) DO UPDATE SET
         featured=COALESCE(EXCLUDED.featured, menu_experience_product.featured),
         recommended=COALESCE(EXCLUDED.recommended, menu_experience_product.recommended),
         badge=EXCLUDED.badge, sort=COALESCE(EXCLUDED.sort, menu_experience_product.sort),
         hidden_in_mx=COALESCE(EXCLUDED.hidden_in_mx, menu_experience_product.hidden_in_mx),
         hero_image_url=EXCLUDED.hero_image_url, hero_video_url=EXCLUDED.hero_video_url,
         gallery_json=COALESCE(EXCLUDED.gallery_json, menu_experience_product.gallery_json),
         ingredients=EXCLUDED.ingredients, allergens=COALESCE(EXCLUDED.allergens, menu_experience_product.allergens),
         updated_at=now()
       RETURNING *`,
      [
        vendorId, productId,
        typeof body.featured === "boolean" ? body.featured : null,
        typeof body.recommended === "boolean" ? body.recommended : null,
        typeof body.badge === "string" ? body.badge : null,
        typeof body.sort === "number" ? body.sort : null,
        typeof body.hiddenInMx === "boolean" ? body.hiddenInMx : (typeof body.hidden_in_mx === "boolean" ? body.hidden_in_mx : null),
        typeof body.heroImageUrl === "string" ? body.heroImageUrl : (typeof body.hero_image_url === "string" ? body.hero_image_url : null),
        typeof body.heroVideoUrl === "string" ? body.heroVideoUrl : (typeof body.hero_video_url === "string" ? body.hero_video_url : null),
        body.galleryJson != null ? JSON.stringify(body.galleryJson) : null,
        typeof body.ingredients === "string" ? body.ingredients : null,
        Array.isArray(body.allergens) ? body.allergens.filter((x): x is string => typeof x === "string") : null,
      ]
    );
    return NextResponse.json({ product: row });
  } catch (e) {
    if (e instanceof MxMigrationError) return NextResponse.json({ error: e.message }, { status: 503 });
    throw e;
  }
}
