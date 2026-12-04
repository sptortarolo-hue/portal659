-- ============================================================
-- SALDO DE INICIO DE ACTIVIDADES (efectivo + banco), discriminado.
--
-- Cuando un comercio empieza a operar con Portal 659 ya tiene plata
-- en el cajón y en el banco. Este registro guarda esa foto UNA sola
-- vez, discriminada:
--
--   kind='efectivo' -> un monto (plata física de la caja).
--   kind='banco'    -> una fila por cuenta (o una fila libre si el
--                      comercio todavía no cargó cuentas).
--
-- NO es un movimiento de caja: no suma ni resta al arqueo ni al
-- cierre (Z). Es el punto de partida histórico que se muestra en
-- Hoy (al cargarlo) y en Caja (siempre, de solo lectura).
--
-- Decisiones de diseño:
--  - `bank_account_id` va SIN FK a `vendor_bank_accounts` a
--    propósito: esa migración puede no estar aplicada y el saldo
--    tiene que poder cargarse igual. `label` es un SNAPSHOT: si la
--    cuenta se renombra o se desactiva, el histórico no cambia.
--  - `created_at` se conserva al corregir (es la fecha del primer
--    registro); `updated_at/updated_by` guardan la última
--    corrección, que el panel muestra ("corregido el ... por ...").
--  - Un solo efectivo y una sola fila por cuenta (índices únicos
--    parciales), para que no se duplique por doble envío.
--
-- Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 \
--     < supabase/self-host/migrate-opening-balance.sql
-- ============================================================

CREATE TABLE IF NOT EXISTS public.vendor_opening_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('efectivo', 'banco')),
  -- Snapshot de la cuenta (la fila de vendor_bank_accounts, sin FK).
  bank_account_id uuid,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Un solo saldo de efectivo por comercio.
CREATE UNIQUE INDEX IF NOT EXISTS uq_vendor_opening_cash
  ON public.vendor_opening_balances(vendor_id) WHERE kind = 'efectivo';

-- Una sola fila por cuenta bancaria.
CREATE UNIQUE INDEX IF NOT EXISTS uq_vendor_opening_account
  ON public.vendor_opening_balances(vendor_id, bank_account_id)
  WHERE bank_account_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_vendor_opening_balances_vendor
  ON public.vendor_opening_balances(vendor_id);