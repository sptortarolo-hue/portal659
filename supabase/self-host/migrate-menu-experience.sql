-- ============================================================
-- MENU EXPERIENCE (módulo inmersivo /menu/[slug]) — IMMERSIVE HYBRID · BOTH
-- Aditivo, idempotente, NO toca tablas existentes salvo columnas nuevas
-- nullable en `products`. Sin RLS. Aplicar contra el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-menu-experience.sql
-- NO aplicar desde acá (regla AGENTS.md). El código es tolerante sin ella:
-- `hasTable`/`hasColumn` + 503 nombrando este archivo; el resto funciona igual.
-- ============================================================

-- 1) Configuración por comercio (presentación + enriquecimiento; NUNCA precio/stock/catálogo)
CREATE TABLE IF NOT EXISTS menu_experience (
  vendor_id uuid PRIMARY KEY REFERENCES vendors(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,                 -- módulo disponible
  published boolean NOT NULL DEFAULT false,               -- visible público en /menu/[slug]
  mode text NOT NULL DEFAULT 'both'                        -- 'menu_only' | 'ordering' | 'both'
    CHECK (mode IN ('menu_only', 'ordering', 'both')),
  template text NOT NULL DEFAULT 'immersive-hybrid',      -- 'immersive-hybrid' | 'cinematic' | 'editorial' | 'minimal' | 'bold'
  card_style text NOT NULL DEFAULT 'overlay',             -- 'overlay' | 'split' | 'stacked' | 'minimal'
  density text NOT NULL DEFAULT 'comfortable',            -- 'comfortable' | 'compact'
  ordering_methods jsonb NOT NULL DEFAULT '{"pickup":true,"delivery":true,"mesa":false,"mostrador":false}'::jsonb,
  sections jsonb NOT NULL DEFAULT '[]'::jsonb,            -- orden/qué secciones mostrar
  featured jsonb NOT NULL DEFAULT '[]'::jsonb,            -- [{kind:'product',id,...}]; si vacío reusar products.featured_today
  category_order jsonb NOT NULL DEFAULT '[]'::jsonb,      -- ids vendor_categories; si vacío usar vendor_categories.position
  promo_ids jsonb NOT NULL DEFAULT '[]'::jsonb,           -- productos promo destacados; si vacío promos automáticas
  hero jsonb NOT NULL DEFAULT '{}'::jsonb,                -- {title,subtitle,cta,image_url,video_url,poster_url,media_type,overlay,align}
  theme jsonb NOT NULL DEFAULT '{}'::jsonb,               -- paleta/tipografía saneada en app (nunca se inyecta HTML/CSS)
  brand jsonb NOT NULL DEFAULT '{}'::jsonb,               -- {logo_url,cover_url,...}; si vacío reusar vendors.logo_url/image_url
  hours_override text NULL,                               -- si vacío reusar vendors.hours
  qr jsonb NOT NULL DEFAULT '{}'::jsonb,                  -- {mesa_default,campaign_default,general_label,table_token}
  locale text NOT NULL DEFAULT 'es-AR',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_menu_experience_published ON menu_experience (published) WHERE published = true;

-- 2) Overrides por producto (sin duplicar catálogo ni precio)
CREATE TABLE IF NOT EXISTS menu_experience_product (
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  featured boolean NOT NULL DEFAULT false,
  recommended boolean NOT NULL DEFAULT false,
  badge text NULL,                                        -- 'Recomendado','Promo','Nuevo',...
  sort int NOT NULL DEFAULT 0,
  hidden_in_mx boolean NOT NULL DEFAULT false,            -- ocultar sólo en MENU EXPERIENCE
  hero_image_url text NULL,
  hero_video_url text NULL,
  gallery_json jsonb NULL,                                -- [{image_url,alt,position}]
  ingredients text NULL,                                  -- si vacío reusar products.ingredients/description
  allergens text[] NOT NULL DEFAULT '{}',                 -- si vacío reusar products.allergens
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vendor_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_mx_product_vendor ON menu_experience_product (vendor_id);
CREATE INDEX IF NOT EXISTS idx_mx_product_featured ON menu_experience_product (vendor_id, featured) WHERE featured = true;

-- 3) Media propia del módulo (además de vendors.logo_url/image_url, product_images, vendor_gallery)
CREATE TABLE IF NOT EXISTS menu_experience_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('hero_image','hero_video','cover','poster','logo','section','product_override')),
  url text NOT NULL,
  alt text NULL,
  caption text NULL,
  product_id uuid NULL REFERENCES products(id) ON DELETE SET NULL,
  width int NULL,
  height int NULL,
  mime text NULL,
  bytes int NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mx_media_vendor ON menu_experience_media (vendor_id, kind);

-- 4) Enriquecimiento de catálogo (aditivo nullable; compatible con todo lo existente)
ALTER TABLE products ADD COLUMN IF NOT EXISTS ingredients text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS allergens text[] NOT NULL DEFAULT '{}';

COMMENT ON TABLE menu_experience IS 'MENU EXPERIENCE: config inmersiva por comercio. No duplica catálogo; orden/precio/stock siguen en products/orders.';
COMMENT ON COLUMN products.ingredients IS 'Ingredientes de venta (texto) para ficha inmersiva. NULL = usar description.';
COMMENT ON COLUMN products.allergens IS 'Alérgenos informados (text[]). Vacío = no informado.';
