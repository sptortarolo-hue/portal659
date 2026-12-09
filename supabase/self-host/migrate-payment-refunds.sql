-- ============================================================
-- Reembolsos como hecho financiero (consolidación, Fase 7).
--
-- Problema: cancelar una venta revertía stock/CRM/giftcards, pero la
-- devolución de la plata NO quedaba registrada: el egreso no impactaba
-- el cajón del día en que salía y el reembolso de una venta de ayer
-- aparecía como diferencia de caja de hoy.
--
-- payment_refunds: una fila por devolución (total o parcial), vinculada
-- al pedido (y pago original si se conoce), con medio, caja desde la que
-- salió la plata, motivo, autor y si repuso stock. Los totales (Caja,
-- Estadísticas) restan reembolsos en la punta COBRADO por su fecha/medio/
-- caja; en VENDIDO quedan como línea "Devoluciones" (la venta no se borra).
--
-- Nota MP/Stripe: el token del comercio solo cobra (sin refund API por
-- diseño de seguridad). Un reembolso hecho en MP/Stripe se asienta acá
-- como devolución externa ya realizada, o se registra a mano al devolver
-- en efectivo/transferencia.
--
-- Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-payment-refunds.sql
-- ============================================================

CREATE TABLE IF NOT EXISTS public.payment_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  order_payment_id uuid REFERENCES public.order_payments(id) ON DELETE SET NULL,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  method text NOT NULL DEFAULT 'efectivo',
  cash_box_id uuid REFERENCES public.vendor_cash_boxes(id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT '',
  restock boolean NOT NULL DEFAULT false,
  external_ref text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payment_refunds_vendor_date
  ON public.payment_refunds(vendor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_refunds_order
  ON public.payment_refunds(order_id);