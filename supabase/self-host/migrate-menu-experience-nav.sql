-- Modo de navegación de la carta MENU EXPERIENCE (/menu/[slug]).
--
--   'lista' (default) = la carta de siempre: buscador, chips de categoría y
--     secciones apiladas con scroll-spy.
--   'carta' = navegación por niveles: primero una grilla de categorías
--     (con foto y cantidad), y al entrar, los productos de esa categoría con
--     botón "volver" (también con el botón atrás del navegador). La búsqueda
--     sigue siendo global en los dos modos.
--
-- Default 'lista' a propósito: a nadie le cambia la carta hasta que elige.
-- Idempotente. Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 -f supabase/self-host/migrate-menu-experience-nav.sql

ALTER TABLE public.menu_experience
  ADD COLUMN IF NOT EXISTS nav_mode text NOT NULL DEFAULT 'lista';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'menu_experience_nav_mode_check'
  ) THEN
    ALTER TABLE public.menu_experience
      ADD CONSTRAINT menu_experience_nav_mode_check CHECK (nav_mode IN ('lista', 'carta'));
  END IF;
END $$;

COMMENT ON COLUMN public.menu_experience.nav_mode IS
  'Navegación de la carta MX: lista (chips + secciones) o carta (grilla de categorías → productos).';