import { NextResponse } from "next/server";
import { getVendorByRequest } from "@/lib/vendor-utils";
import { extractProductLabel } from "@/lib/product-label-extract";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BYTES = 5 * 1024 * 1024;

/** OCR de etiqueta para la alta rápida. Solo propone datos; el panel guarda. */
export async function POST(request: Request) {
  const { vendor } = await getVendorByRequest(request);
  if (!vendor) {
    return NextResponse.json({ error: "No tenés un local registrado" }, { status: 403 });
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get("file") as File | null;
  if (!file || !file.size) {
    return NextResponse.json({ error: "Falta la foto de la etiqueta" }, { status: 400 });
  }
  if (!file.type.startsWith("image/")) {
    return NextResponse.json({ error: "La etiqueta debe ser una imagen" }, { status: 400 });
  }
  if (/heic|heif/i.test(file.type) || /\.hei[cf]$/i.test(file.name || "")) {
    return NextResponse.json(
      { error: "Este formato (HEIC) no se puede subir. Configurá la cámara para JPEG o elegí la foto desde la galería." },
      { status: 400 }
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "La foto es demasiado grande (máximo 5 MB)" }, { status: 400 });
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const { fields, usedProvider } = await extractProductLabel(buffer, file.type || "image/jpeg");
    return NextResponse.json({ label: fields, usedProvider });
  } catch (e: any) {
    const message = String(e?.message || "No se pudo leer la etiqueta");
    console.warn("[label-extract] falló", { vendorId: vendor.id, error: message.slice(0, 300) });
    return NextResponse.json(
      {
        error: message.includes("No hay proveedor de IA")
          ? "El OCR no está configurado en el portal. Cargá nombre, SKU y precio a mano."
          : "No se pudo leer la etiqueta. Cargá los datos a mano y usá la foto igual.",
      },
      { status: 503 }
    );
  }
}
