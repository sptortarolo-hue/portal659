-- Ficha guiada + publicación automática para gratuito.
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS ficha_completed_at timestamptz;
