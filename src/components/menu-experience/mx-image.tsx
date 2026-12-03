"use client";

import { useState } from "react";
import { MxNoPhoto } from "./mx-no-photo";

/**
 * Imagen de Azahar: fotografía real + estado de carga + no-photo diseñado.
 * Sin relleno aleatorio, sin emoji, sin ilustraciones. Lazy por defecto.
 */
export function MxImage({
  src, alt, name, className, eager = false, fit = "cover", category = null,
}: {
  src?: string | null;
  alt?: string;
  name?: string | null;
  className?: string;
  eager?: boolean;
  fit?: "cover" | "contain";
  category?: string | null;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const clean = typeof src === "string" ? src.trim() : "";

  if (!clean || failed) {
    return <MxNoPhoto name={name ?? alt ?? null} category={category} className={className} />;
  }

  return (
    <div className={`mx-img-wrap ${className ?? ""}`.trim()}>
      {!loaded && <span className="mx-img-skeleton" aria-hidden="true" />}
      <img
        src={clean}
        alt={alt ?? name ?? ""}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        fetchPriority={eager ? "high" : undefined}
        onLoad={() => setLoaded(true)}
        onError={() => { setFailed(true); setLoaded(true); }}
        className={`mx-img ${fit === "contain" ? "mx-img-contain" : "mx-img-cover"} ${loaded ? "is-loaded" : "is-loading"}`}
      />
    </div>
  );
}
