import { toE164 } from "@/lib/phone";

/**
 * Modelo de WhatsApp para avisar al comercio que el plan venció (o que vence
 * en los próximos 7 días) y que puede renovar por transferencia.
 *
 * Client-safe: lo usa el modal del panel de administración de suscripciones.
 * El texto se armó con el portal (no con el bot del comercio) y se abre con
 * wa.me para que el admin lo envíe desde su propio WhatsApp.
 */

export type PlanWaBank = {
  alias: string | null;
  cbu: string | null;
  titular: string | null;
};

export type PlanWaMessageParams = {
  storeName: string;
  planName: string;
  expiresAt: string | null;
  /** Precio de hoy (planPriceFor): promo si está vigente, si no lista. */
  price: { amount: number; isPromo: boolean; listPrice: number; offPct: number | null };
  bank: PlanWaBank | null;
  renewUrl: string;
  /** true = ya venció; false = faltan ≤7 días. */
  expired: boolean;
};

const money = (n: number) => `$${Number(n).toLocaleString("es-AR")}`;

/** Texto listo para copiar/abrir en WhatsApp. */
export function planWaMessage(params: PlanWaMessageParams): string {
  const { storeName, planName, expiresAt, price, bank, renewUrl, expired } = params;
  const date = expiresAt
    ? new Date(expiresAt).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" })
    : "próximamente";
  const promo = price.isPromo && price.offPct
    ? ` (precio promo −${price.offPct}%, lista ${money(price.listPrice)})`
    : "";

  const bankLines = [
    bank?.alias ? `🏦 Alias: ${bank.alias}` : "",
    bank?.cbu ? `📄 CBU: ${bank.cbu}` : "",
    bank?.titular ? `👤 Titular: ${bank.titular}` : "",
  ].filter(Boolean);
  if (bankLines.length === 0) bankLines.push("🏦 Escribinos y te pasamos los datos para transferir.");

  return [
    `Hola ${storeName} 👋, te escribimos de Portal 659.`,
    "",
    expired
      ? `Tu plan ${planName} venció el ${date} y hoy tu comercio quedó en el Gratuito`
      : `Tu plan ${planName} vence el ${date} y hoy todavía está activo`,
    expired
      ? "Para volver a tener todas las funciones que tenías, renová por transferencia:"
      : "Para no perder las funciones que tenés, renová por transferencia:",
    "",
    `💰 ${money(price.amount)}/mes${promo}`,
    ...bankLines,
    "",
    "Después transferí y subí la foto o el PDF del comprobante acá 👉",
    renewUrl,
    "",
    "Apenas lo acreditamos te reactivamos el plan y te mandamos el Recibo X por mail.",
    "¿Necesitás los datos o ayuda? Escribinos al 221 201 0898.",
  ].join("\n");
}

/** Link de wa.me con el mensaje precargado. Sin teléfono, abre el selector de chat. */
export function planWaLink(phone: string | null | undefined, text: string): string {
  const digits = toE164(phone) || String(phone || "").replace(/\D/g, "");
  const q = `?text=${encodeURIComponent(text)}`;
  return digits ? `https://wa.me/${digits}${q}` : `https://wa.me/${q}`;
}
