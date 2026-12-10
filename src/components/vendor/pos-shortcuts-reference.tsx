"use client";

/**
 * PosShortcutsReference — referencia de teclas rápidas de "Mostrador POS".
 * Netamente informativa: dos líneas parejas (6 + 6) que ocupan todo el ancho
 * del bloque de ítems del ticket, pegadas a los paneles de Descuento y Monto.
 * Las tarjetas de productos siguen intactas en la vista clásica.
 *
 * Colores: tokens del tema (`--color-primary`, `--ts-success`, `--
 * ts-warning`, `--ts-danger`, `--color-muted-foreground`), nunca hex duro.
 */

export type ShortcutActionId =
  | "cobrar"
  | "descuento"
  | "monto"
  | "precio"
  | "quitar"
  | "fiscal"
  | "restablecer"
  | "balanza"
  | "buscar"
  | "qty-inc"
  | "qty-dec"
  | "subir"
  | "bajar";

type Shortcut = {
  keys: string[];
  label: string;
  tone: "primary" | "success" | "warning" | "danger" | "neutral";
  /** Si hay onAction, la tecla es un botón que dispara esta acción. */
  action?: ShortcutActionId;
  /** Acciones por tecla (entradas con dos teclas, ej. ↑↓): null = solo referencia. */
  actions?: Array<ShortcutActionId | null>;
};

// Orden pensado para partir en dos líneas parejas (6 + 6):
// primera línea = lo de la venta, segunda = navegación y cantidades.
// F8 no figura: en POS el comprobante fiscal se elige dentro del modal de cobro.
const SHORTCUTS: Shortcut[] = [
  { keys: ["F2"], label: "Cobrar", tone: "success", action: "cobrar" },
  { keys: ["F3"], label: "Descuento", tone: "warning", action: "descuento" },
  { keys: ["F4"], label: "Monto", tone: "warning", action: "monto" },
  { keys: ["F5"], label: "Precio", tone: "primary", action: "precio" },
  { keys: ["Supr"], label: "Quitar", tone: "danger", action: "quitar" },
  { keys: ["F9×2"], label: "Reset", tone: "danger", action: "restablecer" },
  { keys: ["Espacio"], label: "Balanza", tone: "success", action: "balanza" },
  { keys: ["Enter"], label: "Buscar", tone: "primary", action: "buscar" },
  { keys: ["+"], label: "Cantidad", tone: "warning", action: "qty-inc" },
  { keys: ["−"], label: "Cantidad", tone: "warning", action: "qty-dec" },
  { keys: ["↑"], label: "Fila ant.", tone: "neutral", action: "subir" },
  { keys: ["↓"], label: "Fila sig.", tone: "neutral", action: "bajar" },
];

const ROWS: Shortcut[][] = [SHORTCUTS.slice(0, 6), SHORTCUTS.slice(6)];

const KEY_TONE: Record<Shortcut["tone"], string> = {
  primary: "border-[var(--color-primary)]/40 bg-[var(--color-primary)]/10 text-[var(--color-primary)]",
  success: "border-[var(--ts-success)]/40 bg-[var(--ts-success)]/10 text-[var(--ts-success)]",
  warning: "border-[var(--ts-warning)]/40 bg-[var(--ts-warning)]/10 text-[var(--ts-warning)]",
  danger: "border-[var(--ts-danger)]/40 bg-[var(--ts-danger)]/10 text-[var(--ts-danger)]",
  neutral: "border-border bg-muted text-muted-foreground",
};

export function PosShortcutsReference({ onAction }: { onAction?: (action: ShortcutActionId) => void } = {}) {
  const chip = (s: Shortcut, k: string, idx: number, act?: ShortcutActionId | null) => {
    const cls = `rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${KEY_TONE[s.tone]}`;
    if (act && onAction) {
      return (
        <button
          key={`${k}-${idx}`}
          type="button"
          onClick={() => onAction(act)}
          className={`${cls} cursor-pointer hover:brightness-95`}
          aria-label={`${s.label} (${k})`}
        >
          {k}
        </button>
      );
    }
    return (
      <kbd key={`${k}-${idx}`} className={cls}>
        {k}
      </kbd>
    );
  };

  const entry = (s: Shortcut) => {
    const content = (
      <>
        <span className="flex shrink-0 items-center gap-0.5">
          {s.keys.map((k, idx) => chip(s, k, idx, s.actions ? s.actions[idx] : null))}
        </span>
        <span className="truncate">{s.label}</span>
      </>
    );
    if (s.action && onAction) {
      return (
        <button
          key={`${s.label}-${s.keys.join("+")}`}
          type="button"
          onClick={() => onAction(s.action!)}
          className="inline-flex min-w-0 items-center gap-1 rounded text-left hover:text-foreground"
        >
          {content}
        </button>
      );
    }
    return (
      <span key={`${s.label}-${s.keys.join("+")}`} className="inline-flex min-w-0 items-center gap-1">
        {content}
      </span>
    );
  };

  return (
    <section
      aria-label="Referencia de teclas rápidas"
      title="Las teclas F funcionan siempre; en notebooks, si hacen brillo o volumen, usá Fn."
      className="space-y-1 text-[11px] leading-tight text-muted-foreground"
    >
      {ROWS.map((row, rowIdx) => (
        <div
          key={rowIdx}
          className="grid grid-cols-2 items-center gap-x-3 gap-y-1 sm:grid-cols-3 xl:grid-cols-6"
        >
          {row.map(entry)}
        </div>
      ))}
    </section>
  );
}
