"use client";

/**
 * PosView — vista "Mostrador POS" densa/visual dentro del área de contenido
 * del dashboard (la navegación lateral y la barra superior siguen siendo
 * las del sitio, idénticas a la vista clásica). Interpretación del
 * prototipo v2 sin cambiar el shell: buscador arriba de la columna
 * izquierda, ticket en una sola tarjeta (header + líneas), teclas rápidas,
 * descuento/monto manual abajo a la izquierda y el panel de cobro
 * (cliente, total, tipo de venta, forma de pago, botones) a la derecha.
 * Reutiliza los mismos estados/handlers de `Mostrador`.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PosItemGrid, type PosLineItem } from "@/components/vendor/pos-item-grid";

export type PosSale = {
  storeName: string | null;
  storeLogo: string | null;
  /** La pestaña está visible: re-mide al volver y no mide oculto. */
  active?: boolean;
  /** Switch Clásico/POS, va en el header del ticket (reemplaza al logo). */
  viewSwitch?: ReactNode;
  caja: { active: boolean; openedAt?: string | null; openedByName?: string | null; disponible?: number | null; requireOpenShift?: boolean } | null;
  cashierName: string | null;
  online: boolean;
  pendingSync: number;
  pendingPrints: number;
  items: PosLineItem[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  keyOf: (i: PosLineItem) => string;
  codeOf: (i: PosLineItem) => string;
  imageOf?: (i: PosLineItem) => string | null;
  onQtyDelta: (key: string, delta: number) => void;
  onKg: (key: string, kg: number) => void;
  onPesar?: (key: string) => void;
  onRemove: (key: string) => void;
  kgReading?: boolean;
  onDiscount: () => void;
  onChangeQty: () => void;
  /** Cobro QR de Mercado Pago (mismo flujo diferido que el botón del pie). */
  onChargeQr?: () => void;
  showQr?: boolean;
  qrDisabled?: boolean;
  /** Facturación armada (check Facturar + fiscal listo): badge FACTURA C en el header. */
  fiscalArmed?: boolean;
  /** Buscador/escáner sobre el ticket (columna izquierda, como el prototipo). */
  searchSlot?: ReactNode;
  /** Resultados de búsqueda; vacío cuando no se está buscando. */
  scanAndCommandSlot: ReactNode;
  /** Teclas rápidas: van en el pie, arriba de la barra de estado. */
  shortcutsSlot?: ReactNode;
  saleDetailsFields: ReactNode;
  orderFooter: ReactNode;
};

function money(n: number | null | undefined) {
  return `$${(Number(n || 0)).toLocaleString("es-AR")}`;
}

export function PosView(s: PosSale) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const active = s.active !== false;

  // El POS ocupa exactamente lo que queda de pantalla debajo de la barra del
  // sitio. Se mide contra el viewport en vez de adivinar con un calc fijo y
  // se re-mide al volver a la pestaña (el dashboard lo deja montado y oculto).
  // El bloqueo del scroll de página lo maneja `Mostrador`, atado a `active`.
  useLayoutEffect(() => {
    if (!active) return;
    const measure = () => {
      const el = rootRef.current;
      if (!el || el.getBoundingClientRect().width === 0) return;
      const top = el.getBoundingClientRect().top;
      const available = window.innerHeight - top - 8;
      setHeight(Math.max(360, Math.round(available)));
    };
    window.scrollTo({ top: 0 });
    measure();
    // Segunda pasada tras fuentes/estilos del primer pintado.
    const t = window.setTimeout(measure, 300);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("resize", measure);
    };
  }, [active]);

  return (
    <div
      ref={rootRef}
      style={height ? { height } : undefined}
      className="flex h-[calc(100vh-7rem)] min-h-[420px] flex-col gap-3 overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 md:flex-row">
        <section className="flex min-h-0 min-w-0 basis-[42%] flex-col gap-2 md:flex-[6] xl:flex-[7]">
          {s.searchSlot}

          {/* Ticket en una sola tarjeta: header (switch/nombre/caja) + líneas */}
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                {s.viewSwitch}
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="truncate text-sm font-semibold">{s.storeName || "Mostrador"}</p>
                    {s.fiscalArmed && (
                      <span className="flex-shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold tracking-wide text-primary">FACTURA C</span>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">
                    Caja:{" "}
                    {s.caja?.active
                      ? `abierta${s.caja.openedByName ? ` · ${s.caja.openedByName}` : ""}${s.caja.disponible != null ? ` · disp. ${money(s.caja.disponible)}` : ""}`
                      : s.caja?.requireOpenShift
                        ? "cerrada"
                        : "—"}
                    {" · "}Cajero: {s.cashierName || "—"}
                  </p>
                </div>
              </div>
              {s.showQr && s.onChargeQr && (
                <button
                  type="button"
                  onClick={s.onChargeQr}
                  disabled={s.qrDisabled}
                  className="h-9 flex-shrink-0 rounded-full border border-border bg-background px-3.5 text-[13px] font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                  title="Crear la venta y mostrar el QR de Mercado Pago para que el cliente pague"
                >
                  💳 Cobrar QR
                </button>
              )}
            </div>
            <PosItemGrid
              items={s.items}
              selectedKey={s.selectedKey}
              keyOf={s.keyOf}
              codeOf={s.codeOf}
              imageOf={s.imageOf}
              onSelect={s.onSelect}
              onQtyDelta={s.onQtyDelta}
              onKg={s.onKg}
              onPesar={s.onPesar}
              onRemove={(key) => s.onRemove(key)}
              kgReading={s.kgReading}
            />
          </div>

          <div className="max-h-60 min-h-0 shrink-0 overflow-auto">{s.scanAndCommandSlot}</div>

          {/* Pie de la columna del ticket (mismo ancho que la sección):
              teclas rápidas arriba y la barra de estado debajo. */}
          <div className="shrink-0 rounded-xl border border-border bg-card px-2.5 py-1.5 text-[11px] text-muted-foreground">
            {s.shortcutsSlot && <div className="hidden border-b border-border pb-1 md:block">{s.shortcutsSlot}</div>}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span>Caja: {s.caja?.active ? "abierta" : s.caja?.requireOpenShift ? "cerrada" : "—"}</span>
              <span>Cajero: {s.cashierName || "—"}</span>
              <span>{s.online ? "🟢 En línea" : "🔴 Sin conexión"}{s.pendingSync > 0 ? ` · ${s.pendingSync} pend.` : ""}{s.pendingPrints > 0 ? ` · ${s.pendingPrints} impr.` : ""}</span>
            </div>
          </div>
        </section>

        {/* Columna de cobro: llega hasta el fondo del panel (sin pie
            debajo) y el bloque de total se queda con el alto libre. */}
        <aside className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5 md:flex-[4] xl:flex-[3]">
          <div className="shrink-0 rounded-xl border border-border bg-card p-3">{s.saleDetailsFields}</div>
          <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-border bg-card p-2">{s.orderFooter}</div>
        </aside>
      </div>
    </div>
  );
}
