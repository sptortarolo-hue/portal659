"use client";

import { useLayoutEffect, useMemo, useState, useEffect, useRef } from "react";
import { Search, X, ArrowRight } from "lucide-react";
import { ProductImage } from "@/components/product-image";
import type { MxProductOverride } from "@/lib/menu-experience";
import type { CartVendor } from "@/lib/cart";
import { isValidPromo } from "@/lib/promo";
import { AddToCartButton } from "@/components/offers/add-to-cart-button";
import { MxPrice } from "./mx-price";
import { MxNoPhoto } from "./mx-no-photo";
import { MxImage } from "./mx-image";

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
  azahar?: boolean;
  ordering?: boolean;
  /** Carta sola: se puede armar la lista informativa (no es un pedido). */
  informative?: boolean;
  vendor?: CartVendor | null;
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
  modifiersByProduct,
  variantsByProduct,
  vertical,
  azahar = false,
  ordering = false,
  informative = false,
  vendor = null,
  onOpenProduct,
}: Props) {
  const [query, setQuery] = useState("");
  // `activeCat` resalta la sección visible; `filterCat` es el filtro elegido.
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const [filterCat, setFilterCat] = useState<string | null>(null);
  const secRefs = useRef<Record<string, HTMLElement | null>>({});
  const navRailRef = useRef<HTMLDivElement | null>(null);
  const catChipRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [catIndicator, setCatIndicator] = useState<{ x: number; w: number } | null>(null);

  const filtered = useMemo(() => {
    const q = norm(query);
    return sections
      .map((s) => ({
        name: s.name,
        items: (s.items || []).filter((p) => {
          // Search is always global; category filtering applies only without a query.
          if (!q) {
            const sectionMatchesCategory = filterCat != null && norm(s.name) === norm(filterCat);
            if (filterCat && !sectionMatchesCategory && norm(p.category) !== norm(filterCat)) return false;
            return true;
          }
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

  function prefersReduced() { return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches; }

function scrollToSection(name: string | null) {
    setQuery("");
    setFilterCat(name);
    setActiveCat(name);
    const reduced = prefersReduced();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!name) { window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" }); return; }
      const el = Object.values(secRefs.current).find((e) => norm(e?.getAttribute("data-section")) === norm(name));
      el?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    }));
  }

  // Solo categorías con platos reales: `sections` viene del catálogo cargado.
  // Las filas de `vendor_categories` sin productos no deben aparecer como filtro vacío.
  const catNames = (sections.length ? sections.map((s) => s.name) : categories.map((c) => c.name))
    .filter((n, i, arr) => arr.findIndex((x) => norm(x) === norm(n)) === i);
  const activeKey = norm(filterCat ?? activeCat ?? "");
  const isTodoActive = !filterCat && (!activeCat || !catNames.some((n) => norm(n) === activeKey));

  // Indicador deslizante + chip activo centrado, sin robar el scroll al usuario.
  useLayoutEffect(() => {
    const rail = navRailRef.current;
    if (!rail) return;
    const measure = () => {
      const activeChipKey = filterCat ? norm(filterCat) : norm(activeCat ?? "");
      const chip = (activeChipKey && catChipRefs.current[activeChipKey]) || catChipRefs.current.__todo;
      if (!chip) { setCatIndicator(null); return; }
      setCatIndicator({ x: chip.offsetLeft, w: chip.offsetWidth });
      const left = chip.offsetLeft - rail.clientWidth / 2 + chip.clientWidth / 2;
      rail.scrollTo({ left: Math.max(0, left), behavior: prefersReduced() ? "auto" : "smooth" });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [filterCat, activeKey, catNames.length, filtered.length, query]);

  const totalResults = filtered.reduce((n, s) => n + s.items.length, 0);
  const searchStatus = query
    ? `${totalResults} ${totalResults === 1 ? "resultado" : "resultados"} en todo el menú`
    : filterCat
      ? `Categoría ${filterCat}`
      : `${totalResults} productos en todo el menú`;

  return (
    <div className="mx-menu-shell">
      {/* Buscador */}
      <div className="mx-search-wrap">
        <label className="mx-search" aria-label="Buscar en el menú">
          <Search size={18} className="mx-muted" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setFilterCat(null); setActiveCat(null); }}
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
      <nav ref={navRailRef} className={`mx-cats${catIndicator ? " has-indicator" : ""}`} aria-label="Categorías">
        {catIndicator && (
          <span aria-hidden="true" className="mx-cat-indicator" style={{ transform: `translateX(${catIndicator.x}px)`, width: `${catIndicator.w}px` }} />
        )}
        <button ref={(el) => { catChipRefs.current.__todo = el; }} className={`mx-cat ${isTodoActive ? "is-active" : ""}`} aria-current={isTodoActive} onClick={() => scrollToSection(null)}>
          Todo
          <span className="mx-cat-count">{sections.reduce((n, s) => n + (s.items?.length || 0), 0)}</span>
        </button>
        {catNames.map((name) => {
          const key = norm(name);
          const count = sections.filter((s) => norm(s.name) === key).reduce((n, s) => n + (s.items?.length || 0), 0)
            || sections.reduce((n, s) => n + (s.items || []).filter((p) => norm(p.category) === key).length, 0);
          const active = activeKey === key;
          return (
            <button
              key={key}
              ref={(el) => { catChipRefs.current[key] = el; }}
              className={`mx-cat ${active ? "is-active" : ""}`}
              aria-current={active}
              aria-label={`${name}, ${count} productos`}
              onClick={() => scrollToSection(name)}
            >
              {name}
              <span className="mx-cat-count">{count}</span>
            </button>
          );
        })}
      </nav>

      <div className="mx-search-status" aria-live="polite">
        {searchStatus}
      </div>

      <div className="mx-menu-content">
        {filtered.length === 0 ? (
          <div className="mx-empty">
            <p className="mx-empty-title">Sin resultados{query ? ` para “${query}”` : ""}</p>
            <p className="mx-muted">Probá con otra palabra o volvé a ver todo el menú.</p>
            <button className="mx-secondary-action" onClick={() => { setQuery(""); setFilterCat(null); setActiveCat(null); }}>
              Ver todo el menú
            </button>
          </div>
        ) : (
          filtered.map((s, si) => (
            <section
              key={`${s.name + si}-${norm(filterCat ?? "")}-${norm(query)}`}
              data-section={s.name}
              ref={(el) => { secRefs.current[s.name + si] = el; }}
              className="mx-section"
              aria-label={s.name}
            >
              <div className="mx-section-heading">
                <div>
                  {filterCat && <p className="mx-section-kicker">Categoría seleccionada</p>}
                  <h2>{s.name}</h2>
                </div>
                <span className="mx-section-count">{s.items.length} {s.items.length === 1 ? "producto" : "productos"}</span>
              </div>
              {filterCat && norm(filterCat) === norm(s.name) && (() => {
                const spotlightPhoto = s.items.find((p) => p.image_url)?.image_url;
                const spotlightName = s.items.find((p) => p.image_url)?.name || s.items[0]?.name;
                return (
                  <div className="mx-category-spotlight" aria-label={`Detalle de la categoría ${s.name}`}>
                    <div className="mx-category-spotlight-media">
                      {spotlightPhoto ? <MxImage src={String(spotlightPhoto)} name={String(spotlightName || s.name)} alt="" category={s.name} /> : <MxNoPhoto name={s.name} category={s.name} />}
                    </div>
                    <div className="mx-category-spotlight-copy">
                      <span className="mx-section-kicker">Categoría</span>
                      <h3>{s.name}</h3>
                      <p>{s.items.length} {s.items.length === 1 ? "producto disponible" : "productos disponibles"}. Elegí uno para ver toda su información.</p>
                      <ul className="mx-category-products" aria-label="Productos destacados de la categoría">
                        {s.items.slice(0, 3).map((p) => <li key={String(p.id)}>{p.name}</li>)}
                      </ul>
                      <button type="button" className="mx-secondary-action" onClick={() => scrollToSection(null)}>Ver todo el menú</button>
                    </div>
                  </div>
                );
              })()}

              <div className="mx-product-grid">
                {s.items.map((p) => {
                  const ov = overrides[String(p.id)] || null;
                  const featured = featuredIds.has(String(p.id)) || ov?.recommended === true;
                  const promo = isValidPromo({ price: p.price, promo_price: p.promo_price });
                  const available = p.available !== false;
                  const photo = ov?.heroImageUrl || p.image_url;
                  const desc = typeof p.description === "string" ? p.description.trim() : "";
                  const variants = (variantsByProduct[String(p.id)] || []) as any[];
                  const packSize = Number(p.pack_size) >= 2 ? Number(p.pack_size) : null;
                  // Se puede sumar a la lista aunque no haya pedido (carta sola): la lista es
// informativa y vive en su propio almacenamiento.
                  const canQuickAdd = (ordering || informative) && vendor && available && variants.length === 0;
                  const price = p.promo_price != null ? Number(p.promo_price) : Number(p.price ?? 0);
                  return (
                    <div
                      key={p.id}
                      className="mx-card mx-product-card"
                      role="button"
                      tabIndex={0}
                      onClick={() => onOpenProduct(p)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onOpenProduct(p);
                        }
                      }}
                      aria-label={`Ver ${p.name}`}
                      data-quick-add={canQuickAdd ? "true" : undefined}
                    >
                      <div className="mx-card-img mx-product-media">
                        {photo ? (
                          azahar ? <MxImage src={photo} name={p.name} alt={p.name} category={p.category} className="w-full h-full" /> : <ProductImage src={photo} name={p.name} category={p.category} vertical={vertical} alt={p.name} className="w-full h-full" />
                        ) : (
                          <MxNoPhoto name={p.name} category={p.category} />
                        )}
                        {!available && <span className="mx-card-badge mx-card-badge-muted">Agotado</span>}
                        {available && promo && <span className="mx-card-badge">Promo</span>}
                        {available && !promo && featured && <span className="mx-card-badge">Recomendado</span>}
                        {available && !promo && !featured && ov?.badge ? <span className="mx-card-badge">{ov.badge}</span> : null}
                      </div>
                      <div className="mx-product-body">
                        <p className="mx-product-name">{p.name}</p>
                        {desc && <p className="mx-product-desc">{desc}</p>}
                        <div className="mx-product-footer">
                          <div className="mx-product-price">
                            <MxPrice
                              price={p.price ?? null}
                              promo={p.promo_price ?? null}
                              unit={p.unit ?? null}
                              packSize={packSize}
                              hasPromo={p.promo_price != null}
                              size="sm"
                            />
                          </div>
                          {canQuickAdd ? (
                            <div className="mx-quick-add" onClick={(e) => e.stopPropagation()}>
                              <AddToCartButton
                                offerId={p.id}
                                name={p.name}
                                price={price}
                                vendor={vendor!}
                                modifiers={(modifiersByProduct[String(p.id)] as any) || []}
                                cashExcluded={p.cash_discount_excluded === true}
                                origPrice={Number(p.price ?? 0)}
                                hasPromo={p.promo_price != null}
                                packSize={packSize ?? undefined}
                                packPrice={packSize ? Number(p.packPrice ?? p.price ?? 0) : undefined}
                                image={photo ?? null}
                                showPickerQty
                                target={informative && !ordering ? "mx-list" : "cart"}
                              />
                            </div>
                          ) : (
                            <span className="mx-product-action" aria-hidden="true">
                              Ver
                              <ArrowRight size={13} aria-hidden="true" />
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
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
