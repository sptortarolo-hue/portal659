/**
 * Server del canal de difusión de la Promoción del barrio.
 *
 * Encapsula TODO lo que toca la base o la red (pg + fetch): grupos de
 * WhatsApp, cola de publicaciones, cuenta de Instagram y el despacho de la
 * cola (lo corre el cron /api/cron/promo-difusion). El panel y el check
 * script solo ven las constantes client-safe de promo-difusion.ts.
 *
 * Anti-ban (whatsmeow es cliente no oficial): la publicación en grupos
 * sale SIEMPRE del número central del portal (vendor is_portal=true, el
 * mismo del APK Wa Link), con tope diario, gap entre envíos, horario
 * diurno AR y kill switch global. La difusión automática arranca apagada.
 *
 * Tolerancia a migración: igual que el resto del portal, todas las
 * lecturas van con to_regclass y las escrituras responden 503 nombrando
 * el archivo (ver hasDifusion).
 */

import { query, queryMany, queryOne } from "@/lib/db";
import { isDaytimeAR, waBotUrl } from "@/lib/wa-send";
import {
  IG_DESTINO,
  readDifusionConfig,
  type DifusionConfig,
  type DifusionEstado,
} from "@/lib/promo-difusion";
import {
  IG_QUOTA_SUBCODE,
  InstagramError,
  igPublishQuota,
  publishIgPost,
  readIgToken,
  sanitizeIgCaption,
  sealIgToken,
} from "@/lib/instagram";
import { promotedItemCaption, promotedItemText } from "@/lib/promocion-share";
import type { PromoKind, PromotedItem } from "@/lib/promocion";

const MIGRATION_FILE = "supabase/self-host/migrate-promo-difusion.sql";
const TZ_AR = "America/Argentina/Buenos_Aires";

/** Tope de imagen para el cerebro (un body enorme cuelga el relay). */
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

/** Ventanas de lectura de la bandeja. */
const QUEUE_LIMIT = 60;

// ---------------------------------------------------------------------------
// Tolerancia a migración + config global
// ---------------------------------------------------------------------------

export async function hasDifusion(): Promise<boolean> {
  const row = await queryOne<{ n: boolean }>(
    `SELECT to_regclass('public.promo_difusion') IS NOT NULL AS n`
  ).catch(() => null);
  return row?.n === true;
}

export async function getDifusionConfig(): Promise<DifusionConfig> {
  const row = await queryOne<{ value: unknown }>(
    `SELECT value FROM portal_settings WHERE key = 'promo_difusion'`
  ).catch(() => null);
  return readDifusionConfig(row?.value);
}

export async function setDifusionConfig(patch: Partial<DifusionConfig>): Promise<DifusionConfig> {
  const current = await getDifusionConfig();
  const next = readDifusionConfig({ ...current, ...patch });
  await query(
    `INSERT INTO portal_settings (key, value, updated_at)
     VALUES ('promo_difusion', $1::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(next)]
  ).catch(() => null);
  return next;
}

/** Fecha AR (YYYY-MM-DD): los topes diarios corren en huso del país. */
function arDayKey(at: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: TZ_AR }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

// ---------------------------------------------------------------------------
// Grupos de WhatsApp
// ---------------------------------------------------------------------------

export type WaGroup = {
  id: string;
  zone: string;
  nombre: string;
  jid: string;
  active: boolean;
  note: string | null;
  created_at: string;
};

export async function listWaGroups(zone?: string): Promise<WaGroup[]> {
  if (!(await hasDifusion())) return [];
  const rows = await queryMany<WaGroup>(
    `SELECT id, zone, nombre, jid, active, note, created_at
       FROM promo_wa_groups
      ${zone ? "WHERE zone = $1" : ""}
      ORDER BY active DESC, nombre ASC`,
    zone ? [zone] : []
  ).catch(() => [] as WaGroup[]);
  return rows || [];
}

/** Alta/edición. El JID se valida antes de tocar la base. */
export async function saveWaGroup(input: {
  id?: string;
  zone: string;
  nombre: string;
  jid: string;
  active?: boolean;
  note?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  if (!(await hasDifusion())) return { ok: false, error: `Falta aplicar ${MIGRATION_FILE}` };
  const jid = String(input.jid || "").trim();
  const nombre = String(input.nombre || "").trim();
  if (!jid || !/^[0-9]+(-[0-9]+)?@g\.us$/.test(jid)) {
    return { ok: false, error: "El JID no tiene formato de grupo (ej: 5491100000000-1234567890@g.us)" };
  }
  if (nombre.length < 2) return { ok: false, error: "Ponele un nombre al grupo" };

  const dup = await queryOne<{ id: string }>(
    `SELECT id FROM promo_wa_groups WHERE jid = $1 AND ($2::uuid IS NULL OR id <> $2)`,
    [jid, input.id || null]
  ).catch(() => null);
  if (dup) return { ok: false, error: "Ese grupo ya está cargado" };

  try {
    if (input.id) {
      await query(
        `UPDATE promo_wa_groups
            SET zone = $1, nombre = $2, jid = $3,
                active = COALESCE($4, active), note = $5, updated_at = now()
          WHERE id = $6`,
        [input.zone, nombre, jid, input.active ?? null, input.note ?? null, input.id]
      );
    } else {
      await query(
        `INSERT INTO promo_wa_groups (zone, nombre, jid, active, note)
         VALUES ($1, $2, $3, COALESCE($4, true), $5)`,
        [input.zone, nombre, jid, input.active ?? null, input.note ?? null]
      );
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function setWaGroupActive(id: string, active: boolean): Promise<boolean> {
  if (!(await hasDifusion())) return false;
  await query(`UPDATE promo_wa_groups SET active = $1, updated_at = now() WHERE id = $2`, [
    active,
    id,
  ]).catch(() => null);
  return true;
}

export async function deleteWaGroup(id: string): Promise<void> {
  if (!(await hasDifusion())) return;
  await query(`DELETE FROM promo_wa_groups WHERE id = $1`, [id]).catch(() => null);
}

// ---------------------------------------------------------------------------
// Número central del portal (emisor de WhatsApp)
// ---------------------------------------------------------------------------

export type PortalWaStatus = {
  vendorId: string | null;
  linked: boolean;
  waPhone: string | null;
  enabled: boolean;
  /** Por qué no se puede publicar (para mostrarlo tal cual en el panel). */
  reason: string | null;
};

export async function portalWaStatus(): Promise<PortalWaStatus> {
  const vendor = await queryOne<{ id: string }>(
    `SELECT id FROM vendors WHERE is_portal = true LIMIT 1`
  ).catch(() => null);
  if (!vendor) {
    return {
      vendorId: null,
      linked: false,
      waPhone: null,
      enabled: false,
      reason: "Falta crear el número central del portal (botón en /admin/portal-wa).",
    };
  }
  const bot = await queryOne<{ status: string | null; enabled: boolean; wa_phone: string | null }>(
    `SELECT status, enabled, wa_phone FROM vendor_wa_bots WHERE vendor_id = $1 LIMIT 1`,
    [vendor.id]
  ).catch(() => null);
  if (!bot || bot.status !== "linked") {
    return {
      vendorId: vendor.id,
      linked: false,
      waPhone: bot?.wa_phone || null,
      enabled: bot?.enabled !== false,
      reason: "El número central no está vinculado: abrilo desde el APK Wa Link.",
    };
  }
  if (bot.enabled === false) {
    return {
      vendorId: vendor.id,
      linked: true,
      waPhone: bot.wa_phone,
      enabled: false,
      reason: "El número central está pausado (kill switch).",
    };
  }
  return { vendorId: vendor.id, linked: true, waPhone: bot.wa_phone, enabled: true, reason: null };
}

// ---------------------------------------------------------------------------
// Instagram (cuenta única del portal)
// ---------------------------------------------------------------------------

export type IgAccount = {
  igUserId: string | null;
  pageId: string | null;
  username: string | null;
  habilitado: boolean;
  tokenExpiraAt: string | null;
  ultimoError: string | null;
};

async function readIgAccount(): Promise<IgAccount | null> {
  if (!(await hasDifusion())) return null;
  const row = await queryOne<{
    ig_user_id: string | null;
    page_id: string | null;
    username: string | null;
    habilitado: boolean;
    token_expira_at: string | null;
    ultimo_error: string | null;
  }>(
    `SELECT ig_user_id, page_id, username, habilitado, token_expira_at, ultimo_error
       FROM promo_ig_account WHERE id = 1`
  ).catch(() => null);
  if (!row) return null;
  return {
    igUserId: row.ig_user_id,
    pageId: row.page_id,
    username: row.username,
    habilitado: row.habilitado === true,
    tokenExpiraAt: row.token_expira_at,
    ultimoError: row.ultimo_error,
  };
}

export async function igAccount(): Promise<IgAccount | null> {
  return readIgAccount();
}

export async function saveIgAccount(input: {
  igUserId: string;
  pageId?: string | null;
  username?: string | null;
  token: string;
  expiraAt?: string | null;
  habilitado?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  if (!(await hasDifusion())) return { ok: false, error: `Falta aplicar ${MIGRATION_FILE}` };
  const igUserId = String(input.igUserId || "").trim();
  const token = String(input.token || "").trim();
  if (!igUserId || !/^[0-9]+$/.test(igUserId)) {
    return { ok: false, error: "El ID de la cuenta de Instagram no es válido" };
  }
  if (token.length < 20) return { ok: false, error: "El token parece incompleto" };

  const seal = sealIgToken;
  let cifrado: string;
  try {
    cifrado = seal(token);
  } catch {
    return { ok: false, error: "Falta MP_TOKEN_KEY en el entorno (cifra los tokens)" };
  }

  await query(
    `INSERT INTO promo_ig_account (id, ig_user_id, page_id, username, token_cifrado, token_expira_at, habilitado, ultimo_error, updated_at)
     VALUES (1, $1, $2, $3, $4, $5, COALESCE($6, true), NULL, now())
     ON CONFLICT (id) DO UPDATE SET
       ig_user_id = EXCLUDED.ig_user_id,
       page_id = EXCLUDED.page_id,
       username = EXCLUDED.username,
       token_cifrado = EXCLUDED.token_cifrado,
       token_expira_at = EXCLUDED.token_expira_at,
       habilitado = COALESCE($6, promo_ig_account.habilitado),
       ultimo_error = NULL,
       updated_at = now()`,
    [
      igUserId,
      input.pageId ?? null,
      input.username ?? null,
      cifrado,
      input.expiraAt ?? null,
      input.habilitado ?? null,
    ]
  ).catch(() => null);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Cola: encolar
// ---------------------------------------------------------------------------

export type EnqueueInput = {
  zone: string;
  kind: PromoKind;
  scope: "item" | "lista";
  /** Producto (scope 'item'). NULL en scope 'lista'. */
  productId?: string | null;
  /** Textos snapshot ya armados por el panel (editables ahí mismo). */
  waTexto: string;
  igCaption?: string | null;
  imageUrl: string;
  /** Destinos concretos: grupos de WhatsApp + Instagram (independientes:
   *  se pueden elegir los dos en el mismo gesto). */
  groupIds?: string[];
  /** WhatsApp (default true). false = solo Instagram. */
  wa?: boolean;
  /** Instagram. true = también a la cuenta del portal. */
  ig?: boolean;
  aprobadoPor?: string | null;
};

export type EnqueueResult = {
  ok: boolean;
  error?: string;
  creadas?: number;
  destinos?: string[];
};

/**
 * Crea una fila por destino. Reintentos o listas vacías devuelven error
 * claro: nunca encola a la nada. Los textos viajan como snapshot (si el
 * producto cambia de precio después, la fila ya encolada no se altera).
 */
export async function enqueueDifusion(input: EnqueueInput): Promise<EnqueueResult> {
  if (!(await hasDifusion())) return { ok: false, error: `Falta aplicar ${MIGRATION_FILE}` };

  const cfg = await getDifusionConfig();
  if (!cfg.habilitado) return { ok: false, error: "El canal de difusión está pausado (kill switch global)" };

  const waTexto = (input.waTexto || "").trim();
  const imageUrl = (input.imageUrl || "").trim();
  if (waTexto.length < 10) return { ok: false, error: "El texto de WhatsApp está vacío" };
  if (!/^https?:\/\//.test(imageUrl)) return { ok: false, error: "Falta la imagen de la tarjeta" };

  const destinos: Array<{ canal: "wa" | "ig"; destino: string; texto: string }> = [];

  if (input.wa !== false) {
    const groups = await listWaGroups(input.zone);
    const wanted = new Set((input.groupIds || []).map(String));
    const picks = groups.filter((g) => g.active && (wanted.size === 0 || wanted.has(g.id)));
    if (picks.length === 0) {
      return { ok: false, error: "No hay grupos de WhatsApp activos para difundir" };
    }
    for (const g of picks) destinos.push({ canal: "wa", destino: g.jid, texto: waTexto });
  }

  if (input.ig === true) {
    const cuenta = await readIgAccount();
    if (!cuenta?.igUserId || !cuenta.habilitado) {
      return { ok: false, error: "La cuenta de Instagram no está configurada" };
    }
    destinos.push({
      canal: "ig",
      destino: IG_DESTINO,
      texto: sanitizeIgCaption(input.igCaption || input.waTexto),
    });
  }

  if (destinos.length === 0) {
      return { ok: false, error: "No elegiste ningún destino: marcá al menos un grupo o Instagram" };
    }

  for (const d of destinos) {
    await query(
      `INSERT INTO promo_difusion
         (canal, zone, kind, scope, product_id, destino, image_url, wa_texto, ig_caption,
          estado, next_attempt_at, aprobado_por, aprobado_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pendiente', now(), $10, now())`,
      [
        d.canal,
        input.zone,
        input.kind,
        input.scope,
        input.productId ?? null,
        d.destino,
        imageUrl,
        d.canal === "wa" ? d.texto : null,
        d.canal === "ig" ? d.texto : null,
        input.aprobadoPor ?? null,
      ]
    ).catch(() => null);
  }

  return { ok: true, creadas: destinos.length, destinos: destinos.map((d) => d.destino) };
}

// ---------------------------------------------------------------------------
// Cola: bandeja / acciones
// ---------------------------------------------------------------------------

export type DifusionRow = {
  id: string;
  canal: "wa" | "ig";
  zone: string;
  kind: PromoKind;
  scope: "item" | "lista";
  product_id: string | null;
  destino: string;
  image_url: string;
  wa_texto: string | null;
  ig_caption: string | null;
  estado: DifusionEstado;
  intentos: number;
  error_motivo: string | null;
  next_attempt_at: string;
  enviado_at: string | null;
  ig_media_id: string | null;
  created_at: string;
  product_name: string | null;
};

export async function listQueue(limit = QUEUE_LIMIT): Promise<{ rows: DifusionRow[]; counts: Record<DifusionEstado, number> }> {
  const empty = { rows: [], counts: { pendiente: 0, enviado: 0, error: 0, descartado: 0 } };
  if (!(await hasDifusion())) return empty;
  const rows = await queryMany<DifusionRow>(
    `SELECT d.id, d.canal, d.zone, d.kind, d.scope, d.product_id, d.destino, d.image_url,
            d.wa_texto, d.ig_caption, d.estado, d.intentos, d.error_motivo,
            d.next_attempt_at, d.enviado_at, d.ig_media_id, d.created_at,
            p.name AS product_name
       FROM promo_difusion d
       LEFT JOIN products p ON p.id = d.product_id
      ORDER BY d.created_at DESC
      LIMIT $1`,
    [Math.max(1, Math.min(200, Math.round(limit)))]
  ).catch(() => [] as DifusionRow[]);

  const counts = { ...empty.counts };
  for (const r of rows || []) {
    if (r.estado in counts) counts[r.estado] += 1;
  }
  return { rows: rows || [], counts };
}

export async function retryDifusion(id: string): Promise<boolean> {
  if (!(await hasDifusion())) return false;
  await query(
    `UPDATE promo_difusion
        SET estado = 'pendiente', intentos = 0, error_motivo = NULL, next_attempt_at = now(), updated_at = now()
      WHERE id = $1`,
    [id]
  ).catch(() => null);
  return true;
}

export async function discardDifusion(id: string): Promise<boolean> {
  if (!(await hasDifusion())) return false;
  await query(
    `UPDATE promo_difusion
        SET estado = 'descartado', error_motivo = NULL, updated_at = now()
      WHERE id = $1 AND estado <> 'enviado'`,
    [id]
  ).catch(() => null);
  return true;
}

// ---------------------------------------------------------------------------
// Envío
// ---------------------------------------------------------------------------

/** La tarjeta a base64: el cerebro manda la imagen ya subida (type:"image"). */
async function imageToBase64(url: string): Promise<{ data: string; bytes: number } | { error: string }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) return { error: `No se pudo bajar la tarjeta (HTTP ${res.status})` };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) return { error: "La tarjeta vino vacía" };
    if (buf.length > MAX_IMAGE_BYTES) return { error: "La tarjeta es demasiado pesada" };
    return { data: buf.toString("base64"), bytes: buf.length };
  } catch (e) {
    return { error: (e as Error).message || "No se pudo bajar la tarjeta" };
  }
}

type SendOut = { ok: boolean; reason?: string };

/** WhatsApp: POST /send al cerebro reusando la infra del Wa Link. El JID de
 *  grupo viaja tal cual (contiene "@": el cerebro lo respeta). */
export async function sendWaImage(opts: {
  vendorId: string;
  jid: string;
  text: string;
  imageUrl: string;
}): Promise<SendOut> {
  const secret = process.env.WA_BOT_SECRET || "";
  if (!secret) return { ok: false, reason: "no_secret" };
  const img = await imageToBase64(opts.imageUrl);
  if ("error" in img) return { ok: false, reason: img.error };
  try {
    const res = await fetch(`${waBotUrl()}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({
        vendorId: opts.vendorId,
        waId: opts.jid,
        type: "image",
        data: img.data,
        text: opts.text.slice(0, 1000),
        noState: true,
      }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, reason: data?.error || `http_${res.status}` };
    return { ok: data?.sent === true, reason: data?.reason };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/** Mensaje de prueba a un grupo recién cargado: confirma JID + pertenencia. */
export async function testWaGroup(jid: string): Promise<SendOut> {
  const portal = await portalWaStatus();
  if (!portal.linked || !portal.vendorId) return { ok: false, reason: portal.reason || "sin_numero" };
  const secret = process.env.WA_BOT_SECRET || "";
  if (!secret) return { ok: false, reason: "no_secret" };
  try {
    const res = await fetch(`${waBotUrl()}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({
        vendorId: portal.vendorId,
        waId: jid,
        type: "text",
        text: "🔔 Prueba de difusión de Portal 659: si leés esto en el grupo, el JID está bien y el número central puede publicar acá.",
        noState: true,
      }),
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, reason: data?.error || `http_${res.status}` };
    return { ok: data?.sent === true, reason: data?.reason };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

// ---------------------------------------------------------------------------
// Despacho (lo corre el cron)
// ---------------------------------------------------------------------------

export type RunResult = {
  processed: number;
  sent: number;
  failed: number;
  waiting: string | null;
};

/**
 * Procesa la cola respetando las reglas anti-ban. Diseñado para correr
 * cada 5 min: si no hay slot (horario, gap o tope) devuelve `waiting` con
 * el motivo y no toca nada.
 */
export async function runDifusion(): Promise<RunResult> {
  const out: RunResult = { processed: 0, sent: 0, failed: 0, waiting: null };
  if (!(await hasDifusion())) {
    out.waiting = "migration_pending";
    return out;
  }
  const cfg = await getDifusionConfig();
  if (!cfg.habilitado) {
    out.waiting = "pausado";
    return out;
  }

  const pendings = await queryMany<DifusionRow>(
    `SELECT d.id, d.canal, d.zone, d.kind, d.scope, d.product_id, d.destino, d.image_url,
            d.wa_texto, d.ig_caption, d.estado, d.intentos, d.error_motivo,
            d.next_attempt_at, d.enviado_at, d.ig_media_id, d.created_at,
            p.name AS product_name
       FROM promo_difusion d
       LEFT JOIN products p ON p.id = d.product_id
      WHERE d.estado = 'pendiente' AND d.next_attempt_at <= now()
      ORDER BY d.next_attempt_at ASC, d.created_at ASC
      LIMIT 10`
  ).catch(() => [] as DifusionRow[]);

  for (const row of pendings || []) {
    // Horario diurno AR: fuera de 9-21 no se despierta a ningún grupo.
    if (!isDaytimeAR()) {
      out.waiting = "fuera_de_horario";
      return out;
    }

    if (row.canal === "wa") {
      // Tope diario por canal (todo el portal comparte el cupo).
      const today = arDayKey(new Date());
      const sentToday = await queryMany<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM promo_difusion
          WHERE canal = 'wa' AND estado = 'enviado'
            AND (enviado_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date = $1::date`,
        [today]
      ).catch(() => [] as { n: string }[]);
      const used = Number(sentToday?.[0]?.n ?? "0");
      if (used >= cfg.wa_max_dia) {
        out.waiting = `tope_diario_wa (${used}/${cfg.wa_max_dia})`;
        return out;
      }

      // Gap entre envíos: nada de ráfagas.
      const last = await queryOne<{ last: string | null }>(
        `SELECT MAX(enviado_at)::text AS last FROM promo_difusion
          WHERE canal = 'wa' AND estado = 'enviado'`
      ).catch(() => null);
      if (last?.last) {
        const mins = (Date.now() - new Date(last.last).getTime()) / 60000;
        if (mins < cfg.wa_gap_min) {
          out.waiting = `gap_wa (faltan ${Math.ceil(cfg.wa_gap_min - mins)} min)`;
          return out;
        }
      }
    }

    out.processed += 1;
    if (row.canal === "wa") {
      const portal = await portalWaStatus();
      if (!portal.linked || !portal.vendorId) {
        await failRow(row.id, portal.reason || "numero_central_no_disponible");
        out.failed += 1;
        continue;
      }
      const send = await sendWaImage({
        vendorId: portal.vendorId,
        jid: row.destino,
        text: row.wa_texto || "",
        imageUrl: row.image_url,
      });
      if (send.ok) {
        await markSent(row.id);
        out.sent += 1;
      } else {
        await failRow(row.id, send.reason || "no_enviado");
        out.failed += 1;
      }
      continue;
    }

    // Instagram.
    const cuenta = await readIgAccount();
    if (!cuenta?.igUserId || !cuenta.habilitado) {
      await failRow(row.id, "cuenta_ig_no_configurada");
      out.failed += 1;
      continue;
    }
    try {
      const token = await readTokenCached();
      // Cupo real de la cuenta: se lee, no se adivina.
      const quota = await igPublishQuota(cuenta.igUserId, token).catch(() => null);
      if (quota && quota.usage >= quota.total) {
        await query(
          `UPDATE promo_difusion
              SET next_attempt_at = now() + interval '3 hours', error_motivo = $1, updated_at = now()
            WHERE id = $2`,
          ["cuota de Instagram agotada (se reintenta en 3 h)", row.id]
        ).catch(() => null);
        out.waiting = "cuota_ig";
        continue;
      }
      const posted = await publishIgPost({
        igUserId: cuenta.igUserId,
        token,
        imageUrl: row.image_url,
        caption: row.ig_caption || row.wa_texto || "",
      });
      await query(
        `UPDATE promo_difusion
            SET estado = 'enviado', enviado_at = now(), ig_media_id = $1, error_motivo = NULL, updated_at = now()
          WHERE id = $2`,
        [posted.mediaId, row.id]
      ).catch(() => null);
      out.sent += 1;
    } catch (e) {
      const err = e as InstagramError;
      const agotada = err instanceof InstagramError && err.subcode === IG_QUOTA_SUBCODE;
      if (agotada) {
        await query(
          `UPDATE promo_difusion
              SET next_attempt_at = now() + interval '3 hours', error_motivo = $1, updated_at = now()
            WHERE id = $2`,
          [err.message, row.id]
        ).catch(() => null);
        out.waiting = "cuota_ig";
        continue;
      }
      await query(
        `UPDATE promo_ig_account SET ultimo_error = $1, updated_at = now() WHERE id = 1`,
        [err.message || "error_ig"]
      ).catch(() => null);
      await failRow(row.id, err.message || "error_ig");
      out.failed += 1;
    }
  }

  return out;
}

// El token se lee una vez por corrida del cron (evita N lecturas de la DB):
// se descifra en memoria del proceso y nunca se devuelve ni se loguea.
let tokenCache: { value: string; at: number } | null = null;
async function readTokenCached(): Promise<string> {
  if (tokenCache && Date.now() - tokenCache.at < 60000) return tokenCache.value;
  const row = await queryOne<{ token_cifrado: string | null }>(
    `SELECT token_cifrado FROM promo_ig_account WHERE id = 1`
  ).catch(() => null);
  if (!row?.token_cifrado) return "";
  try {
    const plain = readIgToken(row.token_cifrado);
    tokenCache = { value: plain, at: Date.now() };
    return plain;
  } catch {
    return "";
  }
}

async function markSent(id: string): Promise<void> {
  await query(
    `UPDATE promo_difusion
        SET estado = 'enviado', enviado_at = now(), error_motivo = NULL, updated_at = now()
      WHERE id = $1`,
    [id]
  ).catch(() => null);
}

/** Backoff creciente: 15 min, 30, 60… hasta 4 h. A los 6 intentos, muere. */
async function failRow(id: string, motivo: string): Promise<void> {
  const row = await queryOne<{ intentos: number }>(
    `SELECT intentos FROM promo_difusion WHERE id = $1`,
    [id]
  ).catch(() => null);
  const intentos = (row?.intentos ?? 0) + 1;
  if (intentos >= 6) {
    await query(
      `UPDATE promo_difusion
          SET estado = 'error', intentos = $1, error_motivo = $2, updated_at = now()
        WHERE id = $3`,
      [intentos, `${motivo} (se agotaron los reintentos)`, id]
    ).catch(() => null);
    return;
  }
  const mins = Math.min(240, 15 * intentos);
  await query(
    `UPDATE promo_difusion
        SET estado = 'pendiente', intentos = $1, error_motivo = $2,
            next_attempt_at = now() + ($3 || ' minutes')::interval, updated_at = now()
      WHERE id = $4`,
    [intentos, motivo, String(mins), id]
  ).catch(() => null);
}

// ---------------------------------------------------------------------------
// Difusión automática (Fase 3): al fijar un producto con el switch prendido
// ---------------------------------------------------------------------------

/** Producto + comercio para armar los textos por el server (camino auto). */
async function itemForAuto(productId: string): Promise<PromotedItem | null> {
  const row = await queryOne<{
    product_id: string;
    product_name: string;
    product_description: string | null;
    price: number;
    promo_price: number | null;
    promo_only: boolean | null;
    image_url: string | null;
    category: string | null;
    unit: string | null;
    available: boolean;
    featured_today: boolean;
    vendor_id: string;
    slug: string;
    store_name: string;
    vertical: string | null;
    neighborhood: string | null;
    visibility: string | null;
    logo_url: string | null;
  }>(
    `SELECT p.id AS product_id, p.name AS product_name, p.description AS product_description,
            (p.price)::float8 AS price, (p.promo_price)::float8 AS promo_price,
            p.promo_only, p.image_url, p.category, p.unit, p.available, p.featured_today,
            v.id AS vendor_id, v.slug, v.store_name, v.vertical, v.neighborhood,
            v.visibility, v.logo_url
       FROM products p JOIN vendors v ON v.id = p.vendor_id
      WHERE p.id = $1`,
    [productId]
  ).catch(() => null);
  if (!row) return null;
  return {
    id: productId,
    kind: "destacado",
    zone: "sicardi-garibaldi",
    product_id: row.product_id,
    vendor_id: row.vendor_id,
    position: 0,
    active: true,
    note: null,
    share_text: null,
    image_url: null,
    created_at: "",
    product: {
      id: row.product_id,
      name: row.product_name,
      description: row.product_description,
      price: Number(row.price) || 0,
      promo_price: row.promo_price != null ? Number(row.promo_price) : null,
      promo_only: row.promo_only,
      image_url: row.image_url,
      category: row.category,
      unit: row.unit,
      available: row.available,
      featured_today: row.featured_today,
    },
    vendor: {
      id: row.vendor_id,
      slug: row.slug,
      store_name: row.store_name,
      vertical: row.vertical,
      neighborhood: row.neighborhood,
      visibility: row.visibility,
      logo_url: row.logo_url,
    },
  };
}

/**
 * Auto: una publicación por producto/canal y DÍA (dedupe). Solo corre si el
 * switch global está prendido y hay destinos. Devuelve cuántas filas creó.
 */
export async function autoQueueForProduct(opts: {
  productId: string;
  kind: PromoKind;
  zone: string;
  siteUrl: string;
  zoneName?: string;
}): Promise<number> {
  if (!(await hasDifusion())) return 0;
  const cfg = await getDifusionConfig();
  if (!cfg.habilitado || !cfg.auto) return 0;

  const hoy = arDayKey(new Date());
  const ya = await queryOne<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM promo_difusion
      WHERE product_id = $1
        AND (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date = $2::date
        AND estado IN ('pendiente', 'enviado')`,
    [opts.productId, hoy]
  ).catch(() => null);
  if (Number(ya?.n ?? "0") > 0) return 0;

  const item = await itemForAuto(opts.productId);
  if (!item || !item.product.available) return 0;

  const groups = await listWaGroups(opts.zone);
  const cuenta = await readIgAccount();
  if (groups.filter((g) => g.active).length === 0 && !(cuenta?.igUserId && cuenta.habilitado)) return 0;

  const siteUrl = opts.siteUrl.replace(/\/$/, "");
  const imageUrl = `${siteUrl}/og/producto/${item.product.id}.jpg?formato=ig`;
  const waTexto = promotedItemText({ item, siteUrl, zoneName: opts.zoneName });
  const igCaption = promotedItemCaption({ item, siteUrl, zoneName: opts.zoneName });

  const res = await enqueueDifusion({
    zone: opts.zone,
    kind: opts.kind,
    scope: "item",
    productId: item.product.id,
    waTexto,
    igCaption,
    imageUrl,
    aprobadoPor: null,
  });
  return res.ok ? (res.creadas ?? 0) : 0;
}

export { MIGRATION_FILE };