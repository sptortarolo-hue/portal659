/**
 * Caché de extracción de comprobantes por hash de archivo (por comercio).
 *
 * Si el mismo archivo se vuelve a subir (reintento, doble clic, modal
 * cerrado y reabierto), se devuelve la extracción guardada SIN llamar a la
 * IA. La clave es el sha256 del archivo original, acotada por vendor.
 *
 * Tolerante a migración sin aplicar: sin la tabla todo sigue como antes
 * (cada subida llama a la IA). Ver migrate-invoice-cache.sql. Subir
 * INVOICE_EXTRACT_VERSION invalida las entradas viejas (nueva versión del
 * prompt o del parser determinista).
 */
import { query, queryOne } from "@/lib/db";
import type { ExtractedInvoice } from "@/lib/invoice-extract";

export const INVOICE_EXTRACT_VERSION = "v3";

export type InvoiceCacheSource = "ai" | "pdf-text";

export type InvoiceCacheHit = {
  extracted: ExtractedInvoice;
  raw: string;
  usedProvider: string;
  source: InvoiceCacheSource;
  url: string | null;
};

export async function getInvoiceCache(
  vendorId: string,
  fileHash: string
): Promise<InvoiceCacheHit | null> {
  try {
    const row = await queryOne<{
      extracted: ExtractedInvoice | string;
      raw: string | null;
      used_provider: string | null;
      source: string | null;
      attachment_url: string | null;
    }>(
      `SELECT extracted, raw, used_provider, source, attachment_url
         FROM invoice_extraction_cache
        WHERE vendor_id = $1 AND file_hash = $2 AND version = $3
        LIMIT 1`,
      [vendorId, fileHash, INVOICE_EXTRACT_VERSION]
    );
    if (!row) return null;
    const extracted =
      typeof row.extracted === "string" ? (JSON.parse(row.extracted) as ExtractedInvoice) : row.extracted;
    if (!extracted || !Array.isArray(extracted.items)) return null;
    return {
      extracted,
      raw: row.raw || "",
      usedProvider: row.used_provider || "cache",
      source: row.source === "pdf-text" ? "pdf-text" : "ai",
      url: row.attachment_url || null,
    };
  } catch {
    return null;
  }
}

export async function setInvoiceCache(input: {
  vendorId: string;
  fileHash: string;
  extracted: ExtractedInvoice;
  raw: string;
  usedProvider: string;
  source: InvoiceCacheSource;
  url: string | null;
}): Promise<void> {
  try {
    await query(
      `INSERT INTO invoice_extraction_cache
         (vendor_id, file_hash, version, extracted, raw, used_provider, source, attachment_url)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
       ON CONFLICT (vendor_id, file_hash) DO UPDATE SET
         version = EXCLUDED.version,
         extracted = EXCLUDED.extracted,
         raw = EXCLUDED.raw,
         used_provider = EXCLUDED.used_provider,
         source = EXCLUDED.source,
         attachment_url = COALESCE(EXCLUDED.attachment_url, invoice_extraction_cache.attachment_url),
         updated_at = now()`,
      [
        input.vendorId,
        input.fileHash,
        INVOICE_EXTRACT_VERSION,
        JSON.stringify(input.extracted),
        String(input.raw || "").slice(0, 20000),
        input.usedProvider,
        input.source,
        input.url,
      ]
    );
  } catch {
    // Sin migración: la caché es una optimización, nunca debe romper la lectura.
  }
}
