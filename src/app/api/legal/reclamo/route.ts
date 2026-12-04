import { checkRateLimit } from "@/lib/rate-limit";
import {
  parseLegalRequest,
  requestRateLimited,
  submitLegalRequest,
  confirmationMessage,
} from "@/lib/legal-requests";

export const dynamic = "force-dynamic";

/**
 * RECLAMO de Defensa al Consumidor (Ley 24.240).
 *
 * Constancia de recepción con código: el consumidor se va con un número de
 * gestión en pantalla. El trámite formal sigue estando en los canales de
 * siempre (mail, WhatsApp) y, si no queda conforme, en la autoridad de
 * aplicación (Ventanilla Única Federal / OMIC).
 */
export async function POST(request: Request) {
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
  if (requestRateLimited(ip)) {
    return Response.json(
      { ok: false, error: "Hiciste demasiadas solicitudes. Probá en unos minutos o escribinos por WhatsApp." },
      { status: 429 }
    );
  }
  const { allowed } = await checkRateLimit(`legal-reclamo:${ip}`, 5).catch(() => ({ allowed: true }));
  if (!allowed) {
    return Response.json(
      { ok: false, error: "Hiciste demasiadas solicitudes. Probá en unos minutos o escribinos por WhatsApp." },
      { status: 429 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "Solicitud inválida." }, { status: 400 });
  }

  const parsed = parseLegalRequest("reclamo", body);
  if (!parsed.ok) {
    return Response.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  const res = await submitLegalRequest("reclamo", parsed.payload);
  return Response.json(
    { ok: true, code: res.code, message: confirmationMessage("reclamo", res.code, res.emailed) },
    { headers: { "Cache-Control": "no-store" } }
  );
}