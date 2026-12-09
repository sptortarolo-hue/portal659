-- ============================================================
-- Descuento por promo discriminado (consolidación vendido/cobrado, Fase 3).
--
-- Problema: la promo (producto/variante/opciones) se cocinaba dentro de
-- `orders.items[].price` y no existía columna que la guardara, así que
-- ningún total podía discriminarla: "Descuentos otorgados" en Estadísticas
-- solo veía efectivo/volumen/giftcard/manual, y la Caja mostraba uno solo.
--
-- Fix: `resolveOrderPricing` ahora calcula el descuento por promo (precio de
-- lista vs. precio promocional por línea) y se persiste acá. Las columnas y
-- el código son tolerantes: sin la migración el campo queda en 0 y todo
-- funciona igual (el helper `discountsOf` trata NULL como 0).
--
-- Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-promo-discount.sql
-- ============================================================

ALTER TABLE orders ADD COLUMN IF NOT EXISTS promo_discount numeric(12,2) NOT NULL DEFAULT 0;

-- Índice no hace falta (no se filtra por él): los totales agregan sobre
-- vendor_id + rango de fechas, que ya tienen índice.