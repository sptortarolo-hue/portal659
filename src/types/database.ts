export type Neighborhood = {
  slug: string;
  name: string;
  lat: number;
  lng: number;
};

export type Vertical =
  | "gastronomia"
  | "comercio"
  | "servicio"
  | "moda"
  | "salud"
  | "estetica"
  | "taller"
  | "otro";

export type PlanSlug = "gratuito" | "pedidos" | "gestion" | "oficios";

export type PlanStatus =
  | "gratuito"
  | "trial"
  | "active"
  | "expired"
  | "cancelled"
  | "preview"
  /** Gracia: el plan venció pero hay un pago por transferencia en revisión (no corta). */
  | "past_due";

/** Estado de un reclamo de pago de plan por transferencia. */
export type SubscriptionPaymentStatus = "pending" | "approved" | "rejected";

export type SubscriptionPayment = {
  id: string;
  vendor_id: string;
  plan_id: string | null;
  subscription_id: string | null;
  amount: number;
  period_start: string;
  period_end: string;
  reference: string;
  method: string;
  status: SubscriptionPaymentStatus;
  comprobante_url: string | null;
  comprobante_name: string | null;
  comprobante_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  created_at: string;
};

export type PlanReceipt = {
  id: string;
  vendor_id: string;
  payment_id: string | null;
  plan_id: string | null;
  plan_name: string | null;
  amount: number;
  period_start: string | null;
  period_end: string | null;
  method: string;
  seq: number;
  year: number;
  issued_at: string;
  emailed_at: string | null;
  /** Snapshot del descuento aplicado (null = precio de lista). */
  promo_pct: number | null;
  promo_list_price: number | null;
};

/** Datos de cobro del PORTAL (fila única, editable en /admin). */
export type PortalBank = {
  id: number;
  alias: string | null;
  cbu: string | null;
  titular: string | null;
  qr_url: string | null;
  whatsapp: string | null;
  notes: string | null;
  updated_at: string | null;
};

export type PlanFeatures = {
  info: boolean;
  cart: boolean;
  emits_orders: boolean;
  mp_payments: boolean;
  kds: boolean;
  printer: boolean;
  variants: boolean;
  modifiers: boolean;
  urgent: boolean;
  pos: boolean;
  mesas: boolean;
  reviews_manage: boolean;
  analytics_days: number;
  priority: boolean;
  /** Módulo Recetas/escandallo (gastronomía, plan Gestión integral). */
  recipes: boolean;
  /** Libro de clientes CRM (gastronomía, plan Gestión integral). */
  crm: boolean;
  /** Responder presupuestos con precio (servicios, plan Oficios). */
  quotes_respond: boolean;
  /** Cobrar seña por Mercado Pago en presupuestos/turnos (servicios, Oficios). */
  deposits: boolean;
  /** Facturación electrónica ARCA (Factura C, plan Gestión integral). */
  fiscal: boolean;
  /** Inventario compartido: proveedores, listas de precios, costos, conteos y kardex. */
  inventory: boolean;
  /** Pantalla TV: carta digital en un televisor (/pantalla/[token]). */
  screens: boolean;
};

export type Plan = {
  id: string;
  slug: PlanSlug;
  name: string;
  description: string | null;
  price_monthly: number;
  max_products: number | null;
  max_orders_month: number | null;
  /** Tope mensual de presupuestos + turnos (servicios). NULL = ilimitado. Puede faltar si la migración aún no se aplicó. */
  max_quotes_month?: number | null;
  /** Cantidad máxima de pantallas TV del comercio. 0 = sin Pantalla TV. Puede faltar si la migración no está aplicada. */
  max_screens?: number | null;
  features: PlanFeatures;
  badge: string | null;
  popular: boolean;
  sort: number;
  created_at: string;
  promo_price: number | null;
  promo_months: number | null;
  promo_ends_at: string | null;
  promo_label: string | null;
};

export type VendorSubscription = {
  id: string;
  vendor_id: string;
  plan_id: string;
  status: "trial" | "active" | "expired" | "cancelled";
  started_at: string;
  current_period_start: string;
  current_period_end: string | null;
  note: string | null;
  payment_method: string | null;
  amount: number | null;
  paid_at: string | null;
  created_at: string;
};

export type VendorTable = {
  id: string;
  vendor_id: string;
  name: string;
  capacity: number;
  status: "libre" | "ocupada" | "reservada";
  position: number;
  created_at: string;
};

export type OrderChannel = "app" | "mostrador" | "mesa";

export type ProductModifier = {
  id: string;
  product_id: string;
  group_name: string;
  options: ModifierOption[];
  required: boolean;
  max_selections: number;
  /** Mínimo exigible (solo si required). NULL/ausente = legacy (≥1 si required). */
  min_selections?: number | null;
  position: number;
  /** Grupo "Variante": aparece primero y debe elegirse una opción. */
  is_variant?: boolean;
  /** Modo de precio: "diferencia" (+$X, default) o "total" (precio final por opción, solo max=1). */
  price_mode?: string | null;
  created_at: string;
};

/** Grupo de modificadores definido una vez (muchos a muchos con productos). */
export type ModifierGroup = {
  id: string;
  vendor_id: string;
  group_name: string;
  options: ModifierOption[];
  required: boolean;
  max_selections: number;
  /** Mínimo exigible (solo si required). NULL = legacy. Puede faltar si la migración aún no se aplicó. */
  min_selections?: number | null;
  is_variant: boolean;
  /** Modo de precio: "diferencia" (+$X, default) o "total" (precio final por opción, solo max=1). */
  price_mode?: string | null;
  created_at: string;
  product_ids?: string[];
  products_count?: number;
};

export type ModifierOption = {
  label: string;
  price_mod: number;
  /** Precio final de la opción (modo "total" del grupo). Ausente = solo diferencia. */
  price_total?: number | null;
  /** Precio promocional de la opción (absoluto, misma base que el precio que reemplaza). Vacío = sin promo. */
  promo?: number | null;
  /** Familia opcional para agrupar/filtrar (ej: "Cremas", "Chocolates"). Vive en el JSONB: sin migración. */
  category?: string;
  /** Gusto pausado (ej: se acabó el pistacho): se oculta sin borrarlo. Ausente = disponible. */
  available?: boolean;
};

/** Unidad base de un insumo: peso (g), volumen (ml) o unidad (u). */
export type IngredientUnit = "g" | "ml" | "u";

/** Insumo / materia prima del módulo Recetas (escandallo). */
export type Ingredient = {
  id: string;
  vendor_id: string;
  name: string;
  base_unit: IngredientUnit;
  /** Costo por 1 unidad base, SIN IVA. */
  cost_per_unit: number;
  /** % de merma (0-100). */
  waste_pct: number;
  /** true = elaboración propia con sub-receta en recipes. */
  is_elaborated: boolean;
  notes: string | null;
  active: boolean;
  /** Stock en unidad base (g/ml/u). undefined = migración sin aplicar; null = sin control. */
  stock?: number | null;
  /** Fecha de vencimiento del lote de compra (granel). undefined = migración sin aplicar; null = sin control. */
  expires_at?: string | null;
  created_at: string;
  updated_at: string;
};

/** Cabecera de receta: un plato de carta (product_id) o un insumo
 *  elaborado (ingredient_id). Exactamente uno de los dos. */
export type Recipe = {
  id: string;
  vendor_id: string;
  product_id: string | null;
  ingredient_id: string | null;
  /** Rinde: porciones (plato) o cantidad en unidad base (sub-receta). */
  portions: number;
  instructions: string | null;
  created_at: string;
  updated_at: string;
};

/** Línea de receta: insumo + cantidad NETA + unidad de la línea. */
export type RecipeItem = {
  id: string;
  recipe_id: string;
  ingredient_id: string;
  qty_net: number;
  unit: string;
  position: number;
  created_at: string;
};

/** Tipo de comprobante de una compra (AR). */
export type ReceiptType =
  | "factura_a"
  | "factura_b"
  | "factura_c"
  | "remito"
  | "ticket"
  | "ninguno";

/** Proveedor del módulo Compras. */
export type Supplier = {
  id: string;
  vendor_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
};

/** Compra a proveedor (cabecera). El total es Σ de líneas. */
export type Purchase = {
  id: string;
  vendor_id: string;
  supplier_id: string | null;
  purchased_at: string;
  receipt_type: ReceiptType;
  receipt_number: string | null;
  notes: string | null;
  total: number;
  attachment_urls?: string[] | null;
  created_at: string;
  updated_at: string;
};

/** Línea de compra: insumo + cantidad + costo neto por unidad base. */
export type PurchaseItem = {
  id: string;
  purchase_id: string;
  ingredient_id: string;
  qty: number;
  unit: string;
  unit_cost_net: number;
  line_total: number;
  product_id?: string | null;
  variant_id?: string | null;
  /** Vencimiento informado al comprar (YYYY-MM-DD). NULL = sin fecha. */
  expires_at?: string | null;
  position: number;
  created_at: string;
};

/** Precio de un proveedor para un insumo, producto o variante. */
export type SupplierPricelist = {
  id: string;
  supplier_id: string;
  vendor_id: string;
  ingredient_id: string | null;
  product_id: string | null;
  variant_id: string | null;
  price: number;
  unit: string | null;
  updated_at: string;
};

/** Conteo físico de inventario (cabecera). */
export type StockCount = {
  id: string;
  vendor_id: string;
  status: string;
  created_by: string | null;
  created_at: string;
  closed_at: string | null;
};

/** Línea de conteo: snapshot del sistema vs contado. */
export type StockCountLine = {
  id: string;
  count_id: string;
  product_id: string | null;
  variant_id: string | null;
  ingredient_id: string | null;
  system_qty: number;
  counted_qty: number | null;
  note: string | null;
};

/** Movimiento de kardex (append-only). */
export type StockMovement = {
  id: string;
  vendor_id: string;
  product_id: string | null;
  variant_id: string | null;
  ingredient_id: string | null;
  qty_delta: number;
  reason: string;
  ref_order: string | null;
  ref_purchase: string | null;
  ref_count: string | null;
  created_by: string | null;
  created_at: string;
};

/** Link de receta compartida: otro producto a la venta del mismo batch
 *  (ej. la porción y la torta entera). El costo se deriva con `servings`;
 *  el precio sigue siendo propio de cada producto. */
export type ProductRecipeLink = {
  id: string;
  recipe_id: string;
  product_id: string;
  /** Porciones del batch que representa esta venta. */
  servings: number;
  created_at: string;
};

/** Umbrales del semáforo food-cost (global por comercio). */
export type FoodCostThresholds = {
  warn: number;
  bad: number;
};

export type VendorGallery = {
  id: string;
  vendor_id: string;
  image_url: string;
  caption: string | null;
  position: number;
  created_at: string;
};

export type Product = {
  id: string;
  vendor_id: string;
  name: string;
  description: string;
  price: number;
  currency: string;
  category: string;
  neighborhood: string;
  type: "product" | "service" | "food";
  image_url: string | null;
  stock: number | null;
  stock_low_threshold: number | null;
  stock_control?: boolean;
  /** Último costo de compra (mercadería). NULL = sin costo. */
  cost_last?: number | null;
  /** Costo promedio ponderado (mercadería). NULL = sin costo. */
  cost_avg?: number | null;
  /** Empaque por producto (migrate-product-packaging.sql). */
  packaging_mode?: "none" | "simple" | "in_recipe" | null;
  /** Costo de empaque derivado de los insumos elegidos (0 si no aplica). */
  packaging_cost?: number | null;
  /** Desglose de empaque (lo agrega GET /api/vendor/offers). */
  packaging_lines?: {
    ingredient_id: string;
    name: string;
    qty: number;
    unit_cost: number;
    base_unit?: string | null;
  }[];
  promo_price: number | null;
  available: boolean;
  /** Venta online on/off (independiente de "disponible"). Default true. */
  online_available?: boolean;
  featured_today: boolean;
  unit: string | null;
  has_variants?: boolean;
  /** true = la promo de este producto NO recibe el descuento en efectivo. */
  cash_discount_excluded?: boolean;
  /** Excluido permanente de la base del descuento manual del mostrador. */
  manual_discount_excluded?: boolean;
  /** Alícuota de IVA incluida en el precio de venta (21 | 10.5 | 0 exento);
   *  solo discrimina en el ticket. undefined = migración sin aplicar. */
  iva_rate?: number | null;
  /** Se vende de a N unidades (ej: 6). El precio es del paquete. NULL = por unidad. */
  pack_size?: number | null;
  /** Código interno del producto (SKU/código de barras). Etiquetas + escáner de mostrador. */
  sku?: string | null;
  /** PLU normalizado para etiquetas de balanza de medida variable. */
  scale_plu?: string | null;
  /** Guía de talles por producto (moda): una línea por talle — "M: Pecho 96 cm". NULL = sin guía. */
  size_guide?: string | null;
  /** Proveedor habitual (inventario). NULL = sin asignar. */
  supplier_id?: string | null;
  /** Vencimiento del stock actual (YYYY-MM-DD). NULL = sin fecha. */
  expires_at?: string | null;
  created_at: string;
};

export type ProductVariant = {
  id: string;
  product_id: string;
  color: string;
  talle: string;
  price: number;
  promo: number | null;
  stock: number;
  sku: string | null;
  /** Último costo de compra (mercadería moda). NULL = sin costo. */
  cost_last?: number | null;
  position: number;
  created_at: string;
};

export type ProductImage = {
  id: string;
  product_id: string;
  image_url: string;
  /** Color de variante asociado (moda). NULL = foto general. */
  color?: string | null;
  position: number;
  created_at: string;
};

export type Vendor = {
  id: string;
  user_id: string;
  store_name: string;
  slug: string | null;
  category: string | null;
  vertical: Vertical;
  neighborhood: string | null;
  whatsapp: string | null;
  phone: string | null;
  instagram: string | null;
  facebook: string | null;
  payment_methods: string | null;
  delivery_options: string | null;
  delivery_fee?: number | null;
  free_delivery_min?: number | null;
  /** Modo de envío: 'flat' (tarifa única) | 'zones' (hasta 3 zonas). */
  delivery_mode?: "flat" | "zones" | null;
  /** Área de reparto habitual en lenguaje barrial (ej: "Sicardi y Garibaldi, hasta la 22"). */
  delivery_area_text?: string | null;
  /** Franjas de reparto propias (NULL = mismo horario del local). */
  delivery_hours?: string | null;
  /** Base empaquetado+reparto retail en minutos. */
  delivery_prep_min?: number | null;
  /** Override de reparto: null=horario, true=forzar abierto, false=pausado. */
  delivery_override?: boolean | null;
  /** Se coordina el horario por WhatsApp (se ocultan horarios/turnos). */
  delivery_coordinar?: boolean | null;
  /** Auto-resume de la pausa (NULL = manual). */
  delivery_paused_until?: string | null;
  delivery_pause_reason?: string | null;
  /** Días especiales {"YYYY-MM-DD": {open?, close?}}. */
  delivery_extra_days?: Record<string, { open?: string | null; close?: string | null }> | null;
  services_list: string | null;
  service_area: string | null;
  free_estimate: boolean | null;
  accepting_quotes: boolean;
  verified: boolean;
  featured?: boolean;
  hours: string | null;
  /** Sobrescritura manual de apertura: null=por horarios, true=abierto, false=cerrado. */
  open_override?: boolean | null;
  location: string | null;
  address: string | null;
  description: string | null;
  image_url: string | null;
  logo_url: string | null;
  prep_time_min: number | null;
  urgent_enabled: boolean;
  /** % de recargo en urgencias (servicios, plan Oficios). NULL = sin recargo. */
  urgent_surcharge_pct?: number | null;
  /** % de seña por defecto sobre el cotizado (servicios, Oficios). NULL = 30. */
  deposit_default_pct?: number | null;
  /** Turnera pública visible en el micrositio (servicios). */
  bookings_enabled?: boolean;
  /** Bloque "días y horario preferidos" en el form de presupuesto (servicios). */
  quote_pref_enabled?: boolean;
  /** Días ofrecidos en preferencias (ej: ["lun",...,"sab"]). */
  quote_days?: string[] | null;
  /** Franjas ofrecidas (ej: ["mañana","tarde"]). */
  quote_slots?: string[] | null;
  /** Política de cancelación de turnos (estética; texto libre visible en el micrositio). */
  cancel_policy_text?: string | null;
  /** Anticipación mínima para cancelar (horas; default 24). */
  cancel_hours?: number | null;
  /** Seña al cancelar dentro del plazo: true = se devuelve (default) | false = se retiene. */
  cancel_refunds_deposit?: boolean | null;
  /** Agenda de la turnera: 'hours' (horario del local) | 'grid' (planificación por profesional). */
  booking_schedule_mode?: string | null;
  /** Recordatorios por WhatsApp (NULL = activados; false = solo push). */
  wa_reminders?: boolean | null;
  /** Link a reseñas de Google del local (para pedir opinión post-visita). */
  google_review_url?: string | null;
  /** Fidelización: cada N sesiones... */
  loyalty_every?: number | null;
  /** ...% de descuento manual. */
  loyalty_pct?: number | null;
  is_admin: boolean;
  printer_ip: string | null;
  printer_port: number | null;
  paper_size: string | null;
  auto_print: boolean;
  print_mode?: "server" | "app" | "usb" | null;
  /** Stripe Connect (cobros a la cuenta del comercio). § stripe-connect.ts */
  stripe_account_id?: string | null;
  stripe_connected_at?: string | null;
  /** Mercado Pago multi-market (OAuth por comercio). §5 docs/mp-multimarket-plan.md */
  mp_user_id?: number | null;
  mp_access_token?: string | null;
  mp_refresh_token?: string | null;
  mp_public_key?: string | null;
  mp_expires_at?: string | null;
  mp_connected_at?: string | null;
  print_token?: string | null;
  last_print_at?: string | null;
  last_print_ok?: boolean | null;
  last_print_error?: string | null;
  print_logo?: boolean | null;
  print_address?: boolean | null;
  print_phone?: boolean | null;
  print_social?: boolean | null;
  lat?: number | null;
  lng?: number | null;
  transfer_alias?: string | null;
  transfer_cbu?: string | null;
  transfer_holder?: string | null;
  transfer_qr_url?: string | null;
  /** Horas de vida de una transferencia sin confirmar (M4.2). NULL = sin vencimiento. */
  transfer_expiry_hours?: number | null;
  block_unpaid_orders?: boolean;
  /** Umbrales del semáforo food-cost (NULL = defaults 30/35). */
  food_cost_warn?: number | null;
  food_cost_bad?: number | null;
  /** Regla global de redondeo de precios calculados (migración migrate-price-rounding.sql). step 1 = sin redondeo especial. */
  price_round_step?: number | null;
  /** nearest (mitad abajo/mitad arriba, empate arriba) | up | down. */
  price_round_mode?: "nearest" | "up" | "down" | null;
  /** Offset dentro del múltiplo: 0 = múltiplo exacto; 0.99 o 99 = terminación. */
  price_round_tail?: number | null;
  /** Días de aviso anticipado de vencimientos (0 = solo vencidos). */
  expiry_alert_days?: number | null;
  /** Opt-out de venta online: false = solo contacto aunque el plan traiga carrito. */
  accepts_online_orders?: boolean | null;
  /** Exigir turno de caja abierto para cobrar en Mostrador/Mesas. */
  require_open_shift?: boolean | null;
  /** % de descuento en efectivo (NULL/0 = sin descuento). Requiere Efectivo en payment_methods. */
  cash_discount_pct?: number | null;
  /** Pedir "¿Con cuánto abonás?" en efectivo + delivery (NULL/true = se pide). */
  cash_ask_amount?: boolean | null;
  /** Cierre estricto de cocina: true = Listo exige tildar todo (default). */
  kitchen_strict_close?: boolean | null;
  /** Vista del catálogo online (comercio): lista o vidriera (grilla visual). */
  storefront_layout?: string | null;
  /** Visibilidad de la carta de mesa (/carta/[slug]): "public" o "qr_only" (default). */
  carta_visibility?: string | null;
  /** Destino del QR del cartel imprimible: "carta" (mesa) o "tienda" (micrositio). NULL = automático por vertical. */
  carta_qr_target?: "carta" | "tienda" | "menu" | null;
  /** Conciliación bancaria por email: activada. */
  bank_conciliation_enabled?: boolean | null;
  /** Bancos configurados para conciliación. */
  bank_conciliation_banks?: string[] | null;
  /** Anunciar transferencias por voz. */
  bank_conciliation_voice?: boolean | null;
  plan_id: string | null;
  plan_status: PlanStatus;
  plan_expires_at: string | null;
  trial_ends_at: string | null;
  /** CUIT del comercio para facturación electrónica ARCA. NULL = sin fiscal. */
  cuit?: string | null;
  /** Condición frente al IVA del emisor (solo etiqueta; v1 emite siempre Factura C). */
  fiscal_cond_iva?: "monotributo" | "responsable_inscripto" | string | null;
  /** Punto de venta electrónico ARCA. NULL = sin configurar. */
  fiscal_punto_venta?: number | null;
  /** Certificado X.509 (PEM, CIFRADO en reposo). */
  fiscal_cert?: string | null;
  /** Clave privada (PEM, CIFRADA en reposo). */
  fiscal_key?: string | null;
  /** Entorno ARCA: "homo" (prueba) | "prod". */
  fiscal_env?: string | null;
  /** Token secreto del link de preview compartible. NULL = sin preview compartido. */
  preview_token?: string | null;
  /** Expiración opcional del token de preview. NULL = sin expiración. */
  preview_token_expires_at?: string | null;
  /** Solicitud de publicación pendiente de aprobación del admin. */
  publish_requested_at?: string | null;
  /** Visibilidad del comercio: hidden=oculto (solo preview), private=micrositio funcional sin listar, public=visible en portal. */
  visibility?: "hidden" | "private" | "public" | null;
  visible?: boolean | null;
  created_at: string;
};

export type Booking = {
  id: string;
  product_id: string;
  customer_id: string;
  vendor_id: string;
  product_name: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  booking_date: string;
  booking_time: string;
  notes: string | null;
  status: "pending" | "confirmed" | "cancelled" | "noshow" | "completed";
  /** portal = online del cliente (cuenta al tope) · vendor = manual (no cuenta). */
  origin?: QuoteOrigin;
  duration_min?: number | null;
  quote_id?: string | null;
  /** Estética: profesional, servicio y sede del turno (opcionales). */
  staff_id?: string | null;
  service_id?: string | null;
  location_id?: string | null;
  /** Inicio/fin como timestamp (para la grilla del calendario). */
  starts_at?: string | null;
  ends_at?: string | null;
  /** Pago del turno (cobro de servicio): medio, monto cobrado en el acto,
   *  momento del cobro y momento en que se dio por atendido. */
  payment_status?: "paid" | "pending" | null;
  payment_method?: string | null;
  amount_paid?: number | null;
  paid_at?: string | null;
  completed_at?: string | null;
  /** Turno de prueba (modo preview). true = no cuenta en topes/métricas/CRM. */
  is_preview?: boolean;
  created_at: string;
};

export type Customer = {
  id: string;
  vendor_id: string;
  /** E.164 sin "+" (549...) o "lid:<id>" para chats del bot sin teléfono real. */
  phone: string;
  name: string | null;
  address: string | null;
  notes: string | null;
  last_order_at: string | null;
  total_orders: number;
  total_spent: number;
  created_at: string;
  updated_at: string;
};

export type QuoteOrigin = "portal" | "vendor";

export type Quote = {
  id: string;
  vendor_id: string;
  customer_name: string;
  customer_phone: string;
  service_name: string | null;
  description: string;
  preferred_date: string | null;
  preferred_time: string | null;
  status: "pending" | "responded" | "accepted" | "cancelled";
  vendor_notes: string | null;
  quoted_price?: number | null;
  deposit_amount?: number | null;
  deposit_pct?: number | null;
  deposit_status?: "none" | "pending" | "paid" | null;
  mp_payment_id?: string | null;
  accepted_at?: string | null;
  photo_urls?: string[] | null;
  /** portal = online del cliente (cuenta al tope) · vendor = manual (no cuenta). */
  origin?: QuoteOrigin;
  /** Consulta de prueba (modo preview). true = no cuenta en topes/métricas/CRM. */
  is_preview?: boolean;
  created_at: string;
};

export type QuoteItem = {
  id: string;
  quote_id: string;
  kind: "repuesto" | "material" | "labor";
  description: string;
  qty: number;
  unit_price: number;
  position: number;
  product_id?: string | null;
  variant_id?: string | null;
  created_at: string;
};

export type Review = {
  id: string;
  vendor_id: string;
  product_id: string | null;
  customer_id: string | null;
  customer_name: string;
  rating: number;
  comment: string | null;
  reply: string | null;
  reply_by: string | null;
  replied_at: string | null;
  created_at: string;
  reported: boolean;
  reported_at: string | null;
  report_reason: string | null;
  moderated: boolean;
  moderated_at: string | null;
  moderated_by: string | null;
};

export type OrderStatus = "new" | "confirmed" | "preparing" | "ready" | "sent" | "completed" | "cancelled";

export type Order = {
  id: string;
  vendor_id: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  customer_address: string | null;
  method: "pickup" | "delivery";
  payment_method: "whatsapp" | "efectivo" | "transferencia" | "mercadopago" | "tarjeta" | "mixto" | "fiado";
  items: OrderItem[];
  total: number;
  status: OrderStatus;
  notes: string | null;
  modification_notes: string | null;
  estimated_minutes: number | null;
  channel: OrderChannel;
  table_id: string | null;
  paid_at: string | null;
  payment_status?: "paid" | "pending";
  /** Mostrador retiro: armado sin cobrar, se cobra al retirar (migrate-pay-on-pickup). */
  pay_at_pickup?: boolean;
  pickup_number?: number | null;
  track_token?: string | null;
  /** Vence la transferencia (M4.2): null = sin vencimiento configurado. */
  transfer_deadline_at?: string | null;
  /** Motivo electivo de la cancelación (migración cancel-reason). */
  cancel_reason?: string | null;
  /** Pesables modo "confirmar": total estimado al pedir + sellos de peso (migrate-weight-confirm). */
  weight_estimated_total?: number | null;
  weight_confirmed_at?: string | null;
  weight_approved_at?: string | null;
  /** Quién canceló (comercio / Sistema — M4.2). */
  cancelled_by?: string | null;
  /** Todos los ítems son tarjetas de regalo: el flow salta Empaquetando. */
  is_gift_only?: boolean;
  /** Costo de envío del pedido (si aplica). */
  delivery_cost?: number | null;
  /** Zona de reparto elegida (id). NULL = flat / fuera de zona / retiro. */
  delivery_zone_id?: string | null;
  /** Nombre denormalizado de la zona (ticket/historial aunque se borre). */
  delivery_zone_name?: string | null;
  /** true = fuera del área habitual: entra a convenir. */
  delivery_out_of_area?: boolean | null;
  /** Fee de envío resuelto server-side (desglose exacto en ticket/WhatsApp). */
  delivery_fee?: number | null;
  /** Número legible del pedido (ticket). */
  order_number?: string | null;
  /** Descuento en efectivo aplicado (detalle para ticket/WhatsApp). */
  cash_discount?: number | null;
    /** % de descuento en efectivo aplicado. */
    cash_pct?: number | null;
    /** "¿Con cuánto paga?" (efectivo): monto con el que abona el cliente. Sirve para saber el vuelto a dar (ticket, comanda, detalle). */
    cash_amount?: number | null;
    /** Descuento por volumen aplicado (detalle para ticket/WhatsApp). */
    volume_discount?: number | null;
  /** Pedido de prueba (modo preview). true = no cuenta en topes/métricas/ingresos. */
  is_preview?: boolean;
  /** Clave de idempotencia del sync offline (UUID por acción del cliente). */
  client_key?: string | null;
  /** Hora real de la venta según el dispositivo (offline). Reportes usan esta. */
  occurred_at?: string | null;
  /** Vista local pendiente de sync (offline): no existe aún en el servidor. */
  pending?: boolean;
  /** Número provisorio del día (P-N) para vistas locales. */
  provisional?: number | null;
  /** Comprobante de transferencia (imagen/PDF) que llegó por WhatsApp al bot. */
  transfer_proof_url?: string | null;
  /** Apartado/seña (moda): reserva con pago parcial + vencimiento. */
  is_apartado?: boolean | null;
  /** Monto de la seña acordada. */
  deposit_amount?: number | null;
  /** % de seña sobre el total. */
  deposit_pct?: number | null;
  /** Estado de la seña: 'pending' (link generado) | 'paid' (cobrada) | null (sin registrar). */
  deposit_status?: "pending" | "paid" | null;
  /** Vencimiento del apartado (saldo pendiente). */
  deposit_due_at?: string | null;
  /** Cuándo se cobró la seña. */
  deposit_paid_at?: string | null;
  /** Cuándo se cobró el saldo (pedido totalmente pago). */
  remainder_paid_at?: string | null;
  /** ID del pago de Mercado Pago (seña de apartado o pedido online). */
  mp_payment_id?: string | null;
  created_at: string;
  updated_at: string;
  /** Momento en que el pedido se cerró (completed/cancelled). Frena el cronómetro. */
  closed_at?: string | null;
  /** Progreso de cocina por ítem (array paralelo a `items`). true = tildado. */
  kitchen_done?: boolean[] | null;
  /** Zona extendida del catálogo del portal elegida (Portal 659 Envíos). */
  shipping_zone_id?: string | null;
  /** Nombre denormalizado de la zona extendida (historial). */
  shipping_zone_name?: string | null;
  /** Envío activo del pedido (via join, si lo consultan con shipment). */
  shipment?: Shipment | null;
};

export type DeliveryZone = {
  id: string;
  vendor_id: string;
  name: string;
  description: string | null;
  fee: number;
  position: number;
  active: boolean;
  created_at: string;
};

/** Logística partner (Portal 659 Envíos). Alta/moderación en /admin/logisticas. */
export type Carrier = {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
  active: boolean;
  created_at: string;
};

/** Zona extendida del catálogo del portal (precio plano, sin geocoding). */
export type ShippingZone = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  eta_days: number;
  carrier_id?: string | null;
  active: boolean;
  position: number;
  created_at: string;
};

/** Opt-in del comercio a una zona extendida (migración portal-shipments). */
export type VendorShipZone = {
  id: string;
  vendor_id: string;
  shipping_zone_id: string;
  fee_override?: number | null;
  active: boolean;
  created_at: string;
};

/** Encargo de envío a logística partner (1 por pedido delivery zonificado). */
export type Shipment = {
  id: string;
  order_id: string;
  vendor_id: string;
  carrier_id?: string | null;
  shipping_zone_id?: string | null;
  shipping_zone_name?: string | null;
  /** Código público de la oblea/QR: ENV-XXXXXX. */
  code: string;
  status: "requested" | "picked_up" | "in_transit" | "delivered" | "failed_attempt" | "returned" | "cancelled";
  note?: string | null;
  failed_reason?: string | null;
  pod_photo_url?: string | null;
  requested_at: string;
  picked_up_at?: string | null;
  delivered_at?: string | null;
  created_at: string;
  updated_at: string;
};

/** Evento del tracking (pública vía /envio/[code] — sin datos del comprador). */
export type ShipmentEvent = {
  id: string;
  shipment_id: string;
  status: string;
  note?: string | null;
  photo_url?: string | null;
  created_at: string;
};

export type OrderItem = {
  product_id?: string;
  /** Variante (moda: color+talle). Permite descontar/reponer stock. */
  variant_id?: string;
  name: string;
  /** Precio de la UNIDAD (mods incluidos); con pack: precio del PAQUETE completo; por peso: precio por kilo. */
  price: number;
  /** Cantidad: entera por unidad/pack, decimal en kilos (ej: 0.542). */
  qty: number;
  /** Pack (ej: 6): qty es múltiplo y la línea = price × (qty/pack_size). */
  pack_size?: number;
  modifiers?: string[];
  requires_prep?: boolean;
  /** Unidad de venta: "kg" = fraccionado por peso (sin control de stock). */
  unit?: string;
  /** Línea manual de mostrador ("Varios"): sin producto, sin stock, fuera de estadísticas. */
  manual?: boolean;
  /**
   * Alícuota de IVA al vender (snapshot de products.iva_rate: 21 | 10.5 | 0).
   * El precio YA incluye el IVA; esto solo permite discriminar neto/IVA en
   * el ticket. Ausente = pedido anterior a la función (sin bloque de IVA).
   */
  iva_rate?: number | null;
  /** Línea de PAQUETE online (envasado): precio fijo package_price; stock cuenta 1 paquete. */
  package?: boolean;
  /**
   * Snapshot del costo unitario al vender (Fase D, margen real:
   * migrate-inventory.sql). NULL/ausente = sin dato → margen parcial.
   * Con pack: costo por unidad (línea = cost × qty). Envasado: por paquete.
   */
  cost?: number | null;
  /**
   * Componentes si el ítem es un combo (snapshot al pedir, para stock/kardex).
   * Con armado por unidad cada entrada lleva su variante (color/talle).
   */
  combo_members?: { product_id: string; name?: string; qty: number; variant_id?: string | null; color?: string | null; talle?: string | null }[];
  /** Tilde de cocina (KDS acumulativo). true = ítem ya elaborado. */
  done?: boolean;
};

export type OrderStatusLog = {
  id: string;
  order_id: string;
  status: OrderStatus;
  created_at: string;
};
