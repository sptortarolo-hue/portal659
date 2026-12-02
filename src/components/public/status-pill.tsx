import { openStatusText } from "@/lib/open-hours";

/**
 * Pill de estado de atención (Abierto / Cerrado) con punto de color.
 * `null` = sin horario configurado → no se renderiza nada (igual que antes).
 */
export function StatusPill({
  open,
  className = "",
  overlay = false,
}: {
  open: boolean | null;
  className?: string;
  /** Posición absoluta sobre una foto (badge de tarjeta). */
  overlay?: boolean;
}) {
  if (open === null) return null;
  return (
    <span
      className={`pv2-status ${open ? "pv2-status-open" : "pv2-status-closed"} ${
        overlay ? "absolute right-3 top-3 z-10" : ""
      } ${className}`}
    >
      <span className="pv2-status-dot" aria-hidden="true" />
      {openStatusText(open)}
    </span>
  );
}
