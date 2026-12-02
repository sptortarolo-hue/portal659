import { NextResponse } from "next/server";
import { withRateLimit } from "@/lib/api-wrapper";
import { loadVendorBySlug, validateMxTable } from "@/lib/menu-experience-server";
import { mxVerticalEnabled } from "@/lib/menu-experience";

export const dynamic = "force-dynamic";

/** F8/F4 — identidad de mesa validada server-side (tables.id + vendor_id). */
export const GET = withRateLimit(async (req: Request, context: { params: Promise<{ slug: string; tableId: string }> }) => {
  const { slug, tableId } = await context.params;
  const vendor = await loadVendorBySlug(slug);
  if (!vendor) return NextResponse.json({ error: "Comercio no encontrado" }, { status: 404 });
  if (!mxVerticalEnabled(vendor.vertical)) return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 404 });
  const token = new URL(req.url).searchParams.get("tableToken") ?? new URL(req.url).searchParams.get("token");
  const table = await validateMxTable(vendor.id, tableId, token);
  if (!table) return NextResponse.json({ error: "Mesa no encontrada" }, { status: 404 });
  return NextResponse.json({ table: { id: table.id, name: table.name, status: table.status } });
}, { maxRequests: 60 });
