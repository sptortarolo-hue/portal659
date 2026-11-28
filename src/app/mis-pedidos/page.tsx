"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { useCart } from "@/lib/cart";
import { orderLineTotal } from "@/lib/order-line";
import { checkArgPhone, toE164 } from "@/lib/phone";
import {
  timeAgo,
  estimatedRemaining,
  progressPercent,
  ORDER_STATUS_COLORS,
  statusLabel,
  flowSteps,
  orderReadyLabel,
} from "@/lib/order-utils";
import type { Order, OrderStatus } from "@/types/database";
import { Ban, ClipboardList, Clock, Gift, NotebookPen, RotateCcw, Search } from "lucide-react";

function Timeline({ status, method, isRetail }: { status: OrderStatus; method: "delivery" | "pickup"; isRetail?: boolean }) {
  const stepOrder = flowSteps(!!isRetail);
  const currentIdx = stepOrder.indexOf(status);
  const isCancelled = status === "cancelled";
  const pct = progressPercent(status);

  const stepLabel = (step: OrderStatus) =>
    step === "ready" ? orderReadyLabel({ channel: "app", method }) : statusLabel(step, !!isRetail);

  return (
    <div className="relative mt-3 mb-2">
      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
        <div
          className="h-full bg-primary rounded-full transition-all duration-700 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex justify-between mt-1.5">
        {stepOrder.map((step, i) => {
          const done = i <= currentIdx && !isCancelled;
          return (
            <span
              key={step}
              className={`text-[9px] font-medium transition-colors ${
                done ? "text-primary" : "text-muted-foreground/40"
              } ${i === currentIdx && !isCancelled ? "text-primary font-bold" : ""}`}
            >
              {stepLabel(step)}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function OrderCard({ order, onReorder }: { order: Order & { track_token?: string | null; vendors?: { store_name: string; slug: string; whatsapp: string; phone: string; prep_time_min: number | null; vertical?: string } | null }; onReorder: (order: Order & { vendors?: { store_name: string; slug: string; whatsapp: string } | null }, vendorSlug: string, vendorWhatsapp: string) => void }) {
  const [countdown, setCountdown] = useState<number | null>(null);

  useEffect(() => {
    if (!order.estimated_minutes || order.status === "completed" || order.status === "cancelled") {
      setCountdown(null);
      return;
    }
    const tick = () => {
      setCountdown(estimatedRemaining(order.estimated_minutes!, order.created_at));
    };
    tick();
    const interval = setInterval(tick, 30000);
    return () => clearInterval(interval);
  }, [order.estimated_minutes, order.status, order.created_at]);

  const vendor = order.vendors;
  const isRetail = vendor?.vertical === "moda" || vendor?.vertical === "comercio";
  const isDone = order.status === "completed" || order.status === "cancelled";
  const phone = vendor?.whatsapp || vendor?.phone || "";

  return (
    <div className={`pv2-card p-4 transition-all ${isDone ? "opacity-70" : ""}`}>
      <div className="flex items-start justify-between mb-2">
        <div>
          <p className="font-medium text-sm">{vendor?.store_name || "Local"}</p>
          <p className="text-[11px] text-muted-foreground/60">{timeAgo(order.created_at)}</p>
        </div>
        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${ORDER_STATUS_COLORS[order.status]}`}>
          {order.status === "ready" ? orderReadyLabel(order) : statusLabel(order.status, isRetail)}
        </span>
      </div>

      {countdown !== null && countdown > 0 && (
        <div className="flex items-center gap-1.5 mb-2 bg-primary/5 rounded-lg px-3 py-1.5">
          <Clock className="h-3.5 w-3.5 flex-shrink-0" />
          <span className="text-xs font-medium text-primary">
            ~{countdown} min restantes
          </span>
        </div>
      )}

      <Timeline status={order.status} method={order.method} isRetail={isRetail} />

      <div className="mt-2 space-y-1">
        {order.items.map((item, i) => (
          <div key={i} className="flex justify-between text-xs">
            <span className="text-muted-foreground">
              {(item as any).unit === "kg"
                ? `${Number(item.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })}kg ${item.name}`
                : `${item.qty}x ${item.name}`}
              {item.modifiers && item.modifiers.length > 0 && (
                <span className="text-muted-foreground/50"> ({item.modifiers.join(", ")})</span>
              )}
            </span>
            <span className="font-medium tabular-nums">${orderLineTotal(item).toLocaleString("es-AR")}</span>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between mt-3 pt-2 border-t border-border">
        <span className="font-bold text-sm">${Number(order.total).toLocaleString("es-AR")}</span>
        <div className="flex items-center gap-3">
          {order.track_token && !isDone && (
            <a
              href={`/seguimiento/${order.track_token}`}
              className="text-[11px] font-medium text-primary hover:underline"
            >
              Seguimiento →
            </a>
          )}
          {phone && !isDone && (
            <a
              href={`https://wa.me/${phone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(`Hola! Quiero consultar por mi pedido ${order.pickup_number != null ? `Nro. ${order.pickup_number}` : `#${order.id.slice(0, 8)}`}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-medium text-green-600 hover:text-green-700"
            >
              Consultar por WhatsApp →
            </a>
          )}
        </div>
      </div>

      {order.notes && (
        <div className="mt-2 bg-warm/30 rounded-lg px-3 py-1.5">
          <p className="flex items-center gap-1 text-[10px] text-muted-foreground/70">
            <NotebookPen className="h-3 w-3 flex-shrink-0" /> {order.notes}
          </p>
        </div>
      )}

      {order.status === "cancelled" && (order as any).cancel_reason && (
        <div className="mt-2 bg-red-50 border border-red-100 rounded-lg px-3 py-1.5">
          <p className="flex items-center gap-1 text-[10px] text-red-600">
            <Ban className="h-3 w-3 flex-shrink-0" /> Motivo de la cancelación: {(order as any).cancel_reason}
          </p>
        </div>
      )}

      {order.status === "completed" && vendor?.slug && (
        <Button
          size="sm"
          variant="outline"
          className="w-full mt-2 text-xs"
          onClick={() => onReorder(order, vendor.slug, vendor.whatsapp)}
        >
          <RotateCcw className="h-3.5 w-3.5" /> Volver a pedir
        </Button>
      )}
    </div>
  );
}

export default function MisPedidosPage() {
  const router = useRouter();
  const { loadOrder } = useCart();
  const [phone, setPhone] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);
  const [reorderConfirm, setReorderConfirm] = useState<{
    order: Order & { vendors?: { store_name: string; slug: string; whatsapp: string } | null };
    vendorSlug: string;
    vendorWhatsapp: string;
  } | null>(null);
  const [authed, setAuthed] = useState<boolean | null>(null);
  // Misma validación de WhatsApp en vivo que el registro/checkout.
  const phoneCheck = phone.trim() ? checkArgPhone(phone) : null;

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => {
        if (!d.user?.id) {
          setAuthed(false);
          return;
        }
        setAuthed(true);
        fetch("/api/orders/mine")
          .then((r) => r.json())
          .then((m) => {
            if (!m.error) {
              setOrders(m.orders || []);
              setSearched(true);
            }
          })
          .catch(() => {});
      })
      .catch(() => setAuthed(false));
  }, []);

  const fetchOrders = useCallback(async (phoneNumber: string) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/orders/track?phone=${encodeURIComponent(phoneNumber)}`);
      const data = await res.json();
      if (data.error) {
        setError(data.error);
        setOrders([]);
      } else {
        setOrders(data.orders || []);
      }
    } catch {
      setError("Error al buscar pedidos");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!searched || !phone) return;

    fetchOrders(phone);
    const interval = setInterval(() => fetchOrders(phone), 15000);
    return () => clearInterval(interval);
  }, [searched, phone, fetchOrders]);

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const clean = toE164(phone);
    if (!clean) {
      setError(phoneCheck?.message || "Ingresá tu celular con código de área (ej: 11 5555 1234)");
      return;
    }
    setError("");
    setPhone(clean);
    setSearched(true);
    fetchOrders(clean);
  }

  function handleReorder(order: Order & { vendors?: { store_name: string; slug: string; whatsapp: string } | null }, vendorSlug: string, vendorWhatsapp: string) {
    setReorderConfirm({ order, vendorSlug, vendorWhatsapp });
  }

  async function confirmReorder() {
    if (!reorderConfirm) return;
    const { order, vendorSlug, vendorWhatsapp } = reorderConfirm;

    // Try to map items to real product IDs from the vendor's current catalog
    let vendorProducts: { id: string; name: string; price: number; promo_price: number | null; pack_size?: number | null }[] = [];
    try {
      const res = await fetch(`/api/vendor/offers?vendor_id=${order.vendor_id}`);
      const data = await res.json();
      vendorProducts = data.products || data.offers || [];
    } catch {}

    const cartItems = order.items.map((item) => {
      const match = vendorProducts.find(
        (p) => p.name.toLowerCase().trim() === item.name.toLowerCase().trim()
      );
      // Pack-aware: si el producto sigue siendo pack, price va por unidad y
      // packPrice lleva el precio del paquete (la línea computa pack-native).
      const packSize = match && (match as any).pack_size >= 2 ? Math.floor(Number((match as any).pack_size)) : 0;
      if (packSize >= 2) {
        const packPrice = match ? (match.promo_price ?? match.price) : item.price;
        return {
          offerId: match!.id,
          variantId: item.variant_id,
          name: item.name,
          price: Number(packPrice) / packSize,
          qty: item.qty,
          modifiers: (item.modifiers || []).map((m) => ({ group: "", label: m, price_mod: 0 })),
          packSize,
          packPrice: Number(packPrice),
          origPrice: Number(match!.price),
          hasPromo: match!.promo_price != null,
        };
      }
      return {
        offerId: match ? match.id : `reorder-${order.id}-${item.name}`,
        variantId: item.variant_id,
        name: item.name,
        price: match ? (match.promo_price ?? match.price) : item.price,
        qty: item.qty,
        modifiers: (item.modifiers || []).map((m) => ({ group: "", label: m, price_mod: 0 })),
        unit: (item as any).unit,
      };
    });

    loadOrder(
      { id: order.vendor_id, slug: vendorSlug, storeName: order.vendors?.store_name || "Local", whatsapp: vendorWhatsapp },
      cartItems
    );
    setReorderConfirm(null);
    router.push(`/tienda/${vendorSlug}`);
  }

  return (
    <main className="pv2 container mx-auto px-4 py-8 max-w-md">
      <h1 className="pv2-title text-3xl mb-1">Mis pedidos</h1>
      <p className="pv2-subtitle text-sm mb-6">
        {authed
          ? "Mostrando los pedidos asociados a tu cuenta."
          : "Ingresá tu número de WhatsApp para ver el estado de tus pedidos."}
      </p>

      {authed === false && (
        <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 mb-6">
          <p className="flex items-center gap-1.5 font-semibold text-sm mb-1">
            <ClipboardList className="h-4 w-4 flex-shrink-0" /> Creá tu cuenta gratis
          </p>
          <p className="pv2-subtitle leading-relaxed mb-3 text-xs">
            Guardá tus favoritos, tus datos de contacto, tu historial de pedidos
            y dejá reseñas en los comercios del barrio.
          </p>
          <Button size="sm" className="pv2-btn pv2-btn-primary w-full" onClick={() => router.push("/registro?next=/mis-pedidos")}>
            Crear mi cuenta
          </Button>
        </div>
      )}

      <form onSubmit={handleSearch} className="space-y-3 mb-6">
        <div>
          <Label htmlFor="phone">Tu número de WhatsApp</Label>
          <div className="flex gap-2 mt-1">
            <Input
              id="phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="11 5555 1234"
              className={`flex-1 ${
                phoneCheck?.invalid
                  ? "border-red-300"
                  : phoneCheck?.ok
                    ? "border-green-400"
                    : ""
              }`}
            />
            <Button type="submit" className="pv2-btn pv2-btn-primary" disabled={loading || !!phoneCheck?.invalid}>
              {loading ? "..." : "Buscar"}
            </Button>
          </div>
          {phoneCheck && (phoneCheck.message || phoneCheck.ok) && (
            <p className={`text-xs mt-1 ${phoneCheck.ok ? "text-green-600" : "text-red-500"}`}>
              {phoneCheck.ok ? `Se buscan pedidos de ${phoneCheck.formatted}` : phoneCheck.message}
            </p>
          )}
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </form>

      {searched && (
        <div className="flex items-center gap-2 mb-4">
          <span className="flex items-center gap-1 text-[10px] text-green-600">
            <span className="h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" />
            Actualización automática
          </span>
          <span className="text-[10px] text-muted-foreground/50">
            {orders.length} pedido{orders.length !== 1 ? "s" : ""}
          </span>
        </div>
      )}

      <div className="space-y-3">
        {orders.map((order) => (
          <OrderCard key={order.id} order={order} onReorder={handleReorder} />
        ))}
      </div>

      {searched && !loading && orders.length === 0 && !error && (
        <div className="text-center py-12">
          <div className="mb-3"><Search className="h-10 w-10 text-primary mx-auto" /></div>
          <p className="pv2-subtitle text-sm">
            No se encontraron pedidos para este número en los últimos 7 días.
          </p>
        </div>
      )}

      <Modal
        open={!!reorderConfirm}
        onClose={() => setReorderConfirm(null)}
        title="Volver a pedir"
        footer={
          <>
            <button
              onClick={() => setReorderConfirm(null)}
              className="pv2-btn pv2-btn-outline flex-1 py-3 text-sm font-medium"
            >
              Cancelar
            </button>
            <button
              onClick={confirmReorder}
              className="pv2-btn pv2-btn-primary flex-1 py-3 text-sm"
            >
              Agregar al carrito
            </button>
          </>
        }
      >
      <div className="space-y-3">
        <p className="pv2-subtitle text-sm">
          Se reemplazará tu carrito actual con los items de este pedido.
        </p>
        {reorderConfirm && (
          <div className="space-y-1.5">
            {reorderConfirm.order.items.map((item, i) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="text-muted-foreground">
                  {(item as any).unit === "kg"
                    ? `${Number(item.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })}kg ${item.name}`
                    : `${item.qty}x ${item.name}`}
                </span>
                <span className="font-medium tabular-nums">
                  ${orderLineTotal(item).toLocaleString("es-AR")}
                </span>
              </div>
            ))}
            {Number((reorderConfirm.order as any)?.giftcard_discount) > 0 && (
              <div className="flex justify-between text-xs text-muted-foreground">
                <span className="flex items-center gap-1"><Gift className="h-3.5 w-3.5 flex-shrink-0" /> Giftcard</span>
                <span>−${Number((reorderConfirm.order as any).giftcard_discount).toLocaleString("es-AR")}</span>
              </div>
            )}
          </div>
        )}
        <div className="border-t border-border pt-2 flex justify-between font-bold text-sm">
          <span>Total</span>
          <span>${reorderConfirm ? Number(reorderConfirm.order.total).toLocaleString("es-AR") : "0"}</span>
        </div>
      </div>
    </Modal>
    </main>
  );
}
