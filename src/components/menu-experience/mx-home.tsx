"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Clock3 } from "lucide-react";
import { ProductImage } from "@/components/product-image";
import type { MenuExperienceConfig, MxProductOverride, MxSkinId } from "@/lib/menu-experience";
import { mxSkinCopy, mxSkinUsesMxImage } from "@/lib/menu-experience";
import { isValidPromo } from "@/lib/promo";
import { MxPrice } from "./mx-price";
import { MxNoPhoto } from "./mx-no-photo";
import { MxImage } from "./mx-image";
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
  /** Carta sola: la lista es informativa (para mostrársela al mozo). */
  informative?: boolean;
  /** Skin visual configurado del comercio (preset CSS/copy); null = genérico. */
  skin?: MxSkinId | null;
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

/** Datos ahorrados del navegador: con Save-Data no se baja el video. */
function useSaveData(): boolean {
  const [saveData, setSaveData] = useState(false);
  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) setSaveData(true);
  }, []);
  return saveData;
}

/** Producto destacado con fotografía real disponible en el catálogo. */
function hasRealPhoto(p: any, ov: MxProductOverride | null): boolean {
  const src = ov?.heroImageUrl || p?.image_url;
  return typeof src === "string" && src.trim() !== "";
}

/** Fallback for uploads already recorded in menu_experience_media. */
function mxMediaUrl(media: unknown[], kind: string): string | null {
  for (const item of media || []) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (record.kind !== kind || typeof record.url !== "string") continue;
    const url = record.url.trim();
    if (!url) continue;
    if (url.startsWith("/uploads/") || /^https?:\/\//i.test(url)) return url;
  }
  return null;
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
  informative = false,
  skin = null,
}: Props) {
  const skinCopy = mxSkinCopy(skin);
  const useMxImage = mxSkinUsesMxImage(skin);
  const reduced = useReducedMotion();
  const saveData = useSaveData();
  const heroRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLElement | null>(null);
  const hero = mx.hero;
  const mediaPoster = mxMediaUrl(mx.media, "poster");
  const mediaVideo = mxMediaUrl(mx.media, "hero_video");
  const heroVideoSource = hero.media_type === "image"
    ? null
    : hero.video_url || mediaVideo;
  const heroImage = hero.image_url || hero.poster_url || mediaPoster || coverUrl || null;
  const heroVideoPoster = hero.poster_url || mediaPoster || heroImage || undefined;
  const [videoFailed, setVideoFailed] = useState(false);
  // Con datos ahorrados: poster primero, sin bajar el video.
  const heroVideo = !videoFailed && !saveData ? resolveMxVideo(heroVideoSource) : null;
  const logo = mx.brand.logo_url || logoUrl || null;
  useEffect(() => { setVideoFailed(false); }, [heroVideoSource]);

  useEffect(() => {
    if (reduced || !mediaRef.current) return;
    const el = mediaRef.current;
    let raf = 0;
    function onScroll() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const rect = heroRef.current?.getBoundingClientRect();
        if (!rect) return;
        const offset = Math.max(-24, Math.min(24, -rect.top * 0.05));
        el.style.setProperty("--mx-parallax", `${offset}px`);
      });
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", onScroll); };
  }, [reduced]);

  const todayHoursText = (() => {
    if (!hoursText) return null;
    const weekly = parseWeeklyHours(hoursText);
    if (!weekly) return hoursText;
    const today = weekly.find((d) => d.dayIdx === todayWeekDay());
    return today ? `Hoy ${today.text}` : hoursText;
  })();

  // Sección destacados: fotografía real disponible en el catálogo.
  const railItems = useMemo(() => {
    const pool = featured.length ? featured : promos;
    const withPhoto = pool.filter((p) => hasRealPhoto(p, overrides[String(p.id)] || null));
    return withPhoto.slice(0, 10);
  }, [featured, promos, overrides]);

  // Copy de portada: sale de la configuración del comercio (`hero`, editable en
  // Diseño). Los comercios con skin propia lo tienen sembrado en su fila.
  const heroTitle = hero.title ?? `Bienvenido a ${vendorName}`;
  const heroSubtitle = hero.subtitle ?? null;
  const heroCta = hero.cta ?? (ordering ? "Ver el menú" : "Explorar menú");
  const storeName = vendorName;

  return (
    <div className="mx-home">
      {/* Portada inmersiva */}
      <section ref={heroRef} className="mx-hero mx-fade-in" aria-label="Portada">
        <div className="mx-hero-media-wrap">
          {heroVideo ? (
            heroVideo.kind === "direct" ? (
              <video
                ref={mediaRef as React.RefObject<HTMLVideoElement>}
                className="mx-hero-media mx-parallax"
                src={heroVideo.src}
                poster={heroVideoPoster}
                autoPlay={!reduced}
                muted
                loop
                playsInline
                preload="metadata"
                aria-label="Video de portada"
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
              decoding="async"
              fetchPriority="high"
            />
          ) : (
            <div className="mx-hero-media mx-hero-placeholder" aria-hidden="true" />
          )}
        </div>

        <div className="mx-hero-overlay" aria-hidden="true" />

        <div className="mx-hero-content" style={hero.align === "center" ? { textAlign: "center" } : undefined}>
          <div className="mx-hero-brand" style={hero.align === "center" ? { justifyContent: "center" } : undefined}>
            {logo ? (
              <span className="mx-hero-logo">
                {useMxImage ? <MxImage src={logo} name={storeName} alt={storeName} className="w-full h-full" eager /> : <ProductImage src={logo} name={storeName} alt={storeName} className="w-full h-full" eager />}
              </span>
            ) : (
              <span className="mx-hero-logo mx-hero-logo-text" aria-hidden="true">
                {storeName.charAt(0).toUpperCase()}
              </span>
            )}
            <div className="mx-hero-brand-text">
              {rubro ? <p className="mx-hero-kicker">{rubro}</p> : null}
              <p className="mx-hero-store">{storeName}</p>
            </div>
          </div>

          <h1 className="mx-hero-title">{heroTitle}</h1>
          {heroSubtitle && <p className="mx-hero-sub">{heroSubtitle}</p>}

          <div className="mx-hero-meta" style={hero.align === "center" ? { justifyContent: "center" } : undefined}>
            {open === true && <span className="mx-chip mx-chip-open">Abierto ahora</span>}
            {open === false && <span className="mx-chip mx-chip-closed">Cerrado ahora</span>}
            {todayHoursText && (
              <span className="mx-hero-hours">
                <Clock3 size={14} aria-hidden="true" />
                {todayHoursText}
              </span>
            )}
          </div>

          <div className="mx-hero-actions" style={hero.align === "center" ? { justifyContent: "center" } : undefined}>
            <button onClick={onEnterMenu} className="mx-primary-action mx-hero-cta">
              {heroCta}
              <ArrowRight size={18} aria-hidden="true" />
            </button>
            {informative && (
              <p className="mx-hero-hint" style={{ fontSize: 13, marginTop: 10, textAlign: "center", opacity: 0.85 }}>
                Recorré el menú, armá tu lista y mostrásela al mozo.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Productos destacados: carrusel horizontal con datos reales */}
      {railItems.length > 0 && (
        <section className="mx-feature-section" aria-label="Productos destacados">
          <div className="mx-section-heading">
            <div>
              <p className="mx-section-kicker">{skinCopy.featuredKicker ?? "Recomendados"}</p>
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
              const recommended = ov?.recommended === true;
              const photo = ov?.heroImageUrl || p.image_url;
              const key = String(p.id ?? i);
              return (
                <button
                  key={key}
                  role="listitem"
                  className="mx-feature-card"
                  onClick={() => onOpenProduct?.(p)}
                  aria-label={`Ver ${p.name}`}
                >
                  <div className="mx-feature-img">
                    {photo ? (
                      useMxImage ? <MxImage src={photo} name={p.name} alt={p.name} category={p.category} className="w-full h-full" /> : <ProductImage src={photo} name={p.name} category={p.category} vertical={vertical} alt={p.name} className="w-full h-full" />
                    ) : (
                      <MxNoPhoto name={p.name} category={p.category} />
                    )}
                    {!promo && recommended ? <span className="mx-card-badge">Recomendado</span> : null}
                    {promo ? <span className="mx-card-badge">Promo</span> : null}
                    {!promo && !recommended && ov?.badge ? <span className="mx-card-badge">{ov.badge}</span> : null}
                  </div>
                  <div className="mx-feature-body">
                    <p className="mx-product-name">{p.name}</p>
                    {typeof p.description === "string" && p.description.trim() ? (
                      <p className="mx-feature-desc">{p.description.trim()}</p>
                    ) : (
                      <p className="mx-feature-desc">Ver ficha del producto.</p>
                    )}
                    <div className="mx-product-price">
                      <MxPrice price={p.price ?? null} promo={p.promo_price ?? null} packSize={Number(p.pack_size) >= 2 ? Number(p.pack_size) : null} packPrice={Number(p.pack_size) >= 2 ? Number(p.packPrice ?? p.price ?? 0) : undefined} size="sm" />
                    </div>
                    <span className="mx-product-action">
                      Ver ficha
                      <ArrowRight size={14} aria-hidden="true" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Acceso al menú completo */}
      <div className="mx-home-cta">
        <p className="mx-section-kicker">{skinCopy.catalogKicker ?? "Catálogo"}</p>
        <h2>{skinCopy.catalogTitle ?? "Ver el menú"}</h2>
        <p>{skinCopy.catalogText ?? "Consultá todos los productos disponibles."}</p>
        <button onClick={onEnterMenu} className="mx-secondary-action">
          Ver el menú completo <ArrowRight size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
