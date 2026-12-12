import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { queryOne } from "@/lib/db";
import { isBotUserAgent, isWaPlacement, logWaDaily, NO_VENDOR } from "@/lib/cookieless-metrics";

/**
 * Ping cookieless de intención WhatsApp (Capa B): suma 1 al agregado del día
 * por comercio/placement. SIN cookie, SIN device_id, SIN IP persistida
 * (la IP solo alimenta un límite en memoria anti-abuso).
 *
 * No reemplaza al click: cuenta la intención de contacto en el portal.
 * `placement='share'` = compartir por WhatsApp (no es contacto al comercio).
 * Siempre 200; tolerante a migración pendiente.
 */

const hits = new Map<string, number[]>();
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 60;

function rateLimited(key: string): boolean {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS);
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) {
    // Limpieza grosera para no crecer sin límite en el proceso.
    for (const [k, v] of hits) {
      if (!v.length || now - v[v.length - 1] > WINDOW_MS) hits.delete(k);
    }
  }
  return arr.length > MAX_PER_WINDOW;
}

export async function POST(request: Request) {
  try {
    const ua = request.headers.get("user-agent");
    if (isBotUserAgent(ua)) return NextResponse.json({ ok: true, skipped: true });

    const ip =
      request.headers.get("cf-connecting-ip") ||
      (request.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
      "sin-ip";
    const rlKey = createHash("sha256").update(`${ip}|${ua || ""}`).digest("hex").slice(0, 24);
    if (rateLimited(rlKey)) return NextResponse.json({ ok: true, skipped: true });

    const body = await request.json().catch(() => null);
    const placement = isWaPlacement(body?.placement) ? body.placement : "otro";
    const vendorIdIn = typeof body?.vendorId === "string" ? body.vendorId : null;

    let vendorId: string | null = null;
    if (vendorIdIn && vendorIdIn !== NO_VENDOR) {
      const v = await queryOne<{ id: string }>(`SELECT id FROM vendors WHERE id = $1 LIMIT 1`, [vendorIdIn]).catch(() => null);
      vendorId = v?.id || null;
    }

    try {
      await logWaDaily(vendorId, placement);
    } catch (e: any) {
      if (e?.code === "42P01") return NextResponse.json({ ok: true, skipped: true });
      throw e;
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[api/track-wa] error:", e);
    return NextResponse.json({ ok: true, skipped: true });
  }
}
