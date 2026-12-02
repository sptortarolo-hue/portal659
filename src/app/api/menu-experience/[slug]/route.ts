import { NextResponse } from "next/server";
import { queryMany } from "@/lib/db";
import { catalogPublicFor } from "@/lib/plans";
import type { Plan } from "@/types/database";
import { withRateLimit } from "@/lib/api-wrapper";
import { parseMxContext, mxVerticalEnabled } from "@/lib/menu-experience";
import {
  loadVendorBySlug, buildMxPublicModel, MxNotFoundError,
} from "@/lib/menu-experience-server";

export const dynamic = "force-dynamic";

/**
 * F4 — API pública sanitizada de MENU EXPERIENCE. NO expone cost_*, mp_*,
 * fiscal_*, preview_token, print_token, staff. Todo scopeado por vendor.
 */
export const GET = withRateLimit(async (request: Request, context: { params: Promise<{ slug: string }> }) => {
  const { slug } = await context.params;
  const url = new URL(request.url);
  const sp: Record<string, string | string[] | undefined> = {};
  url.searchParams.forEach((v, k) => { sp[k] = v; });
  const ctx = parseMxContext(sp);
  const preview = url.searchParams.get("preview") != null;

  const vendor = await loadVendorBySlug(slug);
  if (!vendor) return NextResponse.json({ error: "Comercio no encontrado" }, { status: 404 });
  if (!mxVerticalEnabled(vendor.vertical)) return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 404 });

  const vis = (vendor as { visibility?: string | null }).visibility;
  const visible = (vendor as { visible?: boolean | null }).visible;
  const isPublicListing = vis === "public" || (vis == null && visible !== false);
  if (!isPublicListing && !preview) return NextResponse.json({ error: "Comercio no encontrado" }, { status: 404 });

  const plans = await queryMany<Plan>(`SELECT * FROM plans ORDER BY sort ASC`).catch(() => [] as Plan[]);
  const catalogPublic = catalogPublicFor({ ...vendor, visible: isPublicListing } as never, plans || []);

  try {
    const model = await buildMxPublicModel({ vendor, context: ctx, preview });
    return NextResponse.json({ ...model, catalogPublic });
  } catch (e) {
    if (e instanceof MxNotFoundError) return NextResponse.json({ error: "Comercio no encontrado" }, { status: 404 });
    throw e;
  }
}, { maxRequests: 60 });
