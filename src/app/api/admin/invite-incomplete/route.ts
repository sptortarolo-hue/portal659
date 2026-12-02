import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin-utils";
import { queryMany } from "@/lib/db";
import { sendEmail } from "@/lib/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Invita a todos los que tienen perfil pero no completaron la ficha, o no
 * tienen comercio, a completarla y aparecer.
 *
 * Canales: app (notifications) + email automáticos; **WhatsApp MANUAL**:
 * no se envía nada por relay; se devuelve `waLinks` (`wa.me`) para que el
 * admin abra y mande a mano. No publica nada por sí solo.
 */

const CANDIDATE_SQL = `WITH c AS (
     SELECT p.id AS profile_id, p.email, p.full_name,
            p.whatsapp AS profile_whatsapp, p.phone AS profile_phone,
            v.id AS vendor_id, v.store_name, v.category, v.whatsapp, v.neighborhood, v.address, v.hours, v.phone AS vendor_phone
       FROM profiles p
       LEFT JOIN vendors v ON v.user_id = p.id
      WHERE COALESCE(p.is_admin, false) = false
   )
   SELECT * FROM c
    WHERE vendor_id IS NULL
       OR trim(coalesce(store_name,'')) = ''
       OR trim(coalesce(category,'')) = ''
       OR trim(coalesce(whatsapp,'')) = ''
       OR trim(coalesce(neighborhood,'')) = ''
       OR trim(coalesce(address,'')) = ''
       OR trim(coalesce(hours,'')) = ''`;

async function findCandidates(limit: number) {
  return queryMany<any>(`${CANDIDATE_SQL} ORDER BY vendor_id NULLS FIRST LIMIT $1`, [limit]);
}

function digits(s: string | null | undefined): string {
  return String(s || "").replace(/\D/g, "");
}

function phoneOf(c: any): string {
  return (
    digits(c.whatsapp) ||
    digits(c.vendor_phone) ||
    digits(c.profile_whatsapp) ||
    digits(c.profile_phone)
  );
}

function waText(name: string, url: string): string {
  return (
    `Hola ${name}! Falta poco para que aparezcas en Portal 659. ` +
    `Completá tu ficha básica (nombre, rubro, WhatsApp, barrio, dirección y horarios) y se publica sola.\n${url}`
  );
}

function buildWaLinks(candidates: any[], site: string) {
  const url = `${site}/vendor/ficha`;
  return candidates
    .map((c) => {
      const phone = phoneOf(c);
      if (!phone) return null;
      const name = c.store_name || c.full_name || "Hola";
      return { name, phone, url: `https://wa.me/${phone}?text=${encodeURIComponent(waText(name, url))}` };
    })
    .filter(Boolean) as { name: string; phone: string; url: string }[];
}

export async function POST(request: Request) {
  if (!(await isAdmin(request))) return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const limit = Math.min(500, Math.max(1, Number(body.limit) || 200));
  const app = body.app !== false;
  const email = body.email !== false;
  const site = process.env.NEXT_PUBLIC_SITE_URL || "";
  const link = `${site}/vendor/ficha`;

  const candidates = await findCandidates(limit);
  let appSent = 0, mailSent = 0;

  for (const c of candidates) {
    const name = c.store_name || c.full_name || "Hola";
    if (app && c.profile_id) {
      try {
        await queryMany(
          `INSERT INTO notifications (user_id, title, body, type, link)
           VALUES ($1, $2, $3, 'ficha_invite', '/vendor/ficha')`,
          [c.profile_id, "Completá tu ficha para aparecer", "Un paso y se publica tu comercio."]
        );
        appSent++;
      } catch {}
    }
    if (email && c.email) {
      const ok = await sendEmail({
        to: c.email,
        subject: "Completá tu ficha y aparecé en Portal 659",
        html: `<p>${waText(name, link).replace(/\n/g, "<br/>")}</p>`,
      });
      if (ok) mailSent++;
    }
  }

  return NextResponse.json({
    ok: true,
    candidates: candidates.length,
    appSent,
    mailSent,
    waLinks: buildWaLinks(candidates, site),
    link,
  });
}

export async function GET(request: Request) {
  if (!(await isAdmin(request))) return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  const rows = await findCandidates(200);
  return NextResponse.json({ ok: true, count: rows.length, candidates: rows });
}
