import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin-utils";
import { queryMany } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CANDIDATE_SQL = `WITH c AS (
     SELECT p.id AS profile_id, p.email, p.full_name,
            p.whatsapp AS profile_whatsapp, p.phone AS profile_phone,
            v.id AS vendor_id, v.store_name, v.category, v.whatsapp, v.neighborhood, v.address, v.hours, v.phone AS vendor_phone
       FROM profiles p LEFT JOIN vendors v ON v.user_id = p.id
      WHERE COALESCE(p.is_admin, false) = false
   )
   SELECT * FROM c
    WHERE vendor_id IS NULL
       OR trim(coalesce(store_name,''))='' OR trim(coalesce(category,''))='' OR trim(coalesce(whatsapp,''))=''
       OR trim(coalesce(neighborhood,''))='' OR trim(coalesce(address,''))='' OR trim(coalesce(hours,''))=''
    ORDER BY vendor_id NULLS FIRST LIMIT 500`;

function digits(s: string | null | undefined): string {
  return String(s || "").replace(/\D/g, "");
}
function phoneOf(c: any): string {
  return digits(c.whatsapp) || digits(c.vendor_phone) || digits(c.profile_whatsapp) || digits(c.profile_phone);
}

function csvEscape(s: string): string {
  return `"${String(s).replace(/"/g, '""')}"`;
}

/** Links wa.me manuales. GET ?format=json|csv */
export async function GET(request: Request) {
  if (!(await isAdmin(request))) return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  const url = new URL(request.url);
  const format = url.searchParams.get("format") || "json";
  const site = process.env.NEXT_PUBLIC_SITE_URL || "";
  const fichaUrl = `${site}/vendor/ficha`;

  const rows = await queryMany<any>(CANDIDATE_SQL);
  const links = rows
    .map((c) => {
      const phone = phoneOf(c);
      if (!phone) return null;
      const name = c.store_name || c.full_name || "Hola";
      const text =
        `Hola ${name}! Falta poco para que aparezcas en Portal 659. ` +
        `Completá tu ficha básica (nombre, rubro, WhatsApp, barrio, dirección y horarios) y se publica sola.\n${fichaUrl}`;
      return { name, phone, url: `https://wa.me/${phone}?text=${encodeURIComponent(text)}` };
    })
    .filter(Boolean) as { name: string; phone: string; url: string }[];

  if (format === "csv") {
    const lines = ["name,phone,url", ...links.map((l) => `${csvEscape(l.name)},${l.phone},${csvEscape(l.url)}`)];
    return new NextResponse(lines.join("\n"), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="wa-links.csv"` },
    });
  }
  return NextResponse.json({ ok: true, count: links.length, links });
}
