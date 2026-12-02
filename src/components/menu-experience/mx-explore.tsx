"use client";

import { useMemo, useState, useEffect, useRef } from "react";
import { Search } from "lucide-react";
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

function norm(s: string | null | undefined) { return (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(); }

export function MxExplore({ sections, categories, featuredIds, overrides, vertical, onOpenProduct }: Props) {
  const [query, setQuery] = useState("");
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const secRefs = useRef<Record<string, HTMLElement | null>>({});

  const filtered = useMemo(() => {
    const q = norm(query);
    return sections
      .map((s) => ({
        name: s.name,
        items: (s.items || []).filter((p) => {
          if (activeCat && norm(p.category) !== norm(activeCat)) return false;
          if (!q) return true;
          return norm(p.name).includes(q) || norm(p.description).includes(q) || norm(p.category).includes(q) || norm(p.ingredients as string | null).includes(q);
        }),
      }))
      .filter((s) => s.items.length > 0);
  }, [sections, query, activeCat]);

  // scroll-spy
  useEffect(() => {
    const obs = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) setActiveCat(e.target.getAttribute("data-section") || null);
      }
    }, { rootMargin: "-45% 0px -50% 0px" });
    for (const el of Object.values(secRefs.current)) if (el) obs.observe(el);
    return () => obs.disconnect();
  }, [filtered]);

  function scrollToSection(name: string | null) {
    setActiveCat(name);
    if (!name) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    const el = Object.values(secRefs.current).find((e) => e?.getAttribute("data-section") === name);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div>
      {/* Búsqueda */}
      <div style={{ padding: "0.75rem 1rem", background: "var(--mx-background)" }}>
        <label className="mx-chip mx-chip-muted" style={{ display: "flex", alignItems: "center", gap: 8, padding: "0.55rem 0.8rem", borderRadius: 12, background: "var(--mx-surface)", border: "1px solid color-mix(in srgb, var(--mx-text) 12%, transparent)" }}>
          <Search size={18} className="mx-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar en el menú…"
            aria-label="Buscar en el menú"
            style={{ border: 0, outline: "none", background: "transparent", width: "100%", color: "var(--mx-text)", fontSize: 15 }}
          />
        </label>
      </div>

      {/* Categorías horizontales persistentes */}
      <nav className="mx-cats" aria-label="Categorías">
        <button className={`mx-cat ${!activeCat ? "is-active" : ""}`} aria-current={!activeCat} onClick={() => scrollToSection(null)}>Todo</button>
        {(categories.length ? categories.map((c) => c.name) : sections.map((s) => s.name)).map((name) => (
          <button key={name} className={`mx-cat ${norm(activeCat) === norm(name) ? "is-active" : ""}`} aria-current={norm(activeCat) === norm(name)} onClick={() => scrollToSection(name)}>{name}</button>
        ))}
      </nav>

      <div style={{ padding: "1rem" }}>
        {filtered.length === 0 ? (
          <p className="mx-muted" style={{ textAlign: "center", padding: "2rem 0" }}>Sin resultados{query ? ` para “${query}”` : ""}.</p>
        ) : (
          filtered.map((s, si) => (
            <section key={s.name + si} data-section={s.name} ref={(el) => { secRefs.current[s.name + si] = el; }} style={{ marginBottom: "1.75rem", scrollMarginTop: 96 }} aria-label={s.name}>
              <h2 style={{ fontSize: "clamp(1.2rem,4vw,1.5rem)", fontWeight: 800, marginBottom: "0.8rem", fontFamily: "var(--mx-font-display)" }}>{s.name}</h2>
              <div className="mx-grid">
                {s.items.map((p, i) => {
                  const ov = overrides[String(p.id)] || null;
                  const featured = featuredIds.has(String(p.id)) || ov?.recommended === true;
                  const promo = isValidPromo({ price: p.price, promo_price: p.promo_price });
                  return (
                    <button
                      key={p.id}
                      className="mx-card mx-fade-up"
                      style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
                      onClick={() => onOpenProduct(p)}
                      aria-label={`Ver ${p.name}`}
                    >
                      <div className="mx-card-img" style={{ background: "var(--mx-surface)" }}>
                        <ProductImage src={ov?.heroImageUrl || p.image_url} name={p.name} category={p.category} vertical={vertical} alt={p.name} className="w-full h-full" />
                      </div>
                      <div style={{ padding: "0.7rem 0.8rem 0.9rem" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                          <span style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.15 }}>{p.name}</span>
                        </div>
                        {(featured || promo || ov?.badge) && (
                          <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                            {featured && <span className="mx-chip mx-chip-primary">Recomendado</span>}
                            {promo && <span className="mx-chip mx-chip-primary">Promo</span>}
                            {ov?.badge && <span className="mx-chip mx-chip-muted">{ov.badge}</span>}
                          </div>
                        )}
                        {p.description && <p className="mx-muted" style={{ fontSize: 12, marginTop: 4, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{p.description}</p>}
                        <div style={{ marginTop: 8 }}>
                          <MxPrice price={p.price ?? null} promo={p.promo_price ?? null} unit={p.unit ?? null} packSize={Number(p.pack_size) >= 2 ? Number(p.pack_size) : null} hasPromo={p.promo_price != null} size="sm" />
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
