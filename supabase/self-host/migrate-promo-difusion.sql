-- Canal de difusión de la Promoción del barrio: publicación automática de
-- las listas de /admin/promocion en (a) grupos de WhatsApp del barrio vía el
-- número central del portal (APK Wa Link) y (b) Instagram vía la Graph API
-- de Meta (Content Publishing).
--
-- Tolerancia: TODO el código detecta las tablas con to_regclass antes de
-- leerlas. Sin esta migración, las APIs responden 503 nombrando este archivo
-- y el panel muestra el aviso (el resto del portal funciona igual).
--
-- Aplicar contra el contenedor (el archivo vive en el HOST):
--   docker exec -i portal659-db psql -U portal659 -d portal659 \
--     < supabase/self-host/migrate-promo-difusion.sql

-- ---------------------------------------------------------------------------
-- Grupos de WhatsApp destino. El JID se pega a mano (termina en @g.us): se
-- obtiene con el número emisor dentro del grupo. No hace falta rebuild del
-- relay: el cerebro ya acepta un JID como destino.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS promo_wa_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone text NOT NULL DEFAULT 'sicardi-garibaldi',
  nombre text NOT NULL,
  -- JID del grupo tal cual lo usa WhatsApp (ej. 5491100000000-1234567890@g.us).
  jid text NOT NULL,
  -- Pausa blanda por grupo (no se borra: deja de recibir difusiones).
  active boolean NOT NULL DEFAULT true,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT promo_wa_groups_jid_format CHECK (jid ~ '^[0-9]+(-[0-9]+)?@g\.us$')
);

-- Un grupo no se carga dos veces (mismo JID, aunque sea de otra zona).
CREATE UNIQUE INDEX IF NOT EXISTS promo_wa_groups_jid_unique
  ON promo_wa_groups (jid);

CREATE INDEX IF NOT EXISTS promo_wa_groups_active
  ON promo_wa_groups (zone, active);

-- ---------------------------------------------------------------------------
-- Cola de difusión. Una fila = UNA publicación por destino: difundir una
-- lista a 3 grupos + Instagram = 4 filas. Los textos son SNAPSHOT: si el
-- producto cambia de precio después, la fila ya encolada no se altera.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS promo_difusion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  canal text NOT NULL CHECK (canal IN ('wa', 'ig')),
  zone text NOT NULL DEFAULT 'sicardi-garibaldi',
  kind text NOT NULL CHECK (kind IN ('destacado', 'mas_vendido', 'recomendado')),
  -- 'item' = un producto; 'lista' = la lista completa (hasta PROMO_CAP).
  scope text NOT NULL CHECK (scope IN ('item', 'lista')),
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  -- Destino: JID del grupo (wa) o 'portal' (la cuenta única de Instagram).
  destino text NOT NULL,
  -- Snapshot de la tarjeta 4:5 (misma para los dos canales).
  image_url text NOT NULL,
  -- Texto de WhatsApp (markdown permitido) / caption de Instagram (sin
  -- markdown: los *no* se renderizan). Ambos editables antes de encolar.
  wa_texto text,
  ig_caption text,
  estado text NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'enviado', 'error', 'descartado')),
  intentos int NOT NULL DEFAULT 0,
  error_motivo text,
  -- Cuándo se puede reintentar (pacing anti-ban + backoff de errores).
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  aprobado_por uuid REFERENCES profiles(id) ON DELETE SET NULL,
  aprobado_at timestamptz,
  enviado_at timestamptz,
  -- Id del post devuelto por Instagram (para trazabilidad).
  ig_media_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Lo primero que corre el cron: pendientes cuya hora ya llegó.
CREATE INDEX IF NOT EXISTS promo_difusion_pending
  ON promo_difusion (estado, next_attempt_at);

-- Contadores del día y anti-duplicados de la difusión automática.
CREATE INDEX IF NOT EXISTS promo_difusion_destino
  ON promo_difusion (destino, estado, enviado_at);

CREATE INDEX IF NOT EXISTS promo_difusion_producto
  ON promo_difusion (product_id, canal, created_at);

-- ---------------------------------------------------------------------------
-- Cuenta de Instagram del portal (UNA sola fila, id = 1). El token viaja
-- cifrado (AES-256-GCM, misma MP_TOKEN_KEY que mp-oauth): nunca en plano.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS promo_ig_account (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ig_user_id text,
  page_id text,
  username text,
  token_cifrado text,
  -- Vencimiento del token (el admin lo setea; el cron avisa antes).
  token_expira_at timestamptz,
  habilitado boolean NOT NULL DEFAULT false,
  ultimo_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO promo_ig_account (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Config global del canal (clave → valor, patrón portal_settings).
-- Defaults conservadores: la difusión AUTOMÁTICA arranca apagada — el admin
-- la prende cuando quiere; WhatsApp tiene tope diario y gap entre envíos.
-- ---------------------------------------------------------------------------
INSERT INTO portal_settings (key, value) VALUES
  ('promo_difusion',
   '{"habilitado": true, "auto": false, "wa_max_dia": 8, "wa_gap_min": 15, "ig_max_dia": 3}'::jsonb)
  ON CONFLICT (key) DO NOTHING;