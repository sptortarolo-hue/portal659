import { NextResponse } from "next/server";
import { withRateLimit } from "@/lib/api-wrapper";
import { withTransaction, queryMany, queryOne, hasColumn } from "@/lib/db";
import { sendPushToUser } from "@/lib/push";
import { resolveOrderPricing, PricingError, type IncomingOrderItem } from "@/lib/pricing";
import { nextOrderNumber } from "@/lib/order-number";
import { resolveVendorPlan, type EffectivePlan } from "@/lib/plans";
import type { Plan, Vendor } from "@/types/database";
import { isStoreOpen } from "@/lib/open-hours";
import { toE164 } from "@/lib/phone";
import {
  loadVendorBySlug, loadMxConfig, loadMxProductOverrides, validateMxTable, mxTablesReady, mxRequireMigration,
} from "@/lib/menu-experience-server";
import { mxVerticalEnabled } from "@/lib/menu-experience";
import { randomBytes } from "crypto";

export const dynamic = "force-dynamic";

/**
 * F8 — ordering MESA público para MENU EXPERIENCE. La Carta QR es sólo para
 * mesas del salón: no reusa `POST /api/orders` (canal app) ni el mostrador del
 * POS. `resolveOrderPricing` server; `tables.id + vendor_id` con token;
 * `mx.orderingMethods.mesa` + `can('mesas')`. Consistente con mesa actual:
 * NO reserva stock (se descuenta al cerrar la mesa `tables/[id]/close`).
 */
export const POST = withRateLimit(async (request: Request) => {
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "JSON inválido" }, { status: 400 }); }

  const slug = typeof body.vendorSlug === "string" ? body.vendorSlug : (typeof body.slug === "string" ? body.slug : null);
  const tableId = typeof body.tableId === "string" ? body.tableId : (typeof body.table === "string" ? body.table : (typeof body.mesa === "string" ? body.mesa : null));
  // Alcance cerrado: la Carta QR vende sólo en mesas del salón. El mostrador
  // se opera desde el POS, no desde el QR.
  if (body.mode === "mostrador") {
    return NextResponse.json({ error: "La Carta QR es sólo para mesas del salón. El mostrador se usa desde el POS." }, { status: 403 });
  }
  const mode = "mesa" as const;
  if (!slug) return NextResponse.json({ error: "Falta comercio" }, { status: 400 });
  if (!tableId) return NextResponse.json({ error: "Falta mesa" }, { status: 400 });

  const vendor = await loadVendorBySlug(slug);
  if (!vendor) return NextResponse.json({ error: "Comercio no encontrado" }, { status: 404 });

  if (!(await mxTablesReady())) { try { mxRequireMigration(); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 503 }); } }

  const v = vendor as unknown as Vendor;
  if (!mxVerticalEnabled(vendor.vertical as string | null)) return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 403 });
  const mx = await loadMxConfig(vendor.id, (vendor.vertical as string | null) ?? null);
  if (!mx.published || !mx.enabled) return NextResponse.json({ error: "MENU EXPERIENCE no está publicado" }, { status: 403 });
  if (mx.mode === "menu_only") return NextResponse.json({ error: "Pedidos no habilitados" }, { status: 403 });
  if (!mx.orderingMethods.mesa) return NextResponse.json({ error: "Mesa no habilitada" }, { status: 403 });

  const plans = await queryMany<Plan>(`SELECT * FROM plans ORDER BY sort ASC`).catch(() => [] as Plan[]);
  const plan = resolveVendorPlan(v, plans || []) as EffectivePlan;
  if (!plan.can("mesas")) return NextResponse.json({ error: "Las mesas forman parte del plan Gestión integral" }, { status: 403 });
  // Pedido de mesa = servicio en el salón, no venta online: no depende de
  // `accepts_online_orders`.
  const orderingHours = mx.hoursOverride ?? (vendor.hours as string | null) ?? null;
  if (!isStoreOpen({ hours: orderingHours, open_override: (vendor.open_override as boolean | null) ?? null }) && (vendor as { accept_orders_when_closed?: boolean }).accept_orders_when_closed !== true) {
    return NextResponse.json({ error: "El comercio está cerrado en este momento." }, { status: 409 });
  }

  const tableToken = typeof body.tableToken === "string" ? body.tableToken : (typeof body.table_token === "string" ? body.table_token : null);
  const table = mode === "mesa" ? await validateMxTable(vendor.id, tableId, tableToken) : null;
  if (mode === "mesa" && !table) return NextResponse.json({ error: "Mesa no encontrada" }, { status: 404 });

  const items = Array.isArray(body.items) ? (body.items as IncomingOrderItem[]) : [];
  if (items.length === 0) return NextResponse.json({ error: "El pedido no tiene productos" }, { status: 400 });

  // La carta oculta productos a elección del comercio (`hidden_in_mx`): el
  // pedido no puede colarse por la API con un ítem que ya no está en el menú.
  const mxOverrides = await loadMxProductOverrides(vendor.id);
  const hiddenItem = items.find(
    (it) => it && typeof it.offerId === "string" && mxOverrides[it.offerId]?.hiddenInMx === true
  );
  if (hiddenItem) {
    return NextResponse.json(
      { error: "Un producto del pedido ya no está en el menú. Refrescá la carta y volvé a intentar." },
      { status: 400 }
    );
  }

  // Idempotencia "doble toque" (migrate-offline-sync.sql: orders.client_key).
  // Tolerante a la migración sin aplicar: sin columna o sin key no hay dedup.
  const clientKeyRaw = typeof body.clientKey === "string" ? body.clientKey
    : (typeof body.client_key === "string" ? body.client_key : null);
  const clientKey = clientKeyRaw && clientKeyRaw.trim() ? clientKeyRaw.trim().slice(0, 128) : null;
  let hasClientKeyCol = false;
  let existing: { id: string; total: number | string; pickup_number: number | null; track_token: string | null } | undefined;
  if (clientKey) {
    const col = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns
         WHERE table_name = 'orders' AND column_name = 'client_key') AS exists`
    ).catch(() => null);
    hasClientKeyCol = col?.exists === true;
    if (hasClientKeyCol) {
      existing = await queryOne<{ id: string; total: number | string; pickup_number: number | null; track_token: string | null }>(
        `SELECT id, total, pickup_number, track_token FROM orders
          WHERE vendor_id = $1 AND client_key = $2 LIMIT 1`,
        [vendor.id, clientKey]
      );
      if (existing) {
        // Reintento: mismo pedido, misma respuesta. Nunca un segundo pedido.
        return NextResponse.json({
          ok: true, dedup: true, orderId: existing.id, total: Number(existing.total),
          pickupNumber: existing.pickup_number, trackToken: existing.track_token,
          orderNumber: String(existing.pickup_number ?? ""), channel: mode,
          table: table ? { id: table.id, name: table.name } : null,
        });
      }
    }
  }

  const customerName = typeof body.customerName === "string" && body.customerName.trim() ? body.customerName.trim() : (table?.name ?? String(vendor.store_name ?? "Mostrador"));
  const rawPhone = typeof body.customerPhone === "string" ? body.customerPhone : "";
  // Teléfono REAL del cliente (para CRM): nunca el WhatsApp del comercio.
  const realCustomerPhone = rawPhone ? toE164(rawPhone) : null;
  const customerPhone = realCustomerPhone ?? (vendor.whatsapp ? String(vendor.whatsapp) : "");
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : null;
  const paymentMethod = typeof body.paymentMethod === "string" && body.paymentMethod ? body.paymentMethod : "whatsapp";

  try {
    const out = await withTransaction(async (tx) => {
      const pricing = await resolveOrderPricing({
        tx, vendorId: vendor.id, items, method: "pickup",
        deliverySelection: { kind: "pickup" }, paymentMethod,
        cashDiscountPct: (vendor.cash_discount_pct as number | null) ?? null,
      });

      // Stock: la mesa NO reserva (descuenta al cerrar la mesa, como siempre).
      const pickupNumber = await nextOrderNumber(tx, vendor.id);
      const trackToken = randomBytes(16).toString("hex");

      // Descuentos persistidos (tolerante a migración sin aplicar): promo,
      // volumen, efectivo. Sin esto la Caja subcuenta estos pedidos.
      let nextParam = 12;
      const discCols: string[] = [];
      const discVals: string[] = [];
      const discParams: unknown[] = [];
      if (await hasColumn(tx, "orders", "cash_pct")) { discCols.push("cash_pct"); discVals.push(`$${nextParam++}`); discParams.push(pricing.cashPct); }
      if (await hasColumn(tx, "orders", "cash_discount")) { discCols.push("cash_discount"); discVals.push(`$${nextParam++}`); discParams.push(pricing.cashDiscount); }
      if (await hasColumn(tx, "orders", "promo_discount")) { discCols.push("promo_discount"); discVals.push(`$${nextParam++}`); discParams.push(pricing.promoDiscount); }
      if (await hasColumn(tx, "orders", "volume_discount")) { discCols.push("volume_discount"); discVals.push(`$${nextParam++}`); discParams.push(pricing.volumeDiscount); }
      const clientKeyCols = hasClientKeyCol && clientKey ? ", client_key" : "";
      const clientKeyVals = hasClientKeyCol && clientKey ? `, $${nextParam++}` : "";

      const order = await tx.queryOne<Record<string, unknown>>(
        `INSERT INTO orders
           (vendor_id, customer_name, customer_phone, customer_address, method, payment_method, items, total,
            status, notes, pickup_number, track_token, channel, table_id, is_preview${discCols.length ? ", " + discCols.join(", ") : ""}${clientKeyCols})
         VALUES ($1,$2,$3,NULL,'pickup',$4,$5::jsonb,$6,'new',$7,$8,$9,$10,$11,false${discVals.length ? ", " + discVals.join(",") : ""}${clientKeyVals})
         RETURNING *`,
        [vendor.id, customerName, customerPhone, paymentMethod, JSON.stringify(pricing.items), pricing.total, notes, pickupNumber, trackToken, mode, table?.id ?? null,
          ...discParams,
          ...(hasClientKeyCol && clientKey ? [clientKey] : [])]
      );
      if (!order) throw new Error("No se pudo crear el pedido");
      try { await tx.queryVoid(`INSERT INTO order_status_log (order_id, status) VALUES ($1,'new')`, [order.id]); } catch { /* tolerante */ }

      // Campana al dueño: el pedido de mesa tiene que sonar igual
      // que cualquier pedido (sin esto el mozo no se entera).
      const ownerId = typeof vendor.user_id === "string" ? vendor.user_id : null;
      if (ownerId) {
        const itemCount = pricing.items.reduce((n, i) => n + (Number(i.qty) || 1), 0);
        const paymentLabel = paymentMethod === "efectivo" ? "💵 Efectivo" : paymentMethod === "transferencia" ? "🏦 Transferencia" : "📱 Coordinar";
        const whereLabel = table ? ` · ${table.name}` : "";
        try {
          await tx.queryVoid(
            `INSERT INTO notifications (user_id, title, body, type, link) VALUES ($1,$2,$3,'order','/vendor/dashboard')`,
            [
              ownerId,
              "Nuevo pedido recibido",
              `Nro. ${pickupNumber}${whereLabel} · ${customerName} hizo un pedido de ${itemCount} producto${itemCount !== 1 ? "s" : ""} por $${Number(pricing.total).toLocaleString("es-AR")} · ${paymentLabel}`,
            ]
          );
        } catch { /* tolerante: la campana no debe tumbar la venta */ }
      }

      // marcar mesa ocupada (consistente con mesa; no cerrar ni reservar stock)
      if (table) { try { await tx.queryVoid(`UPDATE tables SET status='ocupada' WHERE id=$1 AND vendor_id=$2 AND status='libre'`, [table.id, vendor.id]); } catch { /* tolerante */ } }
      return { order, total: pricing.total, pickupNumber, trackToken, itemCount: pricing.items.reduce((n, i) => n + (Number(i.qty) || 1), 0) };
    });

    // Push al dueño (fuera de la tx, fail-open como en createOrder).
    const ownerId2 = typeof vendor.user_id === "string" ? vendor.user_id : null;
    if (ownerId2) {
      const paymentLabel = paymentMethod === "efectivo" ? "💵 Efectivo" : paymentMethod === "transferencia" ? "🏦 Transferencia" : "📱 Coordinar";
      void sendPushToUser(ownerId2, {
        title: `🛎️ Pedido nuevo #${out.pickupNumber} · $${Number(out.total).toLocaleString("es-AR")}`,
        body: `${customerName}${table ? ` · ${table.name}` : ""} · ${out.itemCount} producto${out.itemCount !== 1 ? "s" : ""} · ${paymentLabel}`,
        link: "/vendor/dashboard",
        tag: `new-order-${String(out.order.id)}`,
        renotify: true,
        requireInteraction: true,
        urgency: "high",
        ttl: 86400,
      }).catch(() => {});
    }

    return NextResponse.json({
      ok: true, orderId: (out.order.id as string), total: out.total, pickupNumber: out.pickupNumber,
      trackToken: out.trackToken, orderNumber: String(out.pickupNumber), channel: mode, table: table ? { id: table.id, name: table.name } : null,
    });
  } catch (e) {
    if (e instanceof PricingError) return NextResponse.json({ error: e.message }, { status: 400 });
    if (e instanceof Error && e.message === "Faltan datos requeridos") return NextResponse.json({ error: e.message }, { status: 400 });
    return NextResponse.json({ error: e instanceof Error ? e.message : "Error" }, { status: 500 });
  }
}, { maxRequests: 10 });
