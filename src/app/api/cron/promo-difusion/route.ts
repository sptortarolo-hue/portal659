import { NextResponse } from "next/server";
import { hasDifusion, runDifusion } from "@/lib/promo-difusion-server";
import { queryMany } from "@/lib/db";
import { sendPushToUser } from "@/lib/push";

export const dynamic = "force-dynamic";

/**
 * Despacho de la cola de difusión (cron en el host, cada 5 min):
 *   GET /api/cron/promo-difusion?secret=...
 *
 * Respeta las reglas anti-ban definidas en promo-difusion-server:
 *  - WhatsApp: tope diario, gap entre envíos y horario diurno AR;
 *  - Instagram: cupo real de la cuenta (content_publishing_limit).
 * Si no hay slot disponible no envía nada y lo dice en `waiting`.
 *
 * Aviso al admin: cuando la cola tiene 3+ filas seguidas en error, manda
 * UN push + campana por día (idempotente por link: NO EXISTS sobre
 * notifications, mismo patrón que transfer-expiry).
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET || "";
  const got = new URL(request.url).searchParams.get("secret") || "";
  if (!secret || got !== secret) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const result = await runDifusion();
  await notifyAdminOnErrors();

  return NextResponse.json({
    ok: true,
    processed: result.processed,
    sent: result.sent,
    failed: result.failed,
    waiting: result.waiting,
  });
}

/** Un aviso por día si hay filas en error (el admin tiene que enterarse). */
async function notifyAdminOnErrors(): Promise<void> {
  if (!(await hasDifusion())) return;
  const rows = await queryMany<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM promo_difusion
      WHERE estado = 'error' AND updated_at > now() - interval '25 hours'`
  ).catch(() => []);
  const errores = Number(rows?.[0]?.n ?? "0");
  if (errores < 3) return;

  // Idempotencia por día: el link lleva la fecha AR, las notifications se
  // dedupean por link (no se spamea la campana con cada corrida del cron).
  const dayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date());
  const link = `/admin/promocion#difusion-error-${dayKey}`;

  const admins = await queryMany<{ user_id: string }>(
    `SELECT user_id FROM profiles WHERE is_admin = true AND user_id IS NOT NULL LIMIT 5`
  ).catch(() => []);
  for (const a of admins || []) {
    const ya = await queryMany<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM notifications
        WHERE user_id = $1 AND type = 'difusion_error' AND link = $2`,
      [a.user_id, link]
    ).catch(() => []);
    if (Number(ya?.[0]?.n ?? "0") > 0) continue;

    await queryMany(
      `INSERT INTO notifications (user_id, title, body, type, link)
       VALUES ($1, $2, $3, 'difusion_error', $4)`,
      [
        a.user_id,
        "⚠️ Difusión con errores",
        `${errores} publicaciones fallaron. Revisá la cola en Promoción del barrio.`,
        link,
      ]
    ).catch(() => null);
    await sendPushToUser(a.user_id, {
      title: "⚠️ Difusión con errores",
      body: `${errores} publicaciones fallaron. Revisá la cola en /admin/promocion.`,
      link,
      tag: `difusion-error-${dayKey}`,
    }).catch(() => null);
  }
}