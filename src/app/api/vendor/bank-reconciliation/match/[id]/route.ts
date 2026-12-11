import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryOne } from "@/lib/db";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** DELETE /api/vendor/bank-reconciliation/match/[id] — deshace un match. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await gateRequest(request);
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json({ error: "Bancos forma parte del plan Gestión integral", code: "plan_limit" }, { status: 403 });
  }
  const { id } = await params;
  const row = await queryOne<{ id: string }>(
    `DELETE FROM bank_matches WHERE id = $1 AND vendor_id = $2 RETURNING id`,
    [id, gate.vendor.id]
  ).catch(() => null);
  if (!row) return NextResponse.json({ error: "Conciliación no encontrada" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
