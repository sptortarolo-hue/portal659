-- Exclusión permanente de productos del descuento manual del Mostrador
-- (descuento manual $ y %, solo mostrador: mesas no cambia).
-- products.manual_discount_excluded: true = ese producto NO entra en la base
--   del descuento manual del mostrador (ni % ni monto $ topado a la base
--   elegible). Default false = elegible, como siempre.
-- orders.manual_discount_excluded: snapshot jsonb de lo excluido al cobrar
--   ([{product_id, name, amount}] con amount = base neta post-volumen fuera
--   del descuento) para trazabilidad en ticket y detalle del pedido.
-- Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-product-manual-excluded.sql
-- Sin aplicar: todo degrada al comportamiento actual (todo elegible, sin
-- snapshot en el pedido) y el resto del panel funciona igual.

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS manual_discount_excluded boolean NOT NULL DEFAULT false;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS manual_discount_excluded jsonb NOT NULL DEFAULT '[]'::jsonb;
