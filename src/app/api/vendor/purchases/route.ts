import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryMany, queryOne, withTransaction } from "@/lib/db";
import { unitFactor } from "@/lib/costing";
import { isValidDateOnly, toDateOnly } from "@/lib/expiry";
import { findDuplicatePurchase } from "@/lib/purchase-dedupe";
import { autoRepriceAll } from "@/lib/price-auto-server";
import { NextResponse } from "next/server";
import type { Ingredient, ReceiptType } from "@/types/database";

export const dynamic = "force-dynamic";

const GATE_MSG = "Compras e inventario forman parte del plan Gestión integral";

const VALID_RECEIPTS: ReceiptType[] = [
  "factura_a",
  "factura_b",
  "factura_c",
  "remito",
  "ticket",
  "ninguno",
];

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

/** Lista de compras (más recientes primero, con proveedor y cantidad de líneas). */
export async function GET(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("recipes") && !gate.plan.can("inventory")) {
    return NextResponse.json({ error: GATE_MSG }, { status: 403 });
  }

  const purchases = await queryMany<Record<string, unknown>>(
    `SELECT p.*, s.name AS supplier_name,
            (SELECT COUNT(*)::int FROM purchase_items i WHERE i.purchase_id = p.id) AS items_count
     FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.vendor_id = $1
     ORDER BY p.purchased_at DESC, p.created_at DESC
     LIMIT 100`,
    [gate.vendor.id]
  );
  return NextResponse.json({ purchases: purchases || [] });
}

/**
 * Registra una compra y actualiza costos + stock.
 * Body: { supplier_id?, purchased_at?, receipt_type?, receipt_number?, notes?,
 *         items: [{ ingredient_id, qty, unit, unit_cost }]
 *              | [{ product_id?, variant_id?, qty, unit_cost }] }
 * Insumos: costo neto por unidad base (pisa ingredients.cost_per_unit).
 * Mercadería: entra stock, pisa cost_last y recalcula cost_avg ponderado;
 * si hay supplier_id actualiza la lista de precios del proveedor.
 */
export async function POST(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("recipes") && !gate.plan.can("inventory")) {
    return NextResponse.json({ error: GATE_MSG }, { status: 403 });
  }

  const body = await request.json();
  const supplier_id: string | null = body?.supplier_id || null;
  const purchased_at: string | null = body?.purchased_at || null;
  const receipt_type: ReceiptType = VALID_RECEIPTS.includes(body?.receipt_type)
    ? body.receipt_type
    : "ninguno";
  const receipt_number =
    body?.receipt_number != null && String(body.receipt_number).trim() !== ""
      ? String(body.receipt_number).trim()
      : null;
  const notes =
    body?.notes != null && String(body.notes).trim() !== "" ? String(body.notes).trim() : null;
  const attachment_urls: string[] = Array.isArray(body?.attachment_urls)
    ? body.attachment_urls.filter((u: unknown) => typeof u === "string" && u.trim() !== "").map((u: string) => u.trim())
    : [];
  const rawItems: unknown = body?.items;
  const sourceHash = body?.source_hash != null ? String(body.source_hash).slice(0, 64) : null;
  const allowDuplicate = body?.allow_duplicate === true;
  const duplicateReason =
    body?.duplicate_reason != null && String(body.duplicate_reason).trim() !== ""
      ? String(body.duplicate_reason).trim().slice(0, 300)
      : null;
  const ivaRecuperable = body?.iva_recuperable === true;

  if (supplier_id) {
    const s = await queryOne<{ id: string }>(
      `SELECT id FROM suppliers WHERE id = $1 AND vendor_id = $2`,
      [supplier_id, gate.vendor.id]
    );
    if (!s) return NextResponse.json({ error: "Proveedor no encontrado" }, { status: 404 });
  }
  if (purchased_at && !isValidDateOnly(purchased_at)) {
    return NextResponse.json({ error: "Fecha inválida (usá AAAA-MM-DD)" }, { status: 400 });
  }
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return NextResponse.json({ error: "La compra necesita al menos una línea" }, { status: 400 });
  }

  // Vencimiento/proveedor por producto: tolerante a migración sin aplicar.
  const cols = await queryMany<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_name IN ('products', 'purchase_items')
       AND column_name IN ('expires_at', 'supplier_id')`
  ).catch(() => []);
  const colSet = new Set((cols || []).map((c) => `${c.table_name}.${c.column_name}`));
  const hasProductExpiry = colSet.has("products.expires_at");
  const hasProductSupplier = colSet.has("products.supplier_id");
  const hasItemExpiry = colSet.has("purchase_items.expires_at");
  let hasSourceHash = false;
  let hasOverrideReason = false;
  let hasIvaRecuperable = false;
  try {
    const dedupeCols = await queryMany<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema='public' AND table_name='purchases'
          AND column_name IN ('source_hash','duplicate_override_reason','iva_recuperable')`
    );
    hasSourceHash = (dedupeCols || []).some((c) => c.column_name === "source_hash");
    hasOverrideReason = (dedupeCols || []).some((c) => c.column_name === "duplicate_override_reason");
    hasIvaRecuperable = (dedupeCols || []).some((c) => c.column_name === "iva_recuperable");
  } catch { /* sin migración: se ignora */ }

  const ingIds = Array.from(
    new Set((rawItems as any[]).map((i) => String(i?.ingredient_id || "")).filter(Boolean))
  );
  const prodIds = Array.from(
    new Set((rawItems as any[]).map((i) => String(i?.product_id || "")).filter(Boolean))
  );
  const varIds = Array.from(
    new Set((rawItems as any[]).map((i) => String(i?.variant_id || "")).filter(Boolean))
  );
  if (ingIds.length === 0 && prodIds.length === 0 && varIds.length === 0) {
    return NextResponse.json({ error: "La compra necesita al menos una línea válida" }, { status: 400 });
  }
  const ings = ingIds.length
    ? await queryMany<Ingredient>(
        `SELECT * FROM ingredients WHERE id = ANY($1) AND vendor_id = $2`,
        [ingIds, gate.vendor.id]
      )
    : [];
  const ingMap = new Map((ings || []).map((i) => [i.id, i]));
  const prows = prodIds.length
    ? await queryMany<Record<string, any>>(
        `SELECT id, name, stock, COALESCE(stock_control, false) AS stock_control
         FROM products WHERE id = ANY($1) AND vendor_id = $2`,
        [prodIds, gate.vendor.id]
      )
    : [];
  const prodMap = new Map((prows || []).map((p) => [p.id, p]));
  // Costos (tolerante a migración sin aplicar).
  let hasCostCols = false;
  try {
    const chk = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'cost_last') AS exists`
    );
    hasCostCols = chk?.exists === true;
  } catch { /* noop */ }
  let hasVarCost = false;
  try {
    const chk = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'product_variants' AND column_name = 'cost_last') AS exists`
    );
    hasVarCost = chk?.exists === true;
  } catch { /* noop */ }
  if (hasCostCols && prodIds.length) {
    const costs = await queryMany<{ id: string; cost_last: number | null; cost_avg: number | null }>(
      `SELECT id, cost_last, cost_avg FROM products WHERE id = ANY($1) AND vendor_id = $2`,
      [prodIds, gate.vendor.id]
    ).catch(() => []);
    for (const c of costs || []) {
      const p = prodMap.get(c.id) as any;
      if (p) { p.cost_last = c.cost_last; p.cost_avg = c.cost_avg; }
    }
  }
  const vrows = varIds.length
    ? await queryMany<Record<string, any>>(
        `SELECT v.id, v.product_id, v.stock
         FROM product_variants v JOIN products p ON p.id = v.product_id
         WHERE v.id = ANY($1) AND p.vendor_id = $2`,
        [varIds, gate.vendor.id]
      )
    : [];
  const varMap = new Map((vrows || []).map((v) => [v.id, v]));
  if (hasVarCost && varIds.length) {
    const vcosts = await queryMany<{ id: string; cost_last: number | null }>(
      `SELECT v.id, v.cost_last FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE v.id = ANY($1) AND p.vendor_id = $2`,
      [varIds, gate.vendor.id]
    ).catch(() => []);
    for (const c of vcosts || []) {
      const v = varMap.get(c.id) as any;
      if (v) v.cost_last = c.cost_last;
    }
  }

  // Normalizar + validar líneas (conversión a unidad base).
  type NormLine =
    | { kind: "ingredient"; ingredient_id: string; qty: number; unit: string; unit_cost: number; qty_base: number; unit_cost_net: number; line_total: number; expires_at: string | null }
    | { kind: "product"; product_id: string; qty: number; unit_cost: number; line_total: number; expires_at: string | null }
    | { kind: "variant"; variant_id: string; product_id: string; qty: number; unit_cost: number; line_total: number; expires_at: string | null };
  const items: NormLine[] = [];
  for (let idx = 0; idx < (rawItems as any[]).length; idx++) {
    const raw = (rawItems as any[])[idx];
    // Mercadería: producto o variante (cantidad entera + costo unitario).
    const pid = String(raw?.product_id || "");
    const vid = String(raw?.variant_id || "");
    if (pid || vid) {
      const mQty = Math.floor(Number(raw?.qty));
      if (!Number.isFinite(mQty) || mQty <= 0) {
        return NextResponse.json({ error: `Línea ${idx + 1}: cantidad inválida` }, { status: 400 });
      }
      const mCost = round2(Number(raw?.unit_cost));
      if (!isFinite(mCost) || mCost < 0) {
        return NextResponse.json({ error: `Línea ${idx + 1}: costo inválido` }, { status: 400 });
      }
      let expiresAt: string | null = null;
      if (raw?.expires_at != null && String(raw.expires_at).trim() !== "") {
        if (!isValidDateOnly(raw.expires_at)) {
          return NextResponse.json({ error: `Línea ${idx + 1}: fecha de vencimiento inválida` }, { status: 400 });
        }
        expiresAt = toDateOnly(raw.expires_at);
      }
      if (vid) {
        const v = varMap.get(vid) as any;
        if (!v) return NextResponse.json({ error: `Línea ${idx + 1}: variante inválida` }, { status: 400 });
        items.push({ kind: "variant", variant_id: vid, product_id: String(v.product_id), qty: mQty, unit_cost: mCost, line_total: round2(mQty * mCost), expires_at: expiresAt });
      } else {
        const p = prodMap.get(pid) as any;
        if (!p) return NextResponse.json({ error: `Línea ${idx + 1}: producto inválido` }, { status: 400 });
        items.push({ kind: "product", product_id: pid, qty: mQty, unit_cost: mCost, line_total: round2(mQty * mCost), expires_at: expiresAt });
      }
      continue;
    }
    const iid = String(raw?.ingredient_id || "");
    const ing = ingMap.get(iid);
    if (!ing) return NextResponse.json({ error: `Línea ${idx + 1}: insumo inválido` }, { status: 400 });
    const qty = Number(raw?.qty);
    if (!isFinite(qty) || qty <= 0) {
      return NextResponse.json({ error: `Línea ${idx + 1} (â€œ${ing.name}â€): cantidad inválida` }, { status: 400 });
    }
    const unitCostLine = Number(raw?.unit_cost);
    if (!isFinite(unitCostLine) || unitCostLine < 0) {
      return NextResponse.json({ error: `Línea ${idx + 1} (â€œ${ing.name}â€): costo inválido` }, { status: 400 });
    }
    const unit = String(raw?.unit || ing.base_unit).trim();
    const factor = unitFactor(unit, ing.base_unit);
    if (factor === null) {
      return NextResponse.json(
        { error: `Línea ${idx + 1} (â€œ${ing.name}â€): la unidad â€œ${unit}â€ no es compatible con â€œ${ing.base_unit}â€` },
        { status: 400 }
      );
    }
    const qtyBase = qty * factor;
    const unitCostNet = round4(unitCostLine / factor);
    let ingExpiresAt: string | null = null;
    if (raw?.expires_at != null && String(raw.expires_at).trim() !== "") {
      if (!isValidDateOnly(raw.expires_at)) {
        return NextResponse.json({ error: `Línea ${idx + 1} («${ing.name}»): fecha de vencimiento inválida` }, { status: 400 });
      }
      ingExpiresAt = toDateOnly(raw.expires_at);
    }
    items.push({
      kind: "ingredient",
      ingredient_id: iid,
      qty,
      unit,
      unit_cost: unitCostLine,
      qty_base: qtyBase,
      unit_cost_net: unitCostNet,
      line_total: round2(qtyBase * unitCostNet),
      expires_at: ingExpiresAt,
    });
  }

  const total = round2(items.reduce((s, i) => s + i.line_total, 0));

  // Deduplicación: SOLO el mismo archivo (hash) bloquea. Los matches por
  // n°/monto/fecha son ADVERTENCIAS: una compra recurrente del mismo
  // proveedor con los mismos productos y monto es una factura nueva.
  const dedupeLines = items.map((it) => ({
    key: it.kind === "ingredient" ? it.ingredient_id : it.kind === "product" ? it.product_id : it.variant_id,
    qty: it.qty,
    unit: it.kind === "ingredient" ? it.unit : "u",
    total: it.line_total,
  }));
  const duplicate = await findDuplicatePurchase({
    vendorId: gate.vendor.id,
    supplierId: supplier_id,
    receiptNumber: receipt_number,
    total,
    purchasedAt: purchased_at,
    fileHash: sourceHash,
    lines: dedupeLines,
  }).catch(() => null);
  if (duplicate?.type === "exact_file" && !allowDuplicate) {
    return NextResponse.json(
      {
        error: "Este comprobante ya fue registrado",
        code: "duplicate_file",
        duplicate,
      },
      { status: 409 }
    );
  }
  const duplicateWarning =
    duplicate && duplicate.type !== "exact_file" && !allowDuplicate
      ? { type: duplicate.type, reason: duplicate.reason, purchase_id: duplicate.purchase_id,
          purchased_at: duplicate.purchased_at, receipt_number: duplicate.receipt_number, total: duplicate.total }
      : null;

  let purchaseId: string;
  try {
    purchaseId = await withTransaction(async (tx) => {
    const p = await tx.queryOne<{ id: string }>(
      `INSERT INTO purchases (vendor_id, supplier_id, purchased_at, receipt_type, receipt_number, notes, total, attachment_urls${hasSourceHash ? ", source_hash" : ""}${hasOverrideReason ? ", duplicate_override_reason" : ""}${hasIvaRecuperable ? ", iva_recuperable" : ""})
       VALUES ($1, $2, COALESCE($3::date, CURRENT_DATE), $4, $5, $6, $7, $8${hasSourceHash ? ", $9" : ""}${hasOverrideReason ? `, $${hasSourceHash ? 10 : 9}` : ""}${hasIvaRecuperable ? `, $${hasSourceHash && hasOverrideReason ? 11 : hasSourceHash || hasOverrideReason ? 10 : 9}` : ""}) RETURNING id`,
      [
        gate.vendor.id,
        supplier_id,
        purchased_at,
        receipt_type,
        receipt_number,
        notes,
        total,
        JSON.stringify(attachment_urls),
        ...(hasSourceHash ? [sourceHash] : []),
        ...(hasOverrideReason ? [duplicateReason] : []),
        ...(hasIvaRecuperable ? [ivaRecuperable] : []),
      ]
    );
    if (!p) throw new Error("No se pudo crear la compra");
    const { logStockMovement } = await import("@/lib/stock-ledger");
    // Proveedor habitual (solo si estaba vacío) + vencimiento del stock.
    const applyProductMeta = async (productId: string, expiresAt: string | null) => {
      const sets: string[] = [];
      const vals: unknown[] = [productId];
      let idx = 2;
      if (hasProductExpiry && expiresAt) {
        sets.push(`expires_at = $${idx}::date`);
        vals.push(expiresAt);
        idx++;
      }
      if (hasProductSupplier && supplier_id) {
        sets.push(`supplier_id = COALESCE(supplier_id, $${idx}::uuid)`);
        vals.push(supplier_id);
        idx++;
      }
      if (sets.length > 0) {
        await tx.queryVoid(`UPDATE products SET ${sets.join(", ")} WHERE id = $1`, vals);
      }
    };
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind === "product" || it.kind === "variant") {
        const pid = it.kind === "product" ? it.product_id : it.product_id;
        const vid = it.kind === "variant" ? it.variant_id : null;
        const itemVals: unknown[] = [p.id, pid, vid, it.qty, it.unit_cost, it.line_total, i];
        if (hasItemExpiry) itemVals.push(it.expires_at);
        await tx.queryVoid(
          `INSERT INTO purchase_items (purchase_id, ingredient_id, product_id, variant_id, qty, unit, unit_cost_net, line_total, position${hasItemExpiry ? ", expires_at" : ""})
           VALUES ($1, NULL, $2, $3, $4, 'u', $5, $6, $7${hasItemExpiry ? ", $8" : ""})`,
          itemVals
        );
        if (it.kind === "product") {
          // Entra stock + actualiza último/promedio en la misma sentencia.
          // Casts ::numeric explícitos: sin ellos Postgres no unifica el tipo
          // de los parámetros ($3 en contexto entero y numérico → 42P08).
          await tx.queryVoid(
            `UPDATE products SET stock = COALESCE(stock, 0) + $2, stock_control = true,
              cost_last = $3::numeric,
              cost_avg = CASE WHEN COALESCE(stock, 0) > 0 AND cost_avg IS NOT NULL
                THEN ROUND((cost_avg * stock + $3::numeric * $2) / (stock + $2), 2) ELSE $3::numeric END
             WHERE id = $1`,
            [pid, it.qty, it.unit_cost]
          );
        } else {
          await tx.queryVoid(
            `UPDATE product_variants SET stock = COALESCE(stock, 0) + $2, cost_last = $3::numeric WHERE id = $1`,
            [vid, it.qty, it.unit_cost]
          );
        }
        await applyProductMeta(pid, it.expires_at);
        await logStockMovement(tx, {
          vendorId: gate.vendor.id,
          product_id: pid,
          variant_id: vid,
          qty_delta: it.qty,
          reason: "compra",
          ref_purchase: p.id,
        });
        // Precio del proveedor (para cotizar y comparar).
        if (supplier_id) {
          const existing = await tx.queryOne<{ id: string }>(
            `SELECT id FROM supplier_pricelists WHERE supplier_id = $1
             AND COALESCE(product_id::text, '') = COALESCE($2::text, '')
             AND COALESCE(variant_id::text, '') = COALESCE($3::text, '')
             AND ingredient_id IS NULL LIMIT 1`,
            [supplier_id, pid, vid]
          );
          if (existing) {
            await tx.queryVoid(
              `UPDATE supplier_pricelists SET price = $1, unit = 'u', updated_at = now() WHERE id = $2`,
              [it.unit_cost, existing.id]
            );
          } else {
            await tx.queryVoid(
              `INSERT INTO supplier_pricelists (supplier_id, vendor_id, product_id, variant_id, price, unit)
               VALUES ($1, $2, $3, $4, $5, 'u')`,
              [supplier_id, gate.vendor.id, pid, vid, it.unit_cost]
            );
          }
        }
        continue;
      }
      // Persistir expires_at en purchase_items si la columna existe (tolerante).
      const hasItemExpiryCol = await (async () => {
        try {
          const chk = await queryOne<{ exists: boolean }>(
            `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'purchase_items' AND column_name = 'expires_at') AS exists`
          );
          return chk?.exists === true;
        } catch { return false; }
      })();

      if (hasItemExpiryCol) {
        await tx.queryVoid(
          `INSERT INTO purchase_items (purchase_id, ingredient_id, qty, unit, unit_cost_net, line_total, position, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [p.id, it.ingredient_id, it.qty, it.unit, it.unit_cost_net, it.line_total, i, it.expires_at]
        );
      } else {
        await tx.queryVoid(
          `INSERT INTO purchase_items (purchase_id, ingredient_id, qty, unit, unit_cost_net, line_total, position)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [p.id, it.ingredient_id, it.qty, it.unit, it.unit_cost_net, it.line_total, i]
        );
      }
      // Último costo: la compra pisa el costo del insumo.
      await tx.queryVoid(
        `UPDATE ingredients SET cost_per_unit = $1, updated_at = now() WHERE id = $2`,
        [it.unit_cost_net, it.ingredient_id]
      );
      // Vencimiento: si la línea trae fecha, actualiza el insumo (como el producto).
      if (it.expires_at != null && String(it.expires_at).trim() !== "") {
        try {
          await tx.queryVoid(
            `UPDATE ingredients SET expires_at = $1::date, updated_at = now() WHERE id = $2`,
            [it.expires_at, it.ingredient_id]
          );
        } catch { /* sin columna: ignora */ }
      }
      const currIng = ingMap.get(it.ingredient_id) as any;
      if (currIng && currIng.stock !== undefined && currIng.stock !== null) {
        await tx.queryVoid(
          `UPDATE ingredients SET stock = stock + $2, updated_at = now() WHERE id = $1`,
          [it.ingredient_id, it.qty_base]
        );
        await logStockMovement(tx, {
          vendorId: gate.vendor.id,
          ingredient_id: it.ingredient_id,
          qty_delta: it.qty_base,
          reason: "compra",
          ref_purchase: p.id,
        });
      }
      // Precio del proveedor (para comparar y cotizar).
      if (supplier_id) {
        const existing = await tx.queryOne<{ id: string }>(
          `SELECT id FROM supplier_pricelists WHERE supplier_id = $1 AND ingredient_id = $2
           AND product_id IS NULL AND variant_id IS NULL LIMIT 1`,
          [supplier_id, it.ingredient_id]
        ).catch(() => null);
        if (existing) {
          await tx.queryVoid(
            `UPDATE supplier_pricelists SET price = $1, unit = $2, updated_at = now() WHERE id = $3`,
            [it.unit_cost_net, it.unit, existing.id]
          );
        } else {
          await tx.queryVoid(
            `INSERT INTO supplier_pricelists (supplier_id, vendor_id, ingredient_id, price, unit)
             VALUES ($1, $2, $3, $4, $5)`,
            [supplier_id, gate.vendor.id, it.ingredient_id, it.unit_cost_net, it.unit]
          ).catch(() => null);
        }
      }
    }
    return p.id as string;
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    // Tablas/columnas de inventario sin migrar → mensaje accionable (no 500 mudo).
    if (/relation .* does not exist|column .* does not exist/i.test(msg)) {
      return NextResponse.json(
        { error: "Falta aplicar la migración de inventario en la base de datos", code: "migration_pending" },
        { status: 503 }
      );
    }
    // Cualquier otro 500 queda en docker logs con contexto (no mudo).
    const { logApiError } = await import("@/lib/api-error");
    logApiError("purchases/post", e);
    throw e;
  }

  // Auto-feed del libro de Gastos (origen compra, idempotente por
  // purchase_id; best-effort: si falta la migración no rompe la compra).
  try {
    if (total > 0) {
      const { recordExpense } = await import("@/lib/expenses-server");
      let supplierName: string | null = null;
      if (supplier_id) {
        const s = await queryOne<{ name: string }>(
          `SELECT name FROM suppliers WHERE id = $1 AND vendor_id = $2`,
          [supplier_id, gate.vendor.id]
        ).catch(() => null);
        supplierName = s?.name || null;
      }
      await recordExpense({
        vendorId: gate.vendor.id,
        source: "compra",
        sourceId: purchaseId,
        category: "Proveedores",
        amount: total,
        spentAt: purchased_at,
        supplier: supplierName,
        note: receipt_number ? `Comprobante ${receipt_number}` : null,
      });
    }
  } catch {
    /* el gasto se puede cargar manual después */
  }

  // Aviso post-compra: productos/variantes con lista de margen cuyo costo
  // cambió (para proponer el recálculo de precios). Best-effort: si falta la
  // migración no hay aviso y la compra queda igual.
  type CostChangedItem = { id: string; kind: "product" | "variant"; name: string; oldCost: number | null; newCost: number };
  type CostChangedList = { listId: string; listName: string; rule: string; pct: number; count: number; items: CostChangedItem[] };
  let costChangedLists: CostChangedList[] | null = null;
  try {
    const cols = await queryMany<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public'
          AND ((table_name = 'margin_lists') OR (table_name = 'products' AND column_name = 'margin_list_id'))`
    );
    const hasMarginLists =
      cols.some((c) => c.table_name === "margin_lists") &&
      cols.some((c) => c.table_name === "products" && c.column_name === "margin_list_id");
    const merch = (items as { kind: string; product_id: string; variant_id?: string; unit_cost: number }[]).filter(
      (i) => i.kind === "product" || i.kind === "variant"
    );
    const pids = [...new Set(merch.map((i) => i.product_id))];
    const vids = merch.filter((i) => i.kind === "variant").map((i) => (i as { variant_id: string }).variant_id);
    if (hasMarginLists && pids.length > 0) {
      const byList = new Map<
        string,
        { listId: string; listName: string; rule: string; pct: number; items: CostChangedItem[] }
      >();
      const pushToList = (
        list: { id: string; name: string; rule: string; pct: number },
        item: CostChangedItem
      ) => {
        const key = list.id;
        let entry = byList.get(key);
        if (!entry) {
          entry = { listId: list.id, listName: list.name, rule: list.rule, pct: Number(list.pct), items: [] };
          byList.set(key, entry);
        }
        entry.items.push(item);
      };

      // Costos viejos: snapshot pre-tx de prodMap (solo si hasCostCols) — el
      // map guarda cost_last leído antes del UPDATE.
      const newCostByPid = new Map<string, number>();
      for (const it of merch) {
        if (it.kind === "product") newCostByPid.set(it.product_id, it.unit_cost);
      }
      const prow = await queryMany<{ id: string; name: string; cost_last: number | null; list_id: string; list_name: string; list_rule: string; list_pct: number }>(
        `SELECT p.id, p.name, p.cost_last,
                ml.id AS list_id, ml.name AS list_name, ml.rule AS list_rule, ml.pct::float8 AS list_pct
           FROM products p JOIN margin_lists ml ON ml.id = p.margin_list_id
          WHERE p.vendor_id = $1 AND p.id = ANY($2::uuid[])`,
        [gate.vendor.id, pids]
      );
      for (const p of prow) {
        const oldCostRaw = (prodMap.get(p.id) as { cost_last?: number | null } | undefined)?.cost_last;
        const oldCost = oldCostRaw ?? null;
        const newCost = newCostByPid.get(p.id) ?? Number(p.cost_last);
        // Si el costo no cambió de verdad, no proponer recálculo.
        if (oldCost != null && Math.round(Number(oldCost) * 100) === Math.round(Number(newCost) * 100)) continue;
        pushToList(
          { id: p.list_id, name: p.list_name, rule: p.list_rule, pct: p.list_pct },
          { id: p.id, kind: "product", name: p.name, oldCost, newCost }
        );
      }

      if (vids.length > 0) {
        const newCostByVid = new Map<string, number>();
        for (const it of merch) {
          if (it.kind === "variant") newCostByVid.set((it as { variant_id: string }).variant_id, it.unit_cost);
        }
        const vrows2 = await queryMany<{ vid: string; product_name: string; color: string | null; talle: string | null; list_id: string; list_name: string; list_rule: string; list_pct: number; new_cost: number | null }>(
          `SELECT v.id AS vid, p.name AS product_name, v.color, v.talle,
                  ml.id AS list_id, ml.name AS list_name, ml.rule AS list_rule, ml.pct::float8 AS list_pct,
                  v.cost_last AS new_cost
             FROM product_variants v
             JOIN products p ON p.id = v.product_id
             JOIN margin_lists ml ON ml.id = p.margin_list_id
            WHERE p.vendor_id = $1 AND v.id = ANY($2::uuid[])`,
          [gate.vendor.id, vids]
        );
        for (const v of vrows2) {
          const oldCostRaw = (varMap.get(v.vid) as { cost_last?: number | null } | undefined)?.cost_last;
          const oldCost = oldCostRaw ?? null;
          const newCost = newCostByVid.get(v.vid) ?? Number(v.new_cost);
          if (oldCost != null && Math.round(Number(oldCost) * 100) === Math.round(Number(newCost) * 100)) continue;
          const label = [v.color, v.talle].filter((s) => String(s || "").trim()).join(" ");
          pushToList(
            { id: v.list_id, name: v.list_name, rule: v.list_rule, pct: v.list_pct },
            { id: v.vid, kind: "variant", name: label ? `${v.product_name} — ${label}` : v.product_name, oldCost, newCost }
          );
        }
      }

      costChangedLists = [...byList.values()]
        .filter((l) => l.items.length > 0)
        .map((l) => ({
          listId: l.listId,
          listName: l.listName,
          rule: l.rule,
          pct: l.pct,
          count: l.items.length,
          items: l.items.slice(0, 50),
        }));
      if (costChangedLists.length === 0) costChangedLists = null;
    }
  } catch {
    costChangedLists = null;
  }

  // La compra pudo cambiar costos de mercadería y de insumos de empaque.
  await autoRepriceAll(gate.vendor.id);
  return NextResponse.json({
    purchase_id: purchaseId,
    total,
    ...(duplicateWarning ? { duplicate_warning: duplicateWarning } : {}),
    ...(costChangedLists ? { cost_changed_lists: costChangedLists } : {}),
  });
}
