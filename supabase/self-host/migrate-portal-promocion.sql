-- Promoción del barrio: el admin del portal elige productos de TODOS los
-- comercios para las listas públicas "Destacados", "Más vendidos" y
-- "Recomendado del barrio" (/admin/promocion -> /promocion -> WhatsApp).
--
-- Tolerancia: TODO el código detecta la tabla con to_regclass antes de
-- leerla. Sin esta migración, la API responde 503 nombrando este archivo y
-- el panel muestra el aviso (el resto del portal funciona igual).
--
-- Las filas se borran solas si se borra el producto o el comercio
-- (ON DELETE CASCADE): nunca queda una promo apuntando a la nada.
CREATE TABLE IF NOT EXISTS portal_promoted_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('destacado', 'mas_vendido', 'recomendado')),
  zone text NOT NULL DEFAULT 'sicardi-garibaldi',
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  position int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  -- Nota interna (por qué está promovido: visible solo en el panel).
  note text,
  -- Texto propio de WhatsApp (NULL = usa el estándar de promocion-share.ts).
  share_text text,
  -- Foto propia para la promo (NULL = usa la del producto).
  image_url text,
  created_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Un producto no puede estar dos veces en la misma lista de la misma zona.
CREATE UNIQUE INDEX IF NOT EXISTS portal_promoted_unique
  ON portal_promoted_products (kind, zone, product_id);

-- Orden de lectura de la lista pública: por tipo + zona + activas + posición.
CREATE INDEX IF NOT EXISTS portal_promoted_list
  ON portal_promoted_products (kind, zone, active, position);