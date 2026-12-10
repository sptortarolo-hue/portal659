"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Input } from "@/components/ui/input";
import { normSearch, searchTokens } from "@/lib/search-match";

// ---------------------------------------------------------------------------
// Buscador con sugerencias "a medida que escribís": reemplaza a los <select>
// con miles de opciones (insumos, productos, variantes, proveedores, listas).
// Los datos ya están en memoria en el panel: no hay API nueva ni migración.
//
// - Filtro por tokens, insensible a tildes/mayúsculas (normSearch/searchTokens).
// - Primero los que EMPIEZAN con lo escrito, después los que lo contienen.
// - Teclado: ↓/↑ mueven, Enter elige (sin recargar el formulario), Esc cierra.
// - Elegido: el input muestra el nombre y una ✕ para volver a "sin elegir".
// - La lista se dibuja con portal y posición fija: los <select> normales se
//   recortan dentro de cards con overflow y del modal de alta rápida.
// ---------------------------------------------------------------------------

/** Fila del buscador: el `hay` (texto normalizado) se precalcula UNA vez. */
export type ItemRow = { id: string; label: string; hint?: string; hay: string };

/** Sugerencias visibles a la vez (con miles de ítems no sirve dibujar más). */
export const ITEM_PICKER_LIMIT = 25;
/** Alto máximo de la lista antes de scrollear. */
const LIST_MAX_H = 240;
/** Por encima del overlay del Modal (z-50) para que no quede tapada. */
export const ITEM_PICKER_Z = 60;

/** Arma las filas con su texto buscable. Se llama una sola vez por lista. */
export function buildItemRows<T>(
  items: T[],
  toRow: (item: T) => { id: string; label: string; hint?: string; extraHay?: string }
): ItemRow[] {
  return items.map((it) => {
    const r = toRow(it);
    return {
      id: r.id,
      label: r.label,
      hint: r.hint,
      hay: normSearch(`${r.label} ${r.hint ?? ""} ${r.extraHay ?? ""}`),
    };
  });
}

/**
 * Cierre del buscador que está abierto: al enfocar otro buscador, el anterior
 * se cierra (si no, quedaban dos listas flotando a la vez).
 */
let activeCloser: (() => void) | null = null;

/** Resalta dentro del label la parte que coincide con lo escrito. */
function highlight(label: string, q: string) {
  const raw = q.trim();
  if (!raw) return label;
  const i = label.toLowerCase().indexOf(raw.toLowerCase());
  if (i < 0) return label;
  return (
    <>
      {label.slice(0, i)}
      <mark className="rounded bg-primary/20 text-foreground">{label.slice(i, i + raw.length)}</mark>
      {label.slice(i + raw.length)}
    </>
  );
}

export function ItemPicker({
  rows,
  value,
  onChange,
  placeholder = "Buscar…",
  disabled = false,
  className,
  ariaLabel,
  /** Texto bajo la lista (p. ej. cuántos hay en total). */
  footerHint,
  /** Aviso cuando no hay coincidencias: empuja al alta con el ＋ de al lado. */
  emptyHint = "Sin coincidencias",
}: {
  rows: ItemRow[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  footerHint?: string;
  emptyHint?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = `item-picker-${useId()}`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number; maxH: number } | null>(null);

  const selected = useMemo(() => rows.find((r) => r.id === value) ?? null, [rows, value]);

  const filtered = useMemo(() => {
    const tokens = searchTokens(query);
    if (tokens.length === 0) {
      return { head: rows.slice(0, ITEM_PICKER_LIMIT), rest: Math.max(0, rows.length - ITEM_PICKER_LIMIT), total: rows.length };
    }
    const first = tokens[0];
    const starts: ItemRow[] = [];
    const inside: ItemRow[] = [];
    for (const r of rows) {
      if (!tokens.every((t) => r.hay.includes(t))) continue;
      (r.hay.startsWith(first) ? starts : inside).push(r);
    }
    const all = starts.concat(inside);
    return { head: all.slice(0, ITEM_PICKER_LIMIT), rest: Math.max(0, all.length - ITEM_PICKER_LIMIT), total: all.length };
  }, [rows, query]);

  // Al cambiar lo escrito, la sugerencia activa vuelve a la primera.
  useEffect(() => {
    setActive(0);
  }, [query]);

  // Posición de la lista: debajo del input, o arriba si no entra. Se recalcula
  // al abrir y al scrollear/resizear (la página del panel scrola mucho).
  const place = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const useBelow = below >= 160 || below >= above;
    const maxH = Math.max(80, Math.min(LIST_MAX_H, useBelow ? below : above));
    setCoords({
      top: useBelow ? rect.bottom + 4 : Math.max(8, rect.top - maxH - 4),
      left: rect.left,
      width: rect.width,
      maxH,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const onScroll = () => place();
    // capture: agarra el scroll de los contenedores, no solo el de la página.
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open, place, query]);

  // Cierra al tocar afuera (mousedown: antes del blur, para no comerse el clic).
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t) || listRef.current?.contains(t)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // La fila activa siempre visible.
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>('[data-active="1"]')?.scrollIntoView({ block: "nearest" });
  }, [open, active, filtered]);

  // Un solo buscador abierto a la vez.
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    activeCloser?.();
    activeCloser = close;
    return () => {
      if (activeCloser === close) activeCloser = null;
    };
  }, [open, close]);

  function pick(id: string) {
    onChange(id);
    setOpen(false);
    setQuery("");
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      if (open) {
        // El Escape cierra primero la lista: stopPropagation para que no se
        // cierre también el modal de alta rápida (escucha en document).
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
      return;
    }
    if (e.key === "Enter") {
      // Enter elige: nunca dispara el submit del formulario de compra.
      if (open) {
        e.preventDefault();
        const row = filtered.head[active];
        if (row) pick(row.id);
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (filtered.head.length === 0) return;
      setActive((i) => {
        const next = e.key === "ArrowDown" ? i + 1 : i - 1;
        if (next < 0) return filtered.head.length - 1;
        if (next >= filtered.head.length) return 0;
        return next;
      });
      return;
    }
    if (e.key === "Tab") setOpen(false);
  }

  return (
    <div ref={wrapRef} className={`relative min-w-0 ${className ?? ""}`}>
      <div className="relative">
        <Input
          value={open ? query : (selected?.label ?? "")}
          placeholder={placeholder}
          disabled={disabled}
          aria-label={ariaLabel ?? placeholder}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && filtered.head[active] ? `${listId}-${filtered.head[active].id}` : undefined}
          autoComplete="off"
          className="pr-7"
          onFocus={() => {
            setQuery("");
            setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
        />
        {selected && !disabled && (
          <button
            type="button"
            aria-label="Quitar la elección"
            title="Quitar la elección"
            className="absolute right-1 top-1/2 -translate-y-1/2 h-6 w-6 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground flex items-center justify-center text-xs"
            onClick={() => onChange("")}
          >
            ✕
          </button>
        )}
      </div>

      {open && coords &&
        createPortal(
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxH,
              zIndex: ITEM_PICKER_Z,
            }}
            className="overflow-y-auto rounded-xl border border-border bg-card shadow-lg"
            // El modal cierra con Escape por su cuenta: no dejamos que el
            // evento siga y se cierre la hoja de alta mientras se busca.
            onKeyDown={(e) => e.stopPropagation()}
          >
            {filtered.head.map((r, i) => (
              <button
                key={r.id}
                id={`${listId}-${r.id}`}
                type="button"
                role="option"
                aria-selected={value === r.id}
                data-active={i === active ? "1" : "0"}
                className={`w-full text-left px-2.5 py-1.5 text-sm flex items-baseline gap-1.5 ${
                  i === active ? "bg-muted" : ""
                } ${value === r.id ? "font-medium" : ""}`}
                // mousedown + preventDefault: el input no pierde el foco y el
                // listener de "toque afuera" no cierra la lista antes del clic.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(r.id);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span className="flex-1 min-w-0 truncate">{highlight(r.label, open ? query : "")}</span>
                {r.hint && <span className="text-[11px] text-muted-foreground tabular-nums flex-shrink-0">{r.hint}</span>}
              </button>
            ))}
            {filtered.head.length === 0 && (
              <p className="px-2.5 py-2 text-sm text-muted-foreground">{emptyHint}</p>
            )}
            {filtered.rest > 0 && (
              <p className="px-2.5 py-1.5 text-[11px] text-muted-foreground border-t border-border">
                y {filtered.rest} más… seguí escribiendo
              </p>
            )}
            {footerHint && (
              <p className="px-2.5 py-1.5 text-[11px] text-muted-foreground border-t border-border">{footerHint}</p>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}