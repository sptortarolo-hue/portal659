/**
 * OCR de etiquetas de producto para la alta rápida.
 *
 * Reutiliza los proveedores de visión de `invoice-extract.ts` (Gemini → Groq →
 * OpenRouter → LLM_VISION_MODEL) con contabilidad de uso. La IA SOLO propone:
 * el dueño revisa y confirmá antes de guardar. Nunca se infiere precio de
 * venta: `price` es el que figura impreso en la etiqueta, si figura.
 */
import { readImageJson } from "@/lib/invoice-extract";

export type ProductLabelFields = {
  /** Código de barras leído (dígitos), o null si no se puede asegurar. */
  code: string | null;
  name: string | null;
  brand: string | null;
  /** Peso/volumen tal como figura ("500 g", "1 L"). */
  size: string | null;
  /** Precio impreso en la etiqueta, si aparece. NUNCA un precio sugerido. */
  price: number | null;
  confidence: number;
};

const PROMPT = `Sos un asistente que lee etiquetas de productos de comercios argentinos y devuelve SOLO un JSON válido, sin texto adicional.

Extraé únicamente lo que se VE en la imagen:
- code: todos los dígitos del código de barras impreso (EAN/UPC/GTIN), sin espacios ni guiones. Si no se lee con seguridad, null. No inventes dígitos.
- name: nombre del producto tal como figura en la etiqueta (string o null).
- brand: marca (string o null).
- size: peso o volumen impreso, con unidad ("500 g", "1 L", "750 ml"), o null.
- price: precio impreso en la etiqueta como número (por ejemplo "1.250,50" → 1250.5). Si no hay precio visible, null. NO calcules ni sugieras un precio de venta.
- confidence: número entre 0 y 1 con tu confianza global en los datos leídos.

REGLAS IMPORTANTES:
- Si un campo no se lee claro, devolvé null y bajá confidence. Nunca completes con datos genéricos.
- No incluyas ingredientes, fechas de vencimiento ni textos legales.
- Devolvé SOLO el JSON.`;

function parseJsonLoose(raw: string): Record<string, unknown> | null {
  let text = String(raw || "").trim();
  if (text.startsWith("```")) {
    text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  }
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try {
    const parsed = JSON.parse(text.slice(first, last + 1));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function str(v: unknown, max = 160): string | null {
  const s = String(v ?? "").trim();
  return s && s.toLowerCase() !== "null" ? s.slice(0, max) : null;
}

export async function extractProductLabel(
  buffer: Buffer,
  mimeType: string
): Promise<{ fields: ProductLabelFields; usedProvider: string }> {
  // `lab` ya está permitido por el CHECK de llm_usage (no hace falta migración);
  // el meta distingue este uso del resto de los experimentos.
  const { raw, usedProvider } = await readImageJson(buffer, mimeType, PROMPT, "lab");
  const obj = parseJsonLoose(raw) || {};

  const digits = String(obj.code ?? "").replace(/\D+/g, "");
  const code = digits.length >= 8 && digits.length <= 14 ? digits : null;
  const priceNum = Number(String(obj.price ?? "").replace(/\s/g, "").replace(",", "."));
  const price = obj.price != null && Number.isFinite(priceNum) && priceNum > 0
    ? Math.round(priceNum * 100) / 100
    : null;
  const conf = Number(obj.confidence);

  return {
    fields: {
      code,
      name: str(obj.name),
      brand: str(obj.brand, 80),
      size: str(obj.size, 60),
      price,
      confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0,
    },
    usedProvider,
  };
}
