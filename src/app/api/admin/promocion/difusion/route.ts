import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin-utils";
import { ZONES } from "@/lib/config";
import { isPromoKind, type PromoKind } from "@/lib/promocion";
import {
  MIGRATION_FILE,
  deleteWaGroup,
  discardDifusion,
  enqueueDifusion,
  getDifusionConfig,
  hasDifusion,
  igAccount,
  listQueue,
  listWaGroups,
  portalWaStatus,
  retryDifusion,
  runDifusion,
  saveIgAccount,
  saveWaGroup,
  setDifusionConfig,
  setWaGroupActive,
  testWaGroup,
} from "@/lib/promo-difusion-server";
import type { DifusionConfig } from "@/lib/promo-difusion";

export const dynamic = "force-dynamic";

const ZONE_SLUGS = ZONES.map((z) => z.slug);

const s = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * Canal de difusión de la Promoción del barrio (panel /admin/promocion).
 *
 * GET  → estado completo (config, grupos, número central, cuenta IG, cola).
 * POST → acciones (grupos,cola, config, cuenta IG, encolar).
 *
 * Todo tolerante a la migración sin aplicar: las escrituras responden 503
 * nombrando el archivo y el panel muestra el aviso.
 */
export async function GET(request: Request) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  const migration = await hasDifusion();
  const config = await getDifusionConfig();
  const zoneParam = new URL(request.url).searchParams.get("zone");
  const zone = zoneParam && ZONE_SLUGS.includes(zoneParam) ? zoneParam : undefined;

  const [groups, portalWa, ig, queue] = await Promise.all([
    listWaGroups(zone),
    portalWaStatus(),
    igAccount(),
    listQueue(),
  ]);

  return NextResponse.json({ migration, config, groups, portalWa, ig, queue });
}

export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user?.is_admin) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  if (!(await hasDifusion())) {
    return NextResponse.json({ error: `Falta aplicar ${MIGRATION_FILE}`, code: "migration_pending" }, { status: 503 });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = s(body.action);

  switch (action) {
    // ---- grupos de WhatsApp ----
    case "save_group": {
      const res = await saveWaGroup({
        id: s(body.id) || undefined,
        zone: ZONE_SLUGS.includes(s(body.zone)) ? s(body.zone) : "sicardi-garibaldi",
        nombre: s(body.nombre),
        jid: s(body.jid),
        active: typeof body.active === "boolean" ? body.active : undefined,
        note: typeof body.note === "string" ? body.note.trim() || null : null,
      });
      return res.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: res.error }, { status: 400 });
    }
    case "toggle_group": {
      const id = s(body.id);
      if (!id) return NextResponse.json({ error: "id requerido" }, { status: 400 });
      await setWaGroupActive(id, body.active !== false);
      return NextResponse.json({ ok: true });
    }
    case "delete_group": {
      const id = s(body.id);
      if (!id) return NextResponse.json({ error: "id requerido" }, { status: 400 });
      await deleteWaGroup(id);
      return NextResponse.json({ ok: true });
    }
    case "test_group": {
      const jid = s(body.jid);
      const res = await testWaGroup(jid);
      return res.ok
        ? NextResponse.json({ ok: true })
        : NextResponse.json({ ok: false, error: res.reason || "no_enviado" }, { status: 400 });
    }

    // ---- encolar ----
    case "enqueue": {
      const kind = body.kind;
      if (!isPromoKind(kind)) {
        return NextResponse.json({ error: "Tipo de promoción inválido" }, { status: 400 });
      }
      const zone = ZONE_SLUGS.includes(s(body.zone)) ? s(body.zone) : "sicardi-garibaldi";
      const res = await enqueueDifusion({
        zone,
        kind: kind as PromoKind,
        scope: body.scope === "lista" ? "lista" : "item",
        productId: s(body.productId) || null,
        waTexto: s(body.waTexto),
        igCaption: typeof body.igCaption === "string" ? body.igCaption : null,
        imageUrl: s(body.imageUrl),
        groupIds: Array.isArray(body.groupIds) ? body.groupIds.map((g) => s(g)).filter(Boolean) : undefined,
        wa: body.wa !== false,
        ig: body.ig === true,
        aprobadoPor: user.id,
      });
      return res.ok
        ? NextResponse.json({ ok: true, creadas: res.creadas, destinos: res.destinos })
        : NextResponse.json({ error: res.error }, { status: 400 });
    }
    case "retry": {
      const id = s(body.id);
      if (!id) return NextResponse.json({ error: "id requerido" }, { status: 400 });
      await retryDifusion(id);
      return NextResponse.json({ ok: true });
    }
    case "discard": {
      const id = s(body.id);
      if (!id) return NextResponse.json({ error: "id requerido" }, { status: 400 });
      await discardDifusion(id);
      return NextResponse.json({ ok: true });
    }

    // ---- config global ----
    case "config": {
      const patch: Partial<DifusionConfig> = {};
      if (typeof body.habilitado === "boolean") patch.habilitado = body.habilitado;
      if (typeof body.auto === "boolean") patch.auto = body.auto;
      if (body.waMaxDia !== undefined) patch.wa_max_dia = Number(body.waMaxDia);
      if (body.waGapMin !== undefined) patch.wa_gap_min = Number(body.waGapMin);
      if (body.igMaxDia !== undefined) patch.ig_max_dia = Number(body.igMaxDia);
      const config = await setDifusionConfig(patch);
      return NextResponse.json({ ok: true, config });
    }

    // ---- cuenta de Instagram ----
    case "save_ig": {
      const res = await saveIgAccount({
        igUserId: s(body.igUserId),
        pageId: s(body.pageId) || null,
        username: s(body.username) || null,
        token: s(body.token),
        expiraAt: s(body.expiraAt) || null,
        habilitado: typeof body.habilitado === "boolean" ? body.habilitado : undefined,
      });
      return res.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: res.error }, { status: 400 });
    }

    // ---- correr la cola a mano (el cron llama a /api/cron/promo-difusion) ----
    case "run": {
      const res = await runDifusion();
      return NextResponse.json({ ok: true, ...res });
    }

    default:
      return NextResponse.json({ error: "Acción inválida" }, { status: 400 });
  }
}