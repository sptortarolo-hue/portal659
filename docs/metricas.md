# Métricas del portal — definiciones y capas

> **Borrador en revisión legal**: el modelo cookieless se implementó con el diseño
> de Plausible/Cloudflare (agregados diarios, sin identificadores), pero la
> adecuación de `/privacidad`, `/cookies` y el texto del banner requiere la
> validación de un abogado antes de darlo por cerrado. Ver `docs/legal-argentina.md`.
> Verificación automática: `node scripts/check-metricas-cookieless.mjs`.

## Por qué se rediseñó

Desde el 04/12/2026 la analítica con identificador persistente (`portal659-did`,
1 año) es **opt-in**: `analyticsAllowed()` da `false` sin una aceptación explícita
y el beacon cliente no manda nada. "Vistas de página" pasó a contar solo a quien
tocó *Aceptar todas* — un piso sesgado, no el tráfico. Encima, `store_visits`
(vía el viejo `VisitBeacon`) **no** estaba gateado, así que el panel mostraba dos
"visitantes" con universos distintos en la misma pantalla.

## Las tres capas (cada número lleva su sello)

| Capa | Sello | Fuente | Qué es verdad |
|---|---|---|---|
| A. Transaccional | `● Exacto` | `orders`, `quotes`, `bookings`, `vendors`/`plans` | Hechos que el usuario/comercio envió al server. Sin sesgo de consentimiento. |
| B. Cookieless diaria | `● Cookieless diario` | `portal_arrivals_daily`, `portal_searches_daily`, `portal_wa_daily`, `portal_daily_visitors` | Agregados por día sin cookie, sin IP/UA guardados y sin identidad entre días. |
| C. Consentida | `● Muestra consentida (piso)` | `portal_page_views`, `portal_events` | Analítica opt-in histórica. Piso útil para cotejar, nunca el total. |

## Definiciones (diccionario)

- **Llegada**: render server-side de home, `/buscar`, `/tienda/[slug]`, `/carta/[slug]` o `/menu/[slug]`, sin bot, sin prefetch RSC y sin autovisita (dueño/admin en su propia tienda). Se registra en el propio Server Component (`logArrival` en `src/lib/cookieless-metrics.ts`).
- **Único del día**: hash `sha256(ip|ua|día AR|secreto)` deduplicado dentro del día. Incluye el día en la entrada → **no vincula a la misma persona entre días**. El "Σ únicos del día" de un período suma días: la misma persona en dos días cuenta dos veces. Nunca rotularlo como "visitantes únicos del período".
- **Canal**: derivado en el server, sin guardar el referrer crudo. Prioridad: `src=qr-*` (QR del cartel/modal) → `utm_source` allowlisteado (`google`, `whatsapp`, `instagram`, `facebook`, `qr`) → host del referrer → `direct`. Los QR impresos antes del parámetro cuentan como directa.
- **Búsqueda**: cada render resuelto de `/buscar` con su conteo real de resultados (comercios + productos visibles, tras filtros de plan/vertical). `term_norm`: minúsculas, sin tildes, ≤60 caracteres; si parece email o teléfono (≥7 dígitos) **no se registra**. Buckets: `0`, `1-5`, `6-20`, `21+`. La navegación por rubro sin texto cuenta con término vacío.
- **Intención WhatsApp**: ping cliente a `/api/track-wa` al tocar un link `wa.me`/`api.whatsapp.com`. Suma 1 al agregado del día por comercio y `placement`. **No** es mensaje enviado ni venta: gran parte se cierra en el chat del comercio, fuera de la vista del portal. `placement='share'` (botón Compartir, `wa.me/?text=`) y `'portal'` (flotante del portal) se cuentan aparte y nunca como contacto al comercio.
- **Contactos cada 100 visitas** (por comercio y global): intención WhatsApp ÷ visitas (tienda+carta+menú) × 100. Es el KPI de marketplace para portales donde el cierre es por chat.
- **Contactados sin pedidos**: comercios con ≥1 intención WhatsApp (con atribución de comercio) y 0 pedidos en la ventana. Lista de visita comercial, no un reproche: el cierre pudo pasar en el chat.
- **Tasas del funnel** (búsqueda→micrositio→WA→pedido): cocientes de agregados del período, **no cohortes de personas**. Sirven para comparar etapas/comercios; no afirmes que "el X% de las personas…".
- **Piden/Completan tras visitar** (capa C/fallback): cociente aproximado histórico; queda como referencia secundaria rotulada piso.

## Privacidad del diseño cookieless

- Sin `Set-Cookie` en `/api/track-wa` ni en los helpers de la Capa B; no se lee `portal659-did` para la Capa B.
- La IP se usa solo en memoria para el hash del día y el rate-limit de `/api/track-wa` (clave hasheada, volátil, nunca persistida).
- `portal_daily_visitors` retiene hashes solo la ventana de reporte (purga >95 días, borrado probabilístico ~1% de las llegadas + purga manual documentada en la migración).
- Bots fuera por UA; prefetch RSC fuera; autovisitas (dueño/admin) fuera en tienda/carta/menú.
- Los términos con n chico pueden delatar intención en un barrio chico: el panel muestra el top agregado; si se expone a terceros, aplicar umbral mínimo (p. ej. n≥3).

## Fuentes y archivos

- Migración: `supabase/self-host/migrate-portal-cookieless-stats.sql` (aplicar contra el contenedor; sin ella la Capa B responde 0 y el panel avisa nombrando el archivo).
- Helpers: `src/lib/cookieless-metrics.ts` · Ping WA: `src/app/api/track-wa/route.ts`
- Enganches: `src/app/page.tsx` (home), `src/app/buscar/page.tsx` (llegada + búsqueda con resultados), `src/app/tienda/[slug]/page.tsx`, `src/app/carta/[slug]/page.tsx`, `src/app/menu/[slug]/page.tsx`; listener WA en `src/components/analytics/analytics-beacon.tsx` (cookieless, no gateado; la capa identificada sigue gateada).
- API: `GET /api/admin/traffic?days=7|30|90` (capas B+C+consentimiento) y `GET /api/admin/metrics?days=…` (capa A + visitas/WA por comercio desde la Capa B si está migrada; fallback `store_visits`/`portal_events`).
- Panel: `src/app/admin/metricas/page.tsx`.
- QR con atribución: `cartelTargetUrl` (`src/lib/cartel.ts`) y el modal "Compartí tu vidriera" agregan `?src=qr-tienda|qr-carta|qr-menu`.

## Reconciliación (cómo saber que la Capa B no miente)

1. Contar en el log de nginx los GET HTML a `/`, `/buscar*` y `/tienda/*` de los últimos 7 días (sin bots) y compararlos con `portal_arrivals_daily` del mismo período: deben andar cerca (la Capa B filtra prefetch/autovisitas/bots, el log no).
2. Cruzar "únicos del día" consentidos (Capa C) contra cookieless: la Capa C debe ser una fracción estable, no una tendencia.
3. Si WhatsApp sube y las llegadas no, sospechar el listener (placements) antes que el negocio.

## Pendiente

- Validación de abogado (textos legales e inventario de cookies: la cookie `portal659-did` sigue existiendo solo para la Capa C opt-in).
- Aplicar la migración en el VPS y observar la primera semana completa de datos (antes del 04/12 la historia es solo Capa C).
- Fase vendor (mini-reporte por comercio) reutilizando visitas/WA por comercio de la Capa B, fuera de este alcance.
