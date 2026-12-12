# MENU EXPERIENCE — Carta QR de salón (`/menu/[slug]`)

Módulo independiente `/menu/[slug]` **sólo para gastronomía** y **sólo para vender en las mesas del salón**. No duplica catálogo ni lógica comercial: reusa `products`/`tables`/`orders` reales. No toca `order-service` como camino de pedido (tiene endpoint propio), sí reusa `resolveOrderPricing`.

## Alcance (cerrado)

- **Pedido por mesa QR** (`mode: ordering` legacy `both`): el QR lleva `?table=<id>&tableToken=<JWT>`. El token es la credencial física de la mesa: **sin vencimiento** (válido mientras la mesa exista); borrar la mesa lo revoca. Sin mesa identificada no hay pedido: la carta se mira.
- **Sólo carta visual** (`mode: menu_only`): el cliente arma una **lista informativa** para mostrársela al mozo. Vive en su propio almacenamiento (`portal659_mx_list_<vendorId>`, TTL 24 h) y **nunca** pasa por el carrito del micrositio ni crea pedidos.
- **Mostrador/pickup/delivery NO son canales MX**: el mostrador se opera desde el POS. El endpoint rechaza `mode:mostrador` con 403.

## Publicación (significa algo)

La carta completa sólo se sirve si `enabled && published`. En borrador/pausada, el público ve el estado amable “todavía no publicó su menú” (con botón de WhatsApp) y la API responde 404. El preview NO es un `?preview=1` libre: vale con sesión del dueño/admin o token de preview válido del comercio (`vendors.preview_token`). La visibilidad del comercio (pública/privada/oculta) sigue el mismo criterio que el micrositio (`canPreviewVendor`).

## Acceso

- **Cliente**: `/menu/{slug}` ej `/menu/azahar`, QR de mesa con `?table=&tableToken=`, `?product=` para abrir una ficha, `?preview=<token>` para previsualizar.
- **Comercio**: `/vendor/dashboard` → **MENU EXPERIENCE** → `/vendor/menu-experience` (`gateRequest`; sin delivery/staff). Wizard de 6 pasos: Tipo → Catálogo → Secciones → Diseño → Mesas y QR → Publicar.
- **QR**: `GET /api/vendor/menu-experience/qr?table=<id>&tableToken=1` (token permanente por mesa). El cartel genérico (`/vendor/carta-qr`, destino `menu`) apunta a la carta sin mesa: promete mirar/armar la lista, no pedir.

## Presentación (todo presentación, nada de catálogo)

- **Templates**: `immersive-hybrid` · `editorial` · `minimal` · `fast-kitchen` (+ `cardStyle`/`density` por preset). Azahar conserva identidad scoped `.mx-azahar`; el resto usa `mx.theme` del comercio.
- **Navegación** (`nav_mode`): `lista` (buscador global + chips + secciones apiladas con scroll-spy) o `carta` (grilla de categorías → productos, con volver por botón y por atrás del navegador). La búsqueda es siempre global.
- **Secciones propias** (`menu_experience.sections`): agrupamiento de presentación ajeno a las categorías del POS. Cada producto aparece una sola vez; lo no asignado cae en el bucket **“Otros”** (nunca desaparece). Sin secciones propias, la carta usa las categorías del catálogo.
- **Ficha**: variantes/modificadores reales del catálogo; el servidor revalida precio/stock/mods al pedir (`resolveOrderPricing`).
- **Payload público**: allowlist para variantes/imágenes y sanitización recursiva de productos (sin `cost_*`/proveedor/margen en ningún nivel; sin presentaciones; overrides sólo de productos visibles y sólo campos de presentación).

## Pedido de mesa

`POST /api/menu-experience/order` (rate-limit 10/min): revalida mesa con token, plan `mesas`, horario, productos ocultos en MX e idempotencia por `client_key` (tolerante). Crea `orders.channel='mesa'` con `table_id`, marca la mesa `ocupada`, campana + push al dueño y descuentos (`cash/promo/volume`) persistidos. **No reserva stock** (descuenta al cerrar la mesa, como el flujo de mesas actual) y no genera ficha CRM (el teléfono de mesa no es del cliente). El pago se define al cerrar la mesa; en el panel MX sólo se registra el medio elegido (no cobra online).

**Paridad de venta en la ficha**: combos armables por unidad (constructor compartido en modo línea; el modelo público expone `comboMembersByProduct` + variantes de miembros con la misma allowlist, sin costos) y venta por kilo con las reglas del comercio (`weight_step_kg`/`weight_min_kg`: input decimal, chips, ± por paso y error en vivo). En la carta sola (`menu_only`) ambos entran a la lista informativa con su snapshot (`comboMembers` / `unit:'kg'`), que nunca toca el carrito. Las tarjetas nunca hacen quick-add de combo/kilo: abren la ficha.

**Sin mesa identificada → lista para el mozo (fallback)**: el pedido directo exige QR de mesa válido; si no está (link general, QR sin mesa, carta sola `menu_only`, local cerrado), la carta igual ofrece la **lista informativa** (nunca crea pedidos ni toca el carrito) y lo avisa con un cartel visible. Nunca un menú de sólo mirar sin salida.

**Catálogo (panel)**: “Ocultar sin stock” (bulk) tiene su contrapartida **“Mostrar todo (N)”** (`POST /api/vendor/menu-experience/show-all-hidden`): devuelve a la carta todo lo oculto con `hidden_in_mx`; no reactiva `available=false` ni `online_available=false` (ejes del catálogo, se manejan por producto).

**Skin por datos (nunca por slug)**: un comercio puede tener identidad visual propia con `brand.skin` (hoy único preset: `azahar`, clase CSS `mx-azahar` + copy de preset en `MX_SKIN_COPY`). La paleta y el hero viven sembrados en su fila (`theme`/`hero`, editables en Diseño como cualquier comercio); el nombre visible es siempre `store_name`. Semilla de Azahar: `supabase/self-host/seed-menu-experience-azahar-skin.sql` (idempotente; aplicar una vez en el VPS). Sin skin, la carta usa tema/copy genéricos del comercio. El guardado mezcla la marca con la guardada y valida el skin contra el registro (`mxSkinIdOf`): un cliente sin el campo no lo borra.

## Datos

Reusa `vendors`, `products`, `vendor_categories`, `product_variants`, `product_images`, `product_modifiers`/`modifier_groups`, `combo_items` (componentes para armar en la ficha), `orders`, `tables`. Nuevo `menu_experience*` sólo presentación; `products.ingredients`/`products.allergens` nullable. **Nunca** `cost_*`, `mp_*`, `fiscal_*`, `preview_token`, `print_token`, supplier ni márgenes en el payload público.

## Migraciones

- `supabase/self-host/migrate-menu-experience.sql` (tablas MX) — sin ella el panel avisa y la carta no se puede guardar.
- `supabase/self-host/migrate-menu-experience-nav.sql` (`nav_mode`) — tolerante: sin ella el upsert guarda sin la columna, la carta queda en `lista` y el panel lo avisa.
- Aplicar contra el contenedor: `docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/<archivo>.sql`. **No se aplican desde acá.**

## Verificación

`npx tsc --noEmit` · `npm run build` · `npm test` · `node scripts/check-menu-experience.mjs` · `node scripts/check-cartel.ts`.
E2E locales (Playwright, móvil 390×844 + desktop 1440×900): pedido de mesa real, lista informativa sin tocar el carrito ni crear pedidos, navegación por niveles (grilla → categoría → ficha → volver por botón y por atrás), secciones propias + bucket “Otros”, y 17 caminos negativos del endpoint (cerrado, sin token, token ajeno/alterado, producto oculto, `menu_only`, payload inválido).
