"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, FolderTree, Plus, Save, Search, Trash2, X } from "lucide-react";
import { Badge, Button, Card, Input } from "@/components/panel-ui";
import { ProductImage } from "@/components/product-image";
import {
  MX_SECTION_ITEMS_MAX,
  MX_SECTION_MAX,
  MX_SECTION_OTHERS,
  sanitizeMxSections,
  type MxSectionDef,
  type MxProductOverride,
} from "@/lib/menu-experience";
import type { MxCatalogProduct } from "./mx-catalog-manager";

type Props = {
  products: MxCatalogProduct[];
  overrides: Record<string, MxProductOverride>;
  /** Secciones actuales (tal cual vienen de la API). */
  sections: unknown[];
  disabled?: boolean;
  disabledMessage?: string;
  /** Persiste las secciones (el padre pega al PUT de la API). */
  onSave: (sections: MxSectionDef[]) => Promise<void> | void;
};

const norm = (s: string | null | undefined) =>
  (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

/** ¿El producto se ve en la carta pública? Mismo criterio que el modelo. */
function isVisible(p: MxCatalogProduct, o?: MxProductOverride) {
  return o?.hiddenInMx !== true && p.online_available !== false && p.available !== false;
}

let seq = 0;
function newId() {
  seq += 1;
  return `s${Date.now().toString(36)}${seq}`;
}

/**
 * Gestor de secciones propias de la carta.
 *
 * Presentación pura: arma grupos con productos del catálogo (referenciados por
 * id). Los productos no asignados van al bucket "Otros" — nunca desaparecen.
 * "Partir de mis categorías" crea una sección por categoría del catálogo para
 * no arrancar de cero.
 */
export function MxSectionsManager({ products, overrides, sections, disabled = false, disabledMessage, onSave }: Props) {
  const initial = useMemo(() => sanitizeMxSections(sections), [sections]);
  const [rows, setRows] = useState<MxSectionDef[]>(initial);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({}); // sectionId -> producto elegido

  const byId = useMemo(() => new Map(products.map((p) => [String(p.id), p])), [products]);
  const visible = useMemo(() => products.filter((p) => isVisible(p, overrides[String(p.id)])), [products, overrides]);
  const assigned = useMemo(() => new Set(rows.flatMap((s) => s.items)), [rows]);
  const unassigned = useMemo(() => visible.filter((p) => !assigned.has(String(p.id))), [visible, assigned]);
  // En qué sección está hoy cada producto (para el buscador: "mover de X").
  const ownerOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of rows) for (const id of s.items) m.set(id, s.name);
    return m;
  }, [rows]);

  function update(mut: (rows: MxSectionDef[]) => MxSectionDef[]) {
    setRows((prev) => mut(prev));
    setDirty(true);
  }

  function addSection() {
    if (rows.length >= MX_SECTION_MAX) { setMsg(`Máximo ${MX_SECTION_MAX} secciones.`); return; }
    update((prev) => [...prev, { id: newId(), name: "", items: [] }]);
    setMsg("");
  }

  function fromCategories() {
    const groups = new Map<string, string[]>();
    for (const p of visible) {
      const name = p.category?.trim() || "Sin categoría";
      const arr = groups.get(name) ?? [];
      arr.push(String(p.id));
      groups.set(name, arr);
    }
    update((prev) => [
      ...prev,
      ...[...groups.entries()].map(([name, items]) => ({ id: newId(), name, items })),
    ]);
    setMsg("Secciones creadas desde tus categorías. Ahora podés renombrarlas y reordenarlas.");
  }

  function rename(id: string, name: string) {
    update((prev) => prev.map((s) => (s.id === id ? { ...s, name } : s)));
  }

  function move(id: string, dir: -1 | 1) {
    update((prev) => {
      const i = prev.findIndex((s) => s.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  function removeSection(id: string) {
    update((prev) => prev.filter((s) => s.id !== id));
  }

  function addProduct(sectionId: string, productId: string) {
    const pid = productId.trim();
    if (!pid) return;
    update((prev) =>
      prev.map((s) => {
        if (s.id !== sectionId) {
          // Un producto aparece UNA sola vez en la carta.
          return { ...s, items: s.items.filter((x) => x !== pid) };
        }
        if (s.items.includes(pid) || s.items.length >= MX_SECTION_ITEMS_MAX) return s;
        return { ...s, items: [...s.items, pid] };
      })
    );
    setPicked((p) => ({ ...p, [sectionId]: "" }));
  }

  function removeProduct(sectionId: string, productId: string) {
    update((prev) => prev.map((s) => (s.id === sectionId ? { ...s, items: s.items.filter((x) => x !== productId) } : s)));
  }

  function moveProduct(sectionId: string, productId: string, dir: -1 | 1) {
    update((prev) =>
      prev.map((s) => {
        if (s.id !== sectionId) return s;
        const i = s.items.indexOf(productId);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= s.items.length) return s;
        const items = [...s.items];
        [items[i], items[j]] = [items[j], items[i]];
        return { ...s, items };
      })
    );
  }

  async function save() {
    setBusy(true);
    setMsg("");
    try {
      await onSave(sanitizeMxSections(rows));
      setDirty(false);
      setMsg("Secciones guardadas.");
    } catch {
      setMsg("No se pudieron guardar las secciones.");
    } finally {
      setBusy(false);
    }
  }

  if (disabled) {
    return (
      <Card className="p-4">
        <p className="text-sm text-muted-foreground">{disabledMessage ?? "No disponible."}</p>
      </Card>
    );
  }

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Secciones de la carta</h3>
          <p className="text-sm text-muted-foreground">
            Agrupá los productos como los leen tus clientes. No cambia el catálogo ni los precios: es la carta que se ve en el menú.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={fromCategories}><FolderTree size={14} /> Partir de mis categorías</Button>
          <Button variant="secondary" onClick={addSection}><Plus size={14} /> Nueva sección</Button>
          <Button onClick={save} disabled={!dirty || busy}>
            {busy ? "Guardando…" : <><Save size={14} /> Guardar secciones</>}
          </Button>
        </div>
      </div>

      {msg && <p className="text-sm text-primary">{msg}</p>}

      {unassigned.length > 0 && (
        <p className="rounded-md bg-muted/40 px-3 py-2 text-sm">
          <Badge tone="neutral">{unassigned.length}</Badge>{" "}
          {unassigned.length === 1 ? "producto visible sin sección" : "productos visibles sin sección"}: se muestran al final en{" "}
          <strong>{MX_SECTION_OTHERS}</strong>. Asignalos para que aparezcan donde quieras.
        </p>
      )}

      {rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Todavía no hay secciones propias: la carta usa tus categorías del catálogo.
        </p>
      )}

      <div className="space-y-3">
        {rows.map((s, i) => (
          <div key={s.id} className="rounded-lg border border-border p-3 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">{i + 1}</span>
              <Input
                value={s.name}
                onChange={(e) => rename(s.id, e.target.value)}
                placeholder="Nombre de la sección (ej: Cafetería)"
                aria-label={`Nombre de la sección ${i + 1}`}
                className="max-w-xs"
              />
              <Badge tone="neutral">{s.items.length}</Badge>
              <div className="ml-auto flex items-center gap-1">
                <Button variant="ghost" aria-label="Subir" onClick={() => move(s.id, -1)} disabled={i === 0}><ArrowUp size={14} /></Button>
                <Button variant="ghost" aria-label="Bajar" onClick={() => move(s.id, 1)} disabled={i === rows.length - 1}><ArrowDown size={14} /></Button>
                <Button variant="ghost" aria-label="Borrar sección" onClick={() => removeSection(s.id)}><Trash2 size={14} /></Button>
              </div>
            </div>

            {/* Productos de la sección */}
            <div className="space-y-2">
              {s.items.map((pid, idx) => {
                const p = byId.get(pid);
                if (!p) return null;
                const hidden = !isVisible(p, overrides[pid]);
                return (
                  <div key={pid} className="flex items-center gap-2 rounded-md border border-border/60 px-2 py-1.5">
                    <ProductImage src={p.image_url} name={p.name} category={p.category} alt="" className="h-8 w-8 rounded object-cover" />
                    <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                    {hidden && <Badge tone="neutral">oculto en la carta</Badge>}
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" aria-label="Subir producto" onClick={() => moveProduct(s.id, pid, -1)} disabled={idx === 0}><ArrowUp size={12} /></Button>
                      <Button variant="ghost" aria-label="Bajar producto" onClick={() => moveProduct(s.id, pid, 1)} disabled={idx === s.items.length - 1}><ArrowDown size={12} /></Button>
                      <Button variant="ghost" aria-label="Quitar de la sección" onClick={() => removeProduct(s.id, pid)}><X size={12} /></Button>
                    </div>
                  </div>
                );
              })}
              {s.items.length === 0 && (
                <p className="text-xs text-muted-foreground">Sin productos: esta sección se borra al guardar.</p>
              )}
            </div>

            {/* Asignar productos */}
            <SectionPicker
              sectionId={s.id}
              products={products}
              overrides={overrides}
              ownerOf={ownerOf}
              value={picked[s.id] ?? ""}
              onChange={(v) => setPicked((p) => ({ ...p, [s.id]: v }))}
              onAdd={(pid) => addProduct(s.id, pid)}
              open={editingId === s.id}
              onToggle={() => setEditingId(editingId === s.id ? null : s.id)}
            />
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Buscador + selección para sumar (o mover) productos a una sección. */
function SectionPicker({
  products,
  overrides,
  ownerOf,
  value,
  onChange,
  onAdd,
  open,
  onToggle,
}: {
  sectionId: string;
  products: MxCatalogProduct[];
  overrides: Record<string, MxProductOverride>;
  /** Sección actual de cada producto: si ya está en otra, se mueve. */
  ownerOf: Map<string, string>;
  value: string;
  onChange: (v: string) => void;
  onAdd: (id: string) => void;
  open: boolean;
  onToggle: () => void;
}) {
  const [query, setQuery] = useState("");
  const q = norm(query);
  // Ofrece TODOS los visibles (no sólo los sin asignar): elegir uno que ya está
  // en otra sección lo MUEVE a ésta. Filtrar los asignados dejaba el buscador
  // vacío justo después de "Partir de mis categorías".
  const options = useMemo(
    () =>
      products
        .filter((p) => {
          if (overrides[String(p.id)]?.hiddenInMx === true) return false;
          if (p.available === false) return false;
          if (!q) return true;
          return norm(p.name).includes(q) || norm(p.category).includes(q);
        })
        .slice(0, 80),
    [products, overrides, q]
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={onToggle}>
          {open ? <><X size={14} /> Cerrar</> : <><Search size={14} /> Sumar productos</>}
        </Button>
        {open && (
          <>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar producto…"
              aria-label="Buscar producto"
              className="max-w-xs"
            />
            <select
              value={value}
              onChange={(e) => onChange(e.target.value)}
              aria-label="Elegir producto"
              className="rounded-md border border-border bg-background px-2 py-2 text-sm"
            >
              <option value="">Elegir…</option>
              {options.map((p) => {
                const en = ownerOf.get(String(p.id));
                return (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                    {p.category ? ` · ${p.category}` : ""}
                    {en ? ` · se mueve de ${en}` : ""}
                  </option>
                );
              })}
            </select>
            <Button onClick={() => { onAdd(value); }} disabled={!value}>
              <Plus size={14} /> {ownerOf.has(value) ? "Mover acá" : "Sumar"}
            </Button>
          </>
        )}
      </div>
      {open && q && options.length === 0 && (
        <p className="text-xs text-muted-foreground">Sin resultados para “{query}”.</p>
      )}
      {open && !q && (
        <p className="text-xs text-muted-foreground">
          Los productos que ya están en otra sección se mueven a ésta al sumarlos.
        </p>
      )}
    </div>
  );
}

