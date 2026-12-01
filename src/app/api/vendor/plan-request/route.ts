import { NextResponse } from "next/server";
import { queryMany } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { supportWho } from "@/lib/support-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WA = "5492212010898";

function esc(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Crea una solicitud de escalamiento consultivo + hilo de soporte + aviso. */
export async function POST(request: Request) {
  const me = await supportWho(request);
  const body = await request.json().catch(() => ({}));
  const planSlug = body.planSlug ? String(body.planSlug).slice(0, 60) : null;
  const pain = String(body.pain ?? body.message ?? "").trim().slice(0, 1000);
  const source = String(body.source || "app").slice(0, 40);

  // Resuelve vendor por perfil si no vino por sesión de comercio.
  let vendorId: string | null = (me as any)?.vendorId ?? null;
  let currentPlan: string | null = null;
  let vertical: string | null = null;
  let storeName: string | null = null;
  if (vendorId) {
    const v = await queryMany<{ plan_id: string | null; vertical: string | null; store_name: string | null }>(
      `SELECT plan_id, vertical, store_name FROM vendors WHERE id = $1 LIMIT 1`,
      [vendorId]
    ).catch(() => []);
    currentPlan = v[0]?.plan_id ?? null;
    vertical = v[0]?.vertical ?? null;
    storeName = v[0]?.store_name ?? null;
  } else if (me?.profileId) {
    const v = await queryMany<{ id: string; plan_id: string | null; vertical: string | null; store_name: string | null }>(
      `SELECT id, plan_id, vertical, store_name FROM vendors WHERE user_id = $1 ORDER BY created_at LIMIT 1`,
      [me.profileId]
    ).catch(() => []);
    vendorId = v[0]?.id ?? null;
    currentPlan = v[0]?.plan_id ?? null;
    vertical = v[0]?.vertical ?? null;
    storeName = v[0]?.store_name ?? null;
  }

  const waText =
    `Hola! Quiero escalar mi comercio en Portal 659` +
    (storeName ? ` (${storeName})` : "") +
    (planSlug ? ` al plan ${planSlug}` : "") +
    (pain ? `. Necesito: ${pain}` : "") +
    ". ¿Coordinamos una entrevista?";
  const waLink = `https://wa.me/${WA}?text=${encodeURIComponent(waText)}`;

  // Hilo de soporte asociado (si existe la tabla de soporte).
  let supportMessageId: string | null = null;
  try {
    const rows = await queryMany<{ id: string }>(
      `INSERT INTO support_messages (vendor_id, author_profile_id, area, subject, message)
       VALUES ($1, $2, 'vendor', $3, $4) RETURNING id`,
      [vendorId, me?.profileId ?? null, `Quiero escalar${planSlug ? ` a ${planSlug}` : ""}`, pain || "Quiere hablar con un asesor."]
    );
    supportMessageId = rows[0]?.id ?? null;
  } catch {}

  // Registro de la solicitud.
  let created: any = null;
  try {
    const rows = await queryMany<any>(
      `INSERT INTO plan_requests
         (vendor_id, profile_id, plan_slug, vertical, current_plan, source, pain, wa_link, support_message_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [vendorId, me?.profileId ?? null, planSlug, vertical, currentPlan, source, pain, waLink, supportMessageId]
    );
    created = rows[0] ?? null;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Falta aplicar supabase/self-host/migrate-plan-requests.sql" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  // Campana al admin + mail (best-effort).
  try {
    const admins = await queryMany<{ id: string }>(`SELECT id FROM profiles WHERE is_admin = true`);
    for (const a of admins) {
      await queryMany(
        `INSERT INTO notifications (user_id, title, body, type, link)
         VALUES ($1, $2, $3, 'plan_request', '/admin/soporte')`,
        [a.id, "Quiere escalar", `${storeName || me?.name || "Comercio"}${planSlug ? ` → ${planSlug}` : ""}`]
      );
    }
  } catch {}

  const emailed = await sendEmail({
    to: process.env.SUPPORT_EMAIL || "soporte@portal659.com.ar",
    subject: `[Portal 659] Quiere escalar${planSlug ? ` a ${planSlug}` : ""}`,
    html: [
      `<p><strong>Comercio:</strong> ${esc(storeName || me?.name || "?")}</p>`,
      `<p><strong>Plan actual:</strong> ${esc(currentPlan || "-")} · <strong>Vertical:</strong> ${esc(vertical || "-")}</p>`,
      `<p><strong>Plan pedido:</strong> ${esc(planSlug || "-")}</p>`,
      pain ? `<p><strong>Necesita:</strong> ${esc(pain).replace(/\n/g, "<br/>")}</p>` : "",
      `<p><a href="${waLink}">Responder por WhatsApp</a></p>`,
    ].join(""),
  });

  return NextResponse.json(
    { ok: true, id: created?.id ?? null, wa_link: waLink, emailed },
    { headers: { "Cache-Control": "no-store" } }
  );
}
