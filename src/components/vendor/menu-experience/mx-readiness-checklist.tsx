"use client";

import { CheckCircle2, CircleDashed, TriangleAlert } from "lucide-react";
import { Badge, Card } from "@/components/panel-ui";

export type MxPlanState = {
  slug?: string | null;
  canCart?: boolean;
  canMesas?: boolean;
  canPos?: boolean;
  sellsOnline?: boolean;
  catalogPublic?: boolean;
};

type Check = {
  id: string;
  label: string;
  detail: string;
  ok: boolean;
  warning?: boolean;
};

type Props = {
  enabled: boolean;
  published: boolean;
  mode: "menu_only" | "ordering" | "both";
  mesa: boolean;
  mostrador: boolean;
  open: boolean;
  plan: MxPlanState;
  tablesCount: number;
  visibleProducts: number;
  qrReady: number;
  hasHeroMedia: boolean;
};

export function MxReadinessChecklist({
  enabled,
  published,
  mode,
  mesa,
  mostrador,
  open,
  plan,
  tablesCount,
  visibleProducts,
  qrReady,
  hasHeroMedia,
}: Props) {
  const canOrder = mode !== "menu_only" && (mesa || mostrador);

  const checks: Check[] = [
    {
      id: "enabled",
      label: "Carta habilitada",
      detail: "Si está apagada, el menú no responde.",
      ok: enabled,
    },
    {
      id: "published",
      label: "Carta publicada",
      detail: "Recién publicada se ve para los clientes.",
      ok: published,
    },
    {
      id: "mode",
      label: "Pedido configurado",
      detail: canOrder
        ? mesa && mostrador
          ? "Pedido por mesa y mostrador."
          : mesa
            ? "Pedido por mesa QR."
            : "Pedido por mostrador."
        : "Elegí mesa o mostrador, o dejá la carta en solo menú.",
      ok: mode === "menu_only" ? true : mesa || mostrador,
      warning: mode === "menu_only",
    },
    {
      id: "plan",
      label: "Plan compatible",
      detail: mesa && !plan.canMesas
        ? "Mesa QR requiere plan Gestión integral."
        : mostrador && !plan.canPos
          ? "Mostrador requiere plan Gestión integral."
          : mesa || mostrador
            ? "El plan habilita el canal elegido."
            : "Solo menú no requiere plan de pedidos.",
      ok: mesa && !plan.canMesas ? false : mostrador && !plan.canPos ? false : true,
    },
    {
      id: "catalog",
      label: "Catálogo con productos",
      detail: `${visibleProducts} platos visibles en la carta.`,
      ok: visibleProducts > 0,
    },
    {
      id: "tables",
      label: "Mesas cargadas",
      detail: mesa ? `${tablesCount} mesas creadas.` : "No aplica para mostrador.",
      ok: mesa ? tablesCount > 0 : true,
      warning: !mesa,
    },
    {
      id: "qrs",
      label: "QR listos",
      detail: mesa ? `${qrReady} QRs generados.` : "No aplica para mostrador.",
      ok: mesa ? qrReady > 0 : true,
      warning: !mesa,
    },
    {
      id: "online",
      label: "Venta online",
      detail: mostrador
        ? plan.sellsOnline && plan.catalogPublic
          ? "El comercio acepta pedidos online."
          : "Mostrador necesita catálogo público y venta online activa."
        : "No aplica para pedido por mesa.",
      ok: mostrador ? Boolean(plan.sellsOnline && plan.catalogPublic) : true,
      warning: !mostrador,
    },
    {
      id: "hours",
      label: "Horario / carta activa",
      detail: open ? "El comercio está abierto." : "Está cerrado ahora: la carta se ve, pero no toma pedidos.",
      ok: open,
      warning: true,
    },
    {
      id: "hero",
      label: "Portada lista",
      detail: hasHeroMedia ? "La carta tiene foto o video." : "Podés sumar una foto o video para la portada.",
      ok: hasHeroMedia,
      warning: true,
    },
  ];

  const blockers = checks.filter((c) => !c.ok).length;
  const warnings = checks.filter((c) => c.ok && c.warning).length;

  return (
    <div className="grid gap-4">
      <Card variant="default" padding="md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="ts-caption text-muted-foreground">Estado de publicación</p>
            <p className="ts-title text-2xl">
              {blockers === 0 ? "Lista para publicar" : "Faltan requisitos"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={blockers === 0 ? "success" : "danger"}>
              {blockers === 0 ? "Sin bloqueos" : `${blockers} bloque${blockers === 1 ? "o" : "os"}`}
            </Badge>
            {warnings ? <Badge tone="warning">{warnings} avisos</Badge> : null}
          </div>
        </div>
      </Card>

      <div className="grid gap-2">
        {checks.map((c) => (
          <Card key={c.id} variant="flat" padding="sm">
            <div className="flex items-start gap-3">
              {c.ok ? (
                c.warning ? (
                  <TriangleAlert className="mt-0.5 h-5 w-5 text-amber-600" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 text-green-600" />
                )
              ) : (
                <CircleDashed className="mt-0.5 h-5 w-5 text-red-600" />
              )}
              <div className="min-w-0 flex-1">
                <p className="ts-body-strong">{c.label}</p>
                <p className="ts-body text-muted-foreground">{c.detail}</p>
              </div>
              <Badge tone={!c.ok ? "danger" : c.warning ? "warning" : "success"}>
                {!c.ok ? "Falta" : c.warning ? "Revisar" : "OK"}
              </Badge>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}