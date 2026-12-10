import { NextResponse } from "next/server";
import { gateRequest, gateError } from "@/lib/subscription-gate";
import { hasTable, hasColumn, getPool, queryMany } from "@/lib/db";
import { MxMigrationError } from "@/lib/menu-experience-server";
import { mxVerticalEnabled } from "@/lib/menu-experience";

export const dynamic = "force-dynamic";

function poolTx() {
  const pool = getPool();
  return { query: async <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => (await pool.query(sql, params)).rows as T[] };
}

/**
 * Oculta en la carta todos los productos visibles sin stock, en UNA sola
 * llamada (antes: un PATCH por producto, secuencial).
 * Sólo toca `menu_experience_product.hidden_in_mx`; no modifica el catálogo.
 */
export async function POST(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (gate.staffRole === "delivery" || gate.staffRole === "staff") return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  const vendorId = gate.vendor.id;
  if (!mxVerticalEnabled((gate.vendor as { vertical?: string | null }).vertical ?? null)) {
    return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 403 });
  }
  try {
    if (!(await hasTable(poolTx(), "menu_experience_product"))) throw new MxMigrationError();
    const hasStockControl = await hasColumn(poolTx(), "products", "stock_control");
    if (!hasStockControl) return NextResponse.json({ hidden: 0, ids: [] });

    const candidates = await queryMany<{ id: string }>(
      `SELECT id FROM products
        WHERE vendor_id = $1 AND available = true AND stock_control = true AND COALESCE(stock, 0) <= 0`,
      [vendorId]
    ).catch(() => [] as { id: string }[]);
    const ids = (candidates || []).map((r) => String(r.id));
    if (!ids.length) return NextResponse.json({ hidden: 0, ids: [] });

    const rows = await poolTx().query<{ product_id: string }>(
      `INSERT INTO menu_experience_product (vendor_id, product_id, hidden_in_mx, updated_at)
       SELECT $1, id, true, now() FROM products
        WHERE vendor_id = $1 AND id = ANY($2::uuid[])
       ON CONFLICT (vendor_id, product_id) DO UPDATE SET hidden_in_mx = true, updated_at = now()
       RETURNING product_id`,
      [vendorId, ids]
    );
    const hiddenIds = rows.map((r) => String(r.product_id));
    return NextResponse.json({ hidden: hiddenIds.length, ids: hiddenIds });
  } catch (e) {
    if (e instanceof MxMigrationError) return NextResponse.json({ error: e.message }, { status: 503 });
    throw e;
  }
}
