-- ============================================================
-- Conciliación bancaria (Finanzas > Bancos): libro por cuenta,
-- egresos atribuibles a una cuenta, movimientos manuales de
-- cuenta, extractos importados y matches extracto ↔ libro.
--
-- Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-bank-reconciliation.sql
--
-- Todo es ADITIVO y tolerante: sin esta migración el tab Bancos
-- funciona con los cobros por transferencia ya atribuidos
-- (migrate-bank-accounts.sql) y avisa que faltan los egresos
-- atribuibles / la importación. Nada del panel se rompe.
-- ============================================================

-- Egresos e ingresos que salen/entran por una cuenta concretas.
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS bank_account_id uuid
  REFERENCES public.vendor_bank_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_bank_account
  ON public.expenses(bank_account_id) WHERE bank_account_id IS NOT NULL;

ALTER TABLE public.manual_income
  ADD COLUMN IF NOT EXISTS bank_account_id uuid
  REFERENCES public.vendor_bank_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_manual_income_bank_account
  ON public.manual_income(bank_account_id) WHERE bank_account_id IS NOT NULL;

ALTER TABLE public.payment_refunds
  ADD COLUMN IF NOT EXISTS bank_account_id uuid
  REFERENCES public.vendor_bank_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_payment_refunds_bank_account
  ON public.payment_refunds(bank_account_id) WHERE bank_account_id IS NOT NULL;

-- Los depósitos detectados por email (bank_deposits) también
-- saben a qué cuenta entraron cuando el comercio los asigna.
ALTER TABLE public.bank_deposits
  ADD COLUMN IF NOT EXISTS bank_account_id uuid
  REFERENCES public.vendor_bank_accounts(id) ON DELETE SET NULL;

-- Movimientos manuales de cuenta: lo que no nace de una venta ni
-- de un gasto (comisión del banco, intereses, depósito de caja,
-- traspaso entre cuentas). kind:
--   in       → entra a to_account_id
--   out      → sale de from_account_id
--   transfer → sale de from_account_id y entra a to_account_id
CREATE TABLE IF NOT EXISTS public.bank_movements_manual (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('in', 'out', 'transfer')),
  from_account_id uuid REFERENCES public.vendor_bank_accounts(id) ON DELETE SET NULL,
  to_account_id uuid REFERENCES public.vendor_bank_accounts(id) ON DELETE SET NULL,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  occurred_on date NOT NULL DEFAULT CURRENT_DATE,
  concept text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (kind = 'in' AND to_account_id IS NOT NULL)
    OR (kind = 'out' AND from_account_id IS NOT NULL)
    OR (kind = 'transfer' AND from_account_id IS NOT NULL AND to_account_id IS NOT NULL AND from_account_id <> to_account_id)
  )
);
CREATE INDEX IF NOT EXISTS idx_bank_movements_manual_vendor
  ON public.bank_movements_manual(vendor_id, occurred_on DESC);

-- Extractos importados (CSV/XLSX del banco) y sus líneas.
CREATE TABLE IF NOT EXISTS public.bank_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  bank_account_id uuid REFERENCES public.vendor_bank_accounts(id) ON DELETE SET NULL,
  period_from date NOT NULL,
  period_to date NOT NULL,
  opening_balance numeric(12, 2),
  closing_balance numeric(12, 2),
  source_format text NOT NULL DEFAULT 'csv',
  source_name text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_at timestamptz,
  imported_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bank_statements_vendor
  ON public.bank_statements(vendor_id, bank_account_id, period_from DESC);

CREATE TABLE IF NOT EXISTS public.bank_statement_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id uuid NOT NULL REFERENCES public.bank_statements(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  bank_account_id uuid REFERENCES public.vendor_bank_accounts(id) ON DELETE SET NULL,
  line_date date NOT NULL,
  description text NOT NULL DEFAULT '',
  debit numeric(12, 2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit numeric(12, 2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  balance_after numeric(12, 2),
  line_hash text NOT NULL,
  ignored_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Dedupe global por cuenta: reimportar el mismo extracto no duplica líneas.
  UNIQUE (vendor_id, bank_account_id, line_hash)
);
CREATE INDEX IF NOT EXISTS idx_bank_statement_lines_statement
  ON public.bank_statement_lines(statement_id, line_date ASC);

-- Matches extracto ↔ libro. Fuente interna polimórfica:
-- order_payment | order | booking | manual_income | expense |
-- refund | bank_manual. Una línea puede empatar contra varias
-- fuentes (y viceversa) con el monto asignado de cada match.
CREATE TABLE IF NOT EXISTS public.bank_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  statement_line_id uuid NOT NULL REFERENCES public.bank_statement_lines(id) ON DELETE CASCADE,
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  allocated_amount numeric(12, 2) NOT NULL CHECK (allocated_amount > 0),
  confidence text NOT NULL DEFAULT 'manual' CHECK (confidence IN ('exact', 'probable', 'manual')),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (statement_line_id, source_type, source_id)
);
CREATE INDEX IF NOT EXISTS idx_bank_matches_vendor
  ON public.bank_matches(vendor_id, source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_bank_matches_line
  ON public.bank_matches(statement_line_id);
