import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryOne, query } from "@/lib/db";
import { autoRepriceAll } from "@/lib/price-auto-server";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const GATE_MSG = "Las recetas forman parte del plan Gestión integral";

/** Edita un insumo (el costo recalcula solo todos los platos que lo usan). */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("recipes")) {
    return NextResponse.json({ error: GATE_MSG }, { status: 403 });
  }

  const { id } = await params;
  const body = await request.json();

  const hasStockCol = await (async () => {
    try {
      const chk = await queryOne<{ exists: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ingredients' AND column_name = 'stock') AS exists`
      );
      return chk?.exists === true;
    } catch {
      return false;
    }
  })();
  const wantsStock = body?.track_stock !== undefined || body?.stock !== undefined;
  if (wantsStock && !hasStockCol) {
    return NextResponse.json(
      { error: "Falta aplicar migrate-elaboration.sql (columna ingredients.stock)." },
      { status: 503 }
    );
  }

  const hasExpiryCol = await (async () => {
    try {
      const chk = await queryOne<{ exists: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ingredients' AND column_name = 'expires_at') AS exists`
      );
      return chk?.exists === true;
    } catch { return false; }
  })();
  const wantsExpiry = body?.track_expiry !== undefined || body?.expires_at !== undefined;
  if (wantsExpiry && !hasExpiryCol) {
    return NextResponse.json(
      { error: "Falta aplicar migrate-elaboration-v2.sql (columna ingredients.expires_at)." },
      { status: 503 }
    );
  }

  const current = await queryOne<Record<string, unknown>>(
    `SELECT * FROM ingredients WHERE id = $1 AND vendor_id = $2`,
    [id, gate.vendor.id]
  );
  if (!current) return NextResponse.json({ error: "Insumo no encontrado" }, { status: 404 });

  const name = body?.name !== undefined ? String(body.name).trim() : (current.name as string);
  const base_unit = body?.base_unit !== undefined ? String(body.base_unit).trim() : (current.base_unit as string);
  const cost_per_unit = body?.cost_per_unit !== undefined ? Number(body.cost_per_unit) : Number(current.cost_per_unit);
  const waste_pct = body?.waste_pct !== undefined ? Number(body.waste_pct ?? 0) : Number(current.waste_pct);
  const is_elaborated = body?.is_elaborated !== undefined ? body.is_elaborated === true : current.is_elaborated;
  const notes =
    body?.notes !== undefined
      ? body.notes != null && String(body.notes).trim() !== ""
        ? String(body.notes).trim()
        : null
      : current.notes;
  const active = body?.active !== undefined ? body.active !== false : current.active;

  if (!name) return NextResponse.json({ error: "Indicá el nombre del insumo" }, { status: 400 });
  if (!["g", "ml", "u"].includes(base_unit)) {
    return NextResponse.json({ error: "Unidad inválida (usá g, ml o u)" }, { status: 400 });
  }
  if (!isFinite(cost_per_unit) || cost_per_unit < 0) {
    return NextResponse.json({ error: "El costo debe ser un número mayor o igual a 0" }, { status: 400 });
  }
  if (!isFinite(waste_pct) || waste_pct < 0 || waste_pct >= 100) {
    return NextResponse.json({ error: "La merma debe estar entre 0 y 99,99%" }, { status: 400 });
  }
  // Control de stock (migrate-elaboration.sql): track_stock false => stock NULL
  // (sin control, como siempre); true => COALESCE(nuevo, actual, 0); un valor
  // absoluto de `stock` implica tracking activo.
  let stockVal: number | null =
    (current as any).stock != null ? Number((current as any).stock) : null;
  let stockDirty = false;
  if (body?.track_stock !== undefined && body.track_stock !== true) {
    stockVal = null;
    stockDirty = true;
  }
  if (body?.stock !== undefined) {
    const s = Number(body.stock);
    if (!isFinite(s) || s < 0) {
      return NextResponse.json({ error: "El stock debe ser un número mayor o igual a 0" }, { status: 400 });
    }
    stockVal = s;
    stockDirty = true;
  } else if (body?.track_stock === true && stockVal === null) {
    stockVal = 0;
    stockDirty = true;
  }

  // Vencimiento (migrate-elaboration-v2.sql): NULL = sin control.
  let expiryVal: string | null =
    (current as any).expires_at != null ? String((current as any).expires_at) : null;
  let expiryDirty = false;
  if (body?.track_expiry !== undefined && body.track_expiry !== true) {
    expiryVal = null;
    expiryDirty = true;
  }
  if (body?.expires_at !== undefined) {
    const v = body.expires_at;
    if (v === null || v === "" ) {
      expiryVal = null;
    } else {
      const s = String(v).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        return NextResponse.json({ error: "La fecha de vencimiento debe tener formato AAAA-MM-DD" }, { status: 400 });
      }
      expiryVal = s;
    }
    expiryDirty = true;
  } else if (body?.track_expiry === true && expiryVal === null) {
    // Activar sin fecha → deja null (el shop la carga después)
    expiryDirty = true;
  }

  // Si cambia la unidad base, las líneas existentes podrían quedar
  // incompatibles: se bloquea y se pide revisar recetas primero.
  if (base_unit !== current.base_unit) {
    const used = await queryOne<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM recipe_items i JOIN recipes r ON r.id = i.recipe_id
       WHERE i.ingredient_id = $1 AND r.vendor_id = $2`,
      [id, gate.vendor.id]
    );
    if (used && Number(used.count) > 0) {
      return NextResponse.json(
        { error: "Ese insumo ya está usado en recetas: sacalo de las recetas antes de cambiar su unidad" },
        { status: 409 }
      );
    }
  }

  const row = hasStockCol
    ? await queryOne<Record<string, unknown>>(
        `UPDATE ingredients
         SET name = $1, base_unit = $2, cost_per_unit = $3, waste_pct = $4,
             is_elaborated = $5, notes = $6, active = $7, updated_at = now(),
             stock = $10${hasExpiryCol ? ", expires_at = $11" : ""}
         WHERE id = $8 AND vendor_id = $9 RETURNING *`,
        hasExpiryCol
          ? [name, base_unit, cost_per_unit, waste_pct, is_elaborated, notes, active, id, gate.vendor.id, stockDirty ? stockVal : (current as any).stock, expiryDirty ? expiryVal : (current as any).expires_at]
          : [name, base_unit, cost_per_unit, waste_pct, is_elaborated, notes, active, id, gate.vendor.id, stockDirty ? stockVal : (current as any).stock]
      )
    : await queryOne<Record<string, unknown>>(
        `UPDATE ingredients
         SET name = $1, base_unit = $2, cost_per_unit = $3, waste_pct = $4,
             is_elaborated = $5, notes = $6, active = $7, updated_at = now()${hasExpiryCol ? ", expires_at = $10" : ""}
         WHERE id = $8 AND vendor_id = $9 RETURNING *`,
        hasExpiryCol
          ? [name, base_unit, cost_per_unit, waste_pct, is_elaborated, notes, active, id, gate.vendor.id, expiryDirty ? expiryVal : (current as any).expires_at]
          : [name, base_unit, cost_per_unit, waste_pct, is_elaborated, notes, active, id, gate.vendor.id]
      );
  // El insumo puede ser empaque: su costo cambia products.packaging_cost.
  await autoRepriceAll(gate.vendor.id);
  return NextResponse.json({ ingredient: row });
}

/** Borra un insumo (bloqueado si está usado en recetas). */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("recipes")) {
    return NextResponse.json({ error: GATE_MSG }, { status: 403 });
  }

  const { id } = await params;
  try {
    await query(`DELETE FROM ingredients WHERE id = $1 AND vendor_id = $2`, [id, gate.vendor.id]);
  } catch (e: any) {
    // Violación del ON DELETE RESTRICT de recipe_items.ingredient_id.
    if (e?.code === "23001" || /restrict/i.test(String(e?.message || ""))) {
      return NextResponse.json(
        { error: "Ese insumo está usado en recetas: sacalo de las recetas antes de borrarlo" },
        { status: 409 }
      );
    }
    throw e;
  }
  return NextResponse.json({ ok: true });
}
