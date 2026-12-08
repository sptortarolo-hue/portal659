import { NextResponse } from "next/server";
import { query, queryOne } from "@/lib/db";
import { AR_DAY_SQL } from "@/lib/analytics-day";
import { CONSENT_KINDS, isConsentKind } from "@/lib/cookie-consent";

/**
 * Beacon de consentimiento de cookies (portal_consent_stats).
 *
 * NO está gateado por `analyticsAllowed()` a propósito: si lo estuviera,
 * rechazar la analítica haría invisible el propio rechazo y la tasa de
 * aceptación quedaría sesgada (solo se verían los "sí").
 *
 * Privacidad: no recibe ni guarda identificador de dispositivo, cookie, IP ni
 * path — solo incrementa un contador (día, kind). Es un agregado, no un
 * registro de personas. La verificación legal del opt-in de la ANALÍTICA
 * (`scripts/check-legal.mjs`) sigue intacta: este endpoint no mide páginas.
 *
 * Idempotencia: no hay dedupe por diseño del lado del servidor (no hay con
 * qué dedupear sin identificar). El cliente manda `shown` una sola vez por
 * sesión/día y una decisión por clic, así que la inflación es despreciable.
 *
 * No rompe nunca la página: siempre 200. Tolerante a migración pendiente
 * (sin tabla → ok + skipped).
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const kind = typeof body?.kind === "string" ? body.kind.trim() : "";
    if (!isConsentKind(kind)) return NextResponse.json({ ok: true, skipped: true });

    try {
      // Contador atómico: ON CONFLICT sobre el PK (day, kind) incrementa.
      // El día se pasa explícito en huso AR (misma razón que track-page).
      await query(
        `INSERT INTO portal_consent_stats (day, kind, n) VALUES (${AR_DAY_SQL}, $1, 1)
         ON CONFLICT (day, kind) DO UPDATE SET n = portal_consent_stats.n + 1, updated_at = now()`,
        [kind]
      );
    } catch (e: any) {
      // Tabla inexistente (migración pendiente): no contar, no romper.
      if (e?.code === "42P01") return NextResponse.json({ ok: true, skipped: true });
      throw e;
    }

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[api/track-consent] error:", e);
    return NextResponse.json({ ok: true, skipped: true });
  }
}

/** Probe de salud: la migración está aplicada? */
export async function GET() {
  try {
    const row = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.tables WHERE table_name = 'portal_consent_stats'
       ) AS exists`
    ).catch(() => null);
    return NextResponse.json({ ready: row?.exists === true, kinds: CONSENT_KINDS });
  } catch {
    return NextResponse.json({ ready: false, kinds: CONSENT_KINDS });
  }
}