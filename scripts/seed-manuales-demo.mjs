// Demo extra SOLO para las capturas de manuales (DB local de desarrollo):
// crea los usuarios vendedor11 (estética) y vendedor12 (taller) que el seed
// base no trae, y deja los usuarios de captura con plan pagado activo para
// que el panel muestre todas las secciones.
//
// Uso:  node scripts/seed-manuales-demo.mjs
// Requiere DATABASE_URL en .env.local (misma DB que usa el dev server).

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import argon2 from "argon2";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.join(__dirname, "..", ".env.local");
  const text = fs.readFileSync(envPath, "utf8");
  const line = text.split(/\r?\n/).find((l) => l.startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL no está en .env.local");
  return line.slice("DATABASE_URL=".length).trim();
}

const DEMOS = [
  {
    email: "vendedor11@test.com",
    password: "test123456",
    full_name: "Brisa Salón",
    phone: "2215550111",
    store_name: "Salón Brisa",
    slug: "salon-brisa",
    category: "peluquería",
    vertical: "estetica",
    whatsapp: "5492215550111",
    address: "Calle 659 nro 1234, Sicardi",
    hours: "Lunes a sábado 09:00-20:00",
    description: "Peluquería y estética de barrio: corte, color, uñas y masajes con turno.",
    offers: [
      { name: "Corte + brushing", category: "Peluquería", price: 15000 },
      { name: "Esmaltado semis", category: "Uñas", price: 12000 },
      { name: "Masaje descontracturante", category: "Masajes", price: 20000 },
    ],
  },
  {
    email: "vendedor12@test.com",
    password: "test123456",
    full_name: "Taller Sur",
    phone: "2215550112",
    store_name: "BiciTaller Sur",
    slug: "bicitaller-sur",
    category: "bicicletería",
    vertical: "taller",
    whatsapp: "5492215550112",
    address: "Calle 90 nro 456, Garibaldi",
    hours: "Lunes a viernes 09:00-19:00",
    description: "Bicicletería y taller: service completo, reparación y venta de repuestos.",
    offers: [
      { name: "Service completo bici", category: "Taller", price: 25000 },
      { name: "Cámara rodado 29", category: "Repuestos", price: 9000 },
      { name: "Cadena 8 velocidades", category: "Repuestos", price: 18000 },
    ],
  },
];

// usuarios de captura -> plan para que se vean todas las secciones
const PLANES = [
  ["vendedor1@test.com", "gestion"],
  ["vendedor2@test.com", "gestion"],
  ["vendedor5@test.com", "gestion"],
  ["vendedor6@test.com", "oficios"],
  ["vendedor7@test.com", "gestion"],
  ["vendedor11@test.com", "gestion"],
  ["vendedor12@test.com", "gestion"],
];

async function main() {
  const pool = new pg.Pool({ connectionString: databaseUrl() });
  const hash = await argon2.hash("test123456");

  for (const d of DEMOS) {
    const prof = await pool.query(
      `INSERT INTO profiles (email, password_hash, full_name, neighborhood, phone, role, email_confirmed, verified)
       VALUES ($1,$2,$3,'sicardi',$4,'vendor',true,true)
       ON CONFLICT (email) DO NOTHING RETURNING id`,
      [d.email, hash, d.full_name, d.phone]
    );
    let userId = prof.rows[0]?.id;
    if (!userId) {
      const ex = await pool.query(`SELECT id FROM profiles WHERE email = $1 LIMIT 1`, [d.email]);
      userId = ex.rows[0].id;
    }
    const vend = await pool.query(
      `INSERT INTO vendors (user_id, store_name, slug, category, vertical, neighborhood, whatsapp, phone, address, hours, description, accepting_quotes, verified, payment_methods, delivery_options, free_estimate)
       VALUES ($1,$2,$3,$4,$5,'sicardi',$6,$7,$8,$9,$10,true,true,'["efectivo","transferencia","tarjeta"]','ambos',true)
       ON CONFLICT (slug) DO UPDATE SET store_name = EXCLUDED.store_name, vertical = EXCLUDED.vertical
       RETURNING id`,
      [userId, d.store_name, d.slug, d.category, d.vertical, d.whatsapp, d.phone, d.address, d.hours, d.description]
    );
    const vendorId = vend.rows[0].id;
    for (const o of d.offers) {
      await pool.query(
        `INSERT INTO products (vendor_id, name, description, price, currency, category, neighborhood, type, available)
         VALUES ($1,$2,'', $3,'ARS',$4,'sicardi','food',true)`,
        [vendorId, o.name, o.price, o.category]
      );
    }
    console.log(`✅ ${d.email} (${d.slug})`);
  }

  // Producto por kilo para la captura del micrositio pesable (verdulería demo).
  const verd = await pool.query(`SELECT id FROM vendors WHERE slug = 'verduleria-la-huerta' LIMIT 1`);
  if (verd.rows[0]) {
    await pool.query(
      `INSERT INTO products (vendor_id, name, description, price, currency, category, neighborhood, type, available, unit)
       SELECT $1, 'Tomate perita', 'Por kilo', 3200, 'ARS', 'Verduras', 'sicardi', 'food', true, 'kg'
       WHERE NOT EXISTS (SELECT 1 FROM products WHERE vendor_id = $1 AND name = 'Tomate perita')`,
      [verd.rows[0].id]
    );
    console.log("✅ producto por kilo (verdulería)");
  }

  // Pantalla TV demo publicada para la captura de la carta en TV (Pastas Rossi).
  const rossi = await pool.query(`SELECT id FROM vendors WHERE slug = 'pastas-rossi' LIMIT 1`);
  if (rossi.rows[0]) {
    await pool.query(
      `INSERT INTO tv_screens (vendor_id, kind, name, token, draft, published, version, published_at)
       VALUES ($1, 'menu', 'Pantalla del salón', 'demo-tv-token-captura', '{}'::jsonb, '{}'::jsonb, 1, now())
       ON CONFLICT (token) DO NOTHING`,
      [rossi.rows[0].id]
    );
    console.log("✅ pantalla TV demo (Pastas Rossi)");
  }

  for (const [email, planSlug] of PLANES) {
    const r = await pool.query(
      `UPDATE vendors v SET plan_id = (SELECT id FROM plans WHERE slug = $2), plan_status = 'active',
         plan_expires_at = now() + interval '90 days'
       FROM profiles p WHERE v.user_id = p.id AND p.email = $1`,
      [email, planSlug]
    );
    console.log(`✅ ${email} -> plan ${planSlug} (${r.rowCount} comercio)`);
  }

  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
