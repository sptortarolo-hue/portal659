/**
 * Canal de difusión de la Promoción del barrio: tipos y constantes
 * COMPARTIDAS (client-safe: sin imports de node ni pg) entre el panel
 * /admin/promocion, la API y el cron.
 *
 * Dos destinos:
 *  - WhatsApp: grupos del barrio (JID terminado en @g.us) por el número
 *    central del portal (APK Wa Link). El JID se pega a mano.
 *  - Instagram: la cuenta única del portal (Graph API, Content Publishing).
 *
 * La fuente de verdad de los `canal`/`estado` es el CHECK de
 * `supabase/self-host/migrate-promo-difusion.sql` — si se agrega uno nuevo
 * hay que tocar los dos.
 */

export const DIFUSION_CANALES = ["wa", "ig"] as const;
export type DifusionCanal = (typeof DIFUSION_CANALES)[number];

export const DIFUSION_ESTADOS = ["pendiente", "enviado", "error", "descartado"] as const;
export type DifusionEstado = (typeof DIFUSION_ESTADOS)[number];

export const DIFUSION_SCOPES = ["item", "lista"] as const;
export type DifusionScope = (typeof DIFUSION_SCOPES)[number];

/** Destino reservado de la cuenta única de Instagram del portal. */
export const IG_DESTINO = "portal";

/** Formato de un JID de grupo de WhatsApp (lo valida API y UI). */
export const WA_GROUP_JID_RE = /^[0-9]+(-[0-9]+)?@g\.us$/;

export function isWaGroupJid(v: unknown): v is string {
  return typeof v === "string" && WA_GROUP_JID_RE.test(v.trim());
}

/**
 * Config global del canal (patrón portal_settings, clave promo_difusion).
 * Defaults conservadores: la difusión AUTOMÁTICA arranca apagada y
 * WhatsApp tiene tope diario + gap entre envíos (anti-ban: whatsmeow es un
 * cliente no oficial).
 */
export type DifusionConfig = {
  habilitado: boolean;
  auto: boolean;
  wa_max_dia: number;
  wa_gap_min: number;
  ig_max_dia: number;
};

export const DIFUSION_CONFIG_DEFAULT: DifusionConfig = {
  habilitado: true,
  auto: false,
  wa_max_dia: 8,
  wa_gap_min: 15,
  ig_max_dia: 3,
};

/** Normaliza el jsonb de portal_settings a la config (nunca confía del JSON). */
export function readDifusionConfig(raw: unknown): DifusionConfig {
  const o = (raw || {}) as Record<string, unknown>;
  const num = (v: unknown, dflt: number, min: number, max: number): number => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return dflt;
    return Math.max(min, Math.min(max, n));
  };
  return {
    habilitado: o.habilitado !== false,
    auto: o.auto === true,
    wa_max_dia: num(o.wa_max_dia, DIFUSION_CONFIG_DEFAULT.wa_max_dia, 1, 200),
    wa_gap_min: num(o.wa_gap_min, DIFUSION_CONFIG_DEFAULT.wa_gap_min, 5, 600),
    ig_max_dia: num(o.ig_max_dia, DIFUSION_CONFIG_DEFAULT.ig_max_dia, 1, 50),
  };
}

/** Etiquetas para la bandeja y los chips del panel. */
export const CANAL_LABELS: Record<DifusionCanal, string> = {
  wa: "WhatsApp",
  ig: "Instagram",
};

export const ESTADO_LABELS: Record<DifusionEstado, string> = {
  pendiente: "Pendiente",
  enviado: "Enviado",
  error: "Error",
  descartado: "Descartado",
};

/** Tope de hashtags de Instagram (límite real de la API: 30). */
export const IG_MAX_HASHTAGS = 30;

/** Largo máximo del caption de Instagram (límite real de la API: 2200). */
export const IG_MAX_CAPTION = 2200;

/** Caption de Instagram con los topes REALES de la API aplicados. Pura
 *  (client-safe): la usa el server antes de publicar y el check script.
 *  - hashtags: máximo 30 (la API rechaza el post entero si se pasa);
 *  - largo: máximo 2200 caracteres;
 *  - saltos de línea: se normalizan (sin CR ni líneas vacías). */
export function sanitizeIgCaption(caption: string): string {
  const body = (caption || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join("\n");

  // Los hashtags van al final: si hay más que el tope se recortan.
  const hashRe = /#[A-Za-z0-9_áéíóúÁÉÍÓÚñÑ]+/g;
  const found = body.match(hashRe) || [];
  let out = body;
  if (found.length > IG_MAX_HASHTAGS) {
    let n = 0;
    out = out.replace(hashRe, (m) => (++n <= IG_MAX_HASHTAGS ? m : ""));
    out = out.split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  }
  return out.slice(0, IG_MAX_CAPTION);
}