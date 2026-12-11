import { hasColumn, hasTable, type Tx } from "@/lib/db";
import type { OrderItem } from "@/types/database";
import {
  normalizeDeliveryMode,
  resolveDeliveryFee,
  type DeliveryMode,
  type DeliverySelection,
  type DeliveryZoneInfo,
} from "@/lib/delivery";
import { queryEffectiveModifiers, type EffectiveModifierRow } from "@/lib/modifier-rules";
import { cashAppliesToItem, cashPrice, normalizeCashPct } from "@/lib/cash-discount";
import {
  applyVolumePricing,
  type VolumeGroupInput,
  type VolumeLineInput,
} from "@/lib/volume-pricing";
import { resolveComboMembers, type ComboDefRow, type ComboVariantRow } from "@/lib/combo-server";
import { readWeightRules, weightError, type WeightRules } from "@/lib/weight-rules";
import { normalizeIvaRate } from "@/lib/iva";
import type { ComboMemberRow } from "@/lib/combo";

/** Interfaz mínima: sirve la Tx de withTransaction o un wrapper de queryMany. */
export type PricingQuerier = Pick<Tx, "query">;

export type IncomingOrderItem = {
  offerId?: string | null;
  variantId?: string | null;
  qty?: number | null;
  /** Labels de modificadores (los strings que vienen del carrito). */
  modifiers?: unknown;
  /**
   * Componentes si el ítem es un combo. Con armado por unidad, el cliente
   * manda las PIEZAS elegidas ({product_id, variant_id, qty}); sin armado
   *    queda el snapshot de combo_items como siempre (server adjudica).
   * La validación server-side corre en el staged (PricingError).
   */
  combo_members?: unknown;
  /** true = línea de PAQUETE online (envasado): se cobra package_price fijo. */
  package?: boolean | null;
};

/** Error de negocio al recomputar pedido (producto deshabilitado, modificador inválido, carrito vacío). */
export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingError";
  }
}

type ProductRow = {
  id: string;
  name: string;
  price: number;
  promo_price: number | null;
  available: boolean;
  cash_discount_excluded: boolean | null;
  /** Excluido permanente de la base del descuento manual del mostrador
   *  (migrate-product-manual-excluded.sql). Opcional: sin columna = elegible. */
  manual_discount_excluded?: boolean | null;
  /** Si se vende en packs (ej: 6), el precio es del paquete. NULL = por unidad.
   *  Opcional: tolera `migrate-pack-size.sql` sin aplicar. */
  pack_size?: number | null;
  /** Unidad de venta: "kg" = precio por kilo, cantidad decimal. */
  unit?: string | null;
  /** Precio fijo del PAQUETE para venta online (envasado). NULL = sin venta por paquete. */
  package_price?: number | null;
  /** Costo de referencia (migrate-inventory.sql). Para el snapshot de margen real. */
  cost_last?: number | null;
  /** Empaque por producto (migrate-product-packaging.sql), se SUMA al costo. */
  packaging_cost?: number | null;
  /** Alícuota de IVA incluida en el precio (migrate-product-iva.sql). */
  iva_rate?: number | null;
};

type VariantRow = {
  id: string;
  product_id: string;
  price: number;
  promo: number | null;
  /** Dimensiones de moda (para saltear los labels sintéticos del checkout). */
  color?: string | null;
  talle?: string | null;
  /** Costo de la variante (migrate-inventory.sql). Para el snapshot de margen real. */
  cost_last?: number | null;
};

/**
 * Costo unitario saneado (null si no hay costo de producto: margen parcial).
 * Incluye el empaque del producto (migrate-product-packaging.sql). El modo
 * 'in_recipe' ya trae el empaque dentro de cost_last y su packaging_cost es 0,
 * así que no hay doble conteo.
 */
function unitCostOf(
  row: { cost_last?: number | null } | undefined | null,
  packagingCost = 0
): number | undefined {
  const c = row?.cost_last != null ? Number(row.cost_last) : NaN;
  if (!Number.isFinite(c) || c < 0) return undefined;
  const pk = Number(packagingCost);
  const extra = Number.isFinite(pk) && pk > 0 ? pk : 0;
  return Math.round((c + extra) * 10000) / 10000;
}

export type ResolvedPricing = {
  items: OrderItem[];
  subtotal: number;
  deliveryFee: number;
  /** Zona elegida (id) o null (flat / fuera de zona / retiro). */
  deliveryZoneId: string | null;
  /** Nombre denormalizado para ticket/historial. */
  deliveryZoneName: string | null;
  /** true = fuera del área: entra a convenir (fee provisorio). */
  deliveryOutOfArea: boolean;
  /** true = gratis por superar el monto. */
  deliveryFreeShipping: boolean;
  total: number;
  /** Descuento en efectivo aplicado (0 si no corresponde). */
  cashDiscount: number;
  /** % aplicado (0 si no corresponde). */
  cashPct: number;
  /** Descuento por volumen aplicado (0 si no corresponde). */
  volumeDiscount: number;
  /** Descuento por promo (precio de lista vs. promocional) de las líneas.
   *  Antes la promo se cocinaba en `items[].price` y no era visible en
   *  ningún total: se persiste en `orders.promo_discount`. */
  promoDiscount: number;
  /** Base elegible del descuento manual del mostrador: suma del neto
   *  post-volumen de las líneas NO excluidas (`manual_discount_excluded`).
   *  El mostrador calcula el manual ($ y %) sobre esta base, nunca sobre el
   *  subtotal completo. Online no se usa (no hay manual en el checkout). */
  manualEligibleSubtotal: number;
  /** Líneas excluidas de la base anterior, agrupadas por producto (para el
   *  snapshot `orders.manual_discount_excluded` / ticket). `amount` = base
   *  neta post-volumen que quedó fuera. */
  manualExcludedLines: { productId: string; name: string; amount: number }[];
  /** Grupos de volumen aplicados (para el mensaje de WhatsApp/ticket). */
  volumeApplied: { groupName: string; label: string; qty: number }[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Recalcula server-side los precios de un pedido: toma los precios reales de la
 * base de datos (productos/variantes + modificadores) y rehace el subtotal.
 * Nunca confiar en `item.price`/`total` del cliente: eso era vulnerable a
 * manipulación del request (un cliente podía declarar cualquier precio).
 *
 * Detecta:
 *  - producto/variante inexistente o de otro comercio,
 *  - modificadores que ya no existen,
 *  - subtotal/total que no coinciden con lo que envía el cliente (el cliente
 *    queda sobreescrito con el total real).
 */
export async function resolveOrderPricing(opts: {
  tx: PricingQuerier;
  vendorId: string;
  items: IncomingOrderItem[];
  method?: string | null;
  deliveryFee?: number | null;
  freeDeliveryMin?: number | null;
  /** Modo de envío del comercio ('flat' default). Zonas activas (modo zones). */
  deliveryMode?: DeliveryMode | string | null;
  deliveryZones?: DeliveryZoneInfo[] | null;
  /** Zonas extendidas del catálogo del portal (Portal 659 Envíos). */
  extendedZones?: DeliveryZoneInfo[] | null;
  /**
   * Selección de zona. Default: pickup → retiro; delivery → dentro del
   * área (flat) o provisorio base (zones sin zona elegida). El canal web
   * manda in_area | zone | out_of_area | extends_zone (sin monto manual).
   */
  deliverySelection?: DeliverySelection | null;
  /** Solo rutas vendor (mostrador): permite monto manual fuera de zona. */
  deliveryAllowManual?: boolean;
  /** Método de pago elegido (solo "efectivo" activa el descuento). */
  paymentMethod?: string | null;
  /** % de descuento en efectivo del comercio (0/NULL = sin descuento). */
  cashDiscountPct?: number | null;
  /**
   * true = omitir las reglas de peso (paso/mínimo) del comercio: solo el
   * COMERCIO edita el peso real del pedido (PATCH vendor, modo "confirmar") y
   * la balanza manda. Los pedidos del cliente siempre se validan.
   */
  skipWeightRules?: boolean;
}): Promise<ResolvedPricing> {
  const { tx, vendorId, method } = opts;
  const cashPct = normalizeCashPct(opts.cashDiscountPct);
  const cashActive = opts.paymentMethod === "efectivo" && cashPct > 0;

  if (!Array.isArray(opts.items) || opts.items.length === 0) {
    throw new PricingError("El pedido no tiene productos");
  }

  const productIds = new Set<string>();
  const variantIds = new Set<string>();
  for (const it of opts.items) {
    if (it?.offerId) productIds.add(String(it.offerId));
    if (it?.variantId) variantIds.add(String(it.variantId));
  }

  // Traigo variantes (necesitan su product_id para consultar el producto).
  const variants: VariantRow[] = variantIds.size
    ? await (async () => {
        // costo de variante solo si existe la columna (migrate-inventory.sql).
        const hasVarCost = await hasColumn(tx, "product_variants", "cost_last");
        return tx.query<VariantRow>(
          `SELECT pv.id, pv.product_id, pv.price, pv.promo, pv.color, pv.talle${hasVarCost ? ", pv.cost_last" : ""}
           FROM product_variants pv
           INNER JOIN products p ON p.id = pv.product_id
           WHERE pv.id = ANY($1) AND p.vendor_id = $2`,
          [[...variantIds], vendorId]
        );
      })()
    : [];

  // IDs de producto = los directos + los asociados a variantes.
  for (const v of variants) productIds.add(v.product_id);

  // Select del catálogo: tolerante a la migración sin aplicar (package_price
  // no existe todavía): se chequea la columna ANTES de consultar. Un
  // try/catch con reintento no sirve — la primera query aborta la
  // transacción y el reintento muere con 25P02 ("current transaction is
  // aborted…"), tumbando la venta.
  let products: ProductRow[] = [];
  let hasIvaRateCol = false;
  if (productIds.size) {
    const hasPackagePrice = await hasColumn(tx, "products", "package_price");
    // Snapshot de margen real (Fase D): el costo viaja con la venta. Tolerante
    // a migrate-inventory.sql sin aplicar (sin costo, margen parcial).
    const hasCostLast = await hasColumn(tx, "products", "cost_last");
    const hasPackagingCost = await hasColumn(tx, "products", "packaging_cost");
    // Tolerancia a migraciones sin aplicar: `pack_size` y `unit` se consultan
    // sólo si existen. Sin la columna, el producto se comporta como unidad.
    const hasPackSize = await hasColumn(tx, "products", "pack_size");
    // Exclusión del descuento manual (migrate-product-manual-excluded.sql):
    // sin la columna, todo es elegible (comportamiento histórico).
    const hasManualExcluded = await hasColumn(tx, "products", "manual_discount_excluded");
    const hasUnit = await hasColumn(tx, "products", "unit");
    // IVA por producto (migrate-product-iva.sql): sin la columna no hay
    // snapshot y el ticket sale sin discriminar, como siempre.
    const hasIvaRate = await hasColumn(tx, "products", "iva_rate");
    hasIvaRateCol = hasIvaRate;
    const prodCols = [
      "id", "name", "price", "promo_price", "available", "cash_discount_excluded",
      ...(hasIvaRate ? ["iva_rate"] : []),
      ...(hasPackSize ? ["pack_size"] : []),
      ...(hasManualExcluded ? ["manual_discount_excluded"] : []),
      ...(hasUnit ? ["unit"] : []),
      ...(hasPackagePrice ? ["package_price"] : []),
      ...(hasCostLast ? ["cost_last"] : []),
      ...(hasPackagingCost ? ["packaging_cost"] : []),
    ].join(", ");
    products = await tx.query<ProductRow>(
      `SELECT ${prodCols} FROM products
       WHERE vendor_id = $1 AND id = ANY($2)`,
      [vendorId, [...productIds]]
    );
  }

  // Componentes de combos: se adjuntan al ProductRow como snapshot (para
  // stock/kardex y desglose del ticket). Guard con to_regclass (nunca lanza):
  // un try/catch NO basta acá — si la tabla no existe el SELECT aborta la
  // transacción y toda query posterior muere con 25P02 (el cobro de
  // mostrador dejó de andar por exactamente esto, 17/10/2026).
  if (await hasTable(tx, "combo_items")) {
    const crows = await tx.query<{ combo_product_id: string; member_product_id: string; qty: number }>(
      `SELECT combo_product_id, member_product_id, qty FROM combo_items WHERE vendor_id = $1 AND combo_product_id = ANY($2)`,
      [vendorId, [...productIds]]
    );
    const mrows = crows.length > 0
      ? await tx.query<{ id: string; name: string; price: number }>(
          `SELECT id, name, price FROM products WHERE vendor_id = $1 AND id = ANY($2)`,
          [vendorId, [...new Set(crows.map((c) => c.member_product_id))]]
        )
      : [];
    const mById = new Map(mrows.map((m) => [m.id, m]));
    const byCombo = new Map<string, { product_id: string; name: string; qty: number }[]>();
    for (const c of crows) {
      const cp = String(c.combo_product_id);
      const m = mById.get(String(c.member_product_id));
      if (!m) continue;
      if (!byCombo.has(cp)) byCombo.set(cp, []);
      byCombo.get(cp)!.push({ product_id: String(c.member_product_id), name: String(m.name), qty: Math.max(1, Math.round(Number(c.qty) || 1)) });
    }
    // Variantes de los componentes (armado por unidad): solo si algún combo
    // tiene componentes que se venden por variante. Mapea member → variantes
    // del MISMO vendor (para validar y para saber si la pieza exige elección).
    const memberIds = [...new Set(crows.map((c) => String(c.member_product_id)))];
    let mvRows: { id: string; product_id: string; color: string | null; talle: string | null }[] = [];
    if (memberIds.length > 0) {
      // Sin try/catch: si esta query falla la tx ya está abortada y un catch
      // convertiría el error real en 25P02 ("current transaction is aborted").
      mvRows = await tx.query(
        `SELECT pv.id, pv.product_id, pv.color, pv.talle
         FROM product_variants pv INNER JOIN products p ON p.id = pv.product_id
         WHERE p.vendor_id = $1 AND pv.product_id = ANY($2)`,
        [vendorId, memberIds]
      );
    }
    for (const p of products) {
      const members = byCombo.get(String(p.id));
      if (members && members.length > 0) {
        (p as any).combo_members = members;
        (p as any)._comboDefs = members;
        (p as any)._comboVariants = mvRows.filter((v) => members.some((m) => m.product_id === v.product_id));
      }
    }
  }

  const productById = new Map(products.map((p) => [p.id, p]));
  const variantById = new Map(variants.map((v) => [v.id, v]));

  // Mapa product_id -> label -> { diferencia, total, promo, modo } (desde
  // modifier_groups.options JSONB). En modo "total" la opción vale su precio
  // final y el aporte = total − base (igual que el cliente). Si dos grupos
  // comparten etiqueta, gana la entrada total (más específica).
  // Tolerante a migración de price_mode sin aplicar (todo diferencia).
  // La promo vive en el JSONB: sin migración (ausente = sin promo).
  type ModEntry = { mod: number; total: number | null; promo: number | null; isTotal: boolean };
  let modifierMap = new Map<string, Map<string, ModEntry>>();
  // Reglas por producto: grupo -> { required, max, min, labels } para validar
  // cantidades (caso heladería: "Gustos" min 2 / max 2 en el 1/4 kg).
  type GroupRule = { name: string; required: boolean; max: number; min: number | null; labels: Set<string> };
  let rulesByProduct = new Map<string, GroupRule[]>();
  // Gustos pausados (available === false): se rechazan como no disponibles.
  let unavailableByProduct = new Map<string, Set<string>>();
  if (productIds.size) {
    let modRows: { product_id: string; options: { label?: string; price_mod?: number; price_total?: number | null; promo?: number | null }[]; price_mode?: string | null; max_selections?: number }[] = [];
    // Chequeo de columna ANTES (information_schema nunca lanza): un catch con
    // reintento dentro de la tx la aborta y todo lo posterior muere con 25P02.
    const hasPriceMode = await hasColumn(tx, "modifier_groups", "price_mode");
    modRows = hasPriceMode
      ? await tx.query(
          `SELECT l.product_id, g.options, g.price_mode, g.max_selections
           FROM product_modifier_links l
           JOIN modifier_groups g ON g.id = l.group_id
           WHERE l.product_id = ANY($1)`,
          [[...productIds]]
        )
      : await tx.query(
          `SELECT l.product_id, g.options
           FROM product_modifier_links l
           JOIN modifier_groups g ON g.id = l.group_id
           WHERE l.product_id = ANY($1)`,
          [[...productIds]]
        );
    modifierMap = new Map();
    for (const row of modRows) {
      const opts = Array.isArray(row.options) ? row.options : [];
      const rowTotal = row.price_mode === "total" && Math.floor(Number(row.max_selections)) === 1;
      let inner = modifierMap.get(row.product_id);
      if (!inner) {
        inner = new Map();
        modifierMap.set(row.product_id, inner);
      }
      for (const o of opts) {
        const label = String(o?.label ?? "").trim();
        if (!label) continue;
        const t = Number(o?.price_total);
        const p = Number(o?.promo);
        const normal = rowTotal && Number.isFinite(t) && t >= 0 ? t : Number(o?.price_mod ?? 0) || 0;
        const entry: ModEntry = {
          mod: Number(o?.price_mod ?? 0) || 0,
          total: Number.isFinite(t) && t >= 0 ? t : null,
          promo: Number.isFinite(p) && p >= 0 && p < normal ? p : null,
          isTotal: rowTotal,
        };
        const prev = inner.get(label);
        // Ante colisión de etiquetas entre grupos, gana la total (más específica).
        if (!prev || (entry.isTotal && !prev.isTotal)) inner.set(label, entry);
      }
    }
    // Reglas de cantidad por grupo (efectivas: override por link si existe).
    // El helper cae por nivel de migración solo (columna inexistente).
    const ruleRows: EffectiveModifierRow[] = await queryEffectiveModifiers(
      <T extends Record<string, unknown>>(sql: string, params: unknown[]) => tx.query<T>(sql, params),
      [...productIds]
    );
    rulesByProduct = new Map();
    unavailableByProduct = new Map();
    for (const r of ruleRows || []) {
      const labels = new Set<string>();
      for (const o of Array.isArray(r.options) ? r.options : []) {
        const label = String(o?.label ?? "").trim();
        if (!label) continue;
        labels.add(label);
        if (o?.available === false) {
          let un = unavailableByProduct.get(r.product_id);
          if (!un) {
            un = new Set();
            unavailableByProduct.set(r.product_id, un);
          }
          un.add(label);
        }
      }
      const list = rulesByProduct.get(r.product_id) || [];
      list.push({
        name: String(r.group_name || ""),
        required: r.required === true,
        max: Math.max(1, Math.floor(Number(r.max_selections)) || 1),
        min: r.min_selections == null ? null : Math.max(0, Math.floor(Number(r.min_selections)) || 0),
        labels,
      });
      rulesByProduct.set(r.product_id, list);
    }
  }

  type StagedLine = {
    product: ProductRow;
    variant?: VariantRow;
    /** Unidad sin mods (full precision en packs: packPrice/pack). Solo display/referencia. */
    unitBase: number;
    /** Mods POR UNIDAD sumados. */
    modsPerUnit: number;
    /** Total de la línea sin descuentos (pack-native: packPrice×packs + mods×qty). */
    lineGross: number;
    qtySafe: number;
    labels: string[];
    hasPromo: boolean;
    /** Excluido permanente del descuento manual del mostrador (producto). */
    manualExcluded: boolean;
    /** Tamaño del pack (1 = por unidad). */
    pack: number;
  };

  const staged: StagedLine[] = [];
  const outItems: OrderItem[] = [];
  let subtotal = 0;
  // Descuento por promo (precio de lista − precio promocional) de todas las
  // líneas. Se persiste en `orders.promo_discount` para que los totales (Caja,
  // Estadísticas, Reportes) puedan discriminar el concepto: antes la promo se
  // cocinaba dentro del precio y era invisible en cualquier agregado.
  let promoDiscount = 0;

  // Reglas de peso del comercio (múltiplo + mínimo; tolerante a migración sin
  // aplicar: cualquier fallo = libre, como hasta hoy). Solo aplican a los
  // pedidos del cliente: el comercio editando el peso real manda la balanza.
  const weightRules: WeightRules = opts.skipWeightRules
    ? { step: 0, min: 0 }
    : await (async () => {
        // Chequeo de columnas ANTES: la consulta weight_step_kg/weight_min_kg
        // falla si migrate-weight-step.sql no está aplicada, y un catch acá
        // dejaría la tx abortada (25P02 en toda query posterior).
        const hasStep = await hasColumn(tx, "vendors", "weight_step_kg");
        const hasMin = await hasColumn(tx, "vendors", "weight_min_kg");
        if (!hasStep || !hasMin) return { step: 0, min: 0 };
        const row = await tx.query<{ weight_step_kg: number | null; weight_min_kg: number | null }>(
          `SELECT weight_step_kg, weight_min_kg FROM vendors WHERE id = $1 LIMIT 1`,
          [vendorId]
        );
        return readWeightRules(row[0]?.weight_step_kg, row[0]?.weight_min_kg);
      })();

  for (const it of opts.items) {
    if (!it) continue;

    const qty = Number(it.qty);
    // Por peso: kilos decimales (0 < kg <= 99), sin piso entero ni pack.
    // Paquete online (envasado): cantidad entera como unidad, precio package_price.
    const isPackage = !it.variantId && (it as any)?.package === true;
    const isKg =
      !isPackage && !it.variantId && (productById.get(String(it.offerId)) as any)?.unit === "kg";
    const kgName = (productById.get(String(it.offerId)) as any)?.name || "el producto";
    const qtySafe = isKg
      ? Number.isFinite(qty) && qty > 0 && qty <= 99
        ? (() => {
            if (opts.skipWeightRules) return Math.round(qty * 1000) / 1000;
            const err = weightError(qty, weightRules, kgName);
            if (err) throw new PricingError(err);
            return Math.round(qty * 1000) / 1000;
          })()
        : (() => { throw new PricingError(`Indicá el peso en kilos de "${kgName}".`); })()
      : Number.isFinite(qty) ? Math.min(99, Math.max(1, Math.floor(qty))) : 1;

    let product: ProductRow | undefined;
    let variant: VariantRow | undefined;

    if (it.variantId) {
      variant = variantById.get(String(it.variantId));
      if (variant) product = productById.get(variant.product_id);
    }
    if (!variant && it.offerId) {
      product = productById.get(String(it.offerId));
    }

    if (!product) {
      throw new PricingError(`Uno de los productos ya no está disponible (se actualizó el menú).`);
    }

    if (product.available === false) {
      throw new PricingError(`"${product.name}" ya no está disponible.`);
    }

    // Unidad base: promo de variante > promo de producto > precio.
    let unitPrice: number;
    // Precio de LISTA de la misma unidad (sin promo): la diferencia contra
    // `unitPrice` es el descuento por promo de la línea (antes la promo se
    // cocinaba dentro del precio y no quedaba discriminada en ningún lado).
    let unitList: number;
    if (variant) {
      unitPrice = variant.promo != null ? Number(variant.promo) : Number(variant.price);
      unitList = Number(variant.price);
    } else if (isPackage) {
      // Envasado online: el paquete tiene precio fijo propio (package_price).
      const pp = (product as any)?.package_price;
      if (String((product as any)?.unit || "") !== "kg") {
        throw new PricingError(`"${product.name}" no se vende por paquete.`);
      }
      if (pp == null || !Number.isFinite(Number(pp))) {
        throw new PricingError(`"${product.name}" no tiene precio de paquete online.`);
      }
      unitPrice = Number(pp);
      unitList = unitPrice; // el paquete no tiene promo: sin descuento
    } else {
      unitPrice = product.promo_price != null ? Number(product.promo_price) : Number(product.price);
      unitList = Number(product.price);
    }

    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new PricingError(`"Precio inválido en "${product.name}".`);
    }

    // Packs: si el producto se vende de a N (ej: sandwiches de miga x6), la
    // cantidad tiene que ser múltiplo de N y el precio del catálogo es del
    // PAQUETE. Regla de oro: la plata se calcula desde el PACK (packPrice ×
    // cantidad de packs), NUNCA sumando unidades redondeadas (11500/6 =
    // 1916,67 → 6×1916,67 = 11500,02 ≠ 11500).
    const pack =
      isKg || variant || !Number.isInteger(Number(product.pack_size)) || Number(product.pack_size) < 2
        ? 1
        : Math.floor(Number(product.pack_size));
    if (pack > 1 && qtySafe % pack !== 0) {
      throw new PricingError(
        `"${product.name}" se vende de a ${pack} unidades. Elegí una cantidad múltiplo de ${pack}.`
      );
    }
    // packPrice = precio del paquete entero (con promo si aplica), sin mods.
    const packPrice = pack > 1 ? unitPrice : 0;

    // Modificadores: solo se aplican los que el producto hoy tiene definidos
    // y con el precio actual del catálogo (no del cliente).
    // Acepta strings ("Chocolate") u objetos {label, group} del carrito.
    const picked: { label: string; group: string | null }[] = Array.isArray(it.modifiers)
      ? (it.modifiers as unknown[])
          .map((m) => {
            if (typeof m === "string") return { label: m.trim(), group: null as string | null };
            if (m && typeof m === "object") {
              const o = m as Record<string, unknown>;
              const label = String(o.label ?? o.name ?? "").trim();
              const group = o.group != null && String(o.group).trim() ? String(o.group).trim() : null;
              return { label, group };
            }
            return { label: "", group: null as string | null };
          })
          .filter((p) => p.label !== "")
          .slice(0, 10)
      : [];
    const labels = picked.map((p) => p.label);

    // Labels sintéticos de variante (Color/Talle del selector online): el precio
    // ya vive en la variante, así que no se precian ni se validan contra los
    // grupos reales del producto (antes un producto sin grupos Color/Talle
    // propios 400eaba en todo checkout con variantes). Se tolera también el
    // formato legacy de strings que no reconoce el valor exacto del talle/color.
    const variantDimGroups = new Set(["color", "talle"]);
    const variantDimLabels = variant
      ? [variant.color, variant.talle]
          .filter(Boolean)
          .map((s) => String(s).toLowerCase())
      : [];

    let modsPerUnit = 0;
    // Aporte de los modificadores a precio de lista (sin promo): para medir el
    // descuento por promo de las opciones.
    let modsListPerUnit = 0;
    let hasModPromo = false;
    if (labels.length > 0) {
      const modsForProduct = modifierMap.get(product.id);
      const unavailable = unavailableByProduct.get(product.id);
      // Base por unidad para el aporte en modo total (pack: precio/paquete ÷ N).
      const modBase = pack > 1 ? packPrice / pack : unitPrice;
      for (const p of picked) {
        const label = p.label;
        if (
          variant &&
          (variantDimGroups.has((p.group || "").toLowerCase()) ||
            variantDimLabels.includes(label.toLowerCase()))
        ) {
          continue;
        }
        if (unavailable?.has(label)) {
          throw new PricingError(`"${label}" no está disponible por el momento en "${product.name}".`);
        }
        const entry = modsForProduct?.get(label);
        if (entry == null) {
          throw new PricingError(`Modificador "${label}" no existe más en "${product.name}".`);
        }
        // Efectivo de la opción (promo o normal) y aporte según modo.
        const effective = entry.promo ?? (entry.isTotal ? (entry.total ?? entry.mod) : entry.mod);
        if (entry.promo != null) hasModPromo = true;
        modsPerUnit += entry.isTotal ? effective - modBase : effective;
        // Mismo aporte a precio de lista (modBase lista = unitList: en packs el
        // precio del paquete ES el precio unitario).
        const listValue = entry.isTotal ? (entry.total ?? entry.mod) : entry.mod;
        modsListPerUnit += entry.isTotal ? listValue - unitList : listValue;
      }
    }

    // Cantidades por grupo (min/max/obligatorio). Solo rechaza pedidos que la
    // UI honesta nunca emite (el cliente ya lo valida); cierra el bypass por
    // request directo. Con datos legacy (sin min) el comportamiento no cambia.
    const rules = rulesByProduct.get(product.id) || [];
    if (rules.length > 0) {
      for (const rule of rules) {
        let count = 0;
        for (const p of picked) {
          if (p.group) {
            if (p.group === rule.name) count++;
          } else if (rule.labels.has(p.label)) {
            count++;
          }
        }
        const need = rule.required ? Math.max(1, rule.min ?? 1) : 0;
        if (count < need) {
          throw new PricingError(
            `"${product.name}": en "${rule.name || "opciones"}" elegí al menos ${need} (elegiste ${count}).`
          );
        }
        if (count > rule.max) {
          throw new PricingError(
            `"${product.name}": en "${rule.name || "opciones"}" podés elegir hasta ${rule.max} (elegiste ${count}).`
          );
        }
      }
    }

    // Bruto de la línea (sin descuentos). En packs se computa pack-native.
    const lineGross =
      pack > 1
        ? round2(round2(packPrice * (qtySafe / pack)) + round2(modsPerUnit * qtySafe))
        : round2(round2(unitPrice + modsPerUnit) * qtySafe);
    // La misma línea a precio de lista: la diferencia es el descuento por
    // promo (producto, variante u opciones). Nunca negativo.
    const lineList =
      pack > 1
        ? round2(round2(unitList * (qtySafe / pack)) + round2(modsListPerUnit * qtySafe))
        : round2(round2(unitList + modsListPerUnit) * qtySafe);
    promoDiscount += round2(Math.max(0, lineList - lineGross));
    subtotal += lineGross;

    // Una opción en promo marca el ítem en promo (sin cash, como el producto).
    const hasPromo = variant
      ? variant.promo != null
      : product.promo_price != null || hasModPromo;
    staged.push({
      product,
      variant,
      unitBase: pack > 1 ? packPrice / pack : unitPrice,
      modsPerUnit,
      lineGross,
      qtySafe,
      labels,
      hasPromo,
      manualExcluded: product.manual_discount_excluded === true,
      pack,
    });

    // Combo: snapshot de componentes. Con armado por unidad el cliente manda
    // las piezas elegidas (variantes); el server las valida SIEMPRE (nunca
    // confiar en lo que llega: ni pertenece ni cuadre = PricingError).
    let comboMembersOut: ComboMemberRow[] | undefined;
    const comboDefs = (product as any)._comboDefs as ComboDefRow[] | undefined;
    if (Array.isArray(comboDefs) && comboDefs.length > 0) {
      const sel = Array.isArray(it.combo_members) || it.combo_members != null;
      const res = resolveComboMembers({
        defs: comboDefs,
        variantRows: ((product as any)._comboVariants || []) as ComboVariantRow[],
        comboName: product.name,
        selections: it.combo_members,
        sent: sel,
      });
      if (!res.ok) throw new PricingError(res.error);
      comboMembersOut = res.members;
    }

    // Snapshot de costo para el margen real (Fase D): costo unitario del
    // producto/variante al momento de la venta. Con paquete (envasado) el
    // costo es por paquete (cost_last del terminado = costo del lote/paquete).
    // Empaque por producto (migrate-product-packaging.sql): se suma al costo
    // del snapshot. En 'in_recipe' packaging_cost es 0 (ya está en el lote).
    const packCost = Number(product.packaging_cost) || 0;
    const itemCost =
      isPackage
        ? unitCostOf(product, packCost)
        : variant
          ? unitCostOf(variant, packCost) ?? unitCostOf(product, packCost)
          : unitCostOf(product, packCost);

    outItems.push({
      product_id: it.offerId ? String(it.offerId) : product.id,
      variant_id: variant ? variant.id : undefined,
      name: product.name,
      // Con pack: price = precio del paquete COMPLETO (mods incluidos),
      // y la línea se computa como price × (qty/pack) en orderLineTotal().
      price:
        pack > 1
          ? round2(packPrice + modsPerUnit * pack)
          : round2(unitPrice + modsPerUnit),
      qty: qtySafe,
      modifiers: labels.length ? labels : undefined,
      pack_size: pack > 1 ? pack : undefined,
      unit: isKg ? "kg" : undefined,
      // Combo: snapshot de componentes (para stock/kardex y desglose). El
      // combo en sí no tiene stock propio: los componentes sí. Con armado
      // por unidad cada entrada lleva su variante (color/talle incluidos).
      combo_members: comboMembersOut,
      package: isPackage ? true : undefined,
      // Fase D (margen real): snapshot del costo unitario al vender.
      cost: itemCost,
      // IVA discriminable: snapshot de la alícuota del producto al vender
      // (la variante/combo hereda la del producto). El precio ya la incluye;
      // solo se usa para el bloque de IVA del ticket. Sin columna = ausente.
      iva_rate: hasIvaRateCol ? normalizeIvaRate(product.iva_rate) : undefined,
    });
  }

  if (outItems.length === 0) {
    throw new PricingError("El pedido no tiene productos");
  }

  // Precios por volumen: agrupa líneas del mismo grupo (docena surtida) y
  // calcula el descuento a nivel pedido. Tolerante a tabla sin migrar.
  let volumeDiscount = 0;
  let volumeApplied: ResolvedPricing["volumeApplied"] = [];
  // Neto por línea tras volumen (por línea, no por unidad: es lo que evita
  // el drift de decimales con packs).
  const volumeNetLine = new Map<number, number>();
  const volumeNoCash = new Set<number>();
  if (await hasTable(tx, "volume_groups")) {
    // Sin try/catch alrededor de las queries: si fallan, la tx ya está
    // abortada y un catch convertiría el error real en 25P02 ("current
    // transaction is aborted…"), tumbando la venta entera. Solo el cálculo
    // en memoria (applyVolumePricing) tolera datos corruptos sin volumen.
    const gRows = await tx.query<{
      id: string;
      name: string;
      product_ids: string[];
      combine_promo: boolean;
      combine_cash: boolean;
      extras_mode: string;
    }>(
      `SELECT id, name, product_ids, combine_promo, combine_cash, extras_mode
       FROM volume_groups WHERE vendor_id = $1 AND active = true ORDER BY position ASC, created_at ASC`,
      [vendorId]
    );
      if (gRows.length > 0) {
        const tRows = await tx.query<{ group_id: string; min_qty: number; kind: string; value: number }>(
          `SELECT group_id, min_qty, kind, value FROM volume_tiers WHERE group_id = ANY($1)`,
          [gRows.map((g) => g.id)]
        );
        const tiersByGroup = new Map<
          string,
          { minQty: number; kind: "fixed_total" | "percent_off" | "unit_price"; value: number }[]
        >();
        for (const t of tRows) {
          if (t.kind !== "fixed_total" && t.kind !== "percent_off" && t.kind !== "unit_price") continue;
          const arr = tiersByGroup.get(t.group_id) || [];
          arr.push({ minQty: Number(t.min_qty), kind: t.kind, value: Number(t.value) });
          tiersByGroup.set(t.group_id, arr);
        }
        const volGroups: VolumeGroupInput[] = gRows
          .map((g) => ({
            id: g.id,
            name: g.name,
            productIds: Array.isArray(g.product_ids) ? g.product_ids.map(String) : [],
            active: true,
            combinePromo: g.combine_promo === true,
            combineCash: g.combine_cash === true,
            extrasIncluded: g.extras_mode === "included",
            tiers: tiersByGroup.get(g.id) || [],
            scale: (Array.isArray(g.product_ids) ? g.product_ids.map(String) : []).length > 0 &&
              (Array.isArray(g.product_ids) ? g.product_ids.map(String) : []).every(
                (id: string) => (productById.get(id) as any)?.unit === "kg"
              )
              ? 1000
              : 1,
          }))
          .filter((g) => g.productIds.length > 0 && g.tiers.length > 0);
        if (volGroups.length > 0) {
          const volLines: VolumeLineInput[] = staged.map((s) => {
            const rawList = Number(s.variant ? s.variant.price : s.product.price);
            const rawPromo = s.variant
              ? s.variant.promo != null ? Number(s.variant.promo) : null
              : s.product.promo_price != null ? Number(s.product.promo_price) : null;
            // Con pack el volumen trabaja con la unidad FULL PRECISION (sin
            // redondeo intermedio): es lo que hace que 11500/6 × 6 = 11500.
            const listUnit = s.pack > 1 ? rawList / s.pack : rawList;
            const promoUnit = s.pack > 1 && rawPromo != null ? rawPromo / s.pack : rawPromo;
            return {
              offerId: s.product.id,
              qty: s.qtySafe,
              listUnit,
              promoUnit,
              modsUnit: s.modsPerUnit,
              refUnit: s.lineGross / s.qtySafe,
              hasPromo: s.hasPromo,
              excluded: s.product.cash_discount_excluded,
            };
          });
          // Solo el cálculo en memoria tolera datos corruptos: se sigue sin
          // volumen. No hay SQL acá, así que no toca ni aborta la tx.
          try {
            const vol = applyVolumePricing(volLines, volGroups);
            volumeDiscount = vol.volumeDiscount;
            volumeApplied = vol.applied.map((a) => ({ groupName: a.groupName, label: a.label, qty: a.qty }));
            vol.lines.forEach((l, i) => {
              if (l.netTotal !== l.grossTotal) {
                volumeNetLine.set(i, l.netTotal);
              }
              if (!l.cashEligible) volumeNoCash.add(i);
            });
          } catch {
            volumeDiscount = 0;
            volumeApplied = [];
            volumeNetLine.clear();
            volumeNoCash.clear();
          }
        }
      }
  }

  // Base del descuento manual del mostrador: neto post-volumen de las líneas
  // NO excluidas (flag permanente por producto). Las excluidas se agrupan por
  // producto para el snapshot del pedido/ticket (trazabilidad). Sin volumen
  // el neto de la línea es su bruto, igual que el espejo del mostrador.
  let manualEligibleSubtotal = 0;
  const manualExcludedByProduct = new Map<string, { productId: string; name: string; amount: number }>();
  staged.forEach((s, i) => {
    const lineNet = volumeNetLine.get(i) ?? s.lineGross;
    if (s.manualExcluded) {
      const prev = manualExcludedByProduct.get(s.product.id);
      if (prev) prev.amount = round2(prev.amount + lineNet);
      else manualExcludedByProduct.set(s.product.id, { productId: s.product.id, name: s.product.name, amount: round2(lineNet) });
    } else {
      manualEligibleSubtotal = round2(manualEligibleSubtotal + lineNet);
    }
  });
  const manualExcludedLines = [...manualExcludedByProduct.values()];

  // Descuento en efectivo: % sobre la NETO DE LA LÍNEA elegible (pack-native,
  // sin redondeo por unidad). En líneas con volumen + combine_cash corre sobre
  // el neto del grupo; con volumen sin combine queda excluido.
  let cashDiscount = 0;
  if (cashActive) {
    staged.forEach((s, i) => {
      if (volumeNoCash.has(i)) return;
      if (!cashAppliesToItem({ hasPromo: s.hasPromo, excluded: s.product.cash_discount_excluded })) return;
      const lineNet = volumeNetLine.get(i) ?? s.lineGross;
      cashDiscount += round2(lineNet - round2(lineNet * (1 - cashPct / 100)));
    });
  }

  // Envío por zona (helper único web + mostrador). Sin selección explícita
  // se preserva el comportamiento histórico: delivery → fee base, pickup → 0.
  const isDelivery = method === "delivery";
  const selection: DeliverySelection =
    opts.deliverySelection ||
    (isDelivery ? { kind: "in_area" } : { kind: "pickup" });
  // El volumen es precio real: el neto cuenta para el envío gratis
  // (el cash, en cambio, es medio de pago y no afecta el umbral).
  const netSubtotal = round2(subtotal - volumeDiscount);
  const resolvedDelivery = resolveDeliveryFee({
    mode: normalizeDeliveryMode(opts.deliveryMode),
    baseFee: opts.deliveryFee,
    freeMin: opts.freeDeliveryMin,
    zones: opts.deliveryZones || [],
    extendedZones: opts.extendedZones || [],
    selection,
    netSubtotal,
    allowManual: opts.deliveryAllowManual === true,
  });
  const deliveryFee = resolvedDelivery.fee;

  // Los descuentos van solo sobre productos (nunca sobre el envío).
  cashDiscount = round2(Math.min(cashDiscount, netSubtotal));
  volumeDiscount = round2(Math.min(volumeDiscount, subtotal));

  return {
    items: outItems,
    subtotal: round2(subtotal),
    deliveryFee: round2(deliveryFee),
    deliveryZoneId: resolvedDelivery.zoneId,
    deliveryZoneName: resolvedDelivery.zoneName,
    deliveryOutOfArea: resolvedDelivery.outOfArea,
    deliveryFreeShipping: resolvedDelivery.freeShipping,
    total: round2(subtotal - volumeDiscount - cashDiscount + deliveryFee),
    cashDiscount,
    cashPct: cashActive ? cashPct : 0,
    volumeDiscount,
    promoDiscount: round2(promoDiscount),
    manualEligibleSubtotal,
    manualExcludedLines,
    volumeApplied,
  };
}
