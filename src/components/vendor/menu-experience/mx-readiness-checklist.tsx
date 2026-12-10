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
  open: boolean;
  plan: MxPlanState;
  tablesCount: number;
  visibleProducts: number;
  qrReady: number;
  hasHeroMedia: boolean;
  /** Lleva al paso que resuelve cada ítem (si el padre lo provee). */
  onFix?: (checkId: string) => void;
};

export function MxReadinessChecklist({
  enabled,
  published,
  mode,
  mesa,
  open,
  plan,
  tablesCount,
  visibleProducts,
  qrReady,
  hasHeroMedia,
  onFix,
}: Props) {
  const canOrder = mode !== "menu_only" && mesa;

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
      label: "Pedido en la mesa",
      detail: canOrder
        ? "El cliente pide desde su mesa con el QR."
        : mode === "menu_only"
          ? "Carta para mirar, con lista para mostrarle al mozo."
          : "Elegí pedir en la mesa, o dejá la carta en sólo para mirar.",
      ok: mode === "menu_only" ? true : mesa,
      warning: mode === "menu_only",
    },
    {
      id: "plan",
      label: "Plan compatible",
      detail: mesa && !plan.canMesas
        ? "Pedir en la mesa requiere plan Gestión integral."
        : mesa
          ? "El plan habilita el pedido en la mesa."
          : "Sólo para mirar no requiere plan de pedidos.",
      ok: mesa && !plan.canMesas ? false : true,
    },
    {
      id: "catalog",
      label: "Catálogo con productos",
      detail: plan.catalogPublic === false
        ? "Tu plan no publica el catálogo: la carta se ve vacía hasta contratar un plan pago."
        : `${visibleProducts} platos visibles en la carta.`,
      ok: visibleProducts > 0 && plan.catalogPublic !== false,
    },
    ...(mesa
      ? [
          {
            id: "tables",
            label: "Mesas cargadas",
            detail: `${tablesCount} mesas creadas.`,
            ok: tablesCount > 0,
          } as Check,
          {
            id: "qrs",
            label: "QR listos",
            detail: qrReady > 0 ? `${qrReady} QRs generados en esta visita.` : "Los QR se generan al instante desde Mesas y QR: no bloquean la publicación.",
            // Nunca bloquea: el QR se genera cuando se imprime; contar los de esta sesión castigaba al recargar.
            ok: true,
            warning: qrReady === 0,
          } as Check,
        ]
      : []),
    {
      id: "hours",
      label: "Horario / carta activa",
      detail: open
        ? "El comercio está abierto."
        : "Está cerrado ahora: la carta se ve, pero no toma pedidos. Podés publicar igual.",
      // Nunca bloquea: cerrado se publica igual y abre solo en horario.
      ok: true,
      warning: !open,
    },
    {
      id: "hero",
      label: "Portada lista",
      detail: hasHeroMedia ? "La carta tiene foto o video." : "Podés sumar una foto o video para la portada.",
      // Nunca bloquea: sin portada la carta usa el logo/foto del local.
      ok: true,
      warning: !hasHeroMedia,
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
                {onFix && (!c.ok || c.warning) ? (
                  <button
                    type="button"
                    onClick={() => onFix(c.id)}
                    className="ts-body mt-1 font-semibold text-primary underline-offset-2 hover:underline"
                  >
                    {c.ok ? "Revisar" : "Ir a resolverlo"}
                  </button>
                ) : null}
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