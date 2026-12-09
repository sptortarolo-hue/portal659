-- ============================================================
-- Multi-caja (consolidación vendido/cobrado, Fase 5): varias cajas por
-- comercio, cada una con su turno abierto, su arqueo y su Z. El comercio
-- de una sola caja no nota cambios (queda la caja "Principal").
--
-- - vendor_cash_boxes: puestos (Mostrador, Mesas, Barra…). Máx. 5 activas
--   (enforceado en la API). Una sola default por comercio.
-- - cash_shifts.cash_box_id + cash_closings.cash_box_id/name (snapshot).
-- - El índice único de turno abierto pasa de por-comercio a por-caja:
--   pueden coexistir turnos abiertos en cajas distintas.
-- - cash_box_id nullable en orders/order_payments/bookings/manual_income/
--   expenses = la caja física del cobro. NULL = sin caja física (online
--   MP/Stripe o histórico sin asignar): cuenta solo en el consolidado.
-- - cash_transfers + cash_movements.transfer_id: traspasos entre cajas
--   (par atómico salida/entrada, Fase 8).
--
-- Backfills por ventana: antes solo pudo existir un turno abierto a la
-- vez, así que las ventanas históricas no se superponen y la imputación
-- por paid_at/fecha es determinista.
--
-- Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-cash-boxes.sql
-- ============================================================

CREATE TABLE IF NOT EXISTS public.vendor_cash_boxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_boxes_default
  ON public.vendor_cash_boxes(vendor_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS idx_cash_boxes_vendor
  ON public.vendor_cash_boxes(vendor_id, sort_order, created_at);

-- Caja "Principal" para cada comercio con historia de caja.
INSERT INTO public.vendor_cash_boxes (vendor_id, name, is_default, sort_order)
SELECT DISTINCT v.id, 'Principal', true, 0
  FROM public.vendors v
  WHERE EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.vendor_id = v.id)
     OR EXISTS (SELECT 1 FROM public.cash_closings c WHERE c.vendor_id = v.id)
ON CONFLICT (vendor_id) WHERE is_default DO NOTHING;

-- Turnos: caja del turno.
ALTER TABLE public.cash_shifts
  ADD COLUMN IF NOT EXISTS cash_box_id uuid REFERENCES public.vendor_cash_boxes(id) ON DELETE SET NULL;
UPDATE public.cash_shifts s
   SET cash_box_id = b.id
  FROM public.vendor_cash_boxes b
 WHERE b.vendor_id = s.vendor_id AND b.is_default AND s.cash_box_id IS NULL;
DROP INDEX IF EXISTS public.uq_cash_shifts_open;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_shifts_open_box
  ON public.cash_shifts(vendor_id, COALESCE(cash_box_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_cash_shifts_box
  ON public.cash_shifts(vendor_id, cash_box_id, opened_at DESC);

-- Cierres (Z): caja del cierre + snapshot del nombre + declarado por medio.
ALTER TABLE public.cash_closings
  ADD COLUMN IF NOT EXISTS cash_box_id uuid REFERENCES public.vendor_cash_boxes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cash_box_name text,
  ADD COLUMN IF NOT EXISTS declared_by_method jsonb;
-- (CON CTE: la tabla destino no se puede referenciar en el JOIN ON del FROM.)
WITH resolved AS (
  SELECT c.id,
         COALESCE(s.cash_box_id, b.id) AS box_id,
         COALESCE(sb.name, b.name) AS box_name
    FROM public.cash_closings c
    LEFT JOIN public.cash_shifts s ON s.id = c.shift_id
    LEFT JOIN public.vendor_cash_boxes sb ON sb.id = s.cash_box_id
    JOIN public.vendor_cash_boxes b ON b.vendor_id = c.vendor_id AND b.is_default
   WHERE c.cash_box_id IS NULL
)
UPDATE public.cash_closings c
   SET cash_box_id = r.box_id,
       cash_box_name = COALESCE(r.box_name, 'Principal')
  FROM resolved r
 WHERE r.id = c.id;

-- Sello de caja física en los hechos de cobro.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS cash_box_id uuid REFERENCES public.vendor_cash_boxes(id) ON DELETE SET NULL;
ALTER TABLE public.order_payments
  ADD COLUMN IF NOT EXISTS cash_box_id uuid REFERENCES public.vendor_cash_boxes(id) ON DELETE SET NULL;
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS cash_box_id uuid REFERENCES public.vendor_cash_boxes(id) ON DELETE SET NULL;
ALTER TABLE public.manual_income
  ADD COLUMN IF NOT EXISTS cash_box_id uuid REFERENCES public.vendor_cash_boxes(id) ON DELETE SET NULL;
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS cash_box_id uuid REFERENCES public.vendor_cash_boxes(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_orders_vendor_box_paid
  ON public.orders(vendor_id, cash_box_id, paid_at) WHERE cash_box_id IS NOT NULL;

-- Backfill por ventana de turno (históricamente sin superposición).
UPDATE public.orders o
   SET cash_box_id = s.cash_box_id
  FROM public.cash_shifts s
 WHERE s.vendor_id = o.vendor_id AND s.cash_box_id IS NOT NULL
   AND o.cash_box_id IS NULL AND o.paid_at IS NOT NULL
   AND o.channel IN ('mostrador', 'mesa')
   AND o.paid_at >= s.opened_at AND o.paid_at < COALESCE(s.closed_at, now());

-- (CON CTE: misma salvedad que en cash_closings.)
WITH resolved AS (
  SELECT p.id, COALESCE(o.cash_box_id, s.cash_box_id) AS box_id
    FROM public.order_payments p
    JOIN public.orders o ON o.id = p.order_id
    LEFT JOIN public.cash_shifts s
      ON s.vendor_id = p.vendor_id AND p.created_at >= s.opened_at
     AND p.created_at < COALESCE(s.closed_at, now())
   WHERE p.cash_box_id IS NULL
)
UPDATE public.order_payments p
   SET cash_box_id = r.box_id
  FROM resolved r
 WHERE r.id = p.id AND r.box_id IS NOT NULL;

UPDATE public.bookings b
   SET cash_box_id = s.cash_box_id
  FROM public.cash_shifts s
 WHERE s.vendor_id = b.vendor_id AND s.cash_box_id IS NOT NULL
   AND b.cash_box_id IS NULL AND b.paid_at IS NOT NULL
   AND b.paid_at >= s.opened_at AND b.paid_at < COALESCE(s.closed_at, now());

UPDATE public.manual_income mi
   SET cash_box_id = s.cash_box_id
  FROM public.cash_shifts s
 WHERE s.vendor_id = mi.vendor_id AND s.cash_box_id IS NOT NULL
   AND mi.cash_box_id IS NULL
   AND mi.created_at >= s.opened_at AND mi.created_at < COALESCE(s.closed_at, now());

UPDATE public.expenses e
   SET cash_box_id = s.cash_box_id
  FROM public.cash_movements m
  JOIN public.cash_shifts s ON s.id = m.shift_id
 WHERE e.source = 'caja' AND e.source_id = m.id AND e.cash_box_id IS NULL;

-- Traspasos entre cajas (Fase 8): par atómico salida/entrada.
CREATE TABLE IF NOT EXISTS public.cash_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  from_box_id uuid REFERENCES public.vendor_cash_boxes(id) ON DELETE SET NULL,
  to_box_id uuid REFERENCES public.vendor_cash_boxes(id) ON DELETE SET NULL,
  from_shift_id uuid REFERENCES public.cash_shifts(id) ON DELETE SET NULL,
  to_shift_id uuid REFERENCES public.cash_shifts(id) ON DELETE SET NULL,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cash_transfers_vendor
  ON public.cash_transfers(vendor_id, created_at DESC);
ALTER TABLE public.cash_movements
  ADD COLUMN IF NOT EXISTS transfer_id uuid REFERENCES public.cash_transfers(id) ON DELETE SET NULL;