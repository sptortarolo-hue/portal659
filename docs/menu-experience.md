# MENU EXPERIENCE — IMMERSIVE HYBRID · BOTH

Módulo independiente `/menu/[slug]`. No duplica catálogo ni lógica comercial. No toca `order-service`, `pricing`, `stock`, `menu-studio`, `/tienda`, `/carta`, `/checkout`.

## Acceso
- **Cliente**: `/menu/{slug}` ej `/menu/azahar`, QR, `?table=`, `?mesa=`, `?src=`, `?mode=`, `?campaign=`, `?ref=`, `?category=`, `?product=`, `?preview=`.
- **Comercio**: `/vendor/dashboard` → **MENU EXPERIENCE** → `/vendor/menu-experience`. `gateRequest`, no `delivery`, no `staff`. Preview `?preview=1`, publicar.
- **QR**: `GET /api/vendor/menu-experience/qr`. No invalida QR `/carta` + `/tienda`.

## Modos
`mode = menu_only | ordering | both` (default `both`). **MENU ONLY** sin carrito/envío/confirmación. **MENU+ORDERING/BOTH** reusa `useCart` + `POST /api/orders` + `POST /api/payments`. Server revalida precio/stock/cantidad/mods/combo con `resolveOrderPricing` + `createOrder`. **Mesa** `tables.id + vendor_id` server; `can('mesas')`. (F8 mesa public ordering `POST /api/menu-experience/order` pendiente; hoy mesa QR muestra mesa + `ordering_methods.mesa`, app ordering reusa `/api/orders`.)

## Datos
Reusa `vendors`, `products`, `vendor_categories`, `product_variants`, `product_images`, `product_modifiers`/`modifier_groups`, `combo_items`, `orders`, `tables`. Nuevo `menu_experience*` sólo presentación; `products.ingredients`/`products.allergens` nullable. **No `cost_*`, `mp_*`, `fiscal_*`, `preview_token`, `print_token`.**

## Migración
`supabase/self-host/migrate-menu-experience.sql`. **No se aplica desde acá.** `docker exec -i portal659-db psql -U portal659 -d portal659 < …`. Tolerante `hasTable` + 503 nombrando el archivo.

## Verificación
`npx tsc --noEmit`, `npm run build`, `npm test`, `node scripts/check-menu-experience.mjs`. Mobile, `prefers-reduced-motion`, regresión `order-service`/`pricing`/`cart`/`mesas`.

## Fases
F1 auditoría · F2 arquitectura · F3 prototipo · F4 catálogo/API · F5 fichas · F6 carrito/pedidos · F7 admin · F8 QR · F9 pruebas. No todas a la vez. Referencia `azahar`.
