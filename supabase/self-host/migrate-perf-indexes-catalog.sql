-- =====================================================================
-- Índices para catálogos grandes (incidente dic-2026: comercio con 7000
-- productos, la navegación del panel dejó de ser fluida).
--
-- El cuello principal era de render (ver scripts/check-catalogo-perf.mjs),
-- pero con catálogos grandes también se nota el lado de la DB: TODAS las
-- rutas de catálogo hacen `WHERE vendor_id = $1` (y la mayoría además
-- `AND available = true`) y sin índice cada una es un seq scan completo.
--
-- `migrate-perf-indexes.sql` ya crea idx_products_vendor; estos son los
-- parciales que cubren exactamente los filtros que se usan (disponibles =
-- la mayoría de las filas, así que el índice NO conviene para todo).
--
-- Idempotente (IF NOT EXISTS). Correr contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 \
--     < supabase/self-host/migrate-perf-indexes-catalog.sql
-- =====================================================================

-- Panel (GET /api/vendor/offers carga TODO el catálogo del comercio) y
-- micrositio/carta/WA (`vendor_id = $1 AND available = true`). Parcial:
-- "los disponibles" es el caso frecuente y mantiene el índice chico.
CREATE INDEX IF NOT EXISTS idx_products_vendor_available
  ON public.products (vendor_id)
  WHERE available = true;

-- Home y /buscar: filtran por zona (columna neighborhood) + disponibles.
CREATE INDEX IF NOT EXISTS idx_products_neighborhood_available
  ON public.products (neighborhood)
  WHERE available = true;

-- Listados "ordenados por creación" (ofertas del panel, destacados nuevos).
-- Sin esto el ORDER BY created_at DESC obliga a un sort de todo el catálogo.
CREATE INDEX IF NOT EXISTS idx_products_created_at
  ON public.products (created_at DESC);

-- Variantes e imágenes: la query las trae con `product_id = ANY($1) ORDER BY
-- position`. El índice por producto ya existe (schema.sql); se agrega el de
-- posición para no ordenar en memoria el resultado.
CREATE INDEX IF NOT EXISTS idx_product_variants_product_position
  ON public.product_variants (product_id, position);

CREATE INDEX IF NOT EXISTS idx_product_images_product_position
  ON public.product_images (product_id, position);