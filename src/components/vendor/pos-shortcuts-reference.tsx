"use client";

/**
 * PosShortcutsReference — referencia de teclas rápidas de "Mostrador POS".
 * Reemplaza la grilla de tarjetas de productos en la vista POS (las tarjetas
 * siguen intactas en la vista clásica). Stateles: no agrega funcionalidad,
 * solo hace visible lo que ya hace el teclado del Mostrador.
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
  /** Si hay onAction, la fila es un botón que dispara esta acción. */
  action?: ShortcutActionId;
  /** Acciones por tecla (filas con dos teclas, ej. +/−): null = solo referencia. */
  actions?: Array<ShortcutActionId | null>;
};

const SHORTCUTS: Shortcut[] = [
  { keys: ["F2"], label: "Cobrar", tone: "success", action: "cobrar" },
  { keys: ["F3"], label: "Descuento", tone: "warning", action: "descuento" },
  { keys: ["F4"], label: "Monto manual ($ + Enter agrega)", tone: "warning", action: "monto" },
  { keys: ["F5"], label: "Ver precio", tone: "primary", action: "precio" },
  { keys: ["Supr"], label: "Quitar último ítem", tone: "danger", action: "quitar" },
  { keys: ["F8"], label: "Con comprobante fiscal", tone: "success", action: "fiscal" },
  { keys: ["F9", "F9"], label: "Restablecer venta", tone: "danger", action: "restablecer" },
  { keys: ["Espacio"], label: "Balanza (desde cualquier lado)", tone: "success", action: "balanza" },
  { keys: ["Enter"], label: "Código / buscar", tone: "primary", action: "buscar" },
  { keys: ["+", "−"], label: "Cantidad", tone: "warning", actions: ["qty-inc", "qty-dec"] },
  { keys: ["↑", "↓"], label: "Fila activa", tone: "neutral", actions: ["subir", "bajar"] },
];

const KEY_TONE: Record<Shortcut["tone"], string> = {
  primary: "border-[var(--color-primary)]/40 bg-[var(--color-primary)]/10 text-[var(--color-primary)]",
  success: "border-[var(--ts-success)]/40 bg-[var(--ts-success)]/10 text-[var(--ts-success)]",
  warning: "border-[var(--ts-warning)]/40 bg-[var(--ts-warning)]/10 text-[var(--ts-warning)]",
  danger: "border-[var(--ts-danger)]/40 bg-[var(--ts-danger)]/10 text-[var(--ts-danger)]",
  neutral: "border-border bg-muted text-muted-foreground",
};

export function PosShortcutsReference({ onAction }: { onAction?: (action: ShortcutActionId) => void } = {}) {
  return (
    <section
      className="rounded-xl border border-border bg-card p-3"
      aria-label="Referencia de teclas rápidas"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold">Teclas rápidas</h3>
        <span className="text-[10px] text-muted-foreground">Teclado + táctil</span>
      </div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {SHORTCUTS.map((s) => {
          const rowClass = "flex min-h-9 items-center justify-between gap-2 rounded-lg border border-border bg-background/40 px-2 py-1.5";
          const keyChip = (k: string, idx: number, act?: ShortcutActionId | null) => {
            const cls = `min-w-6 rounded-md border px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold ${KEY_TONE[s.tone]}`;
            if (act && onAction) {
              return (
                <button
                  key={`${k}-${idx}`}
                  type="button"
                  onClick={() => onAction(act)}
                  className={`${cls} cursor-pointer transition-transform hover:scale-105 active:scale-95`}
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
          const chips = (
            <span className="flex flex-shrink-0 items-center gap-1">
              {s.keys.map((k, idx) => keyChip(k, idx, s.actions ? s.actions[idx] : null))}
            </span>
          );
          if (s.action && onAction) {
            return (
              <button
                key={`${s.label}-${s.keys.join("+")}`}
                type="button"
                onClick={() => onAction(s.action!)}
                className={`${rowClass} w-full cursor-pointer text-left transition-colors hover:border-primary/40 active:bg-muted`}
              >
                <span className="min-w-0 truncate text-[11px] text-foreground/90">{s.label}</span>
                {chips}
              </button>
            );
          }
          return (
            <div key={`${s.label}-${s.keys.join("+")}`} className={rowClass}>
              <span className="min-w-0 truncate text-[11px] text-foreground/90">{s.label}</span>
              {chips}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
        Las teclas F (F2–F9) funcionan siempre, incluso con el cursor en el
        buscador. Supr, +, − y las flechas no se disparan mientras escribís en
        un campo, y ningún atajo se dispara con un modal abierto. En notebooks,
        si F2–F9 hacen brillo o volumen, usá Fn o activá FnLock.
      </p>
    </section>
  );
}
