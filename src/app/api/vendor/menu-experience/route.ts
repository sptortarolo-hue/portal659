import { NextResponse } from "next/server";
import { gateRequest, gateError } from "@/lib/subscription-gate";
import { upsertMxConfig, loadMxConfig, loadMxProductOverrides, MxMigrationError, mxTablesReady, type MxWriteInput } from "@/lib/menu-experience-server";
import { mxVerticalEnabled, sanitizeMxSections } from "@/lib/menu-experience";
import { queryMany, queryOne } from "@/lib/db";
import { catalogPublicFor, resolveVendorPlan, vendorSellsOnline } from "@/lib/plans";
import { isStoreOpen } from "@/lib/open-hours";
import type { Plan } from "@/types/database";

export const dynamic = "force-dynamic";

/** F7 — admin. `gateRequest`; no `delivery`; no `staff` sin permiso. */
async function requireOwner(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return { error: gateError(gate) as Response };
  if (gate.staffRole === "delivery") return { error: NextResponse.json({ error: "No autorizado" }, { status: 403 }) };
  // staff sólo con `allowStaff` false → no entra; aquí dueño/admin/preview-owner. `staff` no llama admin config.
  if (gate.staffRole === "staff") return { error: NextResponse.json({ error: "No autorizado" }, { status: 403 }) };
  return { gate };
}

export async function GET(request: Request) {
  const r = await requireOwner(request);
  if ("error" in r) return r.error;
  const vendor = r.gate.vendor;
  if (!mxVerticalEnabled((vendor as { vertical?: string | null }).vertical ?? null)) return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 403 });
  const plans = await queryMany<Plan>(`SELECT * FROM plans ORDER BY sort ASC`).catch(() => [] as Plan[]);
  const plan = resolveVendorPlan(vendor, plans || []);
  const mx = await loadMxConfig(vendor.id, (vendor as { vertical?: string | null }).vertical ?? null);
  const overrides = await loadMxProductOverrides(vendor.id);
  const open = isStoreOpen({
    hours: mx.hoursOverride ?? (vendor.hours as string | null) ?? null,
    open_override: (vendor.open_override as boolean | null) ?? null,
  });
  const navCol = await queryOne<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_experience' AND column_name = 'nav_mode') AS exists`
  ).catch(() => null);
  return NextResponse.json({
    mx,
    overrides,
    ready: await mxTablesReady(),
    navReady: navCol?.exists === true,
    open,
    vendorId: vendor.id,
    plan: {
      slug: plan.slug,
      canCart: plan.can("cart"),
      canMesas: plan.can("mesas"),
      canPos: plan.can("pos"),
      sellsOnline: vendorSellsOnline(vendor as never, plans || []),
      catalogPublic: catalogPublicFor(vendor as never, plans || []),
    },
  });
}

export async function PUT(request: Request) {
  const r = await requireOwner(request);
  if ("error" in r) return r.error;
  const vendor = r.gate.vendor;
  if (!mxVerticalEnabled((vendor as { vertical?: string | null }).vertical ?? null)) return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 403 });

  let body: MxWriteInput;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "JSON inválido" }, { status: 400 }); }

  // nunca permitir tocar precio/stock/catálogo/orders; sólo presentación MX
  try {
    const mx = await upsertMxConfig(vendor.id, sanitizeInput(body), (vendor as { vertical?: string | null }).vertical ?? null);
    return NextResponse.json({ mx });
  } catch (e) {
    if (e instanceof MxMigrationError) return NextResponse.json({ error: e.message }, { status: 503 });
    throw e;
  }
}

function sanitizeInput(body: MxWriteInput): MxWriteInput {
  const out: MxWriteInput = {};
  if (typeof body.enabled === "boolean") out.enabled = body.enabled;
  if (typeof body.published === "boolean") out.published = body.published;
  if (body.mode === "menu_only" || body.mode === "ordering" || body.mode === "both") out.mode = body.mode;
  if (typeof body.template === "string") out.template = body.template as MxWriteInput["template"];
  if (typeof body.cardStyle === "string") out.cardStyle = body.cardStyle as MxWriteInput["cardStyle"];
  if (typeof body.density === "string") out.density = body.density as MxWriteInput["density"];
  if (body.orderingMethods && typeof body.orderingMethods === "object") out.orderingMethods = body.orderingMethods;
  // Navegación: sólo 'lista' o 'carta' (el default se aplica en el servidor).
  if (body.navMode === "lista" || body.navMode === "carta") out.navMode = body.navMode;
  // Secciones propias: se sanean acá (nombres, ids, duplicados, topes). El
  // chequeo de "producto existe" lo hace el servidor al armar el modelo
  // público, que es el que conoce el catálogo visible.
  if (Array.isArray(body.sections)) out.sections = sanitizeMxSections(body.sections);
  if (Array.isArray(body.featured)) out.featured = body.featured;
  if (Array.isArray(body.categoryOrder)) out.categoryOrder = body.categoryOrder.filter((x): x is string => typeof x === "string");
  if (Array.isArray(body.promoIds)) out.promoIds = body.promoIds.filter((x): x is string => typeof x === "string");
  if (body.hero && typeof body.hero === "object") out.hero = body.hero;
  if (body.theme && typeof body.theme === "object") out.theme = body.theme; // saneado en resolveMxConfig
  if (body.brand && typeof body.brand === "object") out.brand = body.brand;
  if (body.hoursOverride === null || typeof body.hoursOverride === "string") out.hoursOverride = body.hoursOverride ?? null;
  if (body.qr && typeof body.qr === "object") out.qr = body.qr;
  if (typeof body.locale === "string") out.locale = body.locale;
  return out;
}
