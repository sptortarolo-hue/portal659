import { NextResponse } from "next/server";
import { gateRequest, gateError } from "@/lib/subscription-gate";
import { saveUploadedFile } from "@/lib/upload-file";
import {
  extractInvoice,
  prepareImageForVision,
  suggestMatches,
  MATCH_THRESHOLD,
  type CatalogItem,
  type ExtractedInvoice,
} from "@/lib/invoice-extract";
import { parseInvoicePdfText } from "@/lib/invoice-pdf-text";
import {
  getInvoiceCache,
  setInvoiceCache,
  type InvoiceCacheSource,
} from "@/lib/invoice-cache";
import { queryMany, queryOne } from "@/lib/db";
import {
  fileSha256,
  findDuplicatePurchase,
  findPurchaseByFileHash,
  type DuplicateInfo,
  type PurchaseByHash,
} from "@/lib/purchase-dedupe";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const GATE_MSG = "Compras e inventario forman parte del plan Gestión integral";
const MAX_FILES = 10;

type ExtractionOutcome = {
  extracted: ExtractedInvoice;
  raw: string;
  usedProvider: string;
  source: InvoiceCacheSource | "cache";
  url: string;
};

/**
 * Candado por comercio+hash: dos subidas del mismo archivo al mismo tiempo
 * (doble clic, reintento, o el mismo archivo dos veces en un lote) comparten
 * UNA extracción; la segunda espera y lee el resultado de la caché.
 */
const inflight = new Map<string, Promise<ExtractionOutcome>>();

async function obtainExtraction(args: {
  vendorId: string;
  fileHash: string;
  buffer: Buffer;
  mimeType: string;
  isPdf: boolean;
  url: string;
}): Promise<ExtractionOutcome> {
  const key = `${args.vendorId}:${args.fileHash}`;
  const existing = inflight.get(key);
  if (existing) {
    const first = await existing;
    const cached = await getInvoiceCache(args.vendorId, args.fileHash);
    if (cached) {
      return {
        extracted: cached.extracted,
        raw: cached.raw,
        usedProvider: cached.usedProvider,
        source: "cache",
        url: cached.url || first.url,
      };
    }
    return first;
  }

  const promise = (async (): Promise<ExtractionOutcome> => {
    // Otro pedido concurrente pudo poblar la caché mientras subíamos el archivo.
    const raced = await getInvoiceCache(args.vendorId, args.fileHash);
    if (raced) {
      return {
        extracted: raced.extracted,
        raw: raced.raw,
        usedProvider: raced.usedProvider,
        source: "cache",
        url: raced.url || args.url,
      };
    }

    if (args.isPdf) {
      try {
        const { extractText } = await import("unpdf");
        const { text } = await extractText(new Uint8Array(args.buffer), { mergePages: true });
        const parsed = parseInvoicePdfText(typeof text === "string" ? text : "");
        if (parsed) {
          await setInvoiceCache({
            vendorId: args.vendorId,
            fileHash: args.fileHash,
            extracted: parsed.extracted,
            raw: typeof text === "string" ? text : "",
            usedProvider: "pdf-text",
            source: "pdf-text",
            url: args.url,
          });
          console.log("[extract] ok", { source: "pdf-text", items: parsed.extracted.items.length });
          return {
            extracted: parsed.extracted,
            raw: typeof text === "string" ? text : "",
            usedProvider: "pdf-text",
            source: "pdf-text",
            url: args.url,
          };
        }
        console.log("[extract] pdf sin texto aprovechable, sigue IA");
      } catch (e) {
        console.warn("[extract] parser PDF falló, sigue IA", e instanceof Error ? e.message.slice(0, 200) : e);
      }
    }

    const prepared = await prepareImageForVision(args.buffer, args.mimeType);
    const ai = await extractInvoice(prepared.buffer, prepared.mimeType, { vendorId: args.vendorId });
    // Una lectura sin ítems no se cachea: no debe quedar pegada para siempre.
    if (ai.extracted.items.length > 0) {
      await setInvoiceCache({
        vendorId: args.vendorId,
        fileHash: args.fileHash,
        extracted: ai.extracted,
        raw: ai.raw,
        usedProvider: ai.usedProvider,
        source: "ai",
        url: args.url,
      });
    }
    return { ...ai, source: "ai", url: args.url };
  })();

  inflight.set(key, promise);
  try {
    return await promise;
  } finally {
    if (inflight.get(key) === promise) inflight.delete(key);
  }
}

type OneFileResult = {
  fileHash: string;
  url: string | null;
  outcome: ExtractionOutcome | null;
  duplicate: PurchaseByHash | null;
  error: { message: string; status: number } | null;
};

/** Parseo completo de UN archivo: duplicado exacto → caché → PDF-texto/IA. */
async function processOneFile(args: {
  vendorId: string;
  file: File;
  buffer: Buffer;
  fileHash: string;
}): Promise<OneFileResult> {
  const { vendorId, file, buffer, fileHash } = args;
  const base: Omit<OneFileResult, "url" | "outcome" | "duplicate" | "error"> = { fileHash };
  const isPdf =
    file.type === "application/pdf" || (file.name || "").toLowerCase().endsWith(".pdf");
  const isImage = file.type.startsWith("image/");
  if (!isPdf && !isImage) {
    return { ...base, url: null, outcome: null, duplicate: null, error: { message: "El archivo debe ser una imagen o un PDF", status: 400 } };
  }
  const mimeType = file.type || (isPdf ? "application/pdf" : "image/jpeg");

  // ¿Este archivo YA es una compra cargada? Señal dura, cero IA, cero subida.
  const existingPurchase = await findPurchaseByFileHash(vendorId, fileHash).catch(() => null);
  if (existingPurchase) {
    return { ...base, url: existingPurchase.attachment_url, outcome: null, duplicate: existingPurchase, error: null };
  }

  const cached = await getInvoiceCache(vendorId, fileHash);
  let url: string;
  if (cached?.url) {
    url = cached.url;
  } else {
    try {
      url = await saveUploadedFile({ file, folder: "purchases", vendorId });
    } catch (e: any) {
      return { ...base, url: null, outcome: null, duplicate: null, error: { message: e?.message || "No se pudo subir el archivo", status: 400 } };
    }
  }

  console.log("[extract] start", {
    vendorId,
    mimeType,
    size: buffer.length,
    name: String(file.name || "").slice(0, 80),
    cached: cached?.source || null,
  });

  try {
    const outcome: ExtractionOutcome = cached
      ? {
          extracted: cached.extracted,
          raw: cached.raw,
          usedProvider: cached.usedProvider,
          source: "cache",
          url: cached.url || url,
        }
      : await obtainExtraction({ vendorId, fileHash, buffer, mimeType, isPdf, url });
    return { ...base, url: outcome.url, outcome, duplicate: null, error: null };
  } catch (e: any) {
    // El archivo quedó guardado: la URL viaja para el fallback manual.
    return { ...base, url, outcome: null, duplicate: null, error: { message: e?.message || "No se pudo leer el comprobante", status: 502 } };
  }
}

type ItemWithSuggestions = ExtractedInvoice["items"][number] & {
  suggestions: ReturnType<typeof suggestMatches>;
  bestMatch: ReturnType<typeof suggestMatches>[number] | null;
};

async function withCatalogSuggestions(
  vendorId: string,
  items: ExtractedInvoice["items"]
): Promise<ItemWithSuggestions[]> {
  const [ings, prods, vars] = await Promise.all([
    queryMany<{ id: string; name: string }>(
      `SELECT id, name FROM ingredients WHERE vendor_id = $1`,
      [vendorId]
    ).catch(() => []),
    queryMany<{ id: string; name: string }>(
      `SELECT id, name FROM products WHERE vendor_id = $1`,
      [vendorId]
    ).catch(() => []),
    queryMany<{ id: string; product_id: string; color: string | null; talle: string | null }>(
      `SELECT v.id, v.product_id, v.color, v.talle
         FROM product_variants v JOIN products p ON p.id = v.product_id
        WHERE p.vendor_id = $1`,
      [vendorId]
    ).catch(() => []),
  ]);

  const catalog: CatalogItem[] = [];
  for (const i of ings || []) catalog.push({ id: i.id, name: i.name, kind: "ingredient" });
  for (const p of prods || []) catalog.push({ id: p.id, name: p.name, kind: "product" });
  for (const v of vars || []) {
    const label = [v.color, v.talle].filter((s) => String(s || "").trim()).join(" ");
    catalog.push({
      id: v.id,
      name: label ? `${v.product_id} ${label}` : v.id,
      kind: "variant",
    });
  }

  const prodNameById = new Map((prods || []).map((p) => [p.id, p.name]));
  for (const c of catalog) {
    if (c.kind === "variant") {
      const parts = c.name.split(" ");
      const pid = parts[0];
      const rest = parts.slice(1).join(" ");
      const pname = prodNameById.get(pid);
      if (pname) c.name = rest ? `${pname} (${rest})` : pname;
    }
  }

  return items.map((it) => {
    const suggestions = suggestMatches(it.description, catalog, 3);
    const best = suggestions.length > 0 && suggestions[0].score >= MATCH_THRESHOLD ? suggestions[0] : null;
    return { ...it, suggestions, bestMatch: best };
  });
}

async function dedupeExtracted(
  vendorId: string,
  extracted: ExtractedInvoice,
  itemsWithSuggestions: ItemWithSuggestions[],
  fileHash: string
): Promise<DuplicateInfo | null> {
  const supplierName = String(extracted.supplier_name || "").trim();
  const supplier = supplierName
    ? await queryOne<{ id: string }>(
        `SELECT id FROM suppliers
          WHERE vendor_id=$1 AND lower(btrim(name))=lower(btrim($2)) LIMIT 1`,
        [vendorId, supplierName]
      ).catch(() => null)
    : null;
  const total = extracted.items.reduce((s, i) => s + (Number(i.line_total) || 0), 0);
  const dedupeLines = itemsWithSuggestions.map((it) => ({
    key: String(it.bestMatch?.id || it.description || ""),
    qty: Number(it.qty) || 0,
    unit: String(it.unit || "u"),
    total: Number(it.line_total) || 0,
  }));
  return findDuplicatePurchase({
    vendorId,
    supplierId: supplier?.id || null,
    receiptNumber: extracted.receipt_number,
    total,
    purchasedAt: extracted.purchased_at,
    fileHash,
    lines: dedupeLines,
  }).catch(() => null);
}

function toDuplicateInfo(p: PurchaseByHash): DuplicateInfo {
  return {
    type: p.type,
    reason: p.reason,
    purchase_id: p.purchase_id,
    purchased_at: p.purchased_at,
    receipt_number: p.receipt_number,
    total: p.total,
  };
}

export async function POST(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("recipes") && !gate.plan.can("inventory")) {
    return NextResponse.json({ error: GATE_MSG }, { status: 403 });
  }

  const form = await request.formData();
  const files = form
    .getAll("file")
    .filter((v): v is File => typeof v === "object" && v !== null && typeof (v as File).arrayBuffer === "function" && (v as File).size > 0);
  if (!files.length) {
    return NextResponse.json({ error: "Archivo requerido" }, { status: 400 });
  }
  if (files.length > MAX_FILES) {
    return NextResponse.json({ error: `Máximo ${MAX_FILES} archivos por lectura` }, { status: 400 });
  }

  // Hash de cada archivo ANTES de guardar ni leer (el orden del lote es el
  // orden de las fotos/páginas; con 1 archivo el combinado es su propio hash).
  const buffers: Buffer[] = [];
  const hashes: string[] = [];
  for (const file of files) {
    const buffer = Buffer.from(await file.arrayBuffer());
    buffers.push(buffer);
    hashes.push(fileSha256(buffer));
  }
  const combinedHash =
    hashes.length === 1 ? hashes[0] : fileSha256(Buffer.from(hashes.join(":")));

  // Lote ya cargado como una sola compra (mismo conjunto, mismo orden): cero IA.
  if (files.length > 1) {
    const existingCombined = await findPurchaseByFileHash(gate.vendor.id, combinedHash).catch(() => null);
    if (existingCombined) {
      const duplicate = toDuplicateInfo(existingCombined);
      console.log("[extract] lote duplicado exacto (sin IA)", { purchaseId: duplicate.purchase_id });
      return NextResponse.json({
        url: existingCombined.attachment_url,
        urls: existingCombined.attachment_url ? [existingCombined.attachment_url] : [],
        extracted: {
          supplier_name: null,
          receipt_type: null,
          receipt_number: duplicate.receipt_number,
          purchased_at: duplicate.purchased_at,
          items: [],
        },
        raw: "",
        usedProvider: "none",
        source: "duplicate",
        duplicate,
        fileHash: combinedHash,
      });
    }
  }

  // Cada archivo en paralelo (el candado por hash deduplica si se repite).
  const results = await Promise.all(
    files.map((file, i) =>
      processOneFile({ vendorId: gate.vendor.id, file, buffer: buffers[i], fileHash: hashes[i] })
    )
  );

  // Todos los archivos ya son compras cargadas (un solo archivo: idéntico a antes).
  const dupResults = results.filter((r) => r.duplicate);
  if (dupResults.length && dupResults.length === results.length) {
    const duplicate = toDuplicateInfo(dupResults[0].duplicate as PurchaseByHash);
    const urls = dupResults.map((r) => r.duplicate?.attachment_url).filter((u): u is string => !!u);
    console.log("[extract] duplicado exacto (sin IA)", { purchaseId: duplicate.purchase_id });
    return NextResponse.json({
      url: urls[0] || null,
      urls,
      extracted: {
        supplier_name: null,
        receipt_type: null,
        receipt_number: duplicate.receipt_number,
        purchased_at: duplicate.purchased_at,
        items: [],
      },
      raw: "",
      usedProvider: "none",
      source: "duplicate",
      duplicate,
      fileHash: combinedHash,
    });
  }

  const outcomes = results.filter((r): r is OneFileResult & { outcome: ExtractionOutcome } => r.outcome != null);
  const failed = results
    .map((r, i) => ({ r, i }))
    .filter((x) => x.r.error);
  if (!outcomes.length) {
    const firstError = failed[0]?.r.error;
    const urls = results.map((r) => r.url).filter((u): u is string => !!u);
    return NextResponse.json(
      {
        error: firstError?.message || "No se pudo leer el comprobante",
        url: urls[0] || null,
        urls,
        fileHash: combinedHash,
      },
      { status: firstError?.status || 502 }
    );
  }

  // Fusión en el orden enviado: ítems concatenados, encabezado del primer
  // archivo que lo traiga.
  const firstWith = (get: (e: ExtractedInvoice) => string | null) => {
    for (const o of outcomes) {
      const v = get(o.outcome.extracted);
      if (v) return v;
    }
    return null;
  };
  const extracted: ExtractedInvoice = {
    supplier_name: firstWith((e) => e.supplier_name),
    receipt_type: firstWith((e) => e.receipt_type),
    receipt_number: firstWith((e) => e.receipt_number),
    purchased_at: firstWith((e) => e.purchased_at),
    items: outcomes.flatMap((o) => o.outcome.extracted.items),
  };
  const urls = outcomes.map((o) => o.outcome.url).filter(Boolean);
  const aiOutcome = outcomes.find((o) => o.outcome.source === "ai");
  const source: ExtractionOutcome["source"] = outcomes.every((o) => o.outcome.source === "cache")
    ? "cache"
    : aiOutcome
      ? "ai"
      : "pdf-text";
  const usedProvider = aiOutcome?.outcome.usedProvider || outcomes[0].outcome.usedProvider;
  const raw = outcomes
    .map((o, i) => `--- archivo ${i + 1} (${o.outcome.source}) ---\n${o.outcome.raw}`)
    .join("\n")
    .slice(0, 60000);
  const errors = failed.map((x) => `No se pudo leer el archivo ${x.i + 1}: ${x.r.error?.message}`);

  try {
    const itemsWithSuggestions = await withCatalogSuggestions(gate.vendor.id, extracted.items);
    const duplicate = dupResults.length
      ? toDuplicateInfo(dupResults[0].duplicate as PurchaseByHash)
      : await dedupeExtracted(gate.vendor.id, extracted, itemsWithSuggestions, combinedHash);

    console.log("[extract] ok", {
      usedProvider,
      source,
      files: files.length,
      items: extracted.items.length,
      failed: failed.length,
      duplicate: duplicate?.type || null,
    });
    return NextResponse.json({
      url: urls[0] || null,
      urls,
      extracted: { ...extracted, items: itemsWithSuggestions },
      raw,
      usedProvider,
      source,
      cacheHit: source === "cache",
      partial: failed.length > 0,
      errors,
      duplicate,
      fileHash: combinedHash,
    });
  } catch (e: any) {
    const msg = e?.message || "No se pudo leer el comprobante";
    console.error("[extract] error", msg);
    return NextResponse.json({ error: msg, url: urls[0] || null, urls, fileHash: combinedHash }, { status: 502 });
  }
}
