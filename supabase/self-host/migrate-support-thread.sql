-- Hilo de soporte: cada respuesta (del comercio o del admin) es una fila.
-- El campo support_messages.reply se conserva como "última respuesta" para
-- compatibilidad con instalaciones que todavía no corren esta migración.
--
--   docker exec -i portal659-db psql -U portal659 -d portal659 \
--     < supabase/self-host/migrate-support-thread.sql

CREATE TABLE IF NOT EXISTS support_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES support_messages(id) ON DELETE CASCADE,
  author_role text NOT NULL CHECK (author_role IN ('vendor', 'admin')),
  author_profile_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_replies_message ON support_replies(message_id, created_at);
