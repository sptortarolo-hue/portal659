import { NextResponse } from "next/server";
import { gateRequest, gateError } from "@/lib/subscription-gate";
import { hasTable, getPool } from "@/lib/db";
import { saveUploadedFile } from "@/lib/upload-file";
import { MxMigrationError } from "@/lib/menu-experience-server";
import { mxVerticalEnabled } from "@/lib/menu-experience";

export const dynamic = "force-dynamic";

function poolTx() {
  const pool = getPool();
  return { query: async <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => (await pool.query(sql, params)).rows as T[] };
}

const KINDS = ["hero_image", "hero_video", "cover", "poster", "logo", "section", "product_override"];

/** F7 — subir foto/video MX. `saveUploadedFile`; `menu_experience_media`. */
export async function POST(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (gate.staffRole === "delivery" || gate.staffRole === "staff") return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  const vendorId = gate.vendor.id;
  if (!mxVerticalEnabled((gate.vendor as { vertical?: string | null }).vertical ?? null)) return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 403 });

  const form = await request.formData();
  const file = form.get("file") as File | null;
  const kindRaw = String(form.get("kind") || "hero_image");
  const kind = KINDS.includes(kindRaw) ? kindRaw : "hero_image";
  const productId = typeof form.get("productId") === "string" ? String(form.get("productId")) : null;
  const folder = String(form.get("folder") || "menu-experience").replace(/[^a-z0-9_-]/g, "");

  try {
    // Tabla ANTES de guardar el archivo: si falta la migración, no queda huérfano en disco.
    if (!(await hasTable(poolTx(), "menu_experience_media"))) throw new MxMigrationError();
    const url = await saveUploadedFile({ file: file as File, folder, vendorId });
    const rows = await poolTx().query<{ id: string }>(
      `INSERT INTO menu_experience_media (vendor_id, kind, url, product_id) VALUES ($1,$2,$3,$4) RETURNING id`,
      [vendorId, kind, url, productId]
    );
    return NextResponse.json({ url, id: rows[0]?.id ?? null, kind });
  } catch (e) {
    if (e instanceof MxMigrationError) return NextResponse.json({ error: e.message }, { status: 503 });
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo subir" }, { status: 400 });
  }
}

/** Quitar media MX: por id o por kind (borra todas las del kind, p. ej. hero_video). */
export async function DELETE(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (gate.staffRole === "delivery" || gate.staffRole === "staff") return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  const vendorId = gate.vendor.id;
  if (!mxVerticalEnabled((gate.vendor as { vertical?: string | null }).vertical ?? null)) return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 403 });
  if (!(await hasTable(poolTx(), "menu_experience_media"))) return NextResponse.json({ error: new MxMigrationError().message }, { status: 503 });

  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const kindRaw = url.searchParams.get("kind");
  const kind = kindRaw && KINDS.includes(kindRaw) ? kindRaw : null;
  if (!id && !kind) return NextResponse.json({ error: "Falta id o kind" }, { status: 400 });

  const rows = id
    ? await poolTx().query<{ id: string }>(`DELETE FROM menu_experience_media WHERE vendor_id=$1 AND id=$2 RETURNING id`, [vendorId, id])
    : await poolTx().query<{ id: string }>(`DELETE FROM menu_experience_media WHERE vendor_id=$1 AND kind=$2 RETURNING id`, [vendorId, kind]);
  return NextResponse.json({ ok: true, deleted: rows.length });
}

export async function GET(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (gate.staffRole === "delivery" || gate.staffRole === "staff") return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  const vendorId = gate.vendor.id;
  if (!mxVerticalEnabled((gate.vendor as { vertical?: string | null }).vertical ?? null)) return NextResponse.json({ error: "MENU EXPERIENCE no disponible en este rubro" }, { status: 403 });
  if (!(await hasTable(poolTx(), "menu_experience_media"))) return NextResponse.json({ media: [] });
  const media = await poolTx().query(`SELECT * FROM menu_experience_media WHERE vendor_id=$1 ORDER BY created_at DESC`, [vendorId]);
  return NextResponse.json({ media });
}
