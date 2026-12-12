"use client";

import { useLayoutEffect, useMemo, useState, useEffect, useRef, createContext, useContext } from "react";
import { Search, X, ArrowRight, ArrowLeft, List } from "lucide-react";
import { ProductImage } from "@/components/product-image";
import type { MxProductOverride, MxSkinId } from "@/lib/menu-experience";
import { mxSkinCopy, mxSkinUsesMxImage } from "@/lib/menu-experience";
import type { CartVendor } from "@/lib/cart";
import { isValidPromo } from "@/lib/promo";
import { AddToCartButton } from "@/components/offers/add-to-cart-button";
import { MxPrice } from "./mx-price";
import { MxNoPhoto } from "./mx-no-photo";
import { MxImage } from "./mx-image";

type Section = { name: string; items: any[] };

/** Categoría virtual de la vista carta: todo el menú (sin filtrar). */
const MX_TODO_CAT = "__todo__";

/**
 * Contexto interno: la tarjeta de producto se dibuja en dos vistas (lista y
 * carta), así que en vez de pasar 10 props por todos lados vive acá.
 */
const CardCtx = createContext<{
  featuredIds: Set<string>;
  overrides: Record<string, MxProductOverride>;
  modifiersByProduct: Record<string, unknown[]>;
  skin: MxSkinId | null;
  vertical?: string | null;
  ordering: boolean;
  informative: boolean;
  vendor: CartVendor | null;
  onOpenProduct: (product: any) => void;
} | null>(null);

function useCardContext() {
  const ctx = useContext(CardCtx);
  if (!ctx) throw new Error("ProductCard debe usarse dentro de MxExplore");
  return ctx;
}

type Props = {
  sections: Section[];
  categories: { id: string; name: string; position: number }[];
  featuredIds: Set<string>;
  overrides: Record<string, MxProductOverride>;
  modifiersByProduct: Record<string, unknown[]>;
  vertical?: string | null;
  /** Skin visual configurado del comercio (preset CSS/copy); null = genérico. */
  skin?: MxSkinId | null;
  ordering?: boolean;
  /** Carta sola: se puede armar la lista informativa (no es un pedido). */
  informative?: boolean;
  /** Navegación: 'lista' (chips + secciones) o 'carta' (categorías → productos). */
  navMode?: "lista" | "carta";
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
  vertical,
  skin = null,
  ordering = false,
  informative = false,
  navMode = "lista",
  vendor = null,
  onOpenProduct,
}: Props) {
  const [query, setQuery] = useState("");
  // Navegación por niveles: null = grilla de categorías; string = dentro de una.
  const [openCat, setOpenCat] = useState<string | null>(null);
  const drill = navMode === "carta";
  // `activeCat` resalta la sección visible; `filterCat` es el filtro elegido.
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const [filterCat, setFilterCat] = useState<string | null>(null);
  const secRefs = useRef<Record<string, HTMLElement | null>>({});
  const navRailRef = useRef<HTMLDivElement | null>(null);
  const catChipRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [catIndicator, setCatIndicator] = useState<{ x: number; w: number } | null>(null);

  // Índice de búsqueda precomputado una vez por catálogo (no por tecla):
  // mismo patrón que el Mostrador. `norm` por producto en cada pulsación
  // con catálogos grandes se nota en equipos gama baja.
  const searchIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sections) {
      for (const p of s.items || []) {
        map.set(String(p.id), norm(`${p.name ?? ""} ${p.description ?? ""} ${p.category ?? ""} ${p.ingredients ?? ""}`));
      }
    }
    return map;
  }, [sections]);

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
          return (searchIndex.get(String(p.id)) || "").includes(q);
        }),
      }))
      .filter((s) => s.items.length > 0);
  }, [sections, query, filterCat, searchIndex]);

  // Paginación por sección: dibujar 200 tarjetas de una vez congela el celular.
  const PAGE = 12;
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const visibleItems = (key: string, items: any[]) => (expanded[key] || query ? items : items.slice(0, PAGE));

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

  // Botón "atrás" del navegador: dentro de una categoría, volver a la grilla
  // (mismo patrón que la ficha de producto). OJO: cerrar la ficha también
  // dispara popstate PERO el estado alcanzado sigue siendo el de esta
  // categoría ({mxCat}) — ahí NO hay que cerrar la categoría, sólo la ficha.
  useEffect(() => {
    if (!drill) return;
    const onPop = (e: PopStateEvent) => {
      const st = e.state as { mxCat?: string } | null;
      if (!st?.mxCat) setOpenCat(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [drill]);

  function enterCat(name: string) {
    setQuery("");
    setFilterCat(null);
    setOpenCat(name);
    try { window.history.pushState({ mxCat: name }, ""); } catch { /* privado */ }
    requestAnimationFrame(() => window.scrollTo({ top: 0 }));
  }

  function leaveCat() {
    const pushed = (window.history.state as { mxCat?: string } | null)?.mxCat != null;
    if (pushed) window.history.back(); // el popstate cierra la categoría
    else setOpenCat(null);
  }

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
    <CardCtx.Provider value={{ featuredIds, overrides, modifiersByProduct, skin, vertical, ordering, informative, vendor, onOpenProduct }}>
    <div className="mx-menu-shell">
      {/* Buscador */}
      <div className="mx-search-wrap">
        <label className="mx-search" aria-label="Buscar en el menú">
          <Search size={18} className="mx-muted" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setFilterCat(null); setActiveCat(null); }}
            placeholder={mxSkinCopy(skin).searchPlaceholder ?? "Buscar en el menú…"}
            aria-label="Buscar en el menú"
          />
          {query && (
            <button type="button" className="mx-search-clear" onClick={() => setQuery("")} aria-label="Limpiar búsqueda">
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </label>
      </div>

      {/* Navegación por niveles: la búsqueda siempre gana (es global). */}
      {drill && !query ? (
        openCat ? (
          <>
            <div className="mx-drill-head">
              <button type="button" className="mx-drill-back" onClick={leaveCat}>
                <ArrowLeft size={16} aria-hidden="true" /> Volver
              </button>
              <h2 className="mx-drill-title">{openCat === MX_TODO_CAT ? "Todo el menú" : openCat}</h2>
              <span className="mx-drill-count">
                {openCat === MX_TODO_CAT
                  ? sections.reduce((n, s) => n + (s.items?.length || 0), 0)
                  : (sections.find((s) => norm(s.name) === norm(openCat))?.items || []).length}{" "}
                {(openCat === MX_TODO_CAT
                  ? sections.reduce((n, s) => n + (s.items?.length || 0), 0)
                  : (sections.find((s) => norm(s.name) === norm(openCat))?.items || []).length) === 1 ? "producto" : "productos"}
              </span>
            </div>
            <div className="mx-menu-content">
              {(openCat === MX_TODO_CAT ? sections : sections.filter((s) => norm(s.name) === norm(openCat)))
                .map((s, si) => (
                  <section key={`drill-${s.name}-${si}`} data-section={s.name} className="mx-section" aria-label={s.name}>
                    {openCat === MX_TODO_CAT ? (
                      <div className="mx-section-heading">
                        <div><h2>{s.name}</h2></div>
                        <span className="mx-section-count">{s.items.length} {s.items.length === 1 ? "producto" : "productos"}</span>
                      </div>
                    ) : null}
                    <div className="mx-product-grid">
                      {visibleItems(`drill-${si}`, s.items).map((p) => (
                        <ProductCard key={String(p.id)} p={p} />
                      ))}
                    </div>
                    {!expanded[`drill-${si}`] && s.items.length > PAGE ? (
                      <button type="button" className="mx-secondary-action" onClick={() => setExpanded((e) => ({ ...e, [`drill-${si}`]: true }))}>
                        Ver más ({s.items.length - PAGE} más)
                      </button>
                    ) : null}
                  </section>
                ))}
            </div>
          </>
        ) : (
          <div className="mx-menu-content">
            <nav className="mx-cat-grid" aria-label="Categorías de la carta">
              <button type="button" className="mx-cat-tile mx-cat-tile-all" onClick={() => enterCat(MX_TODO_CAT)}>
                <span className="mx-cat-tile-icon" aria-hidden="true"><List size={20} /></span>
                <span className="mx-cat-tile-name">Todo el menú</span>
                <span className="mx-cat-tile-count">{sections.reduce((n, s) => n + (s.items?.length || 0), 0)} productos</span>
              </button>
              {catNames.map((name) => {
                const items = sections.filter((s) => norm(s.name) === norm(name)).flatMap((s) => s.items);
                const photo = items.find((p) => p.image_url)?.image_url ?? null;
                const spotlightName = items.find((p) => p.image_url)?.name || items[0]?.name || name;
                return (
                  <button
                    key={name}
                    type="button"
                    className="mx-cat-tile"
                    onClick={() => enterCat(name)}
                    aria-label={`${name}, ${items.length} productos`}
                  >
                    <span className="mx-cat-tile-media" aria-hidden="true">
                      {photo
                        ? (mxSkinUsesMxImage(skin) ? <MxImage src={photo} name={spotlightName} alt="" category={name} className="w-full h-full" /> : <ProductImage src={photo} name={spotlightName} category={name} vertical={vertical} alt="" className="w-full h-full" />)
                        : <MxNoPhoto name={name} category={name} />}
                    </span>
                    <span className="mx-cat-tile-name">{name}</span>
                    <span className="mx-cat-tile-count">{items.length} {items.length === 1 ? "producto" : "productos"}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        )
      ) : (
        <>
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
                  <h2>{s.name}</h2>
                </div>
                <span className="mx-section-count">{s.items.length} {s.items.length === 1 ? "producto" : "productos"}</span>
              </div>
              <div className="mx-product-grid">
                {visibleItems(`list-${si}`, s.items).map((p) => (
                  <ProductCard key={p.id} p={p} />
                ))}
              </div>
              {!expanded[`list-${si}`] && !query && s.items.length > PAGE ? (
                <button type="button" className="mx-secondary-action" onClick={() => setExpanded((e) => ({ ...e, [`list-${si}`]: true }))}>
                  Ver más en {s.name} ({s.items.length - PAGE} más)
                </button>
              ) : null}
            </section>
          ))
        )}
      </div>
        </>
      )}
    </div>
    </CardCtx.Provider>
  );
}

/** Tarjeta de producto. Reutilizada por la vista lista y por la vista carta. */
function ProductCard({ p }: { p: any }) {
  const {
    featuredIds, overrides, modifiersByProduct, skin, vertical,
    ordering, informative, vendor, onOpenProduct,
  } = useCardContext();
  const useMxImage = mxSkinUsesMxImage(skin);
  const ov = overrides[String(p.id)] || null;
  // "Recomendado" (badge) es sólo `ov.recommended`; estar en el rail de
  // destacados no lo convierte en recomendado.
  const promo = isValidPromo({ price: p.price, promo_price: p.promo_price });
  const available = p.available !== false;
  const photo = ov?.heroImageUrl || p.image_url;
  const desc = typeof p.description === "string" ? p.description.trim() : "";
  const variants = (modifiersByProduct[String(p.id)] || []) as any[];
  const packSize = Number(p.pack_size) >= 2 ? Number(p.pack_size) : null;
  // Se puede sumar a la lista aunque no haya pedido (carta sola): la lista es
  // informativa y vive en su propio almacenamiento.
  // Combos y venta por kilo nunca van con un toque (necesitan armado/peso):
  // la tarjeta abre la ficha, que ya arma el combo y pesa con reglas.
  const isCombo = (p as { mx_combo?: boolean }).mx_combo === true;
  const isKg = p.unit === "kg";
  const canQuickAdd = (ordering || informative) && vendor && available && variants.length === 0
    && !(isCombo || isKg);
  const price = p.promo_price != null ? Number(p.promo_price) : Number(p.price ?? 0);

  return (
    <div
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
          useMxImage
            ? <MxImage src={photo} name={p.name} alt={p.name} category={p.category} className="w-full h-full" />
            : <ProductImage src={photo} name={p.name} category={p.category} vertical={vertical} alt={p.name} className="w-full h-full" />
        ) : (
          <MxNoPhoto name={p.name} category={p.category} />
        )}
        {!available && <span className="mx-card-badge mx-card-badge-muted">Agotado</span>}
        {available && promo && <span className="mx-card-badge">Promo</span>}
        {available && !promo && ov?.recommended ? <span className="mx-card-badge">Recomendado</span> : null}
        {available && !promo && !ov?.recommended && ov?.badge ? <span className="mx-card-badge">{ov.badge}</span> : null}
      </div>
      <div className="mx-product-body">
        <p className="mx-product-name">{p.name}</p>
        {desc && <p className="mx-product-desc">{desc}</p>}
        <div className="mx-product-footer">
          <div className="mx-product-price">
            <MxPrice price={p.price ?? null} promo={p.promo_price ?? null} unit={p.unit ?? null} packSize={packSize} packPrice={packSize ? Number(p.packPrice ?? p.price ?? 0) : undefined} cashDiscountPct={vendor?.cashDiscountPct ?? null} excluded={p.cash_discount_excluded === true} hasPromo={p.promo_price != null} size="sm" />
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
}
