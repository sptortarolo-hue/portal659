import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin-utils";
import { queryOne, queryMany, query, withTransaction, hasTable, hasColumn, type Tx } from "@/lib/db";

export async function GET(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const { id } = await ctx.params;
  if (!id) {
    return NextResponse.json({ error: "ID requerido" }, { status: 400 });
  }

  const vendor = await queryOne<Record<string, unknown>>(
    `SELECT * FROM vendors WHERE id = $1`,
    [id]
  );
  if (!vendor) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const products = await queryMany(
    `SELECT * FROM products WHERE vendor_id = $1`,
    [id]
  );

  const subscriptions = await queryMany(
    `SELECT s.*, p.slug AS plan_slug, p.name AS plan_name
     FROM vendor_subscriptions s
     LEFT JOIN plans p ON p.id = s.plan_id
     WHERE s.vendor_id = $1
     ORDER BY s.created_at DESC
     LIMIT 24`,
    [id]
  );

  return NextResponse.json({ vendor: { ...vendor, products }, subscriptions: subscriptions || [] });
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const admin = await isAdmin(request).catch(() => false);
  if (!admin) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 403 });
  }

  const { id } = await ctx.params;
  if (!id) {
    return NextResponse.json({ ok: false, error: "ID requerido" }, { status: 400 });
  }

  const body = await request.json().catch(() => ({}));
  const action = (body as { action?: string })?.action;

  // Inicializar datos de prueba (hand-over "llave en mano").
  //
  // El reset original solo borraba PEDIDOS, así que las pruebas de los
  // verticales de servicio (turnos, órdenes de taller, presupuestos, equipos,
  // clientes, caja...) quedaban en la base. Ahora borra toda la operación del
  // comercio y conserva la configuración: catálogo (productos/categorías/
  // modificadores), servicios, equipo de trabajo, sedes, planes y suscripción.
  //
  // Tolerante a migraciones sin aplicar: cada tabla se borra solo si existe
  // (`to_regclass`), así el reset nunca rompe un vertical sin la migración.
  if (action === "reset_orders" || action === "reset_all") {
    const vendor = await queryOne<{ id: string; user_id: string | null }>(
      `SELECT id, user_id FROM vendors WHERE id = $1 LIMIT 1`,
      [id]
    );
    if (!vendor) {
      return NextResponse.json({ error: "Comercio no encontrado" }, { status: 404 });
    }

    // Borra las filas del comercio en `table` si la migración está aplicada.
    // Se pregunta por la tabla antes de tocarla (to_regclass): un DELETE sobre
    // una tabla inexistente aborta la transacción (25P02).
    const wipe = async (tx: Tx, table: string): Promise<number> => {
      if (!(await hasTable(tx, table))) return 0;
      const rows = await tx.query<Record<string, unknown>>(
        `DELETE FROM public.${table} WHERE vendor_id = $1 RETURNING 1`,
        [id]
      );
      return Array.isArray(rows) ? rows.length : 0;
    };

    const result = await withTransaction(async (tx) => {
      const counted: Record<string, number> = {};
      // --- Caja / gastos (van antes: cash_shifts linkea cash_closings) ---
      counted.cashMovements = await wipe(tx, "cash_movements");
      counted.cashShifts = await wipe(tx, "cash_shifts");
      counted.cashAdjustments = await wipe(tx, "cash_closing_adjustments");
      counted.cashClosings = await wipe(tx, "cash_closings");
      counted.expenses = await wipe(tx, "expenses");
      // --- Tarjetas de regalo (giftcard_moves cae en cascada) ---
      counted.giftcards = await wipe(tx, "giftcards");
      // --- Servicios: créditos de packs (los packs son configuración) ---
      counted.packCredits = await wipe(tx, "service_pack_credits");
      counted.waitlist = await wipe(tx, "waitlist");
      // --- Presupuestos / consultas ---
      counted.quotes = await wipe(tx, "quotes");
      // --- Turnos + órdenes de servicio (event feed, repuestos, recordatorios,
      //     reseñas y facturas caen por cascada; quotes.booking_id → NULL) ---
      counted.bookings = await wipe(tx, "bookings");
      // --- Equipos (ficha de taller/bici/celular) ---
      counted.equipmentReminders = await wipe(tx, "equipment_reminder_log");
      counted.equipment = await wipe(tx, "equipment");
      // --- Libro de clientes (CRM) ---
      counted.customers = await wipe(tx, "customers");
      // --- Pedidos (order_status_log / order_payments caen por cascada) ---
      counted.orders = await wipe(tx, "orders");
      // Parciales de mesa sin order_id (no caen por cascada del pedido).
      counted.orderPayments = await wipe(tx, "order_payments");
      // Idempotencia del sync offline: claves viejas que podrían bloquear replays.
      counted.syncKeys = await wipe(tx, "sync_idempotency");
      // Mesas en libre.
      const tables = await tx.query<{ id: string }>(
        `UPDATE tables SET status = 'libre' WHERE vendor_id = $1 RETURNING id`,
        [id]
      );
      counted.tablesReset = Array.isArray(tables) ? tables.length : 0;
      // Notificaciones de pedido/pago/reseña del dueño (best-effort).
      if (vendor.user_id) {
        await tx.queryVoid(
          `DELETE FROM notifications WHERE user_id = $1 AND type IN ('order', 'payment', 'review')`,
          [vendor.user_id]
        );
      }
      return counted;
    });

    return NextResponse.json({ ok: true, ...result });
  }

  // Borrar todo el catálogo de un comercio (solo admin).
  //
  // Borra productos + dependencias (variantes, imágenes, modificadores, combos,
  // grupos de volumen, listas de margen, categorías del comercio, lotes de
  // envasado, escandallos ligados a productos). Conserva la operación (pedidos,
  // turnos, caja, clientes) y la configuración (servicios, staff, sedes, plan).
  // Los pedidos históricos siguen existiendo; sus items referencian productos
  // ya borrados (solo visual). Tolerante a migraciones sin aplicar.
  if (
    action === "reset_catalog" ||
    action === "delete_all_products" ||
    action === "delete_catalog"
  ) {
    const vendor = await queryOne<{ id: string }>(
      `SELECT id FROM vendors WHERE id = $1 LIMIT 1`,
      [id]
    );
    if (!vendor) {
      return NextResponse.json({ error: "Comercio no encontrado" }, { status: 404 });
    }

    let currentStep = "";

    const wipe = async (tx: Tx, table: string): Promise<number> => {
      currentStep = `wipe:${table}`;
      if (!(await hasTable(tx, table))) return 0;
      // hasTable no basta: pedir si existe la columna antes de DELETE
      // (una tabla sin `vendor_id` abortaría la tx con 42703).
      if (!(await hasColumn(tx, table, "vendor_id"))) return 0;
      const rows = await tx.query<Record<string, unknown>>(
        `DELETE FROM public.${table} WHERE vendor_id = $1 RETURNING 1`,
        [id]
      );
      return Array.isArray(rows) ? rows.length : 0;
    };

    // Borra filas de `table` cuyo product_id pertenece al comercio.
    const wipeByProducts = async (tx: Tx, table: string): Promise<number> => {
      currentStep = `wipeByProducts:${table}`;
      if (!(await hasTable(tx, table))) return 0;
      if (!(await hasColumn(tx, table, "product_id"))) return 0;
      const rows = await tx.query<Record<string, unknown>>(
        `DELETE FROM public.${table}
         WHERE product_id IN (SELECT id FROM public.products WHERE vendor_id = $1)
         RETURNING 1`,
        [id]
      );
      return Array.isArray(rows) ? rows.length : 0;
    };

    // Borra filas de `table` cuyo group_id pertenece a un volume_group del comercio.
    const wipeByVolumeGroups = async (tx: Tx, table: string): Promise<number> => {
      currentStep = `wipeByVolumeGroups:${table}`;
      if (!(await hasTable(tx, table))) return 0;
      if (!(await hasColumn(tx, table, "group_id"))) return 0;
      if (!(await hasTable(tx, "volume_groups"))) return 0;
      if (!(await hasColumn(tx, "volume_groups", "vendor_id"))) return 0;
      const rows = await tx.query<Record<string, unknown>>(
        `DELETE FROM public.${table}
         WHERE group_id IN (SELECT id FROM public.volume_groups WHERE vendor_id = $1)
         RETURNING 1`,
        [id]
      );
      return Array.isArray(rows) ? rows.length : 0;
    };

    try {
    const result = await withTransaction(async (tx) => {
      const counted: Record<string, number> = {};

      // --- Combos: líneas por vendor (cascade también las borra al borrar products) ---
      counted.comboItems = await wipe(tx, "combo_items");
      // --- Modificadores nuevos (links + grupos) ---
      counted.productModifierLinks = await wipeByProducts(tx, "product_modifier_links");
      counted.modifierGroups = await wipe(tx, "modifier_groups");
      // --- Modificadores legacy (product_modifiers, por product_id) ---
      counted.productModifiers = await wipeByProducts(tx, "product_modifiers");
      // --- Variantes e imágenes ---
      counted.productVariants = await wipeByProducts(tx, "product_variants");
      counted.productImages = await wipeByProducts(tx, "product_images");
      // --- Envasado: lotes ---
      counted.packingBatches = await wipe(tx, "packing_batches");
      // --- Escandallos ligados a productos ---
      counted.productRecipeLinks = await wipeByProducts(tx, "product_recipe_links");
      counted.recipes = await wipeByProducts(tx, "recipes");
      // --- Volumen ---
      counted.volumeTiers = await wipeByVolumeGroups(tx, "volume_tiers");
      counted.volumeGroups = await wipe(tx, "volume_groups");
      // --- Listas de margen ---
      counted.marginLists = await wipe(tx, "margin_lists");
      // --- Listas de precios por proveedor: si no se borran antes, el ON DELETE
      // SET NULL de product_id/variant_id deja num_nonnulls() = 0 y viola el
      // CHECK pricelist_one_target (23514). ---
      counted.supplierPricelists = await wipe(tx, "supplier_pricelists");
      // --- Categorías del comercio ---
      counted.vendorCategories = await wipe(tx, "vendor_categories");
      // --- Productos (cascada al resto) ---
      counted.products = await wipe(tx, "products");

      return counted;
    });

    return NextResponse.json({ ok: true, ...result });
    } catch (e) {
      const err = e as { message?: string; code?: string; detail?: string; hint?: string; table?: string; constraint?: string };
      const message = e instanceof Error ? e.message : (err?.message ?? String(e));
      return NextResponse.json(
        {
          ok: false,
          error: `No se pudo borrar el catálogo${err?.code ? ` (${err.code})` : ""}: ${message}`,
          step: currentStep || null,
          code: err?.code ?? null,
          detail: err?.detail ?? null,
          hint: err?.hint ?? null,
          table: err?.table ?? null,
          constraint: err?.constraint ?? null,
        },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({ ok: false, error: "Acción desconocida" }, { status: 400 });
}

export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const { id } = await ctx.params;
  if (!id) {
    return NextResponse.json({ error: "ID requerido" }, { status: 400 });
  }

  const body = await request.json();
  const allowed = [
    "store_name", "slug", "category", "vertical", "neighborhood", "whatsapp", "phone",
    "instagram", "facebook", "description", "address", "hours", "location", "image_url",
    "logo_url", "payment_methods", "delivery_options", "services_list", "service_area",
    "free_estimate", "accepting_quotes", "verified", "featured", "is_admin",
    "prep_time_min", "urgent_enabled", "lat", "lng", "visible", "visibility", "user_id",
  ];
  const clean: Record<string, unknown> = {};
  for (const k of Object.keys(body)) {
    if (allowed.includes(k)) clean[k] = body[k];
  }
  // Visibilidad enum: validar valor (nunca escribir un string arbitrario).
  if ("visibility" in clean && !["hidden", "private", "public"].includes(clean.visibility as string)) {
    return NextResponse.json({ error: "Visibilidad inválida" }, { status: 400 });
  }
  const cols = Object.keys(clean);
  if (cols.length === 0) return NextResponse.json({ ok: true });
  await query(`UPDATE vendors SET ${buildSetClauses(clean)} WHERE id = $1`, buildValues(id, clean));
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const { id } = await ctx.params;
  if (!id) {
    return NextResponse.json({ error: "ID requerido" }, { status: 400 });
  }

  await query(`DELETE FROM vendors WHERE id = $1`, [id]);
  return NextResponse.json({ ok: true });
}

function buildSetClauses(body: Record<string, unknown>): string {
  const cols = Object.keys(body);
  return cols.map((k, i) => `${k} = $${i + 2}`).join(", ");
}

function buildValues(id: string, body: Record<string, unknown>): unknown[] {
  return [id, ...Object.values(body)];
}