import { NextResponse } from "next/server";
import { query, queryOne } from "@/lib/db";
import { getVendorByRequest } from "@/lib/vendor-utils";
import { fichaComplete, fichaMissing } from "@/lib/ficha";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Marca la ficha como completa. Si el comercio es gratuito, PUBLICA
 * AUTOMÁTICAMENTE (visibility='public') sin pasar por la aprobación admin.
 * No publica catálogo ni cambia el plan. (Migración migrate-ficha-onboarding.sql.)
 */
export async function POST(request: Request) {
  const { vendor, staffRole } = await getVendorByRequest(request);
  if (!vendor || staffRole === "delivery" || staffRole === "staff") {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const row = await queryOne<any>(`SELECT * FROM vendors WHERE id = $1 LIMIT 1`, [vendor.id]);
  const complete = fichaComplete(row);
  if (!complete) {
    return NextResponse.json({ ok: false, complete: false, missing: fichaMissing(row) }, { status: 400 });
  }

  const planId = String(row?.plan_id ?? "");
  const isGratuito = !planId || planId === "gratuito" || planId === "gratuito_legacy";
  let published = false;

  if (isGratuito) {
    await query(
      `UPDATE vendors
          SET visibility = 'public',
              visible = true,
              ficha_completed_at = COALESCE(ficha_completed_at, now()),
              publish_requested_at = NULL
        WHERE id = $1`,
      [vendor.id]
    ).catch(async () => {
      // sin migración ficha_completed_at o columnas nuevas: no rompe
      await query(`UPDATE vendors SET visibility = 'public', visible = true WHERE id = $1`, [vendor.id]);
    });
    published = true;
  } else {
    await query(`UPDATE vendors SET ficha_completed_at = COALESCE(ficha_completed_at, now()) WHERE id = $1`, [
      vendor.id,
    ]).catch(() => {});
  }

  return NextResponse.json(
    { ok: true, complete: true, published, isGratuito },
    { headers: { "Cache-Control": "no-store" } }
  );
}
