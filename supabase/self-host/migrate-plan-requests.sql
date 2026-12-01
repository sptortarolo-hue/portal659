-- Escalamiento consultivo: solicitudes de plan pago + entrevista.
--
--   docker exec -i portal659-db psql -U portal659 -d portal659 \
--     < supabase/self-host/migrate-plan-requests.sql
--
-- Aditiva: sin ella el CTA "Quiero escalar" no aparece y todo lo demás
-- (autoservicio, renew, emit_receipt, activate, soporte) sigue igual.

CREATE TABLE IF NOT EXISTS plan_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid REFERENCES vendors(id) ON DELETE SET NULL,
  profile_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  plan_slug text,
  vertical text,
  current_plan text,
  source text NOT NULL DEFAULT 'app',
  pain text,
  notes text,
  wa_link text,
  support_message_id uuid,
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'contacted', 'interview', 'quoted', 'won', 'lost')),
  created_at timestamptz NOT NULL DEFAULT now(),
  contacted_at timestamptz,
  won_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_plan_requests_status ON plan_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_plan_requests_vendor ON plan_requests(vendor_id);
