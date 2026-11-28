/**
 * Disparadores del modo 'auto': se llama después de cambiar costo, empaque
 * o lista. Si el comercio está en 'manual' no hace nada.
 *
 * Tolerante a migraciones sin aplicar: sin price_auto_mode, sin margin_lists
 * o sin columnas de costo, devuelve {updated:0} y el flujo sigue igual.
 */
import { queryMany, queryOne, hasColumn, hasTable } from "./db.ts";
import { computeAutoPrice } from "./price-auto.ts";
import { resolveRounding, type Rounding } from "./price-rounding.ts";

const reader = { query: queryMany };

export async function isAutoPricing(vendorId: string): Promise<boolean> {
  if (!(await hasColumn(reader, "vendors", "price_auto_mode"))) return false;
  const row = await queryOne<{ m: string | null }>(
    `SELECT price_auto_mode AS m FROM vendors WHERE id = $1 LIMIT 1`,
    [vendorId]
  );
  return row?.m === "auto";
}

type ProductRow = {
  id: string;
  cost_last: number | null;
  packaging_cost?: number | null;
  margin_list_id: string | null;
};

type ListRow = {
  id: string;
  rule: string;
  pct: number;
  step?: number | null;
  mode?: string | null;
  tail?: number | null;
};

/** Recalcula TODOS los productos con lista del comercio (modo auto). */
export async function autoRepriceAll(vendorId: string): Promise<{ updated: number }> {
  try {
    if (!(await isAutoPricing(vendorId))) return { updated: 0 };
    if (!(await hasTable(reader, "margin_lists"))) return { updated: 0 };
    if (!(await hasColumn(reader, "products", "cost_last"))) return { updated: 0 };
    if (!(await hasColumn(reader, "products", "margin_list_id"))) return { updated: 0 };

    const hasPackagingCost = await hasColumn(reader, "products", "packaging_cost");
    const hasPriceSource = await hasColumn(reader, "products", "price_source");
    const hasListRounding = await hasColumn(reader, "margin_lists", "price_round_step");
    const hasVendorRounding = await hasColumn(reader, "vendors", "price_round_step");

    const vendor = await queryOne<{ step?: number | null; mode?: string | null; tail?: number | null }>(
      `SELECT ${hasVendorRounding ? "price_round_step, price_round_mode, price_round_tail" : "NULL::numeric AS step, NULL::text AS mode, NULL::numeric AS tail"}
         FROM vendors WHERE id = $1 LIMIT 1`,
      [vendorId]
    );
    const globalRounding: Rounding = resolveRounding({
      step: vendor?.step,
      mode: vendor?.mode,
      tail: vendor?.tail,
    });

    const products = await queryMany<ProductRow>(
      `SELECT id, cost_last,
              ${hasPackagingCost ? "packaging_cost" : "0::numeric AS packaging_cost"},
              margin_list_id
         FROM products
        WHERE vendor_id = $1 AND margin_list_id IS NOT NULL AND cost_last IS NOT NULL`,
      [vendorId]
    );
    if (products.length === 0) return { updated: 0 };

    const listIds = [...new Set(products.map((p) => String(p.margin_list_id)))];
    const lists = await queryMany<ListRow>(
      hasListRounding
        ? `SELECT id, rule, pct::float8 AS pct,
                  price_round_step::float8 AS step, price_round_mode AS mode, price_round_tail::float8 AS tail
             FROM margin_lists WHERE vendor_id = $1 AND id = ANY($2::uuid[])`
        : `SELECT id, rule, pct::float8 AS pct, NULL::numeric AS step, NULL::text AS mode, NULL::numeric AS tail
             FROM margin_lists WHERE vendor_id = $1 AND id = ANY($2::uuid[])`,
      [vendorId, listIds]
    );
    const byId = new Map(lists.map((l) => [String(l.id), l]));

    let updated = 0;
    for (const p of products) {
      const list = byId.get(String(p.margin_list_id));
      if (!list || (list.rule !== "markup" && list.rule !== "margin")) continue;
      const rounding = hasListRounding
        ? resolveRounding({
            step: list.step ?? globalRounding.step,
            mode: list.mode ?? globalRounding.mode,
            tail: list.tail ?? globalRounding.tail,
          })
        : globalRounding;
      const price = computeAutoPrice({
        cost_last: p.cost_last,
        packaging_cost: p.packaging_cost,
        rule: list.rule,
        pct: Number(list.pct),
        rounding,
      });
      if (price == null) continue;
      await queryOne(
        `UPDATE products
            SET price = $2::numeric${hasPriceSource ? ", price_source = 'lista'" : ""}, available = true
          WHERE id = $1 AND vendor_id = $3 RETURNING id`,
        [p.id, price, vendorId]
      );
      updated++;
    }
    return { updated };
  } catch (e) {
    console.error("[price-auto] autoRepriceAll:", e);
    return { updated: 0 };
  }
}
