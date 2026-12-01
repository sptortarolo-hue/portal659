import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin-utils";
import { queryMany } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await isAdmin(request))) return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  const url = new URL(request.url);
  const status = url.searchParams.get("status") || "";
  try {
    const rows = await queryMany(
      `SELECT r.*, v.store_name AS vendor_name, p.full_name AS author_name
         FROM plan_requests r
         LEFT JOIN vendors v ON v.id = r.vendor_id
         LEFT JOIN profiles p ON p.id = r.profile_id
        WHERE ($1 = '' OR r.status = $1)
        ORDER BY CASE r.status WHEN 'new' THEN 0 ELSE 1 END, r.created_at DESC
        LIMIT 200`,
      [status]
    );
    return NextResponse.json({ ok: true, requests: rows }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      { error: "Falta aplicar supabase/self-host/migrate-plan-requests.sql" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function PATCH(request: Request) {
  if (!(await isAdmin(request))) return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const id = String(body.id || "");
  const status = String(body.status || "");
  const allowed = ["new", "contacted", "interview", "quoted", "won", "lost"];
  if (!id || !allowed.includes(status)) {
    return NextResponse.json({ error: "id y status válidos requeridos" }, { status: 400 });
  }
  try {
    await queryMany(
      `UPDATE plan_requests
          SET status = $2,
              contacted_at = COALESCE(contacted_at, CASE WHEN $2 = 'contacted' THEN now() ELSE NULL END),
              won_at = CASE WHEN $2 = 'won' THEN now() ELSE won_at END
        WHERE id = $1`,
      [id, status]
    );
    return NextResponse.json({ ok: true, status });
  } catch {
    return NextResponse.json({ error: "No se pudo actualizar" }, { status: 503 });
  }
}
