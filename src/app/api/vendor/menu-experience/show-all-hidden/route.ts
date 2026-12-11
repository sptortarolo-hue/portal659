import { NextResponse } from "next/server";
import { gateRequest, gateError } from "@/lib/subscription-gate";
import { hasTable, getPool } from "@/lib/db";
import { MxMigrationError } from "@/lib/menu-experience-server";
import { mxVerticalEnabled } from "@/lib/menu-experience";

export const dynamic = "force-dynamic";

function poolTx() {
  const pool = getPool();
  return { query: async <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => (await pool.query(sql, params)).rows as T[] };
}

/**
 * Contrapartida bulk de "Ocultar sin stock": vuelve a mostrar en la carta
 * TODOS los productos ocultos con `hidden_in_mx` (el eje de presentación MX),
 * en UNA sola llamada. No toca el catálogo (`available` / `online_available`
 * siguen mandando: un producto no disponible u offline no vuelve por acá).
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
    const rows = await poolTx().query<{ product_id: string }>(
      `UPDATE menu_experience_product
          SET hidden_in_mx = false, updated_at = now()
        WHERE vendor_id = $1 AND hidden_in_mx = true
        RETURNING product_id`,
      [vendorId]
    );
    const shownIds = rows.map((r) => String(r.product_id));
    return NextResponse.json({ shown: shownIds.length, ids: shownIds });
  } catch (e) {
    if (e instanceof MxMigrationError) return NextResponse.json({ error: e.message }, { status: 503 });
    throw e;
  }
}
