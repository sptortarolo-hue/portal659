import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { gateRequest, gateError } from "@/lib/subscription-gate";
import { getSiteUrl } from "@/lib/site-url";
import { mxVerticalEnabled } from "@/lib/menu-experience";

export const dynamic = "force-dynamic";

/** F8 — QR inteligente para /menu/[slug]. Compatibilidad QR /carta + /tienda (no se invalidan). */
export async function GET(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (gate.staffRole === "delivery" || gate.staffRole === "staff") return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  if (!mxVerticalEnabled((gate.vendor as { vertical?: string | null }).vertical ?? null)) return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 403 });

  const url = new URL(request.url);
  const slug = gate.vendor.slug ?? "";
  if (!slug) return NextResponse.json({ error: "Sin slug" }, { status: 400 });

  const base = getSiteUrl().replace(/\/$/, "");
  const target = new URL(`/menu/${slug}`, base);
  // contexto
  const table = url.searchParams.get("table") ?? url.searchParams.get("mesa");
  const src = url.searchParams.get("src") ?? url.searchParams.get("mode");
  const campaign = url.searchParams.get("campaign") ?? url.searchParams.get("ref");
  const category = url.searchParams.get("category");
  const product = url.searchParams.get("product");
  if (table) target.searchParams.set("table", table);
  if (src) target.searchParams.set("src", src);
  if (campaign) target.searchParams.set("campaign", campaign);
  if (category) target.searchParams.set("category", category);
  if (product) target.searchParams.set("product", product);
  // Token de mesa seguro (opcional; tables.id + vendor_id siempre se revalida server).
  const requireTableToken = url.searchParams.get("tableToken") === "1" || url.searchParams.get("secure") === "1";
  let tableToken: string | null = null;
  if (table && requireTableToken) {
    try {
      const { signMxTableToken } = await import("@/lib/mx-table-token");
      tableToken = await signMxTableToken(gate.vendor.id, table);
      target.searchParams.set("tableToken", tableToken);
    } catch { /* sin JWT_SECRET: el QR sale sin token y la carta no identifica la mesa (revisar el server) */ }
  }

  const dataUrl = await QRCode.toDataURL(target.toString(), { width: 1200, margin: 3, errorCorrectionLevel: "H" });
  return NextResponse.json({ url: target.toString(), dataUrl, tableToken });
}
