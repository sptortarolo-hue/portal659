import { getAuthUser } from "@/lib/auth";
import { query, queryMany, queryOne } from "@/lib/db";
import { getVendorByRequest, seedDefaultCategories } from "@/lib/vendor-utils";
import { listVendorBankAccounts } from "@/lib/bank-accounts-server";
import { readScaleLabelConfig } from "@/lib/scale-barcode";
import { readLabelPrinterConfig } from "@/lib/label-spec";
import { resolveRounding } from "@/lib/price-rounding";
import { NextResponse } from "next/server";

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

export async function GET(request: Request) {
  const { vendor: resolved, staffRole, staffLevel, previewSession, userId } =
    await getVendorByRequest(request);

  // Sesión de prueba: entra sin usuario registrado.
  if (previewSession && resolved) {
    const vendor = await queryOne<Record<string, unknown>>(
      `SELECT * FROM vendors WHERE id = $1 LIMIT 1`,
      [resolved.id]
    );
    // Cuentas de transferencia (vacío sin migración): el picker del cobro y
    // el de compartir datos funcionan también en la vista prueba.
    const bankAccounts = await listVendorBankAccounts(resolved.id);
    return NextResponse.json({ vendor, bank_accounts: bankAccounts, staffRole, staffLevel, userId: null, preview: true });
  }

  const user = await getAuthUser(request);
  if (!user) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }

  if (!resolved) {
    return NextResponse.json({ vendor: null, staffRole, staffLevel, userId: user.id, isAdmin: user.is_admin === true });
  }

  const vendor = await queryOne<Record<string, unknown>>(
    `SELECT * FROM vendors WHERE id = $1 LIMIT 1`,
    [resolved.id]
  );

  // Multi-tienda: lista para el switcher. Dueño → sus comercios; admin-as
  // (impersonación) → los comercios del DUEÑO impersonado; staff → [] (el
  // login del equipo es por local). De paso marca `impersonating` para que
  // el switcher llame a select/stores con `as: true` (cookie admin-as).
  let listOwnerUserId: string | null = resolved.user_id ?? null;
  if (staffRole === "delivery" || staffRole === "staff") listOwnerUserId = null;
  const cookieHeader = request.headers.get("cookie") || "";
  let adminAsId: string | null = null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === "portal659-admin-as") adminAsId = rest.join("=").trim() || null;
  }
  const impersonating = !!adminAsId && !!user.is_admin && staffRole === null;

  const ownedVendors = listOwnerUserId
    ? await queryMany<{
        id: string;
        slug: string | null;
        store_name: string;
        logo_url: string | null;
        image_url: string | null;
        vertical: string | null;
        plan_id: string | null;
        plan_status: string | null;
      }>(
        `SELECT id, slug, store_name, logo_url, image_url, vertical, plan_id, plan_status
         FROM vendors WHERE user_id = $1 AND COALESCE(slug, '') NOT IN ('admin-portal659','portal659-bot','portal-central') ORDER BY created_at ASC LIMIT 20`,
        [listOwnerUserId]
      )
    : [];

  return NextResponse.json({
    vendor,
    vendors: ownedVendors,
    impersonating,
    // Cuentas de transferencia del comercio (vacío sin migración).
    bank_accounts: await listVendorBankAccounts(resolved.id),
    staffRole,
    staffLevel,
    userId: user.id,
    preview: previewSession,
    isAdmin: user.is_admin === true,
  });
}

export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }
  // Usuarios del local: solo el Encargado puede editar la config (el
  // Empleado opera sin tocarla). Usuarios/plata/fiscal siguen dueño-only
  // en sus propias rutas.
  const { staffRole, staffLevel } = await getVendorByRequest(request);
  if (staffRole === "delivery") {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  if (staffRole === "staff" && staffLevel !== "admin") {
    return NextResponse.json({ error: "Tu nivel de usuario no puede cambiar la configuración" }, { status: 403 });
  }

  const body = await request.json();
  const {
    store_name,
    neighborhood,
    whatsapp,
    phone,
    address,
    hours,
    description,
    image_url,
    logo_url,
    category,
    vertical,
    instagram,
    facebook,
    payment_methods,
    delivery_options,
    delivery_fee,
    free_delivery_min,
    delivery_mode,
    delivery_area_text,
    delivery_hours,
    delivery_prep_min,
    delivery_override,
    delivery_paused_until,
    delivery_pause_reason,
    delivery_extra_days,
    services_list,
    service_area,
    free_estimate,
    accepting_quotes,
    urgent_enabled,
    urgent_surcharge_pct,
    deposit_default_pct,
    bookings_enabled,    quote_pref_enabled,
    quote_days,
    quote_slots,
    cancel_policy_text,
    cancel_hours,
    cancel_refunds_deposit,
    noshow_policy,
    google_review_url,
    loyalty_every,
    loyalty_pct,
    printer_ip,
    printer_port,
    paper_size,
    auto_print,
    print_mode,
    transfer_alias,
    transfer_cbu,
    transfer_holder,
    transfer_expiry_hours,
    block_unpaid_orders,
    open_override,
    prep_time_min,
    print_logo,
    print_address,
    print_phone,
    print_social,
    lat,
    lng,
    food_cost_warn,
    food_cost_bad,
    accepts_online_orders,
    cash_discount_pct,
    kitchen_strict_close,
    storefront_layout,
    delivery_coordinar,
    require_open_shift,
    reservation_lead_min,
    reservation_tolerance_min,
    floor_bg_url,
    booking_schedule_mode,
    ficha_reminder_enabled,
    cash_ask_amount,
    expiry_alert_days,
    weight_confirm_mode,
    weight_step_kg,
    weight_min_kg,
    fiscal_auto_emit,
    accept_orders_when_closed,
    price_round_step,
    price_round_mode,
    price_round_tail,
    price_auto_mode,
    iva_recuperable,
  } = body;

  // Limpia y valida delivery_extra_days. Devuelve el objeto podado o false
  // si la forma es inválida (un día mal formado no rompe todo: se ignora;
  // false solo si ni siquiera es un objeto).
  function cleanDeliveryExtraDays(raw: unknown): Record<string, { open?: string; close?: string }> | false {
    if (raw === null) return {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    // Límites en TZ del barrio (el VPS corre en UTC: con Date local el "hoy"
    // cerca de la medianoche podía podar el extra de hoy por error).
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Argentina/Buenos_Aires",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
    const isoToday = `${get("year")}-${get("month")}-${get("day")}`;
    const base = new Date(Number(get("year")), Number(get("month")) - 1, Number(get("day")));
    const maxDate = new Date(base.getTime() + 8 * 86400000);
    const isoMax = `${maxDate.getFullYear()}-${String(maxDate.getMonth() + 1).padStart(2, "0")}-${String(maxDate.getDate()).padStart(2, "0")}`;
    const hhmm = (x: unknown): string | null => {
      if (typeof x !== "string") return null;
      const m = x.trim().match(/^(\d{1,2}):(\d{2})$/);
      if (!m) return null;
      const h = parseInt(m[1], 10);
      const mm = parseInt(m[2], 10);
      if (h < 0 || h > 24 || mm < 0 || mm > 59 || (h === 24 && mm !== 0)) return null;
      return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    };
    const out: Record<string, { open?: string; close?: string }> = {};
    for (const [iso, val] of Object.entries(raw as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso < isoToday || iso > isoMax) continue;
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      const rec = val as Record<string, unknown>;
      const open = hhmm(rec.open);
      const close = hhmm(rec.close);
      if (open === null && close === null) continue;
      if (open !== null && close !== null && close <= open) continue;
      const entry: { open?: string; close?: string } = {};
      if (open !== null) entry.open = open;
      if (close !== null) entry.close = close;
      out[iso] = entry;
      if (Object.keys(out).length >= 7) break;
    }
    return out;
  }

  const VALID_VERTICALS = ["gastronomia", "comercio", "servicio", "moda", "salud", "estetica", "taller", "otro"];
  const resolvedVertical = VALID_VERTICALS.includes(vertical)
    ? vertical
    : "gastronomia";

  const { vendor: resolvedExisting } = await getVendorByRequest(request);

  // Multi-tienda: si por algún motivo (cookie inválida, race) el usuario NO
  // resuelve vendor pero es dueño de otro comercio, actualizar ESE y no
  // crear un duplicado. Crear uno nuevo es exclusivamente POST /api/vendor/stores.
  let existing = resolvedExisting as { id: string } | null;
  if (!existing) {
    const ownedAny = await queryOne<{ id: string }>(
      `SELECT id FROM vendors WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1`,
      [user.id]
    );
    existing = ownedAny ?? null;
  }

  const existingSlug = existing
    ? (await queryOne<{ slug: string }>(`SELECT slug FROM vendors WHERE id = $1 LIMIT 1`, [existing.id]))?.slug
    : null;

  if (!existing && (!store_name || !neighborhood)) {
    return NextResponse.json(
      { error: "El nombre del local y el barrio son obligatorios" },
      { status: 400 }
    );
  }

  // Las fotos son URLs servidas desde /uploads/ (absolutas o relativas). Se
  // rechazan las URLs TEMPORALES del navegador ("blob:...", "data:..."): no
  // existen en el servidor, así que quedaban guardadas en la base y la foto
  // se veía rota en el micrositio y sin foto en la tarjeta de WhatsApp.
  function normalizeImageUrl(raw: unknown): { value: string | null } | { error: string } {
    const s = typeof raw === "string" ? raw.trim() : "";
    if (!s) return { value: null };
    if (/^(blob:|data:|javascript:|vbscript:|file:)/i.test(s)) {
      return { error: "La foto tiene que ser una imagen subida (no se puede guardar una URL temporal)" };
    }
    return { value: s };
  }

  const payload: Record<string, unknown> = {};
  if (store_name !== undefined) payload.store_name = store_name;
  if (neighborhood !== undefined) payload.neighborhood = neighborhood;
  if (whatsapp !== undefined) payload.whatsapp = whatsapp || null;
  if (phone !== undefined) payload.phone = phone || null;
  if (address !== undefined) payload.address = address || null;
  if (hours !== undefined) payload.hours = hours || null;
  if (description !== undefined) payload.description = description || null;
  if (image_url !== undefined) {
    const r = normalizeImageUrl(image_url);
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 });
    payload.image_url = r.value;
  }
  if (logo_url !== undefined) {
    const r = normalizeImageUrl(logo_url);
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 });
    payload.logo_url = r.value;
  }
  if (category !== undefined) payload.category = category || "otras";
  if (vertical !== undefined) payload.vertical = resolvedVertical;
  if (store_name !== undefined) payload.slug = existingSlug || slugify(store_name);
  if (instagram !== undefined) payload.instagram = instagram || null;
  if (facebook !== undefined) payload.facebook = facebook || null;
  if (payment_methods !== undefined) payload.payment_methods = payment_methods || null;
  if (delivery_options !== undefined) payload.delivery_options = delivery_options || "ambos";
  if (delivery_fee !== undefined) payload.delivery_fee = delivery_fee != null && delivery_fee !== "" ? Number(delivery_fee) : null;
  if (free_delivery_min !== undefined) payload.free_delivery_min = free_delivery_min != null && free_delivery_min !== "" ? Number(free_delivery_min) : null;
  if (delivery_mode !== undefined) payload.delivery_mode = delivery_mode === "zones" ? "zones" : "flat";
  if (delivery_area_text !== undefined) {
    const t = typeof delivery_area_text === "string" ? delivery_area_text.trim().slice(0, 120) : "";
    payload.delivery_area_text = t || null;
  }
  // Franjas de reparto retail (formato HoursEditor; null/vacío = mismo
  // horario del local). Tolerante a migración sin aplicar (ver droppable).
  if (delivery_hours !== undefined) {
    const t = typeof delivery_hours === "string" ? delivery_hours.trim().slice(0, 500) : "";
    payload.delivery_hours = t || null;
  }
  if (delivery_prep_min !== undefined) {
    const n = delivery_prep_min == null || delivery_prep_min === "" ? 60 : Number(delivery_prep_min);
    if (!Number.isFinite(n) || n < 0 || n > 240) {
      return NextResponse.json({ error: "El tiempo de reparto debe estar entre 0 y 240" }, { status: 400 });
    }
    payload.delivery_prep_min = Math.round(n);
  }
  // Override de reparto: null=según horario, true=forzar abierto, false=pausado.
  if (delivery_override !== undefined) {
    payload.delivery_override = delivery_override === null ? null : delivery_override === true;
  }
  // Auto-resume de la pausa (ISO o null). Se valida que sea fecha válida.
  if (delivery_paused_until !== undefined) {
    if (delivery_paused_until === null || delivery_paused_until === "") {
      payload.delivery_paused_until = null;
    } else {
      const t = new Date(String(delivery_paused_until)).getTime();
      if (Number.isNaN(t)) {
        return NextResponse.json({ error: "Fecha de reanudación inválida" }, { status: 400 });
      }
      payload.delivery_paused_until = new Date(t).toISOString();
    }
  }
  // Motivo de la pausa (código corto o null).
  if (delivery_pause_reason !== undefined) {
    const valid = ["saturado", "sin_repartidor", "cierra_temprano", "otro"];
    const r = typeof delivery_pause_reason === "string" ? delivery_pause_reason.trim() : "";
    payload.delivery_pause_reason = valid.includes(r) ? r : null;
  }
  // Días especiales {"YYYY-MM-DD": {open?, close?}}: fechas válidas (hoy..+8),
  // HH:MM válidas, close > open, máx 7 entradas. Fechas pasadas se podan.
  if (delivery_extra_days !== undefined) {
    const cleaned = cleanDeliveryExtraDays(delivery_extra_days);
    if (cleaned === false) {
      return NextResponse.json({ error: "Días especiales inválidos" }, { status: 400 });
    }
    payload.delivery_extra_days = JSON.stringify(cleaned);
  }
  if (services_list !== undefined) payload.services_list = services_list || null;
  if (service_area !== undefined) payload.service_area = service_area || null;
  if (free_estimate !== undefined) payload.free_estimate = free_estimate !== false;
  if (accepting_quotes !== undefined) payload.accepting_quotes = accepting_quotes !== false;
  if (bookings_enabled !== undefined) payload.bookings_enabled = bookings_enabled !== false;
  if (quote_pref_enabled !== undefined) payload.quote_pref_enabled = quote_pref_enabled !== false;
  if (quote_days !== undefined) {
    const valid = ["lun", "mar", "mie", "jue", "vie", "sab", "dom"];
    const arr = Array.isArray(quote_days) ? quote_days.filter((d: unknown) => valid.includes(String(d))) : [];
    payload.quote_days = JSON.stringify(arr);
  }
  if (quote_slots !== undefined) {
    const arr = Array.isArray(quote_slots)
      ? quote_slots.map((s: unknown) => String(s).trim().slice(0, 20)).filter(Boolean).slice(0, 5)
      : [];
    payload.quote_slots = JSON.stringify(arr);
  }
  // Política de cancelación de turnos (estética; texto libre + horas límite).
  // Tolerante a migración sin aplicar (ver droppable más abajo).
  if (cancel_policy_text !== undefined) {
    const t = typeof cancel_policy_text === "string" ? cancel_policy_text.trim().slice(0, 500) : "";
    payload.cancel_policy_text = t || null;
  }
  if (cancel_hours !== undefined) {
    const n = cancel_hours == null || cancel_hours === "" ? 24 : Number(cancel_hours);
    if (!Number.isFinite(n) || n < 0 || n > 168) {
      return NextResponse.json({ error: "Las horas de cancelación deben estar entre 0 y 168" }, { status: 400 });
    }
    payload.cancel_hours = Math.round(n);
  }
  // Seña al cancelar dentro del plazo (estética): true = se devuelve
  // (default), false = se retiene. Tolerante a migración sin aplicar.
  if (cancel_refunds_deposit !== undefined) {
    payload.cancel_refunds_deposit = cancel_refunds_deposit !== false && cancel_refunds_deposit !== "false";
  }
  // Política ante ausente (estética): 'none' o 'forfeit' (retiene seña).
  // Tolerante a migración sin aplicar (ver droppable más abajo).
  if (noshow_policy !== undefined) {
    payload.noshow_policy = noshow_policy === "forfeit" ? "forfeit" : "none";
  }
  if (urgent_enabled !== undefined) payload.urgent_enabled = urgent_enabled === true;  if (urgent_surcharge_pct !== undefined) {
    const pct = urgent_surcharge_pct == null || urgent_surcharge_pct === "" ? null : Number(urgent_surcharge_pct);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct >= 100)) {
      return NextResponse.json({ error: "El recargo debe estar entre 0 y 99" }, { status: 400 });
    }
    payload.urgent_surcharge_pct = pct;
  }
  if (deposit_default_pct !== undefined) {
    const pct = deposit_default_pct == null || deposit_default_pct === "" ? null : Number(deposit_default_pct);
    if (pct !== null && (!Number.isFinite(pct) || pct <= 0 || pct > 100)) {
      return NextResponse.json({ error: "La seña debe estar entre 1 y 100" }, { status: 400 });
    }
    payload.deposit_default_pct = pct;
  }
  // Link a reseñas de Google + fidelización (cada N sesiones, % off manual).
  if (google_review_url !== undefined) {
    const u = typeof google_review_url === "string" ? google_review_url.trim().slice(0, 500) : "";
    payload.google_review_url = u || null;
  }
  if (loyalty_every !== undefined) {
    const n = loyalty_every == null || loyalty_every === "" ? null : Math.floor(Number(loyalty_every));
    if (n !== null && (!Number.isFinite(n) || n < 2 || n > 100)) {
      return NextResponse.json({ error: "La fidelización debe ser cada 2 a 100 sesiones" }, { status: 400 });
    }
    payload.loyalty_every = n;
  }
  if (loyalty_pct !== undefined) {
    const n = loyalty_pct == null || loyalty_pct === "" ? null : Number(loyalty_pct);
    if (n !== null && (!Number.isFinite(n) || n <= 0 || n > 100)) {
      return NextResponse.json({ error: "El % de fidelización debe estar entre 1 y 100" }, { status: 400 });
    }
    payload.loyalty_pct = n;
  }
  if (printer_ip !== undefined) payload.printer_ip = printer_ip || null;
  if (printer_port !== undefined) payload.printer_port = printer_port || 9100;
  if (paper_size !== undefined) payload.paper_size = paper_size || "80mm";
  if (auto_print !== undefined) payload.auto_print = auto_print === true;
  if (fiscal_auto_emit !== undefined) {
    // Tolerante a migración sin aplicar: si la columna no existe, ignorar.
    try {
      const fc = await queryOne<{ exists: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'vendors' AND column_name = 'fiscal_auto_emit') AS exists`
      );
      if (fc?.exists === true) payload.fiscal_auto_emit = fiscal_auto_emit === true;
    } catch {
      /* ignorar */
    }
  }
  if (print_mode !== undefined)
    payload.print_mode = print_mode === "app" ? "app" : print_mode === "usb" ? "usb" : "server";
  if (transfer_alias !== undefined) payload.transfer_alias = transfer_alias || null;
  if (transfer_cbu !== undefined) payload.transfer_cbu = transfer_cbu || null;
  if (transfer_holder !== undefined) payload.transfer_holder = transfer_holder || null;
  // Vencimiento de transferencias: NULL = desactivado; 1..168 horas sanizadas.
  if (transfer_expiry_hours !== undefined) {
    const h = Number(transfer_expiry_hours);
    payload.transfer_expiry_hours = h > 0 && h <= 168 ? Math.floor(h) : null;
  }
  if (block_unpaid_orders !== undefined) payload.block_unpaid_orders = block_unpaid_orders === true;
  // Exigir turno de caja abierto para cobrar en Mostrador/Mesas.
  if (require_open_shift !== undefined) payload.require_open_shift = require_open_shift === true;
  // Foto de fondo del plano del salón (URL de /api/vendor/upload, o null).
  if (floor_bg_url !== undefined) {
    payload.floor_bg_url =
      typeof floor_bg_url === "string" && floor_bg_url.trim() ? floor_bg_url.trim().slice(0, 500) : null;
  }
  // Ventana de bloqueo de reservas (minutos, 0-180; NULL/omitido = default 15).
  for (const key of ["reservation_lead_min", "reservation_tolerance_min"] as const) {
    const raw = key === "reservation_lead_min" ? reservation_lead_min : reservation_tolerance_min;
    if (raw !== undefined) {
      const v = raw === null || raw === "" ? 15 : Number(raw);
      if (!Number.isFinite(v) || v < 0 || v > 180) {
        return NextResponse.json({ error: "Los minutos de reserva deben estar entre 0 y 180" }, { status: 400 });
      }
      payload[key] = Math.round(v);
    }
  }
  // Sobrescritura manual de apertura: true=abierto, false=cerrado, null=seguir horarios.
  if (open_override !== undefined) payload.open_override = open_override === null ? null : open_override === true;
  // Control de demora (estimado de preparación). Default 30 min: nunca queda null.
  if (prep_time_min !== undefined) payload.prep_time_min = prep_time_min == null ? 30 : Number(prep_time_min);
  if (print_logo !== undefined) payload.print_logo = print_logo === true;
  if (print_address !== undefined) payload.print_address = print_address === true;
  if (print_phone !== undefined) payload.print_phone = print_phone === true;
  if (print_social !== undefined) payload.print_social = print_social === true;
  if (lat !== undefined) payload.lat = lat != null && lat !== "" && !isNaN(Number(lat)) ? Number(lat) : null;
  if (lng !== undefined) payload.lng = lng != null && lng !== "" && !isNaN(Number(lng)) ? Number(lng) : null;
  // Semáforo food-cost (global por comercio, NULL = defaults 30/35).
  if (food_cost_warn !== undefined || food_cost_bad !== undefined) {
    const w = food_cost_warn != null && food_cost_warn !== "" ? Number(food_cost_warn) : null;
    const b = food_cost_bad != null && food_cost_bad !== "" ? Number(food_cost_bad) : null;
    for (const [label, v] of [["amarillo", w], ["rojo", b]] as const) {
      if (v !== null && (!isFinite(v) || v <= 0 || v >= 100)) {
        return NextResponse.json({ error: `El umbral ${label} debe estar entre 1 y 99` }, { status: 400 });
      }
    }
    if (w !== null && b !== null && w >= b) {
      return NextResponse.json({ error: "El amarillo debe ser menor que el rojo" }, { status: 400 });
    }
    if (food_cost_warn !== undefined) payload.food_cost_warn = w;
    if (food_cost_bad !== undefined) payload.food_cost_bad = b;
  }
  if (accepts_online_orders !== undefined) payload.accepts_online_orders = accepts_online_orders === true;
  // Permitir pedidos online aunque el local esté cerrado (solo verticales con
  // carrito; el switch se oculta en gastronomía en la UI).
  if (accept_orders_when_closed !== undefined) {
    payload.accept_orders_when_closed = accept_orders_when_closed === true;
  }
  // Visibilidad de la carta QR (/carta/[slug]): "public" o "qr_only" (default).
  if ((body as Record<string, unknown>).carta_visibility !== undefined) {
    const cv = (body as Record<string, unknown>).carta_visibility;
    payload.carta_visibility = cv === "public" ? "public" : "qr_only";
  }
  // Destino del QR del cartel imprimible: "carta" (carta de mesa) o "tienda"
  // (micrositio). null = automático por vertical (servicios → tienda).
  if ((body as Record<string, unknown>).carta_qr_target !== undefined) {
    const tq = (body as Record<string, unknown>).carta_qr_target;
    payload.carta_qr_target = tq === "tienda" ? "tienda" : tq === "carta" ? "carta" : tq === "menu" ? "menu" : null;
  }
  if (kitchen_strict_close !== undefined) payload.kitchen_strict_close = kitchen_strict_close !== false;
  // Vista del catálogo online (comercio): lista o vidriera (grilla visual).
  if (storefront_layout !== undefined) payload.storefront_layout = storefront_layout === "vidriera" ? "vidriera" : "lista";
  // Se coordina el horario por WhatsApp (se ocultan horarios/turnos).
  if (delivery_coordinar !== undefined) payload.delivery_coordinar = delivery_coordinar === true;
  if (cash_discount_pct !== undefined) {
    if (cash_discount_pct === null || cash_discount_pct === "") {
      payload.cash_discount_pct = null;
    } else {
      const pct = Number(cash_discount_pct);
      if (!isFinite(pct) || pct < 0 || pct >= 100) {
        return NextResponse.json({ error: "El descuento debe estar entre 0 y 99" }, { status: 400 });
      }
      payload.cash_discount_pct = pct;
    }
  }
  // Agenda de la turnera (estética): 'hours' (horario del local) o 'grid'
  // (disponibilidad por profesional). Interruptor global de ficha por
  // recordatorio. Ambos tolerantes a migración sin aplicar.
  if (booking_schedule_mode !== undefined) {
    payload.booking_schedule_mode = booking_schedule_mode === "grid" ? "grid" : "hours";
  }
  if (ficha_reminder_enabled !== undefined) {
    payload.ficha_reminder_enabled = ficha_reminder_enabled !== false;
  }
  // "¿Con cuánto abonás?" (efectivo + delivery): pedir el dato al cliente.
  if (cash_ask_amount !== undefined) payload.cash_ask_amount = cash_ask_amount === true;
  // Pesables (venta por kilo): modo de cobro + tolerancia sin aprobar.
  if (weight_confirm_mode !== undefined) {
    payload.weight_confirm_mode = weight_confirm_mode === "confirmar" ? "confirmar" : "estimado";
  }
  // Pesables: múltiplo de venta (0 = libre; 0.25 o 0.5) y peso mínimo (kg).
  if (weight_step_kg !== undefined) {
    if (weight_step_kg === null || weight_step_kg === "" || weight_step_kg === 0) {
      payload.weight_step_kg = null;
    } else {
      const s = Number(weight_step_kg);
      if (!Number.isFinite(s) || s <= 0 || s > 1) {
        return NextResponse.json({ error: "El múltiplo debe ser 0,25 kg, 0,5 kg o libre" }, { status: 400 });
      }
      payload.weight_step_kg = Math.round(s * 1000) / 1000;
    }
  }
  if (weight_min_kg !== undefined) {
    if (weight_min_kg === null || weight_min_kg === "" || weight_min_kg === 0) {
      payload.weight_min_kg = null;
    } else {
      const m = Number(weight_min_kg);
      if (!Number.isFinite(m) || m < 0.001 || m > 50) {
        return NextResponse.json({ error: "El peso mínimo debe estar entre 0,001 kg y 50 kg" }, { status: 400 });
      }
      payload.weight_min_kg = Math.round(m * 1000) / 1000;
    }
  }
  // Aviso anticipado de vencimientos (inventario). 0 = solo vencidos.
  if (expiry_alert_days !== undefined) {
    const n = Number(expiry_alert_days);
    payload.expiry_alert_days =
      expiry_alert_days === null || expiry_alert_days === "" || !Number.isFinite(n)
        ? 7
        : Math.min(365, Math.max(0, Math.floor(n)));
  }
  // Redondeo de precios calculados (migrate-price-rounding.sql): regla global
  // del comercio. La sanea resolveRounding (basura → default neutro, que es
  // el Math.round histórico). Tolerante a migración sin aplicar (droppable).
  if (price_round_step !== undefined || price_round_mode !== undefined || price_round_tail !== undefined) {
    const r = resolveRounding({ step: price_round_step, mode: price_round_mode, tail: price_round_tail });
    payload.price_round_step = r.step;
    payload.price_round_mode = r.mode;
    payload.price_round_tail = r.tail;
  }
  // Modo de cálculo de precios (migrate-price-auto.sql). Valor inválido se
  // ignora para no pisar el modo con basura; migración ausente es droppable.
  if (price_auto_mode === "auto" || price_auto_mode === "manual") {
    payload.price_auto_mode = price_auto_mode;
  }
  if (iva_recuperable !== undefined) payload.iva_recuperable = !!iva_recuperable;
  // Etiquetas de balanza: formato con el que imprime la balanza (jsonb). Se
  // sanea acá para que un valor basura nunca rompa el Mostrador; apagar el
  // switch conserva el formato cargado (enabled:false).
  if (body.scale_label_config !== undefined) {
    payload.scale_label_config =
      body.scale_label_config === null
        ? null
        : JSON.stringify(readScaleLabelConfig(body.scale_label_config));
  }
  // Impresora de etiquetas adhesivas (config jsonb). Se sanea como la de
  // etiquetas de balanza; borrarla (null) vuelve todo al default.
  if (body.label_printer_config !== undefined) {
    payload.label_printer_config =
      body.label_printer_config === null
        ? null
        : JSON.stringify(readLabelPrinterConfig(body.label_printer_config));
  }

  if (existing) {
    let vendor: Record<string, unknown> | undefined;
    try {
      const setClauses: string[] = [];
      const values: unknown[] = [existing.id];
      let idx = 2;
      for (const [key, val] of Object.entries(payload)) {
        setClauses.push(`${key} = $${idx}`);
        values.push(val);
        idx++;
      }

      vendor = await queryOne<Record<string, unknown>>(
        `UPDATE vendors SET ${setClauses.join(", ")} WHERE id = $1 RETURNING *`,
        values
      );
    } catch (err: any) {
      const msg = String(err?.message || "");
      // Columnas de migraciones pendientes (servicios): se reintenta sin ellas.
      const droppable = [
        "lat",
        "lng",
        "accepting_quotes",
        "urgent_enabled",
        "urgent_surcharge_pct",
        "deposit_default_pct",
        "bookings_enabled",
        "quote_pref_enabled",
        "quote_days",
        "quote_slots",
        "kitchen_strict_close",
        "delivery_mode",
        "delivery_area_text",
        "delivery_hours",
        "delivery_prep_min",
        "delivery_override",
        "delivery_paused_until",
        "delivery_pause_reason",
        "delivery_extra_days",
        "storefront_layout",
        "delivery_coordinar",
        "require_open_shift",
        "reservation_lead_min",
        "reservation_tolerance_min",
        "floor_bg_url",
        "cancel_policy_text",
        "cancel_hours",
        "cancel_refunds_deposit",
        "noshow_policy",
        "google_review_url",
        "loyalty_every",
        "loyalty_pct",
        "carta_visibility",
        "carta_qr_target",
        "transfer_expiry_hours",
        "booking_schedule_mode",
        "ficha_reminder_enabled",
        "cash_ask_amount",
        "expiry_alert_days",
        "weight_confirm_mode",
        "weight_step_kg",
        "weight_min_kg",
        "scale_label_config",
        "label_printer_config",
        "accept_orders_when_closed",
        "price_round_step",
        "price_round_mode",
        "price_round_tail",
        "price_auto_mode",
        "iva_recuperable",
      ].filter((k) => k in payload && msg.includes(k));
      if (droppable.length > 0) {
        for (const k of droppable) delete payload[k];
        if (Object.keys(payload).length === 0) {
          vendor = await queryOne<Record<string, unknown>>(
            `SELECT * FROM vendors WHERE id = $1 LIMIT 1`,
            [existing.id]
          );
        } else {
          const setClauses: string[] = [];
          const values: unknown[] = [existing.id];
          let idx = 2;
          for (const [key, val] of Object.entries(payload)) {
            setClauses.push(`${key} = $${idx}`);
            values.push(val);
            idx++;
          }
          vendor = await queryOne<Record<string, unknown>>(
            `UPDATE vendors SET ${setClauses.join(", ")} WHERE id = $1 RETURNING *`,
            values
          );
        }
      } else {
        throw err;
      }
    }

    return NextResponse.json({ vendor });
  }

  const keys = Object.keys(payload);
  const cols = keys.map((k) => `"${k}"`).join(", ");
  const placeholders = keys.map((_, i) => `$${i + 2}`).join(", ");
  const values = keys.map((k) => payload[k]);

  const vendor = await queryOne<Record<string, unknown>>(
    `INSERT INTO vendors (user_id, ${cols}) VALUES ($1, ${placeholders}) RETURNING *`,
    [user.id, ...values]
  );

  // Arqueo como workflow: alta nueva con turno obligatorio (salvo opt-out explícito).
  if (vendor?.id && payload.require_open_shift !== false) {
    await queryOne(`UPDATE vendors SET require_open_shift = true WHERE id = $1`, [vendor.id]).catch(() => null);
    (vendor as Record<string, unknown>).require_open_shift = true;
  }

  await query(
    `INSERT INTO profiles (id, email, full_name, role) VALUES ($1, $2, $3, 'vendor')
     ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, full_name = EXCLUDED.full_name, role = 'vendor'`,
    [user.id, user.email, user.full_name]
  );

  if (vendor) {
    await seedDefaultCategories(vendor.id as string, resolvedVertical);
  }

  return NextResponse.json({ vendor });
}