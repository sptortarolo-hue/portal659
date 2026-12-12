-- ============================================================================
-- MENU EXPERIENCE — identidad de Azahar como CONFIGURACIÓN (skin por datos)
-- ----------------------------------------------------------------------------
-- Reemplaza el hardcodeo por slug que vivía en el código (paleta, copy de
-- portada y clase CSS se decidían con `slug === 'azahar'`). Con esto:
--   brand.skin = 'azahar'     -> la carta aplica el preset CSS/copy "azahar"
--   theme                   -> paleta propia sembrada en la fila (editable en
--                              Diseño como cualquier otro comercio)
--   hero.title/subtitle/cta -> copy de portada sembrado (editable en Diseño)
-- Idempotente: el skin se (re)afirma; el tema sólo se siembra la primera vez
-- (después mandan las ediciones del wizard) y el hero sólo completa vacíos.
-- Aplicar UNA vez contra el contenedor (ver AGENTS.md):
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/seed-menu-experience-azahar-skin.sql
-- ============================================================================
UPDATE public.menu_experience me
   SET brand = COALESCE(me.brand, '{}'::jsonb) || '{"skin":"azahar"}'::jsonb,
       theme = CASE
         WHEN COALESCE(me.brand ->> 'skin', '') <> 'azahar' THEN
           COALESCE(me.theme, '{}'::jsonb) || jsonb_build_object(
             'mode', 'light',
             'primary', '#382820',
             'accent', '#C87559',
             'background', '#F7F3EC',
             'surface', '#FFFEFB',
             'text', '#382820',
             'muted', '#796455'
           )
         ELSE me.theme
       END,
       hero = COALESCE(me.hero, '{}'::jsonb)
         || CASE WHEN COALESCE(me.hero ->> 'title', '') = ''
                 THEN jsonb_build_object('title', 'Café de especialidad & momentos para disfrutar')
                 ELSE '{}'::jsonb END
         || CASE WHEN COALESCE(me.hero ->> 'subtitle', '') = ''
                 THEN jsonb_build_object('subtitle', 'Desayunos, meriendas y mucho más')
                 ELSE '{}'::jsonb END
         || CASE WHEN COALESCE(me.hero ->> 'cta', '') = ''
                 THEN jsonb_build_object('cta', 'Explorar menú')
                 ELSE '{}'::jsonb END,
       updated_at = now()
 WHERE me.vendor_id = (SELECT id FROM public.vendors WHERE slug = 'azahar');
