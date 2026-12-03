"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Clock3, MapPin } from "lucide-react";
import { ProductImage } from "@/components/product-image";
import type { MenuExperienceConfig, MxProductOverride } from "@/lib/menu-experience";
import { isValidPromo } from "@/lib/promo";
import { MxPrice } from "./mx-price";
import { resolveMxVideo } from "@/lib/mx-video";
import { parseWeeklyHours, todayWeekDay } from "@/lib/open-hours";

type Props = {
  mx: MenuExperienceConfig;
  vendorName: string;
  rubro?: string | null;
  logoUrl?: string | null;
  coverUrl?: string | null;
  vertical?: string | null;
  open?: boolean | null;
  hoursText?: string | null;
  promos?: any[];
  featured?: any[];
  featuredIds?: Set<string>;
  overrides?: Record<string, MxProductOverride>;
  onEnterMenu: () => void;
  onOpenProduct?: (p: any) => void;
  ordering?: boolean;
};

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

export function MxHome({
  mx,
  vendorName,
  rubro,
  logoUrl,
  coverUrl,
  vertical,
  open,
  hoursText,
  promos = [],
  featured = [],
  featuredIds,
  overrides = {},
  onEnterMenu,
  onOpenProduct,
  ordering,
}: Props) {
  const reduced = useReducedMotion();
  const heroRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLElement | null>(null);
  const hero = mx.hero;
  const heroImage = hero.image_url || coverUrl || hero.poster_url || null;
  const [videoFailed, setVideoFailed] = useState(false);
  const heroVideo = !reduced && !videoFailed ? resolveMxVideo(hero.video_url) : null;
  const logo = mx.brand.logo_url || logoUrl || null;
  const todayHoursText = (() => {
    if (!hoursText) return null;
    const weekly = parseWeeklyHours(hoursText);
    if (!weekly) return hoursText;
    const today = weekly.find((d) => d.dayIdx === todayWeekDay());
    return today ? `Hoy ${today.text}` : hoursText;
  })();
  useEffect(() => { setVideoFailed(false); }, [hero.video_url]);

  useEffect(() => {
    if (reduced || !mediaRef.current) return;
    const el = mediaRef.current;
    let raf = 0;
    function onScroll() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const rect = heroRef.current?.getBoundingClientRect();
        if (!rect) return;
        const offset = Math.max(-36, Math.min(36, -rect.top * 0.08));
        el.style.setProperty("--mx-parallax", `${offset}px`);
      });
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", onScroll); };
  }, [reduced]);

  const featuredItems = (featured.length ? featured : promos).slice(0, 8);
  const promoItems = promos.filter((p) => isValidPromo({ price: p.price, promo_price: p.promo_price })).slice(0, 8);
  const railItems = featuredItems.length ? featuredItems : promoItems;

  return (
    <div className="mx-home">
      {/* Portada alto impacto */}
      <section ref={heroRef} className="mx-hero mx-fade-in" aria-label="Portada">
        {heroVideo ? (
          heroVideo.kind === "direct" ? (
            <video
              ref={mediaRef as React.RefObject<HTMLVideoElement>}
              className="mx-hero-media mx-parallax"
              src={heroVideo.src}
              poster={hero.poster_url || heroImage || undefined}
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
              aria-hidden="true"
              onError={() => setVideoFailed(true)}
              onLoadedData={() => setVideoFailed(false)}
            />
          ) : (
            <iframe
              ref={mediaRef as React.RefObject<HTMLIFrameElement>}
              className="mx-hero-media mx-parallax"
              src={heroVideo.embed ?? undefined}
              title="Video de portada"
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
              allowFullScreen
              style={{ border: 0, pointerEvents: "none" }}
              aria-hidden="true"
            />
          )
        ) : heroImage ? (
          <img
            ref={mediaRef as React.RefObject<HTMLImageElement>}
            className="mx-hero-media mx-parallax"
            src={heroImage}
            alt=""
            aria-hidden="true"
            loading="eager"
          />
        ) : (
          <div className="mx-hero-media mx-hero-placeholder" aria-hidden="true" />
        )}

        <div className="mx-hero-overlay" aria-hidden="true" />

        <div className="mx-hero-content">
          <div className="mx-hero-brand">
            {logo ? (
              <span className="mx-hero-logo">
                <ProductImage src={logo} name={vendorName} alt={vendorName} className="w-full h-full" eager />
              </span>
            ) : (
              <span className="mx-hero-logo mx-hero-logo-text" aria-hidden="true">
                {vendorName.charAt(0).toUpperCase()}
              </span>
            )}
            <div className="mx-hero-brand-text">
              <p className="mx-hero-kicker">{rubro ?? ""}</p>
              <p className="mx-hero-store">{vendorName}</p>
            </div>
          </div>

          <h1 className="mx-hero-title">{hero.title ?? `Bienvenido a ${vendorName}`}</h1>
          {hero.subtitle && <p className="mx-hero-sub">{hero.subtitle}</p>}

          <div className="mx-hero-meta">
            {open === true && <span className="mx-chip mx-chip-open">Abierto ahora</span>}
            {open === false && <span className="mx-chip mx-chip-muted">Cerrado ahora</span>}
            {todayHoursText && (
              <span className="mx-hero-hours">
                <Clock3 size={14} aria-hidden="true" />
                {todayHoursText}
              </span>
            )}
            <span className="mx-hero-location">
              <MapPin size={14} aria-hidden="true" />
              Menú digital
            </span>
          </div>

          <div className="mx-hero-actions">
            <button onClick={onEnterMenu} className="mx-primary-action mx-add-pop">
              {hero.cta ?? (ordering ? "Ver el menú" : "Explorar menú")}
              <ArrowRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className={`mx-hero-align-${hero.align === "center" ? "center" : "left"}`} aria-hidden="true" />
      </section>

      {/* Carrusel de destacados con datos reales */}
      {railItems.length > 0 && (
        <section className="mx-feature-section" aria-label="Destacados">
          <div className="mx-section-heading">
            <div>
              <p className="mx-section-kicker">Selección de la casa</p>
              <h2>Destacados</h2>
            </div>
            <button className="mx-text-action" onClick={onEnterMenu}>
              Ver menú <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="mx-rail" role="list">
            {railItems.map((p, i) => {
              const ov = overrides[String(p.id)] || null;
              const promo = isValidPromo({ price: p.price, promo_price: p.promo_price });
              return (
                <button
                  key={String(p.id ?? i) + i}
                  role="listitem"
                  className="mx-feature-card mx-fade-up"
                  style={{ animationDelay: `${Math.min(i, 6) * 45}ms` }}
                  onClick={() => onOpenProduct?.(p)}
                  aria-label={`Ver ${p.name}`}
                >
                  <div className="mx-feature-img">
                    <ProductImage src={ov?.heroImageUrl || p.image_url} name={p.name} category={p.category} vertical={vertical} alt={p.name} className="w-full h-full" />
                    {promo && <span className="mx-card-badge">Promo</span>}
                    {!promo && ov?.badge && <span className="mx-card-badge">{ov.badge}</span>}
                  </div>
                  <div className="mx-feature-body">
                    <p className="mx-product-name">{p.name}</p>
                    {p.description && <p className="mx-product-desc">{p.description}</p>}
                    <div className="mx-product-price">
                      <MxPrice price={p.price ?? null} promo={p.promo_price ?? null} size="sm" />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Acceso al menú completo */}
      <div className="mx-home-cta">
        <p className="mx-section-kicker">Catálogo completo</p>
        <h2>Elegí tu momento</h2>
        <p>Café, desayunos, meriendas y especialidades con fotos, precio y disponibilidad.</p>
        <button onClick={onEnterMenu} className="mx-secondary-action">
          Ver el menú completo <ArrowRight size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
