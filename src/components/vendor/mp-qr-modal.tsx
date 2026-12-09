"use client";

/**
 * MpQrModal — pantalla de cobro con QR de Mercado Pago (Mostrador).
 *
 * Pantalla de cobro grande (patrón Square/MP Point): monto protagonista,
 * logo del comercio, QR grande en tarjeta con marco de escaneo, pasos
 * numerados y estado en vivo mientras se espera el pago (transcurrido +
 * cuenta regresiva hasta que vence el QR). Al acreditar: confirmación
 * prominente con botón "Nueva venta".
 *
 * Sin cambios de fondo: genera el QR vía POST /api/vendor/mp-qr y acredita
 * por polling a GET /api/vendor/mp-qr/[id] (la acreditación real también
 * puede venir por webhook del servidor).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  Loader2,
  QrCode,
  Smartphone,
  Store,
  Timer,
  TimerOff,
} from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { ProductImage } from "@/components/product-image";

type Props = {
  open: boolean;
  onClose: () => void;
  amount: number;
  orderId?: string | null;
  concept?: string;
  isDirect?: boolean;
  fiscalAutoEmit?: boolean;
  onPaid?: (qrId: string) => void;
  /** Logo/nombre del comercio para el encabezado de la pantalla de cobro. */
  storeName?: string | null;
  storeLogo?: string | null;
};

function fmtDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function MpQrModal({
  open,
  onClose,
  amount,
  orderId,
  concept,
  isDirect,
  fiscalAutoEmit,
  onPaid,
  storeName,
  storeLogo,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrId, setQrId] = useState<string | null>(null);
  const [status, setStatus] = useState<"pending" | "paid" | "expired" | "cancelled">("pending");
  const [paid, setPaid] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const openedAtRef = useRef<number>(Date.now());
  const genSeqRef = useRef(0);
  const isPreview = typeof window !== "undefined" && (window.location.search.includes("preview=") || window.location.search.includes("token="));

  const generateQr = useCallback(async () => {
    const seq = ++genSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/vendor/mp-qr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: orderId || null, amount, concept: concept || null, isDirect: isDirect === true }),
      });
      const data = await res.json().catch(() => ({}));
      if (seq !== genSeqRef.current) return; // respuesta vieja (hubo regeneración/cierre)
      if (!res.ok) throw new Error(data?.error || "No se pudo generar el QR");
      setQrImage(data.qrImage || null);
      setQrId(data.id || null);
      setExpiresAt(data.expiresAt || null);
      setStatus("pending");
      openedAtRef.current = Date.now();
      setNowTick(Date.now());
    } catch (e: any) {
      if (seq !== genSeqRef.current) return;
      setError(e?.message || "Error");
    } finally {
      if (seq === genSeqRef.current) setLoading(false);
    }
  }, [amount, orderId, concept, isDirect]);

  useEffect(() => {
    if (!open) {
      genSeqRef.current++;
      setQrImage(null);
      setQrId(null);
      setStatus("pending");
      setPaid(false);
      setError(null);
      setExpiresAt(null);
      return;
    }
    openedAtRef.current = Date.now();
    setNowTick(Date.now());
    void generateQr();
  }, [open, generateQr]);

  // Cuenta regresiva / tiempo transcurrido (1 s) mientras espera el pago.
  useEffect(() => {
    if (!open || paid) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open, paid]);

  // Polling de estado.
  useEffect(() => {
    if (!open || !qrId || paid) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/vendor/mp-qr/${qrId}`);
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        if (data.status === "paid") {
          setPaid(true);
          setStatus("paid");
          onPaid?.(qrId);
          clearInterval(timer);
        } else if (data.status === "expired" || data.status === "cancelled") {
          setStatus(data.status);
          clearInterval(timer);
        }
      } catch {
        /* ignorar */
      }
    }, 3000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [open, qrId, paid, onPaid]);

  const remainingMs = expiresAt && !paid ? new Date(expiresAt).getTime() - nowTick : null;
  const elapsedMs = Math.max(0, nowTick - openedAtRef.current);
  const expiredLocally = !paid && remainingMs != null && remainingMs <= 0 && !!qrImage;
  const showExpired = !paid && (expiredLocally || status === "expired" || status === "cancelled");

  function regenerate() {
    setQrImage(null);
    setQrId(null);
    setExpiresAt(null);
    setError(null);
    setStatus("pending");
    setPaid(false);
    openedAtRef.current = Date.now();
    setNowTick(Date.now());
    void generateQr();
  }

  const amountLabel = `$${amount.toLocaleString("es-AR")}`;
  const brandName = storeName || concept || "Pago con QR";

  return (
    <Modal open={open} onClose={onClose} title="Cobrar con QR de Mercado Pago" size="lg">
      <div className="-my-2 text-center">
        {paid ? (
          <div className="space-y-2 py-1" role="status" aria-live="polite">
            <div className="relative mx-auto flex h-20 w-20 items-center justify-center">
              <span className="absolute inset-0 rounded-full border-2 border-[var(--ts-success)]/50 motion-safe:animate-pulse-ring" aria-hidden />
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--ts-success)]/15 motion-safe:animate-bounce-in">
                <CheckCircle2 className="h-9 w-9 text-[var(--ts-success)]" aria-hidden />
              </span>
            </div>
            <h3 className="font-display text-2xl font-bold sm:text-3xl">¡Pago acreditado!</h3>
            <p className="font-display text-4xl font-bold tabular-nums sm:text-5xl">{amountLabel}</p>
            <p className="text-sm text-muted-foreground">
              Venta registrada · Mercado Pago{concept ? ` · ${concept}` : ""}
            </p>
            {fiscalAutoEmit && (
              <p className="text-xs text-muted-foreground">Emitiendo comprobante…</p>
            )}
            <div className="pt-2">
              <Button type="button" className="w-full sm:w-auto sm:px-10" onClick={onClose}>
                Nueva venta
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {/* Marca + monto protagonista */}
            <div className="space-y-1">
              <div className="flex items-center justify-center gap-2">
                {storeLogo ? (
                  <ProductImage src={storeLogo} name={brandName} alt={brandName} className="h-9 w-9 shrink-0 rounded-full object-cover" />
                ) : (
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted" aria-hidden>
                    <Store className="h-4 w-4 text-muted-foreground" />
                  </span>
                )}
                <p className="max-w-[260px] truncate text-sm font-semibold">{brandName}</p>
              </div>
              <p className="font-display text-4xl font-bold leading-none tabular-nums sm:text-5xl">{amountLabel}</p>
              {concept && concept !== brandName && (
                <p className="truncate text-[11px] text-muted-foreground">{concept}</p>
              )}
            </div>

            {loading && !qrImage ? (
              <div className="space-y-3 py-2" role="status" aria-label="Generando QR">
                <div className="bg-skeleton mx-auto aspect-square w-[min(72vw,320px,32vh)] rounded-3xl" style={{ width: "min(72vw, 320px, 32dvh)" }} aria-hidden />
                <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Generando QR…
                </p>
              </div>
            ) : error && !qrImage ? (
              <div className="space-y-3 py-2">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--ts-danger)]/10" aria-hidden>
                  <AlertTriangle className="h-8 w-8 text-[var(--ts-danger)]" />
                </div>
                <p className="text-sm font-medium text-[var(--ts-danger)]">{error}</p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button type="button" onClick={regenerate}>Reintentar</Button>
                  <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
                </div>
              </div>
            ) : showExpired ? (
              <div className="space-y-3 py-2" role="status">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--ts-warning)]/15" aria-hidden>
                  <TimerOff className="h-8 w-8 text-[var(--ts-warning)]" />
                </div>
                <h3 className="font-display text-2xl font-bold">Este QR venció</h3>
                <p className="text-sm text-muted-foreground">Generá uno nuevo para seguir cobrando esta venta.</p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button type="button" onClick={regenerate}>Generar nuevo QR</Button>
                  <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
                </div>
              </div>
            ) : qrImage ? (
              <div className="space-y-2">
                {/* QR con marco de escaneo. El alto manda: 32dvh garantiza que
                    todo el contenido entre en el 90vh del Modal sin scroll. */}
                <div className="relative mx-auto w-fit" role="img" aria-label={`QR de Mercado Pago por ${amountLabel}`}>
                  <span className="pointer-events-none absolute inset-0 rounded-3xl border-2 border-dashed border-[var(--color-primary)]/40" aria-hidden />
                  <span className="pointer-events-none absolute -left-1 -top-1 h-8 w-8 rounded-tl-3xl border-l-4 border-t-4 border-[var(--color-primary)]" aria-hidden />
                  <span className="pointer-events-none absolute -right-1 -top-1 h-8 w-8 rounded-tr-3xl border-r-4 border-t-4 border-[var(--color-primary)]" aria-hidden />
                  <span className="pointer-events-none absolute -bottom-1 -left-1 h-8 w-8 rounded-bl-3xl border-b-4 border-l-4 border-[var(--color-primary)]" aria-hidden />
                  <span className="pointer-events-none absolute -bottom-1 -right-1 h-8 w-8 rounded-br-3xl border-b-4 border-r-4 border-[var(--color-primary)]" aria-hidden />
                  <img
                    src={qrImage}
                    alt={`QR de Mercado Pago por ${amountLabel}`}
                    className="relative h-auto w-[min(72vw,320px,32vh)] rounded-3xl bg-white p-2.5 shadow-lg"
                    style={{ width: "min(72vw, 320px, 32dvh)" }}
                    width={320}
                    height={320}
                  />
                </div>

                {/* Pasos en una línea (compacto: el modal no debe scrollear) */}
                <ol className="mx-auto flex max-w-md flex-wrap items-center justify-center gap-x-4 gap-y-1">
                  {[
                    { icon: Smartphone, label: "Abrí tu billetera" },
                    { icon: QrCode, label: "Escaneá el QR" },
                    { icon: BadgeCheck, label: "Confirmá el pago" },
                  ].map((step, idx) => (
                    <li key={step.label} className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)]/10 text-[var(--color-primary)]" aria-hidden>
                        <step.icon className="h-3.5 w-3.5" />
                      </span>
                      <span>
                        <span className="font-bold text-foreground">{idx + 1}. </span>
                        {step.label}
                      </span>
                    </li>
                  ))}
                </ol>

                {/* Estado en vivo + cuenta regresiva + cancelar en una fila */}
                <div className="flex flex-wrap items-center justify-center gap-2" role="status" aria-live="polite">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-primary)]/10 px-3 py-1 text-[11px] font-semibold text-[var(--color-primary)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--color-primary)] motion-safe:animate-pulse" aria-hidden />
                    Esperando pago…
                    <span className="tabular-nums opacity-80">{fmtDuration(elapsedMs)}</span>
                  </span>
                  {remainingMs != null && remainingMs > 0 && (
                    <span className={`inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-[11px] tabular-nums ${remainingMs < 60_000 ? "font-semibold text-[var(--ts-warning)]" : "text-muted-foreground"}`}>
                      <Timer className="h-3.5 w-3.5" aria-hidden />
                      Vence en {fmtDuration(remainingMs)}
                    </span>
                  )}
                  {isPreview && qrId && (
                    <button
                      onClick={async () => {
                        try {
                          const res = await fetch(`/api/vendor/mp-qr/${qrId}?simulate=1`);
                          const data = await res.json();
                          if (data.status === "paid") {
                            setPaid(true);
                            setStatus("paid");
                            onPaid?.(qrId);
                          }
                        } catch { /* ignorar */ }
                      }}
                      className="h-7 rounded-lg bg-green-600 px-2.5 text-[11px] font-medium text-white hover:bg-green-700"
                    >
                      ✅ Simular pago exitoso (preview)
                    </button>
                  )}
                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2.5 text-xs" onClick={onClose}>
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Modal>
  );
}
