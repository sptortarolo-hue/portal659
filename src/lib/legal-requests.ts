/**
 * Solicitudes del consumidor (arrepentimiento / baja / reclamo).
 *
 * Sin base de datos a propósito: no hay migración que aplicar. Cada solicitud
 * genera un código de gestión, se manda por mail a la casilla interna y queda
 * en los logs del servidor (`docker logs`). El código se muestra en pantalla y
 * viaja en el mail: eso es la "respuesta dentro de las 24 h" que exige la
 * Disposición 954/2025 (art. 3°: informar por el mismo medio dentro de las 24
 * horas e identificar la gestión con un código).
 *
 * El contador es por proceso (arranca en el número de secuencia del día): los
 * códigos se pueden repetir entre reinicios, y por eso el mail lleva además el
 * sello de fecha/hora. Para un correlativo real habría que persistirlo, que es
 * justo lo que esta versión evita.
 */

import { LEGAL, nextRequestCode } from "./legal";
import { sendEmail } from "./email";

export type LegalRequestKind = "arrepentimiento" | "baja" | "reclamo";

export type LegalRequestPayload = {
  kind: LegalRequestKind;
  /** Email o WhatsApp de contacto (al menos uno). */
  email?: string | null;
  phone?: string | null;
  /** Referencia del pedido / negocio / plan. */
  reference?: string | null;
  /** Motivo o detalle, en texto libre. */
  reason?: string | null;
  /** Nombre del comercio, si aplica. */
  storeName?: string | null;
};

export type LegalRequestResult = {
  ok: boolean;
  code: string;
  emailed: boolean;
  error?: string;
};

const seqByKind: Record<LegalRequestKind, number> = {
  arrepentimiento: 0,
  baja: 0,
  reclamo: 0,
};

/** Valida y normaliza el body compartido por los tres formularios. */
export function parseLegalRequest(
  kind: LegalRequestKind,
  body: Record<string, unknown>
): { ok: true; payload: LegalRequestPayload } | { ok: false; error: string } {
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const reference = typeof body.reference === "string" ? body.reference.trim() : "";
  const storeName = typeof body.storeName === "string" ? body.storeName.trim() : "";

  if (!email && !phone) {
    return { ok: false, error: "Necesitamos un email o un WhatsApp para responderte." };
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { ok: false, error: "El email no parece válido." };
  }
  if (reason.length < 3) {
    return { ok: false, error: "Contanos brevemente el motivo (mínimo 3 caracteres)." };
  }
  if (email.length > 180 || phone.length > 40 || reason.length > 2000 || reference.length > 80 || storeName.length > 120) {
    return { ok: false, error: "Algún campo es demasiado largo." };
  }
  return {
    ok: true,
    payload: { kind, email: email || null, phone: phone || null, reference: reference || null, reason: reason || null, storeName: storeName || null },
  };
}

const TITLES: Record<LegalRequestKind, string> = {
  arrepentimiento: "Botón de Arrepentimiento",
  baja: "Botón de Baja de Servicio",
  reclamo: "Reclamo de Defensa al Consumidor",
};

export function requestTitle(kind: LegalRequestKind): string {
  return TITLES[kind];
}

/** Rate-limit en memoria por IP (complemento del de Upstash, que puede no estar). */
const hits = new Map<string, number[]>();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_HITS = 5;

export function requestRateLimited(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 2000) hits.delete(hits.keys().next().value as string);
  return arr.length > MAX_HITS;
}

/** Escapa lo que escribe el usuario antes de meterlo en el HTML del mail. */
function esc(s: string): string {
  return s.replace(/&/g, "&").replace(/</g, "<").replace(/>/g, ">");
}

function buildEmail(kind: LegalRequestKind, code: string, p: LegalRequestPayload): { subject: string; html: string } {
  const rows = [
    p.email ? `<li><b>Contacto (email):</b> ${esc(p.email)}</li>` : "",
    p.phone ? `<li><b>Contacto (WhatsApp):</b> ${esc(p.phone)}</li>` : "",
    p.reference ? `<li><b>Referencia:</b> ${esc(p.reference)}</li>` : "",
    p.storeName ? `<li><b>Comercio:</b> ${esc(p.storeName)}</li>` : "",
    `<li><b>Motivo:</b> ${esc(p.reason || "")}</li>`,
  ].join("");
  return {
    subject: `[${code}] ${TITLES[kind]} — Portal 659`,
    html: `
      <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:20px">
        <h1 style="color:#4f46e5">${esc(TITLES[kind])} · ${esc(code)}</h1>
        <p>Nueva solicitud recibida desde el sitio. Responder al interesado por el mismo medio dentro de las 24 h.</p>
        <ul style="line-height:1.7">${rows}</ul>
        <hr style="border:none;border-top:1px solid #eee;margin:20px 0">
        <p style="color:#999;font-size:12px">
          ${esc(LEGAL.site)} — ${esc(LEGAL.tagline)} · ${esc(LEGAL.owner)} · CUIT ${esc(LEGAL.cuit)}<br>
          Atención al consumidor: ${esc(LEGAL.contact.email)} · WhatsApp ${esc(LEGAL.contact.whatsappDisplay)} (${esc(LEGAL.consumer.hours)})
        </p>
      </div>
    `,
  };
}

/** Genera el código, manda el mail y devuelve el resultado. */
export async function submitLegalRequest(
  kind: LegalRequestKind,
  payload: LegalRequestPayload
): Promise<LegalRequestResult> {
  seqByKind[kind] += 1;
  const code = nextRequestCode(kind, seqByKind[kind]);

  // Log siempre: es la pista de auditoría aunque el mail falle.
  console.log(
    `[legal:${kind}] code=${code} email=${payload.email || "-"} phone=${payload.phone || "-"} ref=${payload.reference || "-"} store=${payload.storeName || "-"} at=${new Date().toISOString()}`
  );

  try {
    const { subject, html } = buildEmail(kind, code, payload);
    const emailed = await sendEmail({ to: LEGAL.contact.inboxEmail, subject, html });
    return { ok: true, code, emailed };
  } catch (e) {
    console.error("[legal] Error al enviar el mail de la solicitud:", e);
    // Igual se devuelve el código: el reclamo está registrado y el mail se
    // puede reenviar a mano desde la casilla.
    return { ok: true, code, emailed: false };
  }
}

/** Mensaje de respuesta al usuario (lo muestran las páginas tras el POST). */
export function confirmationMessage(kind: LegalRequestKind, code: string, emailed: boolean): string {
  const canal = emailed
    ? `Te lo confirmamos por ${LEGAL.contact.email}.`
    : `Anotá este código: es tu comprobante. También podés escribirnos a ${LEGAL.contact.email} o por WhatsApp al ${LEGAL.contact.whatsappDisplay}.`;
  return `Solicitud registrada con el código ${code}. Respondemos dentro de las 24 h hábiles por el mismo medio por el que nos escribiste. ${canal}`;
}

export const LEGAL_KINDS: LegalRequestKind[] = ["arrepentimiento", "baja", "reclamo"];