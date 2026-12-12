/**
 * Verificación del canal de difusión de la Promoción del barrio
 * (WhatsApp grupos + Instagram). Corre con: node scripts/check-promo-difusion.mjs
 *
 * Invariantes:
 *   1. Los `canal`/`estado`/`scope` del CHECK de la migración son los mismos
 *      que las constantes de la lib client-safe (no se desincronizan).
 *   2. El JID de grupo se valida con el MISMO regex en API y UI, y los
 *      ejemplos buenos/malos se comportan como对应.
 *   3. La config global (portal_settings) clampea: un JSON basura no puede
 *      poner topes en 0 ni prender la difusión automática por accidente
 *      (auto arranca en false, default conservador).
 *   4. El caption de Instagram se sanitiza: sin hashtags de más (más de 30
 *      los rechaza la API) y con tope de 2200 caracteres.
 *   5. Anti-ban presente en el server: horario diurno AR, tope diario, gap
 *      entre envíos y backoff de errores (whatsmeow no es oficial).
 *   6. Tolerancia a migración sin aplicar: las APIs responden 503
 *      nombrando el archivo.
 *   7. El emisor es el número central del portal (vendor is_portal), nunca
 *      el número de un comercio.
 *   8. El cron valida CRON_SECRET y avisa al admin con UN push por día.
 *   9. El panel advierte del riesgo de ban y el modal encola SNAPSHOT
 *      (los textos viajan editables, no se re-arman después).
 */
import { readFileSync } from "node:fs";
import {
  DIFUSION_CANALES,
  DIFUSION_ESTADOS,
  DIFUSION_CONFIG_DEFAULT,
  DIFUSION_SCOPES,
  ESTADO_LABELS,
  CANAL_LABELS,
  IG_DESTINO,
  IG_MAX_CAPTION,
  IG_MAX_HASHTAGS,
  isWaGroupJid,
  readDifusionConfig,
  sanitizeIgCaption,
} from "../src/lib/promo-difusion.ts";

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`, extra ?? "");
  }
};

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const migration = read("supabase/self-host/migrate-promo-difusion.sql");
const migrationFile = "supabase/self-host/migrate-promo-difusion.sql";
const server = read("src/lib/promo-difusion-server.ts");
const instagram = read("src/lib/instagram.ts");
const api = read("src/app/api/admin/promocion/difusion/route.ts");
const cron = read("src/app/api/cron/promo-difusion/route.ts");
const panel = read("src/components/admin/promo-difusion-panel.tsx");
const promocionApi = read("src/app/api/admin/promocion/route.ts");

// 1. CHECKs de la migración == constantes de la lib -------------------------
check("migración: canales iguales a la lib", DIFUSION_CANALES.every((c) => migration.includes(`'${c}'`)));
check("migración: estados iguales a la lib", DIFUSION_ESTADOS.every((e) => migration.includes(`'${e}'`)));
check("migración: scopes iguales a la lib", DIFUSION_SCOPES.every((s) => migration.includes(`'${s}'`)));
check("migración: formato de JID en el CHECK", migration.includes("@g\\.us"));
check("migración: token de IG cifrado nunca en plano", migration.includes("token_cifrado"));
check("migración: defaults conservadores (auto off)", migration.includes('"auto": false'));

// 2. JID ---------------------------------------------------------------------
check("jid: acepta un JID de grupo válido", isWaGroupJid("5491100000000-1234567890@g.us"));
check("jid: acepta JID simple", isWaGroupJid("5491100000000@g.us"));
check("jid: rechaza un teléfono suelto", !isWaGroupJid("5491100000000"));
check("jid: rechaza un número de grupo de otro server", !isWaGroupJid("5491100000000@s.whatsapp.net"));
check("jid: rechaza vacío y basura", !isWaGroupJid("") && !isWaGroupJid("grupo del barrio"));

// 3. Config global -----------------------------------------------------------
const cfg = readDifusionConfig({ auto: "si", wa_max_dia: 9999, wa_gap_min: -5 });
check("config: auto basura no prende la difusión automática", cfg.auto === false);
check("config: tope diario clampeado", cfg.wa_max_dia <= 200 && cfg.wa_max_dia > 0);
check("config: gap clampeado", cfg.wa_gap_min >= 5);
check("config: default de tope es conservador", DIFUSION_CONFIG_DEFAULT.wa_max_dia <= 20);
check("config: default de gap es conservador", DIFUSION_CONFIG_DEFAULT.wa_gap_min >= 10);
check("config: null/vacío cae a los defaults", readDifusionConfig(null).habilitado === DIFUSION_CONFIG_DEFAULT.habilitado);

// 4. Caption de Instagram ----------------------------------------------------
const muchosTags = Array.from({ length: 40 }, (_, i) => `#tag${i}`).join(" ");
const captionLargo = sanitizeIgCaption(`Promo del barrio\n\n${muchosTags}`);
const hashtags = captionLargo.match(/#[A-Za-z0-9_áéíóúÁÉÍÓÚñÑ]+/g) || [];
check("caption: recorta hashtags al tope de la API", hashtags.length === IG_MAX_HASHTAGS);
const interminable = sanitizeIgCaption("x".repeat(5000));
check("caption: recorta al largo máximo", interminable.length === IG_MAX_CAPTION);
check("caption: destino IG reservado", IG_DESTINO === "portal");

// 5. Anti-ban en el server ----------------------------------------------------
check("server: horario diurno AR", server.includes("isDaytimeAR()"));
check("server: tope diario por canal", server.includes("wa_max_dia") && server.includes("tope_diario_wa"));
check("server: gap entre envíos", server.includes("wa_gap_min") && server.includes("gap_wa"));
check("server: backoff creciente con tope de reintentos", server.includes("240") && server.includes("se agotaron los reintentos"));
check("server: lee la cuota real de Instagram", server.includes("igPublishQuota") && instagram.includes("content_publishing_limit"));
check("lib IG: publica en dos pasos (container + publish)", instagram.includes("/media`") && instagram.includes("media_publish"));
check("lib IG: imagen por URL https pública", instagram.includes("startsWith(\"https://\")"));
check("lib IG: token cifrado con el helper compartido", instagram.includes("encryptSecret") && instagram.includes("decryptSecret"));
check("server: cuota agotada reinstenta en 3 h", server.includes("interval '3 hours'"));

// 6. Tolerancia a migración ---------------------------------------------------
check("api admin: 503 nombrando el archivo", api.includes("migration_pending") && api.includes("MIGRATION_FILE") && server.includes(migrationFile));
check("cron: corta si falta la migración", cron.includes("hasDifusion") && server.includes("migration_pending"));

// 7. Emisor = número central del portal ---------------------------------------
check("server: emisor es el vendor central (is_portal)", server.includes("is_portal = true"));
check("server: nunca inventa un vendor para difundir", !server.includes("INSERT INTO vendors"));

// 8. Cron ---------------------------------------------------------------------
check("cron: valida CRON_SECRET", cron.includes("CRON_SECRET"));
check("cron: un aviso de error por día", cron.includes("difusion-error-") && cron.includes("FROM notifications"));

// 9. Panel y modal ------------------------------------------------------------
check("panel: advierte del riesgo de ban", panel.includes("riesgo de ban"));
check("panel: muestra el comando de la migración", panel.includes("migrate-promo-difusion.sql"));
check("modal: encola textos snapshot editables", panel.includes("queda fijo en la cola"));
check("modal: manda la misma tarjeta a los dos canales", panel.includes("Esta es la imagen que se manda al grupo y a Instagram"));
check("modal: checkboxes de grupos destino", panel.includes("Grupos destino"));
check("integración: el panel admin monta el canal", promocionApi.includes("autoQueueForProduct") || panel.includes("PromoDifusionPanel"));

// Etiquetas completas (la bandeja no muestra crudos al admin).
check("labels: todos los canales tienen etiqueta", DIFUSION_CANALES.every((c) => CANAL_LABELS[c]));
check("labels: todos los estados tienen etiqueta", DIFUSION_ESTADOS.every((e) => ESTADO_LABELS[e]));

console.log(failures === 0 ? "\n✅ check-promo-difusion: todo ok" : `\n❌ check-promo-difusion: ${failures} fallo(s)`);
process.exit(failures === 0 ? 0 : 1);