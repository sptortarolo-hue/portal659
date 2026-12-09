-- IVA discriminable por producto (sobre el precio de venta, incluido).
-- products.iva_rate: alícuota del IVA que ya trae adentro el precio de
-- venta (21% general, 10,5% reducida, 0% exento). Solo sirve para
-- discriminar neto/IVA en el ticket (Régimen de Transparencia Fiscal,
-- Ley 27.743): NO cambia el precio ni el total que paga el cliente
-- (modelo "tax inclusive" de Square/Fudo/Tiendanube: el precio cargado
-- es el final, con IVA incluido).
--
-- Las variantes heredan la alícuota del producto (no hay columna en
-- product_variants) y al vender se guarda snapshot en
-- orders.items[].iva_rate, así el ticket reimpreso no depende del ABM.
--
-- Default 21 para todo el catálogo existente: si un producto paga 10,5%
-- (panificados, carnes, frutas/verduras frescas, etc.) hay que cambiarlo
-- en el editor del producto (o en la columna iva del Excel de
-- importación) — consultalo con tu contador.
--
-- Tolerancia en código: sin esta migración el panel funciona igual (la
-- casilla avisa al guardar una alícuota distinta del 21% y el ticket no
-- discrimina).
--
-- Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-product-iva.sql

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS iva_rate numeric(5, 2) NOT NULL DEFAULT 21;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_iva_rate_check') THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_iva_rate_check
      CHECK (iva_rate IN (0, 10.5, 21));
  END IF;
END $$;

COMMENT ON COLUMN public.products.iva_rate IS
  'Alícuota de IVA incluida en el precio de venta: 21 (general), 10.5 (reducida) o 0 (exento). Solo discrimina en el ticket; no altera el precio.';
