-- ============================================================
-- Cobrar al retirar (Mostrador): el pedido de retiro se arma sin cobrar
-- y queda pendiente de cobro hasta que el cliente retira (ahí se registra
-- el medio real, `paid_at` y el pago combinado). El eje de estado no
-- cambia: sigue siendo `payment_status='pending'` + `paid_at NULL`;
-- esta marca distingue este flujo del pago diferido por QR (MP) y del
-- fiado (cuenta corriente). Sin esta columna, `POST /api/vendor/pos/order`
-- con `payAtPickup` responde 503 nombrando este archivo y el resto del
-- panel funciona igual.
-- ============================================================
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS pay_at_pickup boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_orders_pay_at_pickup
  ON orders(vendor_id, created_at DESC)
  WHERE pay_at_pickup = true AND paid_at IS NULL;

COMMENT ON COLUMN orders.pay_at_pickup IS 'Mostrador retiro: pedido armado sin cobrar; se cobra al retirar/entregar (PATCH orders/[id] con charge_on_complete).';
