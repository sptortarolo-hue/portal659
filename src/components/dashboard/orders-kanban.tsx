"use client";

import { useCallback, useEffect, useState } from "react";
import type { Order, OrderStatus } from "@/types/database";
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_COLORS,
  RETAIL_STATUS_LABELS,
  flowSteps,
  nextStatusFor,
  orderCondition,
  CONDITION_META,
  orderReadyLabel,
  kitchenProgress,
  jumpToDoneAvailable,
  jumpSkippedSteps,
  orderJumpLabel,
  statusLabel,
} from "@/lib/order-utils";
import { AlertTriangle, ChevronRight, Banknote, MessageSquare, CheckCircle, Truck, Plus, ChefHat, Package } from "lucide-react";
import { apartadoInfo } from "@/lib/apartado";
import { formatDeliveryWindow } from "@/lib/delivery-schedule";
import { useDeliveryStaff } from "@/components/vendor/use-delivery-staff";
import { SHIPMENT_STATUS_LABELS } from "@/lib/shipping";

type OrdersKanbanProps = {
  orders: Order[];
  isRetail: boolean;
  selectedOrder: Order | null;
  onSelectOrder: (order: Order | null) => void;
  onRefresh?: () => void;
  isLoading?: boolean;
  /** Si hay filtro de estado, mostrar solo esa columna. */
  focusStatus?: string | null;
  /** El padre muestra errores de avance (ej: 409 por tildado incompleto). */
  onError?: (msg: string) => void;
};

const ACTIVE_STATUSES: OrderStatus[] = [
  "new",
  "confirmed",
  "preparing",
  "ready",
  "sent",
];

function OrderCard({
  order,
  isRetail,
  onClick,
  onNextStatus,
  onJumpDone,
  style,
  courierName,
}: {
  order: Order;
  isRetail: boolean;
  onClick: () => void;
  onNextStatus: () => void;
  /** Atajo "Entregar ya": un toque al estado final. */
  onJumpDone: () => void;
  style?: React.CSSProperties;
  /** Nombre del repartidor asignado (si lo hay). */
  courierName?: string | null;
}) {
  const statusLabels = isRetail ? RETAIL_STATUS_LABELS : ORDER_STATUS_LABELS;
  const endMs = ["completed", "cancelled"].includes(order.status) && order.closed_at
    ? new Date(order.closed_at).getTime()
    : Date.now();
  const elapsed = Math.floor((endMs - new Date(order.created_at).getTime()) / 60000);
  const remaining = order.estimated_minutes
    ? Math.max(0, order.estimated_minutes - elapsed)
    : null;
  const isOverdue = remaining !== null && remaining <= 0 && !["completed", "cancelled"].includes(order.status);
  // Flujo de pesada (modo "confirmar"): se pesa en Preparación. Sin pesar no hay
  // Listo y, sin pagar, no se despacha (mismo gate que el server: 403).
  const weightPendingCard =
    (order as any).weight_estimated_total != null && !(order as any).weight_confirmed_at &&
    !["completed", "cancelled"].includes(order.status);
  const weightUnpaidCard =
    (order as any).weight_estimated_total != null && (order as any).weight_confirmed_at &&
    order.payment_status === "pending" &&
    (order.payment_method === "transferencia" || order.payment_method === "mercadopago") &&
    !["completed", "cancelled"].includes(order.status);
  // Desde "Nuevo" siempre se puede avanzar (aceptar = empezar a preparar);
  // desde "Preparación" se puede marcar Listo sin haber cobrado todavía.
  const payAtPickupCard =
    (order as any).pay_at_pickup === true &&
    order.payment_status === "pending" &&
    !["completed", "cancelled"].includes(order.status);
  const advanceBlockedCard =
    (weightPendingCard && order.status !== "new") ||
    (weightUnpaidCard && order.status !== "new" && order.status !== "preparing") ||
    (payAtPickupCard && order.status === "ready");
  const advanceBlockTitle = payAtPickupCard && order.status === "ready"
    ? "Cobralo al retirar desde el detalle del pedido"
    : weightPendingCard
    ? "Pesá y confirmá el peso real para poder continuar"
    : "El cliente tiene que pagar antes de despachar";

  return (
    <div
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } }}
      role="button"
      tabIndex={0}
      style={style}
      className={`w-full p-3 rounded-xl border-2 transition-all cursor-pointer animate-in fade-in slide-in-from-top-2 duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
        isOverdue ? "border-red-400 bg-red-50 dark:bg-red-950/20" : "border-border bg-card hover:border-primary/40 hover:shadow-sm"
      }`}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="min-w-0">
          <p className="font-semibold text-sm truncate">{order.customer_name}</p>
          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
            <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${ORDER_STATUS_COLORS[order.status]}`}>
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-current" />
              {order.status === "ready" ? orderReadyLabel(order) : statusLabels[order.status]}
            </span>
            <span className={`inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border ${CONDITION_META[orderCondition(order)].pillClass}`}>
              {CONDITION_META[orderCondition(order)].label}
            </span>
            {order.method === "delivery" && ((order as any).delivery_zone_name || (order as any).delivery_out_of_area) && (
              (order as any).delivery_out_of_area ? (
                <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-700 border-amber-200">
                  ⚠️ A convenir
                </span>
              ) : (
                <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-blue-100 text-blue-700 border-blue-200">
                  🗺️ {(order as any).delivery_zone_name}
                </span>
              )
            )}
            {order.method === "delivery" && (order as any).delivery_window && (
              <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-violet-100 text-violet-700 border-violet-200">
                📦 {formatDeliveryWindow((order as any).delivery_window)}
              </span>
            )}
            {/* Envío extendido: la logística partner lleva el pedido — pill
                con estados del encargo visible en TODAS las columnas. */}
            {order.method === "delivery" && (order as any).shipping_zone_id && (order as any).shipment && (() => {
              const s = (order as any).shipment;
              return (
                <span
                  className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-violet-100 text-violet-700 border-violet-200"
                  title="Portal 659 Envíos (logística partner)"
                >
                  🚚 <span className="truncate">{s.code} · {s.statusLabel || SHIPMENT_STATUS_LABELS[s.status as keyof typeof SHIPMENT_STATUS_LABELS] || s.status}</span>
                  {s.podPhotoUrl ? " 📷" : ""}
                </span>
              );
            })()}
            {order.method === "delivery" && (order as any).assigned_to && (
              <span
                className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-emerald-100 text-emerald-700 border-emerald-200 max-w-full"
                title={courierName ? `Repartidor: ${courierName}` : "Repartidor asignado"}
              >
                <span className="truncate">🛵 {courierName || "Asignado"}</span>
              </span>
            )}
            {order.is_preview && (
              <span className="inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-full border bg-violet-100 text-violet-700 border-violet-200">
                🧪 PRUEBA
              </span>
            )}
            {order.pickup_number != null && (
              <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-status-new/15 text-status-new border-status-new/20">
                Nro. {order.pickup_number}
              </span>
            )}
            {isRetail && order.status === "preparing" && (() => {
              const prog = kitchenProgress(order);
              return (
                <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-800 border-amber-200">
                  📦 {prog.done}/{prog.total}
                </span>
              );
            })()}
            {order.payment_method === "transferencia" && order.channel === "app" && order.payment_status === "pending" && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-700 border-amber-200">
                <AlertTriangle className="h-2.5 w-2.5" /> Pago pendiente
              </span>
            )}
            {/* Cobrar al retirar (Mostrador): se cobra al entregar, desde el detalle. */}
            {(order as any).pay_at_pickup === true && order.payment_status === "pending" &&
              !["completed", "cancelled"].includes(order.status) && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-800 border-amber-200">
                ⏳ Cobrar al retirar ${Number(order.total).toLocaleString("es-AR")}
              </span>
            )}
            {/* Pesables (modo confirmar): el comercio tiene que pesar y confirmar el total real. */}
            {(order as any).weight_estimated_total != null && !(order as any).weight_confirmed_at &&
              order.status !== "completed" && order.status !== "cancelled" && (
              <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-800 border-amber-200">
                ⚖️ Pendiente de peso
              </span>
            )}
            {order.payment_method === "efectivo" && Number((order as any).cash_amount) > 0 && (
              <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-green-100 text-green-700 border-green-200">
                💵 Abona ${Number((order as any).cash_amount).toLocaleString("es-AR")}
              </span>
            )}
            {order.payment_method === "transferencia" && order.channel === "app" && order.payment_status === "pending" &&
              !!order.transfer_deadline_at && new Date(order.transfer_deadline_at).getTime() <= Date.now() && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-red-100 text-red-700 border-red-200">
                ⏰ Pago vencido
              </span>
            )}
            {order.transfer_proof_url && (
              <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-sky-100 text-sky-700 border-sky-200">
                🧾 comprobante
              </span>
            )}
            {(() => {
              const ap = apartadoInfo(order);
              if (!ap.isApartado || !ap.active) return null;
              return (
                <span className={`inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border ${ap.overdue ? "bg-red-100 text-red-700 border-red-200" : "bg-amber-100 text-amber-800 border-amber-200"}`}>
                  🏷️ Seña ${ap.deposit.toLocaleString("es-AR")} · Saldo ${ap.remainder.toLocaleString("es-AR")}{ap.dueLabel ? ` · ${ap.overdue ? "venció" : "vence"} ${ap.dueLabel}` : ""}
                </span>
              );
            })()}
          </div>
        </div>
        <div className="text-right flex-shrink-0">
          <span className="text-sm font-bold tabular-nums">${Number(order.total).toLocaleString("es-AR")}</span>
          <p className={`text-[10px] font-medium ${isOverdue ? "text-red-500" : "text-muted-foreground"}`}>
            {["completed", "cancelled"].includes(order.status)
              ? order.status === "completed"
                ? `Tardo ${elapsed} min`
                : `${elapsed} min`
              : `${elapsed} min`}
            {!["completed", "cancelled"].includes(order.status) && remaining !== null && !isOverdue && ` ~ ${remaining} rest`}
          </p>
        </div>
      </div>

      {!["cancelled"].includes(order.status) && (
        <div className="flex items-center gap-0.5 mb-2">
          {flowSteps(isRetail).map((step, idx) => (
            <div
              key={step}
              className={`h-1.5 flex-1 rounded-full transition-all ${
                flowSteps(isRetail).indexOf(step) <= flowSteps(isRetail).indexOf(order.status as OrderStatus)
                  ? "bg-primary"
                  : "bg-muted"
              }`}
            />
          ))}
        </div>
      )}

      <div className="space-y-0.5 mb-2">
        {(order.items || []).slice(0, 2).map((item, i) => (
          <p key={i} className="text-xs text-muted-foreground truncate">
            {(item as any).unit === "kg"
              ? `${Number(item.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })}kg ${item.name}`
              : `${item.qty}x ${item.name}`}
            {item.modifiers && item.modifiers.length > 0 && (
              <span className="text-red-500 font-medium"> ({item.modifiers.join(", ")})</span>
            )}
          </p>
        ))}
        {(order.items || []).length > 2 && (
          <p className="text-[10px] text-muted-foreground/50">+{order.items.length - 2} mas</p>
        )}
        {order.status === "cancelled" && order.cancel_reason && (
          <p className="text-[10px] font-medium text-red-500 truncate">🚫 {order.cancel_reason}</p>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <span className="min-w-0 truncate">
          {order.payment_method === "efectivo" && <Banknote className="mr-1 h-3 w-3" />}
          {order.payment_method === "transferencia" && <Banknote className="mr-1 h-3 w-3" />}
          {order.payment_method === "whatsapp" && <MessageSquare className="mr-1 h-3 w-3" />}
          {new Date(order.created_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {/* Atajo "Entregar ya": solo cuando salta pasos (desde "Listo" en
              retiro/mesa/mostrador y desde "Enviado" el botón de al lado ya
              llega a Entregado). */}
          {jumpToDoneAvailable(order, isRetail) && !advanceBlockedCard && !payAtPickupCard && (
            <button
              onClick={(e) => { e.stopPropagation(); onJumpDone(); }}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-primary hover:bg-primary/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              aria-label={orderJumpLabel(order)}
              title={orderJumpLabel(order)}
            >
              ✓ {orderJumpLabel(order)}
            </button>
          )}
          <button
            onClick={(e) => { e.stopPropagation(); onNextStatus(); }}
            disabled={advanceBlockedCard}
            title={advanceBlockedCard ? advanceBlockTitle : undefined}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-primary hover:text-primary/80 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40 disabled:cursor-not-allowed"
            aria-label="Avanzar al siguiente estado"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </span>
      </div>
    </div>
  );
}

function KanbanColumn({
  status,
  orders,
  isRetail,
  onSelectOrder,
  onNextStatus,
  onJumpDone,
  count,
  courierNameOf,
}: {
  status: OrderStatus;
  orders: Order[];
  isRetail: boolean;
  onSelectOrder: (order: Order) => void;
  onNextStatus: (order: Order) => void;
  onJumpDone: (order: Order) => void;
  count: number;
  courierNameOf: (order: Order) => string | null;
}) {
  const statusLabels = isRetail ? RETAIL_STATUS_LABELS : ORDER_STATUS_LABELS;

  const getEmptyIcon = () => {
    switch (status) {
      case "new":
        return <Plus className="h-6 w-6 mx-auto mb-2 opacity-30" />;
      case "confirmed":
        // En retail "aceptado" es para empaquetar, no cocina.
        return isRetail
          ? <Package className="h-6 w-6 mx-auto mb-2 opacity-30" />
          : <ChefHat className="h-6 w-6 mx-auto mb-2 opacity-30" />;
      case "preparing":
        return <Package className="h-6 w-6 mx-auto mb-2 opacity-30" />;
      case "ready":
        return <CheckCircle className="h-6 w-6 mx-auto mb-2 opacity-30" />;
      case "sent":
        return <Truck className="h-6 w-6 mx-auto mb-2 opacity-30" />;
      default:
        return <Package className="h-6 w-6 mx-auto mb-2 opacity-30" />;
    }
  };

  const getEmptyText = () => {
    switch (status) {
      case "new":
        return "Nuevos pedidos aparecerán aquí";
      case "confirmed":
        return "Pedidos aceptados";
      case "preparing":
        return "En preparación";
      case "ready":
        return "Listos para entregar";
      case "sent":
        return "En camino";
      default:
        return "Sin pedidos";
    }
  };

  const ariaLabels: Record<OrderStatus, string> = {
    new: "Pedidos nuevos por aceptar",
    confirmed: "Pedidos confirmados",
    preparing: "Pedidos en preparación",
    ready: "Pedidos listos para entregar",
    sent: "Pedidos en camino",
    completed: "Pedidos entregados",
    cancelled: "Pedidos cancelados",
  };

  return (
    <div className="flex-1 min-w-[220px] flex flex-col" aria-labelledby={`column-${status}-label`}>
      <div className="px-3 py-2.5 flex items-center justify-between border-b border-border bg-muted/50 rounded-t-xl">
        <h3 id={`column-${status}-label`} className="font-semibold text-sm flex items-center gap-2">
          <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${ORDER_STATUS_COLORS[status]}`}>
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-current" />
            {status === "ready" ? "Listo" : statusLabels[status]}
          </span>
          <span className="text-lg font-bold tabular-nums text-muted-foreground">{count}</span>
        </h3>
      </div>
      <div
        className="flex-1 overflow-y-auto p-2 space-y-2 min-h-[400px]"
        role="list"
        aria-label={ariaLabels[status]}
      >
        {orders.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground/50 text-sm">
            {getEmptyIcon()}
            <p>{getEmptyText()}</p>
          </div>
        ) : (
          orders.map((order, index) => (
            <OrderCard
              key={order.id}
              order={order}
              isRetail={isRetail}
              onClick={() => onSelectOrder(order)}
              onNextStatus={() => onNextStatus(order)}
              onJumpDone={() => onJumpDone(order)}
              style={{ animationDelay: `${index * 50}ms` }}
              courierName={courierNameOf(order)}
            />
          ))
        )}
      </div>
    </div>
  );
}

export function OrdersKanban({
  orders,
  isRetail,
  selectedOrder,
  onSelectOrder,
  onRefresh,
  isLoading,
  focusStatus,
  onError,
}: OrdersKanbanProps) {
  // "Exigir tildado" por comercio (mismo flag que la comanda gastro; en
  // retail vale para el empaque). Solo retail lo ve acá.
  const [strictPack, setStrictPack] = useState(false);
  const [strictBusy, setStrictBusy] = useState(false);
  useEffect(() => {
    if (!isRetail) return;
    fetch("/api/vendor/me")
      .then((r) => r.json())
      .then((d) => setStrictPack(d?.vendor?.kitchen_strict_close === true))
      .catch(() => {});
  }, [isRetail]);
  async function toggleStrictPack() {
    if (strictBusy) return;
    setStrictBusy(true);
    try {
      const res = await fetch("/api/vendor/me", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kitchen_strict_close: !strictPack }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) throw new Error(data?.error || "No se pudo guardar");
      setStrictPack(!strictPack);
    } catch {
      onError?.("No se pudo cambiar el modo de tildado");
    } finally {
      setStrictBusy(false);
    }
  }
  // Nombres de repartidores para la pill 🛵 (solo si hay deliveries).
  // OJO: este hook va acá arriba con los demás — después de los `return`
  // tempranos (isLoading/focusStatus) rompería las reglas de hooks y la
  // pestaña caería en el error boundary.
  // Se resuelve por profile_id: es lo que guarda `assigned_to` (claim y
  // assign del dueño usan el mismo formato).
  const hasDelivery = orders.some((o) => o.method === "delivery");
  const { byProfile } = useDeliveryStaff(hasDelivery);
  const courierNameOf = (o: Order): string | null => {
    const a = (o as any).assigned_to;
    if (o.method !== "delivery" || !a) return null;
    return byProfile[String(a)] || null;
  };
  const steps = flowSteps(isRetail);
  const activeSteps = steps.filter((s) => ACTIVE_STATUSES.includes(s));
  // Con filtro de estado (ej. clic en "Enviados"), mostrar solo esa columna
  // para que nunca quede fuera de pantalla.
  const focusActive =
    focusStatus && focusStatus !== "all" && (activeSteps as string[]).includes(focusStatus);
  const visibleSteps = focusActive ? [focusStatus as OrderStatus] : activeSteps;

  const ordersByStatus = activeSteps.reduce(
    (acc, status) => {
      acc[status] = orders.filter((o) => o.status === status);
      return acc;
    },
    {} as Record<OrderStatus, Order[]>
  );
  // Legacy retail (flow viejo con "Aceptado"): si el backfill aún no corrió,
  // esos pedidos se muestran en Empaquetando para no quedar invisibles.
  if (isRetail) {
    const legacy = orders.filter((o) => o.status === "confirmed");
    if (legacy.length) ordersByStatus.preparing = [...(ordersByStatus.preparing || []), ...legacy];
  }

  // Todos los hooks ANTES de cualquier early return (si no, al alternar
  // isLoading se viola la regla de hooks y React tira #300).
  const handleNextStatus = useCallback(
    async (order: Order) => {
      const needsKitchen = (order.items || []).some((i) => i?.requires_prep !== false);
      const giftOnly = (order as Order).is_gift_only === true;
      const next = nextStatusFor(order.status, order.method, isRetail, order.channel, needsKitchen, giftOnly);
      if (!next) return;
      // Flujo de pesada: Listo exige peso confirmado; despachar exige el pago.
      const wPending = (order as any).weight_estimated_total != null && !(order as any).weight_confirmed_at;
      if (wPending && next !== "preparing") {
        onError?.("Pesá y confirmá el peso real antes de continuar");
        return;
      }
      // Apartado con saldo pendiente: no debería entrar al circuito sin
      // cobrar (el camino correcto es "Marcar saldo cobrado" en el detalle).
      // Se permite igual con confirmación explícita.
      if (order.is_apartado && !order.remainder_paid_at && next === "confirmed" && !["cancelled", "completed"].includes(order.status)) {
        const ap = apartadoInfo(order);
        if (!window.confirm(`Este apartado tiene saldo pendiente de $${ap.remainder.toLocaleString("es-AR")}. ¿Aceptar igual sin cobrar el saldo?`)) return;
      }

      try {
        const payload: Record<string, unknown> = { status: next };
        if (next === "preparing" && !isRetail) {
          payload.estimated_minutes = 30;
        }
        const res = await fetch(`/api/vendor/orders/${order.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.error) {
          onError?.(String(data.error));
          return;
        }
        if (next === "preparing" && needsKitchen) {
          fetch("/api/print", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orderId: order.id }),
          }).catch(() => {});
        }
        onRefresh?.();
      } catch {
        onError?.("No se pudo actualizar el pedido");
      }
    },
    [isRetail, onRefresh, onError]
  );

  // Atajo "Entregar ya" (un toque): lleva el pedido directo a "Entregado"
  // salteando los pasos intermedios. Igual que el avance normal: si el server
  // rechaza (409 por tildado incompleto, 403 por pago pendiente) el error
  // sube al padre para mostrarlo.
  const handleJumpDone = useCallback(
    async (order: Order) => {
      const skipped = jumpSkippedSteps(order, isRetail);
      // Saltar 2+ pasos se confirma; saltar uno va directo.
      if (skipped.length >= 2) {
        const steps = skipped.map((s) => statusLabel(s, isRetail)).join(" → ");
        if (!window.confirm(`El pedido pasa a Entregado y se salta: ${steps}. ¿Confirmás?`)) return;
      }
      try {
        const res = await fetch(`/api/vendor/orders/${order.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "completed" }),
        });
        const data = await res.json();
        if (data.error) {
          onError?.(String(data.error));
          return;
        }
        onRefresh?.();
      } catch {
        onError?.("No se pudo actualizar el pedido");
      }
    },
    [isRetail, onRefresh, onError]
  );

  if (isLoading) {
    return (
      <div className="flex gap-3 overflow-x-auto pb-4 px-1">
        {activeSteps.map((status) => (
          <div key={status} className="flex-1 min-w-[280px] max-w-[320px] flex flex-col">
            <div className="px-3 py-2.5 flex items-center justify-between border-b border-border bg-muted/50 rounded-t-xl">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <span className="h-4 w-4 bg-skeleton rounded-full" />
                <span className="h-4 w-16 bg-skeleton rounded" />
              </h3>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-2 min-h-[400px]">
              {[1, 2, 3].map((i) => (
                <div key={i} className="p-3 rounded-xl border border-skeleton bg-skeleton animate-pulse" />
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  // Filtro terminal (ej. "completed"): el Kanban solo muestra estados activos.
  // Los entregados de la jornada se ven en la sección "Entregados de hoy"
  // debajo del tablero; los de días anteriores, en Histórico.
  if (focusStatus && focusStatus !== "all" && !focusActive) {
    return (
      <div className="text-center py-12 text-sm text-muted-foreground">
        Los entregados de hoy se muestran debajo · los anteriores están en Histórico.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {isRetail && (
        <div className="flex items-center justify-end px-1">
          <button
            type="button"
            onClick={toggleStrictPack}
            disabled={strictBusy}
            title={strictPack ? "Listo exige tildar todo el empaque (tocá para permitir cierre sin tildar)" : "Cierre libre: Listo no exige tildar (tocá para exigir)"}
            className="text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-40"
          >
            {strictPack ? "☑️ Exigir tildado para Listo" : "⬜ Cierre libre (Listo sin tildar)"}
          </button>
        </div>
      )}
      <div className="flex gap-3 overflow-x-auto pb-4 px-1">
      {visibleSteps.map((status) => (
        <KanbanColumn
          key={status}
          status={status}
          orders={ordersByStatus[status] || []}
          isRetail={isRetail}
          onSelectOrder={onSelectOrder}
          onNextStatus={handleNextStatus}
          onJumpDone={handleJumpDone}
          count={ordersByStatus[status]?.length || 0}
          courierNameOf={courierNameOf}
        />
      ))}
      </div>
    </div>
  );
}