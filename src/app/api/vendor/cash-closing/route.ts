import { gateRequest, gateError } from "@/lib/subscription-gate";
import { queryMany, queryOne, withTransaction } from "@/lib/db";
import {
  computeCashClosing,
  computeShiftSummary,
  getOpenShift,
  lastClosingSince,
} from "@/lib/cash-closing";
import { listCashBoxes, resolveRequestedCashBox } from "@/lib/cash-boxes-server";
import { CASH_METHOD_LABELS } from "@/lib/cash-methods";
import {
  claimSyncKey,
  getOfflineSyncCaps,
  normalizeClientKey,
  releaseSyncKey,
  storeSyncResult,
} from "@/lib/sync-idempotency";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const gate = await gateRequest(request, { allowStaff: true });
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json(
      { error: "El cierre de caja forma parte del plan Gestión integral", code: "plan_limit" },
      { status: 403 }
    );
  }

  // Caja pedida (?cashBoxId=) o "all" = consolidado. Sin param: la caja
  // default del dispositivo resuelve en la pill; acá default = Principal.
  const url = new URL(request.url);
  const boxParam = url.searchParams.get("cashBoxId");
  const consolidated = boxParam === "all";
  const selectedBox = consolidated ? null : await resolveRequestedCashBox(gate.vendor.id, boxParam);
  const boxId = consolidated ? null : selectedBox?.id ?? null;
  const since = await lastClosingSince(gate.vendor.id, boxId);
  const summary = await computeCashClosing(gate.vendor.id, since, { cashBoxId: boxId });
  const shift = consolidated ? null : await getOpenShift(gate.vendor.id, boxId);
  const requireOpenShift =
    (gate.vendor as Record<string, unknown>)?.require_open_shift === true;
  // Cajas con turno abierto (liviano: sin disponible por caja; eso va en
  // /api/vendor/cash-boxes). La pill y la Caja los usan para el selector.
  let boxes: Awaited<ReturnType<typeof listCashBoxes>> & { openShift: Awaited<ReturnType<typeof getOpenShift>> }[] = [];
  try {
    const rawBoxes = await listCashBoxes(gate.vendor.id);
    boxes = [];
    for (const b of rawBoxes) {
      const openShift = b.id ? await getOpenShift(gate.vendor.id, b.id) : await getOpenShift(gate.vendor.id);
      boxes.push({ ...b, openShift });
    }
  } catch {
    boxes = [];
  }
  const base = {
    summary,
    boxes,
    selectedCashBoxId: boxId,
    consolidated,
    requireOpenShift,
  };
  if (!shift) return NextResponse.json({ ...base, shift: null, movements: [], disponible: null });
  const shiftSummary = await computeShiftSummary(gate.vendor.id, shift);
  return NextResponse.json({
    ...base,
    shift,
    movements: shiftSummary.movements,
    disponible: shiftSummary.expectedCash,
  });
}

export async function POST(request: Request) {
  const gate = await gateRequest(request, { allowStaff: true });
  if (!gate.ok) return gateError(gate);
  if (!gate.plan.can("pos")) {
    return NextResponse.json(
      { error: "El cierre de caja forma parte del plan Gestión integral", code: "plan_limit" },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => ({}));
  // Declarado por medio (Fase 6): efectivo sigue siendo obligatorio a efectos
  // del arqueo; el resto de medios es opcional pero queda guardado.
  const declaredByMethod: Record<string, number> = {};
  if (body?.declaredByMethod && typeof body.declaredByMethod === "object") {
    for (const [k, v] of Object.entries(body.declaredByMethod as Record<string, unknown>)) {
      if (!(k in CASH_METHOD_LABELS)) continue;
      const n = Math.round((Number(v) || 0) * 100) / 100;
      if (Number.isFinite(n) && n >= 0) declaredByMethod[k] = n;
    }
  }
  const cashDeclaredRaw =
    body?.cashDeclared ?? (declaredByMethod.efectivo != null ? declaredByMethod.efectivo : undefined);
  // El conteo físico es obligatorio para cerrar (el cierre congela el
  // período y no se puede rectificar después: el pre-cierre existe para eso).
  if (cashDeclaredRaw == null || !(Number(cashDeclaredRaw) >= 0)) {
    return NextResponse.json(
      { error: "Contá el efectivo del cajón antes de cerrar la caja", code: "count_required" },
      { status: 400 }
    );
  }
  if (declaredByMethod.efectivo == null) declaredByMethod.efectivo = Math.round(Number(cashDeclaredRaw) * 100) / 100;
  const selectedBox = await resolveRequestedCashBox(
    gate.vendor.id,
    typeof body?.cashBoxId === "string" ? body.cashBoxId : typeof body?.cash_box_id === "string" ? body.cash_box_id : null
  );
  const since = await lastClosingSince(gate.vendor.id, selectedBox.id);
  const summary = await computeCashClosing(gate.vendor.id, since, { cashBoxId: selectedBox.id });
  // Si hay turno abierto de ESTA caja, el cierre lo liquida.
  const shift = await getOpenShift(gate.vendor.id, selectedBox.id);
  const shiftSummary = shift ? await computeShiftSummary(gate.vendor.id, shift) : null;
  const expectedCash = shiftSummary ? shiftSummary.expectedCash : null;

  const cashDeclared = Math.round(Number(cashDeclaredRaw) * 100) / 100;
  const cashDiffBase = expectedCash ?? summary.cashTotal;
  const cashDifference = Math.round((cashDeclared - cashDiffBase) * 100) / 100;
  const notes =
    typeof body?.notes === "string" && body.notes.trim() ? body.notes.trim().slice(0, 500) : null;
  // Entrega opcional del turno (pase Juan → María): perfil del local o nombre
  // libre. Vacío = cierre común sin receptor. Se valida que el perfil sea
  // del comercio (dueño o staff activo); si no, 400.
  const handedProfileRaw =
    typeof body?.handed_to_profile === "string" ? body.handed_to_profile.trim() : "";
  const handedNameRaw =
    typeof body?.handed_to_name === "string" ? body.handed_to_name.trim().slice(0, 80) : "";
  let handedToProfile: string | null = null;
  let handedToName: string | null = null;
  if (handedProfileRaw || handedNameRaw) {
    if (handedProfileRaw) {
      const vendorRow = gate.vendor as Record<string, unknown>;
      let okReceiver = vendorRow?.user_id === handedProfileRaw;
      if (!okReceiver) {
        const staffHit = await queryOne<{ profile_id: string }>(
          `SELECT profile_id FROM vendor_staff
           WHERE vendor_id = $1 AND profile_id = $2 AND status = 'active' LIMIT 1`,
          [gate.vendor.id, handedProfileRaw]
        ).catch(() => null);
        okReceiver = !!staffHit;
      }
      if (!okReceiver) {
        return NextResponse.json(
          { error: "Receptor inválido: tiene que ser un usuario del local", code: "invalid_receiver" },
          { status: 400 }
        );
      }
      handedToProfile = handedProfileRaw;
    } else {
      handedToName = handedNameRaw;
    }
  }
  // Si se pidió entrega, las columnas tienen que existir: nunca cerrar
  // "con entrega" sin registrarla (el fallback silencioso perdería el dato).
  if ((handedToProfile || handedToName) && shift) {
    const hasHandoverCols = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'cash_shifts' AND column_name = 'handed_to_profile'
       ) AS exists`
    ).catch(() => null);
    if (!hasHandoverCols?.exists) {
      return NextResponse.json(
        { error: "Falta aplicar la migración de pase de turno en la base de datos", code: "migration_missing" },
        { status: 503 }
      );
    }
  }
  // Sesión de prueba: no tiene perfil en la tabla (user.id es "preview:..."),
  // el cierre queda sin created_by en vez de romper el FK.
  const userId = gate.previewSession ? null : gate.user.id;

  // Idempotencia del sync offline: reintentar el mismo cierre encolado
  // devuelve el Z ya emitido (dedup), nunca un segundo cierre. El claim va
  // antes de emitir; el resultado se guarda en la misma tx del INSERT.
  // Semántica: el cierre offline se liquida AL SINCRONIZAR (FIFO tras las
  // ventas previas del outbox), con los números del servidor a ese momento.
  const caps = await getOfflineSyncCaps();
  const clientKey = caps.syncTable ? normalizeClientKey(body?.client_key) : null;
  if (clientKey) {
    const claimed = await withTransaction(async (tx) =>
      claimSyncKey(tx, gate.vendor.id, clientKey, "cash_close")
    );
    if (!claimed.fresh) {
      if (claimed.inProgress || !claimed.result) {
        return NextResponse.json(
          { error: "Sincronización en curso, reintentá en unos segundos", code: "sync_in_progress" },
          { status: 409 }
        );
      }
      return NextResponse.json({ ...(claimed.result as Record<string, unknown>), dedup: true });
    }
  }
  const abortClaim = async () => {
    if (!clientKey) return;
    try {
      await withTransaction(async (tx) => releaseSyncKey(tx, gate.vendor.id, clientKey));
    } catch {
      /* best-effort */
    }
  };

  // Columnas opcionales según migraciones aplicadas (turnos, multi-caja,
  // declarado por medio): se arma el INSERT dinámicamente y sin migración
  // el cierre sale legacy igual que siempre.
  const closingCols = await queryMany<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = 'cash_closings'
        AND column_name IN ('shift_id','opening_amount','movements','expected_cash','by_account','cash_box_id','cash_box_name','declared_by_method')`
  ).catch(() => []);
  const closingColSet = new Set((closingCols || []).map((r) => r.column_name));

  let closing;
  try {
  closing = await withTransaction(async (tx) => {
    const entries: Array<[string, unknown]> = [
      ["closed_at", new Date().toISOString()],
      ["vendor_id", gate.vendor.id],
      ["since", since],
      ["orders_count", summary.ordersCount],
      ["gross_total", summary.grossTotal],
      ["discounts_total", summary.discountsTotal],
      ["net_total", summary.netTotal],
      ["by_method", JSON.stringify(summary.byMethod)],
      ["cash_declared", cashDeclared],
      ["cash_difference", cashDifference],
      ["notes", notes],
      ["created_by", userId],
    ];
    if (closingColSet.has("by_account")) entries.push(["by_account", JSON.stringify(summary.transferByAccount ?? [])]);
    if (closingColSet.has("shift_id")) entries.push(["shift_id", shift?.id ?? null]);
    if (closingColSet.has("opening_amount")) entries.push(["opening_amount", shift ? shift.opening_amount : null]);
    if (closingColSet.has("movements")) {
      entries.push(["movements", JSON.stringify({
        ingresos: shiftSummary?.ingresosTotal ?? 0,
        retiros: shiftSummary?.retirosTotal ?? 0,
        gastos: shiftSummary?.egresosGastos ?? 0,
        transferencias_in: shiftSummary?.transferInTotal ?? 0,
        transferencias_out: shiftSummary?.transferOutTotal ?? 0,
      })]);
    }
    if (closingColSet.has("expected_cash")) entries.push(["expected_cash", expectedCash]);
    if (closingColSet.has("cash_box_id")) entries.push(["cash_box_id", selectedBox.id]);
    if (closingColSet.has("cash_box_name")) entries.push(["cash_box_name", selectedBox.name]);
    if (closingColSet.has("declared_by_method")) entries.push(["declared_by_method", JSON.stringify(declaredByMethod)]);
    const cols = entries.map(([c]) => c);
    const placeholders = entries.map((_, i) => `$${i + 1}`).join(", ");
    const row = await tx.queryOne<{ id: string; closed_at: string }>(
      `INSERT INTO cash_closings (${cols.join(", ")}) VALUES (${placeholders}) RETURNING id, closed_at`,
      entries.map(([, v]) => v)
    );
    if (shift && row) {
      try {
        await tx.queryVoid(
          `UPDATE cash_shifts SET status = 'closed', closed_at = now(), closing_id = $1,
                  handed_to_profile = $2, handed_to_name = $3 WHERE id = $4`,
          [row.id, handedToProfile, handedToName, shift.id]
        );
      } catch (e: any) {
        // Migración de pase sin aplicar: se cierra sin entrega.
        if (e?.code !== "42703" && !String(e?.message || "").includes("handed_to")) throw e;
        await tx.queryVoid(
          `UPDATE cash_shifts SET status = 'closed', closed_at = now(), closing_id = $1 WHERE id = $2`,
          [row.id, shift.id]
        );
      }
    }
    if (clientKey && row) {
      await storeSyncResult(tx, gate.vendor.id, clientKey, null, {
        ok: true,
        closing: row,
        cashBox: selectedBox,
        declaredByMethod,
        handed_to: handedToProfile || handedToName ? true : false,
        summary: { ...summary, cashDeclared, cashDifference, expectedCash, declaredByMethod },
      });
    }
    return row;
  });
  } catch (e) {
    await abortClaim();
    console.error("[cash-closing] POST tx failed:", e);
    return NextResponse.json({ error: "No se pudo cerrar la caja" }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    closing,
    cashBox: selectedBox,
    declaredByMethod,
    handed_to: handedToProfile || handedToName ? true : false,
    summary: { ...summary, cashDeclared, cashDifference, expectedCash, declaredByMethod },
  });
}
