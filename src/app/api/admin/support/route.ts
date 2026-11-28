import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin-utils";
import { queryMany } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  const url = new URL(request.url);
  const status = url.searchParams.get("status") || "";
  const area = url.searchParams.get("area") || "";
  let rows: any[] = [];
  try {
    rows = await queryMany(
      `SELECT m.*, v.store_name AS vendor_name, p.full_name AS author_name, p.email AS author_email
         FROM support_messages m
         LEFT JOIN vendors v ON v.id = m.vendor_id
         LEFT JOIN profiles p ON p.id = m.author_profile_id
        WHERE ($1 = '' OR m.status = $1)
          AND ($2 = '' OR m.area = $2)
        ORDER BY
          CASE m.status WHEN 'open' THEN 0 ELSE 1 END,
          m.created_at DESC
        LIMIT 200`,
      [status, area]
    );
  } catch {
    return NextResponse.json(
      { error: "No se pudo leer la bandeja. ¿Falta aplicar supabase/self-host/migrate-support-inbox.sql?" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
  const counts = await queryMany<{ status: string; n: string }>(
    `SELECT status, count(*)::text AS n FROM support_messages GROUP BY status`
  ).catch(() => []);
  return NextResponse.json(
    { ok: true, messages: rows, counts },
    { headers: { "Cache-Control": "no-store" } }
  );
}
