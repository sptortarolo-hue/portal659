/**
 * Publicación en Instagram por la Graph API de Meta (Content Publishing).
 *
 * Flujo de DOS pasos (no hay "publicar directo"):
 *   1. POST /<IG_ID>/media        → crea un contenedor (image_url + caption).
 *   2. POST /<IG_ID>/media_publish → publica el contenedor.
 *
 * Requisitos (operativos, ver docs/promocion-difusion.md):
 *  - cuenta de Instagram PROFESIONAL (Business/Creator) vinculada a una
 *    Fan Page de Facebook;
 *  - app de Meta con el permiso `instagram_content_publish` (o cuenta de
 *    prueba en modo desarrollo);
 *  - token de página (larga duración ~60 días) guardado CIFRADO en
 *    `promo_ig_account.token_cifrado` (AES-256-GCM, misma MP_TOKEN_KEY que
 *    mp-oauth: nunca en plano).
 *
 * Límites REALES de la API (no hardcodeados): se leen de
 * GET /<IG_ID>/content_publishing_limit (quota_total suele ser 50 posts por
 * 24h móviles; al topar, media_publish falla con código 9 subcode 2207042).
 *
 * La imagen viaja como URL PÚBLICA: Meta la fetchea sola. Las tarjetas og
 * del portal (/og/producto/<id>.jpg?formato=ig, /og/promocion.jpg) ya son
 * JPEG públicas, justo lo que pide la API.
 */

import { decryptSecret, encryptSecret } from "@/lib/mp-oauth";
import { sanitizeIgCaption } from "@/lib/promo-difusion";

// Re-export: el check script y el panel la importan de la lib client-safe.
export { sanitizeIgCaption };

/** Versión de la Graph API. v24.0 es estable a la fecha de este código. */
const GRAPH_VERSION = "v24.0";
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

export class InstagramError extends Error {
  code: number | null;
  subcode: number | null;
  constructor(message: string, code: number | null = null, subcode: number | null = null) {
    super(message);
    this.name = "InstagramError";
    this.code = code;
    this.subcode = subcode;
  }
}

/** Subcode de Meta cuando la cuenta se quedó sin cupo de publicaciones. */
export const IG_QUOTA_SUBCODE = 2207042;

async function graphCall(url: string, body?: Record<string, string>): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || (data && data.error)) {
    const err = data?.error || {};
    throw new InstagramError(
      String(err.message || `HTTP ${res.status}`),
      typeof err.code === "number" ? err.code : null,
      typeof err.error_subcode === "number" ? err.error_subcode : null
    );
  }
  return data;
}

/** Lee el token guardado (cifrado) y lo devuelve en plano solo en memoria. */
export function readIgToken(tokenCifrado: string): string {
  return decryptSecret(tokenCifrado);
}

/** Cifra un token para guardarlo en la base. */
export function sealIgToken(token: string): string {
  return encryptSecret(token);
}

export type IgQuota = { usage: number; total: number };

/** Cuota de publicaciones de la cuenta (la que dice la API, no un número fijo). */
export async function igPublishQuota(igUserId: string, token: string): Promise<IgQuota> {
  const url = `${GRAPH_BASE}/${igUserId}/content_publishing_limit?fields=quota_usage,config&access_token=${encodeURIComponent(token)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const data = await res.json().catch(() => null);
  if (!res.ok || (data && data.error)) {
    const err = data?.error || {};
    throw new InstagramError(
      String(err.message || `HTTP ${res.status}`),
      typeof err.code === "number" ? err.code : null,
      typeof err.error_subcode === "number" ? err.error_subcode : null
    );
  }
  const row = Array.isArray(data?.data) ? data.data[0] : null;
  const usage = Number(row?.quota_usage ?? 0);
  const total = Number(row?.config?.quota_total ?? 50);
  return { usage: Number.isFinite(usage) ? usage : 0, total: Number.isFinite(total) && total > 0 ? total : 50 };
}

export type IgPublishResult = { mediaId: string };

/**
 * Publica una imagen en el feed de la cuenta. Devuelve el id del post.
 * Errores esperados:
 *  - cuota agotada → InstagramError con subcode 2207042 (reintentar después).
 *  - token vencido → código 190 (avisar al admin: refrescar el token).
 */
export async function publishIgPost(opts: {
  igUserId: string;
  token: string;
  imageUrl: string;
  caption: string;
}): Promise<IgPublishResult> {
  const { igUserId, token, imageUrl, caption } = opts;
  if (!igUserId || !token) throw new InstagramError("Cuenta de Instagram no configurada");
  if (!imageUrl.startsWith("https://")) {
    throw new InstagramError("La imagen tiene que ser una URL https pública (Meta la descarga sola)");
  }

  const safeCaption = sanitizeIgCaption(caption);
  if (!safeCaption) throw new InstagramError("El caption quedó vacío");

  // 1) Contenedor.
  const container = await graphCall(`${GRAPH_BASE}/${igUserId}/media`, {
    image_url: imageUrl,
    caption: safeCaption,
    access_token: token,
  });
  const containerId = String(container?.id || "");
  if (!containerId) throw new InstagramError("Meta no devolvió el contenedor");

  // 2) Publicar.
  const published = await graphCall(`${GRAPH_BASE}/${igUserId}/media_publish`, {
    creation_id: containerId,
    access_token: token,
  });
  const mediaId = String(published?.id || "");
  if (!mediaId) throw new InstagramError("Meta no devolvió el id del post");
  return { mediaId };
}

/** Datos mínimos de la cuenta para mostrar en el panel. */
export type IgAccountView = {
  configured: boolean;
  habilitado: boolean;
  username: string | null;
  igUserId: string | null;
  tokenExpiraAt: string | null;
  diasParaVencer: number | null;
  ultimoError: string | null;
};