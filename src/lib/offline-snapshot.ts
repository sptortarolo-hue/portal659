"use client";

/**
 * Snapshots offline que se guardan desde el DASHBOARD (v20).
 *
 * Hasta ahora el catálogo y las mesas para operar sin red se guardaban
 * recién cuando se abrían las pestañas Mostrador o Mesas (cada una tiene
 * su propio fetch). Un comercio que solo miraba Pedidos no tenía nada
 * guardado: al cortarse la conexión, el Mostrador arrancaba vacío y al
 * cobrar decía "sin datos guardados de este comercio".
 *
 * Acá se guardan con la MISMA carga que hace el panel al abrir: con haber
 * entrado una vez con internet ya alcanza para vender offline después.
 *
 * El mapeo espeja el de Mostrador (src/components/vendor/mostrador.tsx —
 * "mapeo del catálogo en UNA pasada"): una sola pasada O(n) con Set de ids
 * + mapa de hijos por padre, y la proyección liviana del snapshot (sin
 * descripción: con catálogos grandes el producto completo pesaba cientos de
 * KB por producto). `check-offline-sw.mjs` verifica que no se desincronicen.
 */

import { normalizeCashPct } from "./cash-discount";
import { payloadBoxKey } from "./cash-offline";
import {
  getCashSnapshot,
  saveCashSnapshot,
  saveCatalogSnapshot,
  saveTablesSnapshot,
  type CashSnapshot,
  type CashSnapshotPayload,
} from "./offline-db";

/** Productos raíz con sus modificadores y presentaciones (forma de Mostrador). */
export function mapCatalogForOffline(
  offers: any[],
  modifiersByProduct: Record<string, any[]>
): any[] {
  const modsMap = modifiersByProduct || {};
  const offerIds = new Set<any>();
  const childrenByParent = new Map<any, any[]>();
  for (const o of offers) {
    if (!o) continue;
    offerIds.add(o?.id);
    const pid = o?.parent_id;
    if (pid == null || o.available === false) continue;
    const list = childrenByParent.get(pid);
    if (list) list.push(o);
    else childrenByParent.set(pid, [o]);
  }
  return offers
    .filter(
      (o: any) =>
        (o.available !== false || Number(o.price) === 0) &&
        !(o.parent_id != null && offerIds.has(o.parent_id))
    )
    .map((o: any) => {
      const pres = childrenByParent.get(o.id) || [];
      return { ...o, modifiers: modsMap[o.id] || [], presentations: pres.length > 0 ? pres : undefined };
    });
}

/**
 * Proyección liviana para el snapshot: SOLO los campos que consumen
 * Mostrador/Mesas. Las presentaciones se guardan COMPLETAS (son pocas y el
 * selector necesita stock / stock_control / presentation_qty).
 */
export function slimProductsForSnapshot(mapped: any[]): any[] {
  return mapped.map((p: any) => ({
    id: p.id,
    name: p.name,
    price: p.price,
    promo_price: p.promo_price ?? null,
    image_url: p.image_url ?? null,
    category: p.category ?? null,
    available: p.available,
    requires_prep: p.requires_prep,
    cash_discount_excluded: p.cash_discount_excluded,
    manual_discount_excluded: p.manual_discount_excluded,
    iva_rate: p.iva_rate ?? null,
    pack_size: p.pack_size ?? null,
    has_variants: p.has_variants,
    unit: p.unit ?? null,
    sku: p.sku ?? null,
    scale_plu: p.scale_plu ?? null,
    ...(Array.isArray(p.presentations) && p.presentations.length > 0
      ? { presentations: p.presentations }
      : {}),
  }));
}

export type CatalogLoadData = {
  offers: any[] | undefined;
  modifiersByProduct: Record<string, any[]> | undefined;
  comboItemsByProduct: Record<string, any[]> | undefined;
  variants: any[] | undefined;
  cashPct: number;
  vertical: string | null;
  scaleLabelConfig: Record<string, any> | null;
};

/** Guarda el catálogo para operar offline (fire-and-forget: nunca rompe la carga). */
export function saveCatalogFromDashboardLoad(vendorId: string, d: CatalogLoadData): void {
  if (!vendorId || !Array.isArray(d.offers)) return;
  const mapped = mapCatalogForOffline(d.offers, d.modifiersByProduct || {});
  if (mapped.length === 0) return;
  saveCatalogSnapshot(vendorId, {
    products: slimProductsForSnapshot(mapped),
    categories: [],
    modifiersByProduct: d.modifiersByProduct || {},
    variantsMap: ((d.variants || []) as any[]).reduce<Record<string, any[]>>((acc, v) => {
      if (v?.product_id) (acc[v.product_id] ||= []).push(v);
      return acc;
    }, {}),
    combos: d.comboItemsByProduct || {},
    cashPct: d.cashPct,
    vertical: d.vertical,
    scaleLabelConfig: d.scaleLabelConfig ?? null,
  }).catch(() => {});
}

/** Guarda mesas + cuentas abiertas para operar offline (fire-and-forget). */
export function saveTablesFromDashboardLoad(
  vendorId: string,
  d: { tables: any[] | undefined; orders: any[] | undefined; cashPct: number }
): void {
  if (!vendorId) return;
  if (!Array.isArray(d.tables) && !Array.isArray(d.orders)) return;
  saveTablesSnapshot(vendorId, {
    tables: d.tables || [],
    orders: d.orders || [],
    cashPct: d.cashPct,
  }).catch(() => {});
}

/**
 * Guarda la respuesta de GET /api/vendor/cash-closing para operar la Caja
 * sin red. Se guarda bajo la caja PEDIDA por este dispositivo y bajo la
 * que resolvió el servidor (default del comercio): cada equipo conserva
 * el snapshot de SU caja activa y nunca se cruza con la de otro puesto.
 */
export function saveCashFromResponse(
  vendorId: string,
  requestedBoxKey: string,
  payload: CashSnapshotPayload | null | undefined
): void {
  if (!vendorId || !payload?.summary) return;
  const keys = new Set([requestedBoxKey, payloadBoxKey(payload)]);
  for (const key of keys) {
    saveCashSnapshot(vendorId, key, payload).catch(() => {});
  }
}

/** Snapshot de ESTA caja (sin fallback a otra: el resumen no es intercambiable). */
export function loadCashSnapshotFor(
  vendorId: string,
  requestedBoxKey: string
): Promise<CashSnapshot | null> {
  return getCashSnapshot(vendorId, requestedBoxKey);
}

/** % de descuento en efectivo normalizado, desde la fila del comercio. */
export function cashPctFromVendor(vendor: any): number {
  return normalizeCashPct(vendor?.cash_discount_pct);
}