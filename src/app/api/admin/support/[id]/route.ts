import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin-utils";
import { getAuthUser } from "@/lib/auth";
import { queryMany } from "@/lib/db";
import { sendEmail } from "@/lib/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Responder una consulta: guarda la respuesta, notifica al autor y manda mail. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const reply = String(body.reply || "").trim();
  if (reply.length < 2 || reply.length > 4000) {
    return NextResponse.json({ error: "La respuesta debe tener entre 2 y 4000 caracteres" }, { status: 400 });
  }
  const status = body.status === "closed" ? "closed" : "replied";
  const admin = await getAuthUser(request).catch(() => null);

  let rows: Array<{
    id: string;
    subject: string;
    message: string;
    author_email: string | null;
    author_name: string | null;
    vendor_name: string | null;
  }> = [];
  try {
    rows = await queryMany(
      `UPDATE support_messages
          SET reply = $2, replied_at = now(), replied_by = $3, status = $4
        WHERE id = $1
        RETURNING id, subject, message,
          (SELECT email FROM profiles WHERE id = support_messages.author_profile_id) AS author_email,
          (SELECT full_name FROM profiles WHERE id = support_messages.author_profile_id) AS author_name,
          (SELECT store_name FROM vendors WHERE id = support_messages.vendor_id) AS vendor_name`,
      [id, reply, admin?.id ?? null, status]
    );
  } catch {
    return NextResponse.json(
      { error: "No se pudo responder. ¿Falta aplicar supabase/self-host/migrate-support-inbox.sql?" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
  const row = rows[0];
  if (!row) return NextResponse.json({ error: "Consulta no encontrada" }, { status: 404 });

  const to = String(row.author_email || process.env.SUPPORT_EMAIL || "soporte@portal659.com.ar");
  const emailed = await sendEmail({
    to,
    subject: `Re: ${row.subject} — Portal 659`,
    html: [
      `<p>Hola${row.author_name ? ` ${escapeHtml(row.author_name)}` : ""},</p>`,
      `<p>Te respondemos desde soporte de Portal 659:</p>`,
      `<p>${escapeHtml(reply).replace(/\n/g, "<br/>")}</p>`,
      `<hr/><p style="color:#888;font-size:12px">Consulta original: ${escapeHtml(row.message).slice(0, 300)}</p>`,
    ].join(""),
  });

  // Aviso al autor si tiene perfil (campana del panel).
  try {
    if (admin?.id && row.author_email) {
      const author = await queryMany<{ id: string }>(
        `SELECT id FROM profiles WHERE email = $1 LIMIT 1`,
        [row.author_email]
      );
      if (author[0]) {
        await queryMany(
          `INSERT INTO notifications (user_id, title, body, type, link)
           VALUES ($1, $2, $3, 'support_reply', $4)`,
          [author[0].id, "Respuesta de soporte", row.subject.slice(0, 60), "/vendor/dashboard"]
        );
      }
    }
  } catch {
    /* best-effort */
  }

  return NextResponse.json({ ok: true, status, emailed });
}
