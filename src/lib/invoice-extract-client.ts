/**
 * Cliente compartido de la lectura de facturas (Compras y asistente de
 * Precios): comprime las fotos en el navegador antes de subirlas y reintenta
 * UNA vez ante una falla de red.
 *
 * - Compresión: una foto de celular pesa 4–12 MB; tres al límite de 30M del
 *   nginx y tardan minutos en subir con datos móviles. Se achica a ≤1600px
 *   JPEG (la IA lee igual de bien) y el lote queda en ~1–2 MB. Los PDF no se
 *   tocan; si la compresión falla o no ahorra, va el archivo original.
 * - Reintento: un "failed to fetch" suele ser el deploy en curso o un corte
 *   de conexión. El POST es idempotente del lado del servidor (hash + caché
 *   + candado), así que reintentar una vez tras 1,5 s es seguro y no duplica
 *   gasto de IA.
 */

export async function compressImageForUpload(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  if (file.size <= 700_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close?.();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export async function postInvoiceExtract(
  files: File[]
): Promise<{ res: Response; data: any }> {
  const prepared = await Promise.all(files.map(compressImageForUpload));
  const attempt = async (): Promise<{ res: Response; data: any }> => {
    const fd = new FormData();
    for (const f of prepared) fd.append("file", f);
    fd.append("folder", "purchases");
    const res = await fetch("/api/vendor/purchases/extract", { method: "POST", body: fd });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: `HTTP ${res.status}: ${text ? text.slice(0, 300) : "(sin body)"}` };
    }
    return { res, data };
  };
  try {
    return await attempt();
  } catch (e) {
    await new Promise((r) => setTimeout(r, 1500));
    return attempt();
  }
}

/** Mensaje claro para el catch de red (deploy en curso / sin conexión). */
export function networkErrorMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e || "");
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return "No se pudo conectar con el servidor (puede estar actualizándose). Esperá unos segundos y reintentá.";
  }
  return `No se pudo conectar: ${msg}`;
}
