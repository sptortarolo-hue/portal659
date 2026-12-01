# Portal 659 — Planes y monetización (Sprint 8)

## Modelo de planes

El comercio **no paga por el software**, paga por **ordenarse y vender**. La escalera de
planes acompaña el crecimiento: el gratuito es solo la ficha del comercio (gancho),
y el catálogo público junto con la venta online (carrito, pedidos, turnos) arranca
en el plan pago de entrada.

> **Precios vigentes (fuente de verdad: tabla `plans` en VPS, editable en `/admin/planes`):**
> Gratuito **$0** · Básico (slug `pedidos`) **$10.000/mes** · Gestión integral **$20.000/mes** ·
> Oficios (solo servicios) **$5.000/mes**.

| Plan | Precio | Productos | Pedidos/mes (app) | Solicitudes/mes (servicios) | Features clave |
|---|---|---|---|---|---|
| **Gratuito (solo ficha)** | $0 | sin catálogo público (se pueden cargar hasta 10 en el panel) | **0** | **0** | ficha del comercio (nombre, rubro, dirección, horarios, WhatsApp, foto del local) + micrositio + QR + contacto por WhatsApp; sin carrito, sin pedidos ni turnos online |
| **Básico** (slug `pedidos`) | $10.000 | ilimitado | ilimitado | — | carrito + checkout, analytics 7 días, gestión de reseñas, seña MP; en estética "Turnera", en talleres "Taller" |
| **Gestión integral** | $20.000 | ilimitado | ilimitado | — | + POS (Mostrador) + Caja + Clientes + impresión + Pantallas TV + analytics ilimitado; gastro suma Mesas, Comanda (KDS) y **Preparación y Costo (escandallo)** |
| **Oficios** | $5.000 | — | — | ilimitado | solo servicios: cotización con precio + seña MP + urgencia con recargo + reseñas + destacado + analytics 30 días |

### Gratuito = solo ficha (nov-2026)

El Gratuito **ya no incluye carrito, venta online ni catálogo público**: publica
**solo la ficha del comercio** — nombre, rubro, dirección, horarios, WhatsApp y foto
del local — con contacto directo por WhatsApp. No publica productos, servicios,
ofertas, promos, packs ni giftcards. El micrositio muestra la ficha y el aviso
"Este comercio todavía no publicó su catálogo. Contactalo por WhatsApp"; al dueño
le muestra un CTA a `/planes`.

**El contenido cargado no se borra ni se bloquea.** Los productos/servicios siguen
en el panel, se pueden seguir armando, y se publican automáticamente al contratar
un plan pago. Por eso `max_products` sigue siendo **10** en la fila `gratuito`: si se
pusiera 0, los comercios con 10 productos cargados quedarían *overLimit* y no podrían
seguir armando el catálogo, lo cual contradice "ocultar, conservar".

El control lo hace `catalogPublic` en `EffectivePlan` (`catalogPublicFor()` en
`src/lib/plans.ts`): `true` con plan pago vigente (o en gracia), en preview y en
desarrollo; `false` para `gratuito`, `gratuito_legacy` y planes vencidos. No es un
feature de DB nuevo: no se agregó ningún flag `show_catalog`/`data_only` a `plans`.

**Grandfathering eliminado:** antes los comercios ya activos en Gratuito se movían a
la fila histórica **`gratuito_legacy`** (copia congelada con carrito y topes) y
`resolveVendorPlan` (`LEGACY_FREE_SLUG` en `src/lib/plans.ts`) les resolvía esos
features desde esa fila. Ahora **`gratuito_legacy` también queda en solo-ficha**:
sus productos/servicios se conservan en el panel pero no se publican hasta contratar.
La fila sigue existiendo para límites históricos y **no es contratable** (no aparece
en `/planes`, en `/vendor/suscripcion` ni en `pay`/`activate`/`renew`). Reglas:

- Altas nuevas: gratuito sin catálogo público ni carrito (`max_orders_month = 0`,
  `max_quotes_month = 0`, `max_products = 10` en la fila). El API de pedidos rechaza
  por `can("cart") = false` y los turnos/presupuestos online por cupo 0 (el micrositio
  oculta los formularios).
- Plan pago vencido: cae al gratuito nuevo (catálogo oculto, se bloquea lo pago, no
  se corta la app).
- En preview y en desarrollo el catálogo se muestra igual (para probar lo que se
  obtiene al contratar); en dev se puede simular el modo público con `?dataOnly=1`
  en el micrositio.

Reglas (histórico):

- **Gastronomía y comercio** compran Básico/Gestión; **servicios** solo Oficios;
  **estética** es híbrida: Básico (Turnera) o Gestión integral (venta de productos,
  fase 3)
  (`eligibleForPaid` en `src/lib/plans.ts`; `pay`/`activate` lo enforcean por vertical).
- No-gastro sin plan (salud/otros) queda en `Gratuito` como ficha de **contacto**.
- **Moda**: `MODA_FEATURES` en `src/lib/plans.ts` habilita `cart`+`emits_orders` gratis.
  Los planes pagos para moda (pos/límites/precios) siguen pendientes.
- Un plan pago **vencido** cae a su fallback gratuito (solo ficha: catálogo oculto,
  sin venta online) — no rompe la app, pero genera urgencia de renovar.
- Todos arrancan en `gratuito` (solo ficha; sin catálogo público).
- **Nunca se cobra por lead ni por trabajo** (diferencial vs Habitissimo/Cronoshare/
  GetNinjas): gratis la ficha, suscripción fija por gestión. 0 % comisión.

## Dónde viven los valores

- Tabla `plans`: `price_monthly`, `max_products`, **`max_orders_month`**, **`max_quotes_month`**, `features`
  (jsonb), `description`, `badge`, `popular`, `sort`, `promo_*`.
- `max_orders_month`: **NULL = ilimitado**, **0 = sin cupo**. El `gratuito` nuevo trae `0`
  (solo ficha, sin catálogo público ni venta online); Básico y Gestión, `NULL`.
- `max_quotes_month`: tope combinado presupuestos + turnos no cancelados del mes (solo
  rige para servicios). El `gratuito` trae `5`; Oficios trae `NULL`.
- Fallbacks en `src/lib/plans.ts`: `GRATUITO_FEATURES` (contacto, no-gastro),
  `FREE_GASTRO_FEATURES` (gastro gratuito/vencido), `MODA_FEATURES`,
  `ESTETICA_FREE_FEATURES` (turnera con tope propio de 10 + venta online con
  tope propio de 5 pedidos/mes).
- Resolución: `resolveVendorPlan()` → `EffectivePlan` con `can(feature)`,
  `analyticsDays`, `maxProducts` y `maxOrdersMonth`. Para límites, si el vendor es gastro
  sin plan vigente, lee del plan `gratuito` (así el admin configura el tope sin tocar código).

## Aplicación del tope de pedidos

- En `POST /api/orders` (`src/app/api/orders/route.ts`), tras el gate `can("cart")`:
  cuenta pedidos del vendor con `channel='app'`, `status <> 'cancelled'` y
  `created_at >= date_trunc('month', now())`. Si llega a `max_orders_month` responde **403**
  con mensaje claro de upgrade.
- El mes se cuenta en hora UTC del server (desfase ~3h en el cambio de mes; aceptado).
- Uso visible del comercio:
  - `GET /api/subscriptions/me` → `usage.ordersThisMonth / maxOrdersMonth / ordersOverLimit`.
  - Dashboard (`plan-banner`) y `/vendor/suscripcion` muestran "X de 20 pedidos este mes".

## Configuración desde el panel admin (`/admin/planes`)

Editable por plan: `name`, `description`, `price_monthly`, `max_products` (vacío =
ilimitado), `max_orders_month` (vacío = ilimitado), `badge`, `popular`, y la promo
(`promo_price`, `promo_months`, `promo_ends_at`, `promo_label`). Aplicado vía
`PATCH /api/admin/plans` (lista ALLOWED).

## Módulo Preparación y Costo / escandallo (gastronomía, plan Gestión integral)

- Feature flag `recipes` en `plans.features` (solo `gestion` en `true`; ver
  `supabase/self-host/migrate-recipes.sql`). Gate con `can("recipes")` en APIs y tab.
- Tablas: `ingredients` (insumo: unidad base g/ml/u, costo sin IVA, % merma,
  `is_elaborated`), `recipes` (cabecera: un plato **o** un elaborado, con `portions`
  = rinde), `recipe_items` (insumo + cantidad **neta** + unidad).
- Aritmética en `src/lib/costing.ts` (pura, estilo Fudo): bruta = neta ÷ (1−merma),
  línea = bruta × costo, total = Σ (+ recursión en sub-recetas con guardia
  anti-ciclos), food-cost % = costo ÷ precio, semáforo 🟢<30 🟡30–35 🔴>35,
  precio sugerido = costo ÷ food-cost objetivo.
- El costo del plato **se deriva siempre** (no se persiste): al cambiar un insumo se
  recalcula todo lo que lo usa. UI: tab **Preparación y Costo** (`RecipeManager`) + chip de
  food-cost en el Menú. Alcance v1: solo costeo informativo (sin descuento de
  stock al vender, sin CMV/teórico-vs-real — fase 2).
- **Compras** (misma feature `recipes`): `suppliers` + `purchases`/`purchase_items`
  (`supabase/self-host/migrate-purchases.sql`). Cada compra guarda proveedor, fecha,
  comprobante (A/B/C, Remito, Ticket) y líneas con costo neto; al guardar pisa el
  costo al **último precio** (los platos se recalculan solos) y deja historial para
  ver variación de precios por insumo. Borrar una compra revierte al precio anterior.
  Sin stock ni cuenta corriente (fase 2).
- **Preparación compartida** (`supabase/self-host/migrate-recipe-links.sql`): tabla
  `product_recipe_links` (producto → preparación de otro + `servings`). La misma
  elaboración se vende porcionada y entera: el costo se deriva
  (`total ÷ rinde × servings`) pero el precio, semáforo y sugerido son propios de
  cada producto. Un producto tiene preparación propia o link, nunca ambas.
- **Semáforo editable** (misma migración): `vendors.food_cost_warn/food_cost_bad`
  (NULL = 30/35). Se edita en el tab Preparación y Costo (tarjeta 🚦) vía `POST /api/vendor/me`;
  `GET /api/vendor/recipes/costs` calcula con esos umbrales y los devuelve.
- **Diferenciación online/contacto**: helper `vendorSellsOnline()` (plan con carrito
  Y `vendors.accepts_online_orders !== false`) alimenta badges `🛒 Pedí online` /
  `💬 Solo contacto` (tarjetas, micrositio), filtro `?online=1` en `/buscar` y el
  gate de `POST /api/orders` (403 si está apagado). Migración
  `migrate-online-toggle.sql`; toggle en dashboards gastro/moda.
- **Modo prueba (preview)**: con `vendors.visible = false`, `resolveVendorPlan()`
  devuelve estado `"preview"` — todo habilitado e ilimitado, sin conteo de uso
  (sin trial, sin topes, sin analytics capado). Al publicar toma el control el plan
  real; activar trial/pago en preview se bloquea con 403 ("publicá primero").
  Banner `🧪 Modo prueba` en el dashboard y badge en `/vendor/suscripcion`.
  Sin migración (usa columnas existentes).
- **Descuento en efectivo** (`migrate-cash-discount.sql`): `vendors.cash_discount_pct`
  (global, solo con Efectivo) + `products.cash_discount_excluded` (la promo no lo
  recibe, a elección por producto) + `orders.cash_discount/cash_pct` (detalle
  persistido). Micrositio muestra precio lista + efectivo con pill; checkout y
  `resolveOrderPricing` lo aplican al pagar en efectivo (nunca sobre el envío);
  ticket/WhatsApp detallan `Desc. efectivo (X%): -$Y`.

## Migración

`supabase/self-host/migrate-order-limit.sql`:

```sql
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS max_orders_month integer;

UPDATE public.plans SET max_products = NULL, max_orders_month = 20,
  features = features || '{"cart": true, "emits_orders": true}'::jsonb
WHERE slug = 'gratuito';

UPDATE public.plans SET max_products = NULL, max_orders_month = NULL WHERE slug = 'pedidos';
UPDATE public.plans SET max_orders_month = NULL WHERE slug = 'gestion';
```

Correrla en el contenedor:

```
docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-order-limit.sql
```

## Benchmark de precios (referencia de mercado)

Todo en ARS/mes, software gastronómico que también vende "pedidos sin comisión de apps":

- Fudo: $22.500 (Inicial) · $43.900 (Avanzado) · $69.500 (Pro) + módulos.
- OlaClick: free (10 pedidos/mes) · ~USD 8/mes (75) · ~USD 17/mes (400).

Portal 659 arranca ~4x por debajo de Fudo a propósito (precio de capilaridad en un
barrio); hay margen de suba una vez validada la tracción. El modelo de tope por pedidos
(no por productos) sigue el patrón de OlaClick: el plan gratis deja usar todo el menú y
se cobra cuando el negocio crece.