-- Caché de extracción de comprobantes (Compras → "Leer factura").
-- Aplicar:
--   docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-invoice-cache.sql
--
-- Guarda la extracción de un archivo (sha256) por comercio para NO volver a
-- llamar a la IA si el mismo comprobante se sube de nuevo (reintento, doble
-- clic, modal cerrado). `source` distingue IA de visión ('ai') y del parser
-- determinista de texto de PDF ('pdf-text'). La app es tolerante a que esta
-- migración no esté aplicada (sin caché, cada subida lee con IA como antes).

CREATE TABLE IF NOT EXISTS public.invoice_extraction_cache (
  vendor_id       uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  file_hash       text NOT NULL,
  version         text NOT NULL DEFAULT 'v2',
  extracted       jsonb NOT NULL,
  raw             text NOT NULL DEFAULT '',
  used_provider   text NOT NULL DEFAULT '',
  source          text NOT NULL DEFAULT 'ai' CHECK (source IN ('ai','pdf-text')),
  attachment_url  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vendor_id, file_hash)
);
