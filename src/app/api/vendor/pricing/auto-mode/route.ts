import { NextResponse } from "next/server";
import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryMany, queryOne, hasColumn } from "@/lib/db";

export const dynamic = "force-dynamic";
const GATE_MSG = "La administración de precios forma parte del plan Gestión integral";
const MIGRATION = "supabase/self-host/migrate-price-auto.sql";

async function modeOf(vendorId: string): Promise<"manual" | "auto"> {
  if (!(await hasColumn({ query: queryMany }, "vendors", "price_auto_mode"))) return "manual";
  const row = await queryOne<{ m: string | null }>(
    `SELECT price_auto_mode AS m FROM vendors WHERE id = $1 LIMIT 1`,
    [vendorId]
  );
  return row?.m === "auto" ? "auto" : "manual";
}

export async function GET(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!(gate.plan.can("inventory") || gate.plan.can("recipes"))) {
    return NextResponse.json({ error: GATE_MSG }, { status: 403 });
  }
  return NextResponse.json({ ok: true, mode: await modeOf(gate.vendor.id) });
}

/** Body: { mode: 'manual' | 'auto' } */
export async function POST(request: Request) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!(gate.plan.can("inventory") || gate.plan.can("recipes"))) {
    return NextResponse.json({ error: GATE_MSG }, { status: 403 });
  }
  const body = await request.json().catch(() => ({}));
  if (body?.mode !== "manual" && body?.mode !== "auto") {
    return NextResponse.json({ ok: false, error: "Modo inválido (manual o auto)" }, { status: 400 });
  }
  if (!(await hasColumn({ query: queryMany }, "vendors", "price_auto_mode"))) {
    return NextResponse.json(
      { ok: false, needs_migration: MIGRATION, error: `Falta aplicar ${MIGRATION}` },
      { status: 503 }
    );
  }
  try {
    await queryOne(
      `UPDATE vendors SET price_auto_mode = $2 WHERE id = $1 RETURNING id`,
      [gate.vendor.id, body.mode]
    );
    return NextResponse.json({ ok: true, mode: body.mode });
  } catch (e) {
    console.error("[pricing/auto-mode]", e);
    return NextResponse.json({ ok: false, error: "No se pudo guardar el modo" }, { status: 500 });
  }
}
