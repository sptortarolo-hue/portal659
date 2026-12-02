-- MENU EXPERIENCE: permitir carta_qr_target='menu' (QR → /menu/[slug]).
-- Aditivo, idempotente. No invalida QR 'carta'/'tienda'. Aplicar contra portal659-db.
ALTER TABLE public.vendors DROP CONSTRAINT IF EXISTS vendors_carta_qr_target_check;
ALTER TABLE public.vendors
  ADD CONSTRAINT vendors_carta_qr_target_check
  CHECK (carta_qr_target IS NULL OR carta_qr_target IN ('carta', 'tienda', 'menu'));
