-- ============================================================================
-- Métricas cookieless diarias del portal (Capa B del rediseño de /admin/metricas)
-- ----------------------------------------------------------------------------
-- POR QUÉ: la analítica con identificador persistente (portal659-did, 1 año)
-- es opt-in desde el 04/12/2026 y por eso subcuenta: "Vistas de página" solo
-- ve a quien toca "Aceptar todas". Esta capa mide llegada/búsqueda/contacto
-- SIN cookie, SIN IP guardada y SIN identificador entre días:
--   · portal_arrivals_daily  — llegadas por día/entrada/canal/dispositivo
--   · portal_searches_daily  — búsquedas por día/término/rubro/bucket de resultados
--   · portal_wa_daily        — intención de contacto WhatsApp por día/comercio/placement
--   · portal_daily_visitors  — hash diario para deduplicar únicos dentro del
--                              día; se conserva solo la ventana de reporte
--                              (95 días: el selector llega a 90d) y se purga
--                              vencida. Nunca guarda IP/UA. Ver helper.
--
-- PRIVACIDAD (diseño): no hay device_id persistente, ni path con query, ni
-- término sin sanear (el helper descarta patrones tipo teléfono/email y capa
-- el término a 60 caracteres). El hash es sha256(ip|ua|día AR|secreto): dentro
-- del día deduplica; al rotar el día y purgar la fila, es irreversible.
-- vendor_id usa centinela '0000...' para "sin comercio" (permite PK compuesta).
--
-- DÍA EN HUSO ARGENTINA: el día se pasa explícito (AR_DAY_SQL), igual que en
-- portal_page_views / portal_consent_stats.
--
-- Tolerante: sin aplicar, los helpers responden sin contar y el panel muestra
-- el aviso nombrando este archivo; el resto del portal funciona igual.
--
-- Aplicar contra el contenedor (el archivo vive en el HOST):
--   docker exec -i portal659-db psql -U portal659 -d portal659 \
--     < supabase/self-host/migrate-portal-cookieless-stats.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.portal_arrivals_daily (
  day date NOT NULL,
  entry_kind text NOT NULL CHECK (entry_kind IN ('home','buscar','tienda','carta','menu')),
  vendor_id uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  channel text NOT NULL DEFAULT 'direct' CHECK (channel IN ('direct','qr','google','whatsapp','instagram','facebook','internal','other')),
  device_class text NOT NULL DEFAULT 'unknown' CHECK (device_class IN ('mobile','desktop','tablet','unknown')),
  n integer NOT NULL DEFAULT 0 CHECK (n >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, entry_kind, vendor_id, channel, device_class)
);
CREATE INDEX IF NOT EXISTS idx_portal_arrivals_day ON public.portal_arrivals_daily(day DESC);
CREATE INDEX IF NOT EXISTS idx_portal_arrivals_vendor_day ON public.portal_arrivals_daily(vendor_id, day DESC);

CREATE TABLE IF NOT EXISTS public.portal_searches_daily (
  day date NOT NULL,
  term_norm text NOT NULL DEFAULT '',
  vertical text NOT NULL DEFAULT '',
  results_bucket text NOT NULL DEFAULT '0' CHECK (results_bucket IN ('0','1-5','6-20','21+')),
  n integer NOT NULL DEFAULT 0 CHECK (n >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, term_norm, vertical, results_bucket)
);
CREATE INDEX IF NOT EXISTS idx_portal_searches_day ON public.portal_searches_daily(day DESC);

CREATE TABLE IF NOT EXISTS public.portal_wa_daily (
  day date NOT NULL,
  vendor_id uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  placement text NOT NULL DEFAULT 'tienda' CHECK (length(placement) <= 32),
  n integer NOT NULL DEFAULT 0 CHECK (n >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, vendor_id, placement)
);
CREATE INDEX IF NOT EXISTS idx_portal_wa_day ON public.portal_wa_daily(day DESC);
CREATE INDEX IF NOT EXISTS idx_portal_wa_vendor_day ON public.portal_wa_daily(vendor_id, day DESC);

-- Transitorio: 1 fila por (día, hash del día, comercio). El hash incluye el
-- día, así que entre días no se puede vincular a la misma persona ni siquiera
-- retenido. Se purga vencida la ventana de reporte (95 días) desde el helper
-- (borrado probabilístico) y puede purgarse a mano:
--   DELETE FROM portal_daily_visitors WHERE day < (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date - 95;
CREATE TABLE IF NOT EXISTS public.portal_daily_visitors (
  day date NOT NULL,
  day_hash text NOT NULL,
  vendor_id uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, day_hash, vendor_id)
);
CREATE INDEX IF NOT EXISTS idx_portal_daily_visitors_day ON public.portal_daily_visitors(day DESC);

-- Columna nueva para el conteo de llegadas a tienda que ya no pasa por
-- store_visits: los agregados diarios de arriba son la fuente; esta tabla
-- legacy se conserva intacta (histórico) y deja de alimentar el titular.
