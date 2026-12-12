import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { queryMany } from "@/lib/db";
import { catalogPublicFor } from "@/lib/plans";
import type { Plan } from "@/types/database";
import { MxApp } from "@/components/menu-experience/mx-app";
import { MxRoot } from "@/components/menu-experience/mx-root";
import { ProductImage } from "@/components/product-image";
import { verticalSeoName } from "@/lib/json-ld";
import { parseMxContext, mxVerticalName, defaultMxConfig, mxSkinIdOf, mxSkinClass } from "@/lib/menu-experience";
import {
  loadVendorBySlug, loadMxConfig, buildMxPublicModel, MxNotFoundError, MxNotPublishedError,
  isMxPreviewAuthorized, canViewMxVendor, mxPreviewTokenParam,
} from "@/lib/menu-experience-server";
import { getPreviewActor } from "@/lib/preview";
import { toE164 } from "@/lib/phone";
import { logArrival } from "@/lib/cookieless-metrics";

export const dynamic = "force-dynamic";

async function loadVendor(slug: string) {
  return loadVendorBySlug(slug);
}

/** Estado amable cuando la carta no está publicada (borrador o plan vidriera). */
async function MxNotPublishedState({ vendor }: { vendor: Record<string, unknown> }) {
  const e164 = toE164(typeof vendor.whatsapp === "string" ? vendor.whatsapp : null);
  const waHref = e164
    ? `https://wa.me/${e164.replace(/^\+/, "")}?text=${encodeURIComponent(`Hola, quiero ver el menú de ${String(vendor.store_name ?? "tu comercio")}.`)}`
    : null;
  // Tema/skin desde la configuración guardada (borrador incluido): la pantalla
  // "todavía no publicó" se ve con la identidad del comercio, nunca por slug.
  const fb = await loadMxConfig(String(vendor.id ?? ""), (vendor.vertical as string | null) ?? null)
    .catch(() => defaultMxConfig(String(vendor.id ?? ""), (vendor.vertical as string | null) ?? null));
  return (
    <MxRoot theme={fb.theme} template={fb.template} cardStyle={fb.cardStyle} density={fb.density} className={mxSkinClass(mxSkinIdOf(fb.brand?.skin)) ?? undefined} style={{ minHeight: "100dvh", padding: "1.5rem", maxWidth: 640, margin: "0 auto" }}>
      <header style={{ display: "flex", alignItems: "center", gap: 12, paddingTop: 16 }}>
        <ProductImage src={(vendor.logo_url as string | null) || (vendor.image_url as string | null)} name={String(vendor.store_name)} alt={String(vendor.store_name)} className="h-14 w-14 rounded-full flex-shrink-0" eager />
        <div>
          <p className="mx-muted" style={{ fontSize: 12, textTransform: "uppercase" }}>{(vendor.category as string | null) || verticalSeoName(vendor.vertical as string | null)}</p>
          <h1 style={{ fontSize: 20, fontWeight: 800, fontFamily: "var(--mx-font-display)" }}>{String(vendor.store_name)}</h1>
        </div>
      </header>
      <div style={{ marginTop: 24, padding: 24, borderRadius: 16, background: "var(--mx-surface)", textAlign: "center" }}>
        <p style={{ fontWeight: 700 }}>Este comercio todavía no publicó su menú.</p>
        <p className="mx-muted" style={{ marginTop: 8, fontSize: 14 }}>
          Todavía no está en línea. Escribile por WhatsApp y te lo comparte.
        </p>
        {waHref ? (
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: "inline-flex", marginTop: 16, padding: "0.75rem 1.25rem", borderRadius: 999, background: "var(--mx-primary)", color: "#fff", fontWeight: 700, textDecoration: "none" }}
          >
            Pedir el menú por WhatsApp
          </a>
        ) : null}
      </div>
    </MxRoot>
  );
}

function ogImage(vendor: Record<string, unknown>): string | null {
  const a = vendor.logo_url as string | null;
  const b = vendor.image_url as string | null;
  return (a && a.trim()) || (b && b.trim()) || null;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const vendor = await loadVendor(slug);
  if (!vendor) return {};
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.portal659.com.ar";
  const isPublic = (vendor as { visibility?: string | null }).visibility === "public" ||
    ((vendor as { visibility?: unknown }).visibility == null && (vendor as { visible?: boolean | null }).visible !== false);
  return {
    title: `${vendor.store_name} — Menú | ${mxVerticalName(vendor.vertical as string | null)}`,
    description: `Menú inmersivo de ${vendor.store_name}. ${mxVerticalName(vendor.vertical as string | null)}.`,
    robots: isPublic ? undefined : { index: false, follow: false },
    alternates: { canonical: `/menu/${slug}` },
    openGraph: {
      title: `${vendor.store_name} — Menú`,
      description: `Menú inmersivo de ${vendor.store_name}.`,
      url: `${siteUrl}/menu/${slug}`,
      ...(ogImage(vendor) ? { images: [ogImage(vendor)!] } : {}),
    },
  };
}

export default async function MenuExperiencePage({
  params, searchParams,
}: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const context = parseMxContext(sp ?? {});
  const previewToken = mxPreviewTokenParam(sp?.preview);

  const vendor = await loadVendor(slug);
  if (!vendor) notFound();

  // MENU EXPERIENCE por ahora solo para gastronomía; otros rubros no.
  const { mxVerticalEnabled } = await import("@/lib/menu-experience");
  if (!mxVerticalEnabled(vendor.vertical as string | null)) notFound();

  // Visibilidad del comercio: mismo criterio que el micrositio (dueño/admin/token).
  const actor = await getPreviewActor();
  const vendorAsRecord = vendor as unknown as Record<string, unknown>;
  if (!canViewMxVendor(vendorAsRecord, actor, previewToken)) notFound();
  const previewAuthorized = isMxPreviewAuthorized(vendorAsRecord, actor, previewToken);

  const plans = await queryMany<Plan>(`SELECT * FROM plans ORDER BY sort ASC`).catch(() => [] as Plan[]);
  const catalogPublic = catalogPublicFor({ ...vendor, visible: true } as never, plans || []);

  if (!catalogPublic) {
    return <MxNotPublishedState vendor={vendorAsRecord} />;
  }

  let model;
  try {
    model = await buildMxPublicModel({ vendor, context, previewAuthorized, plans: plans || [] });
  } catch (e) {
    if (e instanceof MxNotPublishedError) return <MxNotPublishedState vendor={vendorAsRecord} />;
    if (e instanceof MxNotFoundError) notFound();
    throw e;
  }

  if (!previewAuthorized) {
    await logArrival({
      entry: "menu",
      vendorId: String(vendor.id ?? ""),
      vendorUserId: (vendor as any).user_id ?? null,
      src: typeof sp?.src === "string" ? sp.src : null,
      utmSource: typeof sp?.utm_source === "string" ? sp.utm_source : null,
    });
  }

  // F6 MODALIDAD BOTH: `ordering` = mx.mode!=='menu_only' && vendorSellsOnline. Server re-valida.
  return (
    <div data-vendor-id={String(vendor.id ?? "")}>
      <MxApp model={model} initialProductId={context.product ?? null} />
    </div>
  );
}
