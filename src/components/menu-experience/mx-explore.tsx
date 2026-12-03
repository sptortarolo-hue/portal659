"use client";

import { useMemo, useState, useEffect, useRef } from "react";
import { Search, X } from "lucide-react";
import { ProductImage } from "@/components/product-image";
import type { MxProductOverride } from "@/lib/menu-experience";
import { isValidPromo } from "@/lib/promo";
import { MxPrice } from "./mx-price";

type Section = { name: string; items: any[] };

type Props = {
  sections: Section[];
  categories: { id: string; name: string; position: number }[];
  featuredIds: Set<string>;
  overrides: Record<string, MxProductOverride>;
  modifiersByProduct: Record<string, unknown[]>;
  variantsByProduct: Record<string, unknown[]>;
  imagesByProduct: Record<string, unknown[]>;
  vertical?: string | null;
  ordering?: boolean;
  onOpenProduct: (product: any) => void;
};

function norm(s: string | null | undefined) {
  return (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

export function MxExplore({
  sections,
  categories,
  featuredIds,
  overrides,
  vertical,
  ordering,
  onOpenProduct,
}: Props) {
  const [query, setQuery] = useState("");
  // `activeCat` resalta la sección visible; `filterCat` es el filtro elegido.
  // El scroll-spy NO debe reducir el menú a una sola categoría.
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const [filterCat, setFilterCat] = useState<string | null>(null);
  const secRefs = useRef<Record<string, HTMLElement | null>>({});

  const filtered = useMemo(() => {
    const q = norm(query);
    return sections
      .map((s) => ({
        name: s.name,
        items: (s.items || []).filter((p) => {
          if (filterCat && norm(p.category) !== norm(filterCat)) return false;
          if (!q) return true;
          return (
            norm(p.name).includes(q) ||
            norm(p.description).includes(q) ||
            norm(p.category).includes(q) ||
            norm(p.ingredients as string | null).includes(q)
          );
        }),
      }))
      .filter((s) => s.items.length > 0);
  }, [sections, query, filterCat]);

  // scroll-spy
  useEffect(() => {
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActiveCat(e.target.getAttribute("data-section") || null);
        }
      },
      { rootMargin: "-45% 0px -50% 0px" }
    );
    for (const el of Object.values(secRefs.current)) if (el) obs.observe(el);
    return () => obs.disconnect();
  }, [filtered]);

  function scrollToSection(name: string | null) {
    setFilterCat(name);
    setActiveCat(name);
    if (!name) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    const el = Object.values(secRefs.current).find((e) => e?.getAttribute("data-section") === name);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // Solo categorías con platos reales: `sections` viene del catálogo cargado.
  // Las filas de `vendor_categories` sin productos no deben aparecer como filtro vacío.
  const catNames = (sections.length ? sections.map((s) => s.name) : categories.map((c) => c.name));

  return (
    <div className="mx-menu-shell">
      {/* Buscador */}
      <div className="mx-search-wrap">
        <label className="mx-search" aria-label="Buscar en el menú">
          <Search size={18} className="mx-muted" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar café, desayuno, merienda…"
            aria-label="Buscar en el menú"
          />
          {query && (
            <button type="button" className="mx-search-clear" onClick={() => setQuery("")} aria-label="Limpiar búsqueda">
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </label>
      </div>

      {/* Categorías horizontales reales */}
      <nav className="mx-cats" aria-label="Categorías">
        <button className={`mx-cat ${!filterCat ? "is-active" : ""}`} aria-current={!filterCat} onClick={() => scrollToSection(null)}>
          Todo
        </button>
        {catNames.map((name) => (
          <button
            key={name}
            className={`mx-cat ${norm(filterCat) === norm(name) ? "is-active" : ""}`}
            aria-current={norm(filterCat) === norm(name)}
            onClick={() => scrollToSection(name)}
          >
            {name}
          </button>
        ))}
      </nav>

      <div className="mx-menu-content">
        {filtered.length === 0 ? (
          <div className="mx-empty">
            <p>Sin resultados{query ? ` para “${query}”` : ""}.</p>
            <button className="mx-secondary-action" onClick={() => { setQuery(""); setFilterCat(null); setActiveCat(null); }}>
              Ver todo el menú
            </button>
          </div>
        ) : (
          filtered.map((s, si) => (
            <section
              key={s.name + si}
              data-section={s.name}
              ref={(el) => { secRefs.current[s.name + si] = el; }}
              className="mx-section"
              aria-label={s.name}
            >
              <div className="mx-section-heading">
                <h2>{s.name}</h2>
                <span className="mx-section-count">{s.items.length}</span>
              </div>

              <div className="mx-product-grid">
                {s.items.map((p, i) => {
                  const ov = overrides[String(p.id)] || null;
                  const featured = featuredIds.has(String(p.id)) || ov?.recommended === true;
                  const promo = isValidPromo({ price: p.price, promo_price: p.promo_price });
                  const available = p.available !== false;
                  return (
                    <button
                      key={p.id}
                      className="mx-card mx-product-card mx-fade-up"
                      style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
                      onClick={() => onOpenProduct(p)}
                      aria-label={`Ver ${p.name}`}
                    >
                      <div className="mx-card-img mx-product-media">
                        <ProductImage src={ov?.heroImageUrl || p.image_url} name={p.name} category={p.category} vertical={vertical} alt={p.name} className="w-full h-full" />
                        {!available && <span className="mx-card-badge mx-card-badge-muted">Agotado</span>}
                        {available && promo && <span className="mx-card-badge">Promo</span>}
                        {available && !promo && featured && <span className="mx-card-badge">Recomendado</span>}
                        {available && !promo && !featured && ov?.badge && <span className="mx-card-badge">{ov.badge}</span>}
                      </div>
                      <div className="mx-product-body">
                        <div className="mx-product-meta">
                          <span className={`mx-availability ${available ? "is-available" : "is-sold"}`}>
                            {available ? "Disponible" : "No disponible"}
                          </span>
                          {p.category && <span className="mx-product-category">{p.category}</span>}
                        </div>
                        <p className="mx-product-name">{p.name}</p>
                        {p.description && <p className="mx-product-desc">{p.description}</p>}
                        <div className="mx-product-footer">
                          <MxPrice
                            price={p.price ?? null}
                            promo={p.promo_price ?? null}
                            unit={p.unit ?? null}
                            packSize={Number(p.pack_size) >= 2 ? Number(p.pack_size) : null}
                            hasPromo={p.promo_price != null}
                            size="sm"
                          />
                          <span className="mx-product-action" aria-hidden="true">
                            {ordering ? "Agregar" : "Ver"}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
