import { queryMany, queryOne } from "@/lib/db";
import { MAX_ACTIVE_CASH_BOXES, type CashBoxInfo } from "@/lib/cash-boxes";

/**
 * Cajas (puestos de cobro) — server. Tolerante a migración sin aplicar:
 * sin la tabla `vendor_cash_boxes` todo colapsa a una caja sintética
 * "Principal" con id null y el sistema se comporta como siempre (un solo
 * turno, sin selector).
 */

export type CashBox = CashBoxInfo;

export const PRINCIPAL_BOX_NAME = "Principal";

const LEGACY_BOX: CashBox = {
  id: null,
  name: PRINCIPAL_BOX_NAME,
  isDefault: true,
  active: true,
  sortOrder: 0,
};

type BoxRow = {
  id: string;
  name: string;
  is_default: boolean;
  active: boolean;
  sort_order: number;
};

function toBox(r: BoxRow): CashBox {
  return {
    id: r.id,
    name: r.name,
    isDefault: r.is_default === true,
    active: r.active !== false,
    sortOrder: Number(r.sort_order) || 0,
  };
}

/** ¿Existe la tabla de cajas? (to_regclass: nunca lanza). */
export async function hasCashBoxesTable(): Promise<boolean> {
  const row = await queryOne<{ ok: boolean }>(
    `SELECT to_regclass('public.vendor_cash_boxes') IS NOT NULL AS ok`
  ).catch(() => null);
  return row?.ok === true;
}

/** Caja default del comercio (la crea si falta y la tabla existe). */
export async function getDefaultCashBox(vendorId: string): Promise<CashBox> {
  if (!(await hasCashBoxesTable())) return LEGACY_BOX;
  const existing = await queryOne<BoxRow>(
    `SELECT id, name, is_default, active, sort_order FROM vendor_cash_boxes
      WHERE vendor_id = $1 AND is_default = true LIMIT 1`,
    [vendorId]
  ).catch(() => null);
  if (existing) return toBox(existing);
  try {
    const created = await queryOne<BoxRow>(
      `INSERT INTO vendor_cash_boxes (vendor_id, name, is_default, sort_order)
       VALUES ($1, $2, true, 0)
       ON CONFLICT (vendor_id) WHERE is_default DO NOTHING
       RETURNING id, name, is_default, active, sort_order`,
      [vendorId, PRINCIPAL_BOX_NAME]
    ).catch(() => null);
    if (created) return toBox(created);
  } catch {
    /* carrera con otro insert: se resuelve abajo */
  }
  const again = await queryOne<BoxRow>(
    `SELECT id, name, is_default, active, sort_order FROM vendor_cash_boxes
      WHERE vendor_id = $1 AND is_default = true LIMIT 1`,
    [vendorId]
  ).catch(() => null);
  return again ? toBox(again) : LEGACY_BOX;
}

/** Todas las cajas activas del comercio (default primero). Sin migración: [Principal]. */
export async function listCashBoxes(vendorId: string): Promise<CashBox[]> {
  if (!(await hasCashBoxesTable())) return [LEGACY_BOX];
  const rows = await queryMany<BoxRow>(
    `SELECT id, name, is_default, active, sort_order FROM vendor_cash_boxes
      WHERE vendor_id = $1 AND active = true
      ORDER BY is_default DESC, sort_order ASC, created_at ASC`,
    [vendorId]
  ).catch(() => []);
  if (!rows || rows.length === 0) return [await getDefaultCashBox(vendorId)];
  return rows.map(toBox);
}

/** Una caja por id (del comercio). null si no existe o no es de este comercio. */
export async function getCashBoxById(vendorId: string, id: string | null | undefined): Promise<CashBox | null> {
  if (!id) return null;
  if (!(await hasCashBoxesTable())) return null;
  const row = await queryOne<BoxRow>(
    `SELECT id, name, is_default, active, sort_order FROM vendor_cash_boxes
      WHERE vendor_id = $1 AND id = $2 LIMIT 1`,
    [vendorId, id]
  ).catch(() => null);
  return row ? toBox(row) : null;
}

/**
 * Resuelve la caja pedida por el cliente: si vino un id válido y activo se
 * usa esa; si no, la default. Nunca devuelve una caja de otro comercio.
 */
export async function resolveRequestedCashBox(
  vendorId: string,
  requestedId?: string | null
): Promise<CashBox> {
  const wanted = typeof requestedId === "string" && requestedId.trim() ? requestedId.trim() : null;
  if (wanted) {
    const box = await getCashBoxById(vendorId, wanted);
    if (box && box.active) return box;
  }
  return getDefaultCashBox(vendorId);
}

/** Crea una caja nueva. Lanza Error con `code` si supera el máximo activo. */
export async function createCashBox(vendorId: string, name: string): Promise<CashBox> {
  const boxes = await listCashBoxes(vendorId);
  if (boxes.filter((b) => b.active).length >= MAX_ACTIVE_CASH_BOXES) {
    const err = new Error(`Máximo ${MAX_ACTIVE_CASH_BOXES} cajas activas por comercio`) as Error & { code?: string };
    err.code = "too_many_boxes";
    throw err;
  }
  const row = await queryOne<BoxRow>(
    `INSERT INTO vendor_cash_boxes (vendor_id, name, is_default, active, sort_order)
     VALUES ($1, $2, false, true, $3)
     RETURNING id, name, is_default, active, sort_order`,
    [vendorId, name, boxes.length]
  );
  if (!row) throw new Error("No se pudo crear la caja");
  return toBox(row);
}
