-- ============================================================
-- migrate-price-auto.sql — Modo de cálculo de precios por comercio
--
-- 'manual' (DEFAULT): nadie ve cambiado su precio; el comercio lo edita
--   a mano o aprieta Recalcular/Calcular todos.
-- 'auto': al cambiar costo, empaque o lista, el precio se reconstruye solo
--   con priceFromCost(costo + empaque, regla de la lista, %, redondeo).
--
-- Aditivo e idempotente. Sin aplicar: el selector queda en Manual y el
-- recálculo automático no se dispara (el resto funciona como siempre).
--
-- Aplicar:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-price-auto.sql
-- ============================================================

ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS price_auto_mode text NOT NULL DEFAULT 'manual';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vendors_price_auto_mode_check') THEN
    ALTER TABLE public.vendors
      ADD CONSTRAINT vendors_price_auto_mode_check CHECK (price_auto_mode IN ('manual', 'auto'));
  END IF;
END $$;

COMMENT ON COLUMN public.vendors.price_auto_mode IS
  'manual = el precio solo cambia cuando el comercio lo recalcula; auto = se recalcula solo al cambiar costo (cost_last), empaque (packaging_cost) o lista de margen.';
