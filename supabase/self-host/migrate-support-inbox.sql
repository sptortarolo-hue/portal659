-- Centro de soporte: mensajes del panel (comercio/admin) + respuestas.
-- Aplicar en el contenedor:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-support-inbox.sql
-- Sin esta migración las rutas responden 503 nombrando este archivo.

CREATE TABLE IF NOT EXISTS support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid REFERENCES vendors(id) ON DELETE SET NULL,
  author_profile_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  area text NOT NULL CHECK (area IN ('vendor', 'admin')),
  subject text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replied', 'closed')),
  reply text,
  replied_at timestamptz,
  replied_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_messages_vendor ON support_messages(vendor_id);
CREATE INDEX IF NOT EXISTS idx_support_messages_status ON support_messages(status, created_at DESC);
