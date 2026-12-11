-- ============================================================
-- Liquidaciones de Mercado Pago / Stripe (Fase 4 de Bancos):
-- el procesador libera el dinero NETO (bruto − comisiones −
-- impuestos) y recién ahí cae en la cuenta bancaria. Este
-- registro permite empatar el neto contra el crédito del
-- extracto (vía bank_matches con source_type = 'settlement').
--
-- Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-provider-settlements.sql
--
-- Fuente: reportes "Liberaciones" de Mercado Pago y payouts de
-- Stripe (CSV/XLSX). Todo tolerante: sin la tabla, el tab Bancos
-- muestra el aviso y el resto sigue igual.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.provider_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('mercadopago', 'stripe')),
  -- ID de la liquidación en el procesador (operación/payout); si el
  -- reporte no trae ID se guarda el hash sintético `hash:<sha256>`.
  external_id text NOT NULL,
  released_on date NOT NULL,
  gross numeric(12, 2) NOT NULL DEFAULT 0 CHECK (gross >= 0),
  fees numeric(12, 2) NOT NULL DEFAULT 0 CHECK (fees >= 0),
  net numeric(12, 2) NOT NULL DEFAULT 0,
  concept text,
  source_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vendor_id, provider, external_id)
);
CREATE INDEX IF NOT EXISTS idx_provider_settlements_vendor
  ON public.provider_settlements(vendor_id, provider, released_on DESC);
