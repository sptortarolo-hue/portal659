"use client";

/**
 * PosPayModal — modal de cobro de la vista POS: el lugar donde se elige el
 * medio de pago, se carga el efectivo/vuelto o el pago combinado, se
 * aplica giftcard y se decide si la venta lleva Factura C. El panel solo
 * abre el modal ("Cobrar" / F2) y muestra monto manual + descuento.
 *
 * Shell presentacional: toda la lógica (estados, validaciones, cobro e
 * impresión) sigue viviendo en `Mostrador`; acá solo se compone el layout.
 */
import type { ReactNode } from "react";
import { Modal } from "@/components/ui/modal";

export function PosPayModal({
  open,
  onClose,
  total,
  meta,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  total: number;
  /** Línea chica bajo el total (ítems, tipo de venta, descuento aplicado). */
  meta?: ReactNode;
  /** Medios de pago y sus sub-flujos (efectivo, combinado, fiscal…). */
  children: ReactNode;
  /** Botones de confirmación / cancelación. */
  footer: ReactNode;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Cobrar" size="lg" zIndex={75}>
      <div className="space-y-3">
        <div className="rounded-xl border border-border bg-background/60 px-3 py-2.5">
          <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
            Total a cobrar
          </p>
          <p className="font-display text-[46px] font-bold leading-none tabular-nums">
            ${total.toLocaleString("es-AR")}
          </p>
          {meta}
        </div>
        {children}
      </div>
      {footer}
    </Modal>
  );
}
