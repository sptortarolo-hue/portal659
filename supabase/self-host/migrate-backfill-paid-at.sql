-- ============================================================
-- Backfill del registro de COBRO de los pedidos online en efectivo.
-- Plan de consolidación "vendido vs. cobrado" (Fase 2).
--
-- Problema: los pedidos app pagados en efectivo/"coordinar" nacían con
-- payment_status='paid' pero SIN paid_at (solo se sellaba al marcar
-- "pagado", que en la UI es exclusivo de transferencias). La Caja filtra
-- por paid_at, así que esas ventas NUNCA entraban a ningún total de caja
-- mientras Estadísticas y el panel de Hoy sí las contaban → la diferencia
-- de totales que reportaban los comercios.
--
-- Fix de código (ya aplicado): al COMPLETAR el pedido se sella paid_at.
-- Este backfill corrige los históricos del período en curso usando la
-- fecha de cierre real (o la última actualización), sin inventar fechas.
--
-- Idempotente: solo toca filas con paid_at NULL.
-- Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-backfill-paid-at.sql
-- ============================================================

WITH updated AS (
  UPDATE orders
     SET paid_at = COALESCE(closed_at, updated_at, created_at)
   WHERE paid_at IS NULL
     AND payment_status = 'paid'
     AND COALESCE(is_preview, false) = false
     AND status <> 'cancelled'
  RETURNING id
)
SELECT COUNT(*)::int AS pedidos_actualizados FROM updated;