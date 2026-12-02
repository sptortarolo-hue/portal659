"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { ProductImage } from "@/components/product-image";
import type { MenuExperienceConfig, MxProductOverride } from "@/lib/menu-experience";
import { isValidPromo } from "@/lib/promo";
import { MxPrice } from "./mx-price";
import { resolveMxVideo } from "@/lib/mx-video";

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
    on(); mq.addEventListener?.("change", on); return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

export function MxHome({ mx, vendorName, rubro, logoUrl, coverUrl, vertical, open, hoursText, promos = [], featured = [], featuredIds, overrides = {}, onEnterMenu, onOpenProduct, ordering }: Props) {
  const reduced = useReducedMotion();
  const heroRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLElement | null>(null);
  const hero = mx.hero;
  const heroImage = hero.image_url || coverUrl || hero.poster_url || null;
  const [videoFailed, setVideoFailed] = useState(false);
  const heroVideo = !reduced && !videoFailed ? resolveMxVideo(hero.video_url) : null;
  const logo = mx.brand.logo_url || logoUrl || null;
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
        const offset = Math.max(-60, Math.min(60, -rect.top * 0.18));
        el.style.setProperty("--mx-parallax", `${offset}px`);
      });
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", onScroll); };
  }, [reduced]);

  const featuredItems = (featured.length ? featured : promos).slice(0, 6);
  const promoItems = promos.filter((p) => isValidPromo({ price: p.price, promo_price: p.promo_price })).slice(0, 6);

  return (
    <div>
      {/* Portada inmersiva */}
      <section ref={heroRef} className="mx-hero mx-fade-in" aria-label="Portada">
        {heroVideo ? (
          heroVideo.kind === "direct" ? (
            <video
              ref={mediaRef as React.RefObject<HTMLVideoElement>}
              className="mx-hero-media mx-parallax"
              src={heroVideo.src}
              poster={hero.poster_url || heroImage || undefined}
              autoPlay muted loop playsInline preload="metadata"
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
          <img ref={mediaRef as React.RefObject<HTMLImageElement>} className="mx-hero-media mx-parallax" src={heroImage} alt="" aria-hidden="true" loading="eager" />
        ) : (
          <div className="mx-hero-media" style={{ background: `linear-gradient(135deg, var(--mx-primary), var(--mx-accent))` }} aria-hidden="true" />
        )}
        <div className="mx-hero-overlay" style={{ background: `linear-gradient(to top, rgba(0,0,0,${0.55 + hero.overlay * 0.3}), rgba(0,0,0,0.15) 55%, rgba(0,0,0,0.25))` }} aria-hidden="true" />
        <div className={`mx-hero-content ${hero.align === "center" ? "text-center" : ""}`} style={{ marginInline: hero.align === "center" ? "auto" : undefined }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10, justifyContent: hero.align === "center" ? "center" : "flex-start" }}>
            {logo && <span style={{ width: 48, height: 48, borderRadius: 999, overflow: "hidden", border: "2px solid rgba(255,255,255,.7)", flexShrink: 0, background: "#fff" }}><ProductImage src={logo} name={vendorName} alt={vendorName} className="w-full h-full" eager /></span>}
            <div>
              <p style={{ fontSize: 12, letterSpacing: ".08em", textTransform: "uppercase", opacity: 0.85 }}>{rubro ?? ""}</p>
              <p style={{ fontWeight: 800, fontSize: "clamp(1.1rem,4vw,1.5rem)", fontFamily: "var(--mx-font-display)" }}>{vendorName}</p>
            </div>
          </div>
          <h1 className="mx-hero-title">{hero.title ?? `Bienvenido a ${vendorName}`}</h1>
          {hero.subtitle && <p className="mx-hero-sub">{hero.subtitle}</p>}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 8, alignItems: "center" }}>
            {open === true && <span className="mx-chip" style={{ background: "#16a34a", color: "#fff" }}>Abierto ahora</span>}
            {open === false && <span className="mx-chip mx-chip-muted">Cerrado ahora</span>}
            {hoursText && <span style={{ fontSize: 12, opacity: 0.9 }}>{hoursText}</span>}
          </div>
          <button onClick={onEnterMenu} className="mx-bg-primary mx-add-pop" style={{ marginTop: 16, padding: "0.85rem 1.2rem", borderRadius: 14, fontWeight: 700, border: 0, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 8 }}>
            {hero.cta ?? "Ver el menú"} <ArrowRight size={18} />
          </button>
        </div>
      </section>

      {/* Promociones */}
      {promoItems.length > 0 && (
        <section style={{ padding: "1.25rem 1rem 0" }} aria-label="Promociones">
          <h2 style={{ fontWeight: 800, fontSize: "clamp(1.15rem,4vw,1.4rem)", fontFamily: "var(--mx-font-display)", marginBottom: 10 }}>Promociones</h2>
          <div className="mx-grid">
            {promoItems.map((p, i) => (
              <button key={p.id + i} className="mx-card mx-fade-up" style={{ animationDelay: `${i * 50}ms` }} onClick={() => onOpenProduct?.(p)}>
                <div className="mx-card-img" style={{ background: "var(--mx-surface)" }}><ProductImage src={p.image_url} name={p.name} category={p.category} vertical={vertical} alt={p.name} className="w-full h-full" /></div>
                <div style={{ padding: "0.7rem 0.8rem 0.9rem" }}>
                  <span className="mx-chip mx-chip-primary">Promo</span>
                  <p style={{ fontWeight: 700, fontSize: 15, marginTop: 4 }}>{p.name}</p>
                  <div style={{ marginTop: 6 }}><MxPrice price={p.price ?? null} promo={p.promo_price ?? null} size="sm" /></div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Productos destacados */}
      {featuredItems.length > 0 && (
        <section style={{ padding: "1.25rem 1rem 0" }} aria-label="Destacados">
          <h2 style={{ fontWeight: 800, fontSize: "clamp(1.15rem,4vw,1.4rem)", fontFamily: "var(--mx-font-display)", marginBottom: 10 }}>Destacados</h2>
          <div className="mx-grid">
            {featuredItems.map((p, i) => {
              const ov = overrides[String(p.id)] || null;
              return (
                <button key={p.id + i} className="mx-card mx-fade-up" style={{ animationDelay: `${i * 50}ms` }} onClick={() => onOpenProduct?.(p)}>
                  <div className="mx-card-img" style={{ background: "var(--mx-surface)" }}><ProductImage src={ov?.heroImageUrl || p.image_url} name={p.name} category={p.category} vertical={vertical} alt={p.name} className="w-full h-full" /></div>
                  <div style={{ padding: "0.7rem 0.8rem 0.9rem" }}>
                    <p style={{ fontWeight: 700, fontSize: 15 }}>{p.name}</p>
                    <div style={{ marginTop: 6 }}><MxPrice price={p.price ?? null} promo={p.promo_price ?? null} size="sm" /></div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Acceso al menú */}
      <div style={{ padding: "1.5rem 1rem 2rem", textAlign: "center" }}>
        <button onClick={onEnterMenu} style={{ padding: "0.9rem 1.4rem", borderRadius: 14, fontWeight: 700, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)", cursor: "pointer" }}>
          Ver el menú completo <ArrowRight size={18} style={{ verticalAlign: "middle" }} />
        </button>
      </div>
    </div>
  );
}
