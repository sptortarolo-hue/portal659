import { NextResponse } from "next/server";
import { queryMany } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { supportWho as who } from "@/lib/support-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Msg = {
  id: string;
  subject: string;
  message: string;
  status: string;
  reply: string | null;
  vendor_id: string | null;
  author_profile_id: string | null;
  created_at: string;
};

async function loadMine(id: string, me: NonNullable<Awaited<ReturnType<typeof who>>>): Promise<Msg | null> {
  const rows = await queryMany<Msg>(
    `SELECT id, subject, message, status, reply, vendor_id, author_profile_id, created_at
       FROM support_messages WHERE id = $1 LIMIT 1`,
    [id]
  );
  const row = rows[0];
  if (!row) return null;
  if (!me.isAdmin && row.vendor_id && me.vendorId && row.vendor_id === me.vendorId) return row;
  if (!me.isAdmin && row.author_profile_id && me.profileId && row.author_profile_id === me.profileId) return row;
  return me.isAdmin ? row : null;
}

async function loadThread(id: string) {
  try {
    return await queryMany<{ id: string; author_role: string; body: string; created_at: string }>(
      `SELECT id, author_role, body, created_at FROM support_replies
        WHERE message_id = $1 ORDER BY created_at ASC, id ASC`,
      [id]
    );
  } catch {
    /* sin migración: el hilo se arma con el campo reply */
    return [];
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await who(request);
  if (!me) return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
  const { id } = await params;
  try {
    const row = await loadMine(id, me);
    if (!row) return NextResponse.json({ ok: false, error: "Consulta no encontrada" }, { status: 404 });
    const replies = await loadThread(id);
    if (replies.length === 0 && row.reply) {
      replies.push({ id: "legacy", author_role: "admin", body: row.reply, created_at: row.created_at });
    }
    return NextResponse.json(
      { ok: true, message: row, replies },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "No se pudo leer la consulta. ¿Falta aplicar supabase/self-host/migrate-support-inbox.sql?" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await who(request);
  if (!me) return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const text = String(body.reply ?? "").trim();
  if (text.length < 2 || text.length > 4000) {
    return NextResponse.json({ ok: false, error: "Escribí entre 2 y 4000 caracteres" }, { status: 400 });
  }

  try {
    const row = await loadMine(id, me);
    if (!row) return NextResponse.json({ ok: false, error: "Consulta no encontrada" }, { status: 404 });
    try {
      await queryMany(
        `INSERT INTO support_replies (message_id, author_role, author_profile_id, body)
         VALUES ($1, 'vendor', $2, $3)`,
        [id, me.profileId, text]
      );
    } catch {
      /* sin migración de hilo: se concatena en el campo viejo */
      await queryMany(
        `UPDATE support_messages SET reply = COALESCE(reply, '') || $2, status = 'open' WHERE id = $1`,
        [id, `\n\n[Comercio] ${text}`]
      );
    }
    await queryMany(`UPDATE support_messages SET status = 'open', reply = $2 WHERE id = $1`, [id, text]);
  } catch {
    return NextResponse.json(
      { ok: false, error: "No se pudo guardar la respuesta." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  // Aviso a los admin + mail (best-effort).
  try {
    const admins = await queryMany<{ id: string }>(`SELECT id FROM profiles WHERE is_admin = true`);
    for (const a of admins) {
      await queryMany(
        `INSERT INTO notifications (user_id, title, body, type, link)
         VALUES ($1, $2, $3, 'support_new', '/admin/soporte')`,
        [a.id, "Respuesta de soporte", `${me.name}: ${text.slice(0, 60)}`]
      );
    }
  } catch {}

  const emailed = await sendEmail({
    to: process.env.SUPPORT_EMAIL || "soporte@portal659.com.ar",
    subject: `Re: ${(await loadMine(id, me))?.subject || "Consulta de soporte"} — Portal 659`,
    html: `<p>El comercio respondió una consulta de soporte:</p><p>${text.replace(/\n/g, "<br/>")}</p>`,
  });

  return NextResponse.json({ ok: true, emailed }, { headers: { "Cache-Control": "no-store" } });
}
