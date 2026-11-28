import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { getVendorByRequest } from "@/lib/vendor-utils";
import { queryMany } from "@/lib/db";
import { sendEmail } from "@/lib/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Consultas de soporte del panel (comercio / admin).
 *
 * POST guarda el mensaje en `support_messages` (migración
 * `migrate-support-inbox.sql`) y además lo manda por mail a soporte@portal659.com.ar.
 * Si el mail falla, el mensaje NO se pierde: queda en la bandeja del admin.
 */

const SUPPORT_TO = process.env.SUPPORT_EMAIL || "soporte@portal659.com.ar";
const LIMIT_WINDOW_MS = 10 * 60 * 1000;
const LIMIT_MAX = 5;
const hits = new Map<string, number[]>();

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function who(request: Request) {
  const user = await getAuthUser(request).catch(() => null);
  if (user) {
    return {
      profileId: user.id as string | null,
      email: user.email,
      name: user.full_name || user.email,
      area: user.is_admin ? "admin" : "vendor",
      vendorId: null as string | null,
      isAdmin: !!user.is_admin,
    };
  }
  try {
    const { vendor } = await getVendorByRequest(request);
    if (vendor) {
      return {
        profileId: null,
        email: String((vendor as any).contact_email || ""),
        name: String((vendor as any).store_name || "Comercio"),
        area: "vendor",
        vendorId: String(vendor.id),
        vendorName: String((vendor as any).store_name || ""),
        isAdmin: false,
      };
    }
  } catch {
    /* sin sesión */
  }
  return null;
}

export async function GET(request: Request) {
  const me = await who(request);
  if (!me) return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
  try {
    const rows = await queryMany(
      `SELECT id, subject, message, status, reply, replied_at, created_at
         FROM support_messages
        WHERE ($1::uuid IS NULL AND $2::uuid IS NULL)
           OR vendor_id = $1
           OR author_profile_id = $2
        ORDER BY created_at DESC LIMIT 100`,
      [me.vendorId, me.profileId]
    );
    return NextResponse.json({ ok: true, messages: rows }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      { ok: false, error: "No se pudo leer la bandeja. ¿Falta aplicar supabase/self-host/migrate-support-inbox.sql?" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(request: Request) {
  const me = await who(request);
  if (!me) return NextResponse.json({ ok: false, error: "Ingresá para escribir a soporte" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const subject = String(body.subject || "Consulta desde el panel").trim().slice(0, 120);
  const message = String(body.message || "").trim();
  if (message.length < 10 || message.length > 2000) {
    return NextResponse.json({ ok: false, error: "Escribí entre 10 y 2000 caracteres" }, { status: 400 });
  }

  const key = me.email || me.name;
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < LIMIT_WINDOW_MS);
  if (recent.length >= LIMIT_MAX) {
    return NextResponse.json(
      { ok: false, error: "Demasiados mensajes. Esperá unos minutos o escribinos por WhatsApp." },
      { status: 429 }
    );
  }
  recent.push(now);
  hits.set(key, recent);

  // Resuelve el vendor aunque el login sea por perfil (dueño con comercio).
  let vendorId = me.vendorId;
  if (!vendorId && me.profileId && !me.isAdmin) {
    const row = await queryMany<{ id: string }>(
      `SELECT id FROM vendors WHERE user_id = $1 ORDER BY created_at LIMIT 1`,
      [me.profileId]
    ).catch(() => []);
    vendorId = row[0]?.id ?? null;
  }

  let id: string | null = null;
  try {
    const inserted = await queryMany<{ id: string }>(
      `INSERT INTO support_messages (vendor_id, author_profile_id, area, subject, message)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [vendorId, me.profileId, me.area, subject, message]
    );
    id = inserted[0]?.id ?? null;
  } catch {
    return NextResponse.json(
      { ok: false, error: "No se pudo guardar. ¿Falta aplicar supabase/self-host/migrate-support-inbox.sql?" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const emailed = await sendEmail({
    to: SUPPORT_TO,
    subject: `[Portal 659][${me.area}] ${subject}`,
    html: [
      `<p><strong>De:</strong> ${escapeHtml(me.name)} &lt;${escapeHtml(me.email || "sin email")}&gt;</p>`,
      (me as any).vendorName ? `<p><strong>Comercio:</strong> ${escapeHtml((me as any).vendorName)}</p>` : "",
      `<p><strong>Asunto:</strong> ${escapeHtml(subject)}</p>`,
      `<p><strong>Mensaje:</strong></p><p>${escapeHtml(message).replace(/\n/g, "<br/>")}</p>`,
      `<hr/><p style="color:#888;font-size:12px">Enviado desde el panel · ${new Date().toISOString()}</p>`,
    ].join(""),
  });

  // Campana para los admins (best-effort: el mail y la DB ya están hechos).
  try {
    const admins = await queryMany<{ id: string }>(`SELECT id FROM profiles WHERE is_admin = true`);
    for (const a of admins) {
      await queryMany(
        `INSERT INTO notifications (user_id, title, body, type, link)
         VALUES ($1, $2, $3, 'support_new', $4)`,
        [a.id, "Nueva consulta de soporte", `${me.name}: ${subject.slice(0, 60)}`, "/admin/soporte"]
      );
    }
  } catch {
    /* sin tabla notifications: no bloquea el soporte */
  }

  return NextResponse.json({
    ok: true,
    id,
    emailed,
    fallback: emailed ? null : "https://wa.me/549112010898",
  });
}
