"use client";

import {
  MOSTRADOR_VIEW_LABEL,
  MOSTRADOR_VIEW_SHORT,
  MOSTRADOR_VIEWS,
  type MostradorView,
} from "@/lib/mostrador-view";

/**
 * Switch para elegir la vista de Mostrador.
 * `classic` = Mostrador clásico (default, sin cambios).
 * `pos`     = Mostrador POS (densa/visual + atajos).
 */
export function MostradorViewSwitch({
  view,
  onChange,
}: {
  view: MostradorView;
  onChange: (v: MostradorView) => void;
}) {
  return (
    <div
      className="inline-flex items-center rounded-lg border border-border bg-card p-0.5"
      role="group"
      aria-label="Vista de Mostrador"
    >
      {MOSTRADOR_VIEWS.map((v) => {
        const active = view === v;
        return (
          <button
            key={v}
            type="button"
            onClick={() => onChange(v)}
            aria-pressed={active}
            title={MOSTRADOR_VIEW_LABEL[v]}
            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {MOSTRADOR_VIEW_SHORT[v]}
          </button>
        );
      })}
    </div>
  );
}
