import { checkRateLimit } from "@/lib/rate-limit";
import {
  parseLegalRequest,
  requestRateLimited,
  submitLegalRequest,
  confirmationMessage,
} from "@/lib/legal-requests";

export const dynamic = "force-dynamic";

/**
 * BOTÓN DE ARREPENTIMIENTO (Disposición 954/2025).
 *
 * Público a propósito: la norma prohíbe exigir registro previo ni trámites
 * adicionales. Solo se pide un medio de contacto y el motivo, y se responde
 * con un código de identificación (art. 3°: respuesta dentro de las 24 h por
 * el mismo medio). Lo único que se protege es el rate-limit (5 pedidos cada
 * 10 minutos por IP) para que no sirva de martillo de mails.
 */
export async function POST(request: Request) {
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
  if (requestRateLimited(ip)) {
    return Response.json(
      { ok: false, error: "Hiciste demasiadas solicitudes. Probá en unos minutos o escribinos por WhatsApp." },
      { status: 429 }
    );
  }
  const { allowed } = await checkRateLimit(`legal-arrepentimiento:${ip}`, 5).catch(() => ({ allowed: true }));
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

  const parsed = parseLegalRequest("arrepentimiento", body);
  if (!parsed.ok) {
    return Response.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  const res = await submitLegalRequest("arrepentimiento", parsed.payload);
  return Response.json(
    { ok: true, code: res.code, message: confirmationMessage("arrepentimiento", res.code, res.emailed) },
    { headers: { "Cache-Control": "no-store" } }
  );
}