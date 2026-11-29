import pg from "pg";
import { config } from "./config.mjs";

let pool = null;

export function getPool() {
  if (!pool) {
    if (!config.databaseUrl) throw new Error("DATABASE_URL no configurado");
    pool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: 5,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 5000,
      keepAlive: true,
    });
    pool.on("error", () => {});
  }
  return pool;
}

export async function queryOne(sql, params = []) {
  const { rows } = await getPool().query(sql, params);
  return rows[0] || null;
}

export async function query(sql, params = []) {
  await getPool().query(sql, params);
}

export async function queryMany(sql, params = []) {
  const { rows } = await getPool().query(sql, params);
  return rows;
}

const OPTIONAL_VENDOR_COLS = [
  "hours", "open_override", "accept_orders_when_closed",
  "prep_time_min", "delivery_prep_min", "logo_url", "image_url", "is_portal",
];
let optionalColsCache = null;

/** Columnas opcionales presentes en `vendors` (tolerante a migraciones). */
async function optionalVendorColumns() {
  if (optionalColsCache) return optionalColsCache;
  try {
    const rows = await queryMany(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'vendors' AND column_name = ANY($1::text[])`,
      [OPTIONAL_VENDOR_COLS]
    );
    optionalColsCache = new Set(rows.map((r) => r.column_name));
  } catch {
    optionalColsCache = new Set();
  }
  return optionalColsCache;
}

/** token (vendor_wa_bots.token) → vendor. Devuelve null si no hay.
 *  Los campos de negocio opcionales se piden SOLO si la columna existe:
 *  así el cerebro sigue funcionando con una DB sin migrar. */
export async function vendorByToken(token) {
  if (!token) return null;
  const cols = await optionalVendorColumns();
  const extra = OPTIONAL_VENDOR_COLS.filter((c) => cols.has(c));
  const select = [
    "v.id", "v.store_name", "v.slug", "v.vertical",
    "vb.wa_phone", "vb.enabled", "vb.status",
    "v.transfer_alias", "v.transfer_cbu", "v.transfer_holder",
    "v.delivery_fee", "v.free_delivery_min", "v.cash_discount_pct",
    "v.delivery_options",
    ...extra.map((c) => `v.${c}`),
  ].join(", ");
  const row = await queryOne(
    `SELECT ${select} FROM vendor_wa_bots vb
     JOIN vendors v ON v.id = vb.vendor_id
     WHERE vb.token = $1 LIMIT 1`,
    [token]
  );
  if (!row) return null;
  // Normalización: el gate usa store_open/open_override. La API /api/wa/menu
  // calcula el horario real en TZ AR; acá sólo podemos tolerar el override.
  if (row.open_override === true || row.open_override === "true") {
    row.store_open = true;
    row.open_override = true;
  } else if (row.open_override === false || row.open_override === "false") {
    row.store_open = false;
    row.open_override = false;
  }
  row.accept_orders_when_closed = row.accept_orders_when_closed === true;
  return row;
}
