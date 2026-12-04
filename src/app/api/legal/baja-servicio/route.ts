import { checkRateLimit } from "@/lib/rate-limit";
import {
  parseLegalRequest,
  requestRateLimited,
  submitLegalRequest,
  confirmationMessage,
} from "@/lib/legal-requests";

export const dynamic = "force-dynamic";

/**
 * BOTÓN DE BAJA DE SERVICIO (Disposición 954/2025).
 *
 * Baja de la suscripción al plan u otro servicio contratado a distancia.
 * Mismo criterio que el arrepentimiento: público, sin registro previo,
 * código de identificación y respuesta dentro de las 24 h.
 */
export async function POST(request: Request) {
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
  if (requestRateLimited(ip)) {
    return Response.json(
      { ok: false, error: "Hiciste demasiadas solicitudes. Probá en unos minutos o escribinos por WhatsApp." },
      { status: 429 }
    );
  }
  const { allowed } = await checkRateLimit(`legal-baja:${ip}`, 5).catch(() => ({ allowed: true }));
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

  const parsed = parseLegalRequest("baja", body);
  if (!parsed.ok) {
    return Response.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  const res = await submitLegalRequest("baja", parsed.payload);
  return Response.json(
    { ok: true, code: res.code, message: confirmationMessage("baja", res.code, res.emailed) },
    { headers: { "Cache-Control": "no-store" } }
  );
}