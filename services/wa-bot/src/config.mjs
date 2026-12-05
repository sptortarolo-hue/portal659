export const config = {
  port: Number(process.env.PORT || 8792),
  appUrl: (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, ""),
  // URL pública del sitio (para links que van al cliente por WhatsApp, ej. el menú).
  publicUrl: process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar",
  waBotSecret: process.env.WA_BOT_SECRET || "",
  databaseUrl: process.env.DATABASE_URL || "",
  redisUrl: process.env.UPSTASH_REDIS_REST_URL || "",
  redisToken: process.env.UPSTASH_REDIS_REST_TOKEN || "",
  llmApiKey: process.env.LLM_API_KEY || "",
  llmBaseUrl: (process.env.LLM_BASE_URL || "https://integrate.api.nvidia.com/v1").replace(/\/$/, ""),
  llmSiteUrl: process.env.LLM_SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar",
  llmSiteName: process.env.LLM_SITE_NAME || "Portal 659 wa-bot",
  llmModel:
    process.env.LLM_MODEL ||
    (process.env.LLM_BASE_URL?.includes("openrouter")
      ? "google/gemma-4-31b-it:free"
      : process.env.LLM_BASE_URL?.includes("generativelanguage")
        ? "gemini-flash-latest"
        : "google/gemma-4-31b-it"),
  // Proveedores LLM (orden de prioridad). Solo se incluyen los que tienen API key.
  // Prioridad: gratuitos primero (Gemini, Groq), luego el configurado (NVIDIA/OpenRouter).
  llmProviders: (() => {
    const out = [];
    const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
    if (geminiKey) out.push({ name: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKey: geminiKey, model: process.env.GEMINI_MODEL || "gemini-flash-lite-latest" });
    const groqKey = process.env.GROQ_API_KEY || "";
    if (groqKey) out.push({ name: "groq", baseUrl: "https://api.groq.com/openai/v1", apiKey: groqKey, model: process.env.GROQ_MODEL || "qwen/qwen3.8-27b" });
    const orKey = process.env.OPENROUTER_API_KEY || "";
    if (orKey) out.push({ name: "openrouter", baseUrl: "https://openrouter.ai/api/v1", apiKey: orKey, model: process.env.OPENROUTER_MODEL || "google/gemma-4-31b-it:free" });
    if (process.env.LLM_API_KEY) out.push({ name: "primary", baseUrl: (process.env.LLM_BASE_URL || "https://integrate.api.nvidia.com/v1").replace(/\/$/, ""), apiKey: process.env.LLM_API_KEY, model: process.env.LLM_MODEL || "google/gemma-4-31b-it" });
    // Si no hay ninguno, cae al legacy NVIDIA con LLM_API_KEY vacío (rule fallback).
    return out;
  })(),
  // ————— Anti-ban (pacing humano + rate limits) —————
  replyDelayMinMs: Number(process.env.WA_REPLY_DELAY_MIN_MS || 1200),
  replyDelayMaxMs: Number(process.env.WA_REPLY_DELAY_MAX_MS || 3500),
  replyGapMs: Number(process.env.WA_REPLY_GAP_MS || 900),
  maxMsgPerHour: Number(process.env.WA_MAX_MSG_PER_HOUR || 60),
  maxMsgPerDay: Number(process.env.WA_MAX_MSG_PER_DAY || 500),
  maxNewChatsPerHour: Number(process.env.WA_MAX_NEW_CHATS_PER_HOUR || 15),
  // Modo del bot de WhatsApp: "orders" (toma pedidos) o "concierge" (saludo,
  // menǧ, "��tuviste un problema?" + forwarding al due��o). Default concierge.
  // No se borra c��digo: el flujo de pedidos solo no se entra cuando estǭ off.
  takeOrders: process.env.BOT_TAKE_ORDERS === "1",
  // El flujo portal NO se activa por env: se identifica por slug del vendor
  // central en bot.mjs (isPortalVendor). Los comercios siempre pasan por el
  // flujo por-comercio, con takeOrders off por default (conserje).
  // Timeout de no-respuesta: si hay una pregunta pendiente (persona 1/2, consulta
  // o comprobante) sin contestar por más de esto, el bot avisa que va a ser
  // atendido por una persona y deriva (push al dueño + pausa).
  handoffTimeoutMin: Number(process.env.WA_HANDOFF_TIMEOUT_MIN || 5),
  // Modo del cotizador del bot: "off" (sin cotizar, comportamiento actual),
  // "shadow" (cotiza y loguea la diferencia vs el resumen actual sin cambiar
  // nada) o "on" (muestra el total exacto y bloquea la confirmación si hay
  // error de precios: pack, peso mínimo/paso, modificador inválido).
  waQuoteMode: process.env.WA_QUOTE_MODE || "shadow",
  // Tono del bot: "clasico" (textos actuales, sin cambio) o "humano"
  // (copys conversacionales, variantes rotadas por chat).
  waTone: process.env.WA_TONE || "humano",
  // Memoria del cliente: si esta en "on", el bot consulta /api/wa/customer al
  // iniciar una conversación nueva y no vuelve a preguntar nombre/dirección/
  // método/pago que ya se sepa. Tambien ofrece "lo de siempre" como re-pedido.
  waMemory: process.env.WA_MEMORY || "on",
};