-- ============================================================================
-- Consentimiento de cookies: contador de decisiones (first-party).
--   portal_consent_stats — (día, kind, n): agrega en contadores, SIN fila
--                           por evento y SIN identificador de dispositivo.
-- ----------------------------------------------------------------------------
-- POR QUÉ EXISTE ESTA TABLA
-- Desde el 04/12/2026 (commit 45770dc5) la analítica propia es OPT-IN: sin una
-- decisión explícita a favor, `analyticsAllowed()` da false y el beacon de
-- /api/track-page no manda nada. Consecuencia: el contador de "visitantes
-- únicos" de /admin/admin dejó de medir a todo el mundo y pasó a medir solo a
-- quien toca "Aceptar todas" — la cuenta se derrumbó sin que el tráfico real
-- bajara. Esta tabla permite ver las dos mitades por separado.
--
-- DISEÑO PRIVACIDAD-PRIMERO
--   · No hay device_id, ni cookie, ni IP, ni path: solo un contador por día y
--     tipo de evento. Un incremento atómico no necesita identificar a nadie.
--   · `shown` cuenta SESIONES (no visitantes únicos): el cliente lo manda una
--     vez por sesión/día vía sessionStorage, así un visitante que recarga 10
--     veces no pesa 10. Igual es un piso: quien vuelve en otra sesión sin
--     haber decidido vuelve a contar.
--   · `all` / `necessary` cuentan decisiones explícitas. El beacon de decisión
--     NO está gateado por `analyticsAllowed()` — si lo estuvara, rechazar la
--     analítica haría invisible el propio rechazo y la tasa quedaría sesgada.
--   · Por eso ésta NO reemplaza a portal_page_views: la sigue alimentando el
--     opt-in de siempre. Acá se mide el embudo del consentimiento.
--
-- DÍA EN HUSO ARGENTINO: mismo motivo que migrate-portal-analytics.sql (el
-- contenedor corre en UTC) — el beacon pasa `day` explícito y las lecturas de
-- /api/admin/traffic usan la misma conversión.
--
-- Aplicar contra el contenedor (el archivo vive en el HOST):
--   docker exec -i portal659-db psql -U portal659 -d portal659 \
--     < supabase/self-host/migrate-portal-consent-stats.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.portal_consent_stats (
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('shown', 'all', 'necessary')),
  n integer NOT NULL DEFAULT 0 CHECK (n >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, kind)
);

-- Lectura del panel: siempre los últimos N días por kind.
CREATE INDEX IF NOT EXISTS idx_portal_consent_stats_day
  ON public.portal_consent_stats(day DESC);