"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type MxState = {
  enabled: boolean; published: boolean; mode: "menu_only" | "ordering" | "both";
  template: string; cardStyle: string; density: string;
  hero: { title?: string | null; subtitle?: string | null; cta?: string | null; image_url?: string | null; video_url?: string | null; poster_url?: string | null; overlay?: number; align?: "left" | "center"; media_type?: "image" | "video" | null; };
  theme: { primary?: string; accent?: string; background?: string; surface?: string; text?: string; muted?: string; fontDisplay?: string | null; fontBody?: string | null; };
  orderingMethods: { pickup: boolean; delivery: boolean; mesa: boolean; mostrador?: boolean };
  hoursOverride?: string | null;
  locale?: string;
  brand?: { logo_url?: string | null; cover_url?: string | null };
  promoIds?: string[];
  featured?: unknown[];
  categoryOrder?: string[];
  sections?: unknown[];
  qr?: Record<string, unknown>;
};

const DEFAULTS: MxState = {
  enabled: true, published: true, mode: "both", template: "immersive-hybrid", cardStyle: "overlay", density: "comfortable",
  hero: {}, theme: {}, orderingMethods: { pickup: true, delivery: true, mesa: false, mostrador: false }, hoursOverride: null,
  locale: "es-AR", brand: {}, promoIds: [], featured: [], categoryOrder: [], sections: [], qr: {},
};

/** F7 — MENU EXPERIENCE admin. `gateRequest`. Preview real + publicar. */
export default function MenuExperienceAdmin() {
  const [vendorSlug, setVendorSlug] = useState<string | null>(null);
  const [notAvailable, setNotAvailable] = useState(false);
  const [mx, setMx] = useState<MxState>(DEFAULTS);
  const [ready, setReady] = useState<boolean | null>(null);
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const me = await fetch("/api/vendor/me").then((r) => r.json()).catch(() => ({}));
        setVendorSlug(me?.vendor?.slug ?? null);
        // MENU EXPERIENCE por ahora solo para gastronomía.
        const vt = String(me?.vendor?.vertical ?? "").toLowerCase();
        if (vt && vt !== "gastronomia") { setNotAvailable(true); return; }
        const r = await fetch("/api/vendor/menu-experience");
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { setMsg(d?.error || "No se pudo cargar"); return; }
        setReady(d.ready ?? null);
        if (d.mx) setMx({ ...DEFAULTS, ...d.mx, hero: { ...d.mx.hero }, theme: { ...d.mx.theme }, orderingMethods: { ...DEFAULTS.orderingMethods, ...(d.mx.orderingMethods || {}) } });
      } catch { setMsg("No se pudo cargar"); }
    })();
  }, []);

  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadingPoster, setUploadingPoster] = useState(false);

  async function uploadMedia(
    file: File | null | undefined,
    kind: "hero_video" | "hero_image" | "poster",
    target: "video_url" | "image_url" | "poster_url",
    setBusy: (v: boolean) => void
  ) {
    if (!file) return;
    setBusy(true); setMsg("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", kind);
      form.append("folder", "menu-experience");
      const r = await fetch("/api/vendor/menu-experience/media", { method: "POST", body: form });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.url) { setMsg(d?.error || "No se pudo subir"); setBusy(false); return; }
      // mismo patrón que imagen: setea URL + queda `menu_experience_media`, después `Guardar`.
      const url = d.url as string;
      setMx((m) => ({ ...m, hero: { ...m.hero, [target]: url } }));
      setMsg(kind === "hero_video" ? "Video subido. Tocá Guardar." : "Foto subida. Tocá Guardar.");
    } catch { setMsg("No se pudo subir"); }
    setBusy(false);
  }

  async function save() {
    setSaving(true); setMsg("");
    try {
      const r = await fetch("/api/vendor/menu-experience", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(mx) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg(d?.error || "No se pudo guardar"); setSaving(false); return; }
      setMsg("Guardado"); if (d.mx) setMx({ ...DEFAULTS, ...d.mx, hero: { ...d.mx.hero }, theme: { ...d.mx.theme }, orderingMethods: { ...DEFAULTS.orderingMethods, ...(d.mx.orderingMethods || {}) } });
    } catch { setMsg("No se pudo guardar"); }
    setSaving(false);
  }

  const previewUrl = vendorSlug ? `/menu/${vendorSlug}?preview=1` : null;

  if (notAvailable) {
    return (
      <main className="ts-ui app-ui" style={{ maxWidth: 880, margin: "0 auto", padding: "1.25rem" }}>
        <h1 style={{ fontSize: 24, fontWeight: 800, marginBottom: 4 }}>MENU EXPERIENCE</h1>
        <p style={{ color: "#667085" }}>Por ahora MENU EXPERIENCE está solo para gastronomía. No disponible en este rubro.</p>
      </main>
    );
  }

  return (
    <main className="ts-ui app-ui" style={{ maxWidth: 880, margin: "0 auto", padding: "1.25rem" }}>
      <h1 style={{ fontSize: 24, fontWeight: 800, marginBottom: 4 }}>MENU EXPERIENCE</h1>
      <p className="mx-muted" style={{ color: "#667085", marginBottom: 12 }}>Menú inmersivo `/menu/[slug]`. Reusa tu catálogo; no duplica precio ni pedidos.</p>
      {ready === false && <div style={{ background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: 12, padding: 12, marginBottom: 12, color: "#9a3412" }}>Falta aplicar <code>supabase/self-host/migrate-menu-experience.sql</code>. Avisá para correrla; el resto sigue.</div>}
      {msg && <div style={{ marginBottom: 12, fontSize: 14 }}>{msg}</div>}

      <section style={{ display: "grid", gap: 10, marginBottom: 16 }}>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={mx.enabled} onChange={(e) => setMx({ ...mx, enabled: e.target.checked })} /> Habilitado</label>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={mx.published} onChange={(e) => setMx({ ...mx, published: e.target.checked })} /> Publicado</label>
        <label>Modalidad
          <select value={mx.mode} onChange={(e) => setMx({ ...mx, mode: e.target.value as MxState["mode"] })} style={{ marginLeft: 8, padding: 6 }}>
            <option value="menu_only">MENU ONLY</option><option value="ordering">MENU + ORDERING</option><option value="both">BOTH</option>
          </select>
        </label>
        <label>Plantilla
          <select value={mx.template} onChange={(e) => setMx({ ...mx, template: e.target.value })} style={{ marginLeft: 8, padding: 6 }}>
            {["immersive-hybrid", "cinematic", "editorial", "minimal", "bold"].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label>Estilo de tarjeta
          <select value={mx.cardStyle} onChange={(e) => setMx({ ...mx, cardStyle: e.target.value })} style={{ marginLeft: 8, padding: 6 }}>
            {["overlay", "split", "stacked", "minimal"].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
      </section>

      <section style={{ display: "grid", gap: 8, marginBottom: 16 }}>
        <h2 style={{ fontWeight: 700 }}>Portada</h2>
        <input placeholder="Título" value={mx.hero.title ?? ""} onChange={(e) => setMx({ ...mx, hero: { ...mx.hero, title: e.target.value } })} style={{ padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        <input placeholder="Bajada" value={mx.hero.subtitle ?? ""} onChange={(e) => setMx({ ...mx, hero: { ...mx.hero, subtitle: e.target.value } })} style={{ padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        <input placeholder="CTA" value={mx.hero.cta ?? ""} onChange={(e) => setMx({ ...mx, hero: { ...mx.hero, cta: e.target.value } })} style={{ padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        <input placeholder="Foto URL" value={mx.hero.image_url ?? ""} onChange={(e) => setMx({ ...mx, hero: { ...mx.hero, image_url: e.target.value } })} style={{ padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        <label style={{ fontSize: 13, color: "#667085" }}>Subir foto (como imagen)
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif" disabled={uploadingImage} onChange={(e) => uploadMedia(e.target.files?.[0], "hero_image", "image_url", setUploadingImage)} style={{ display: "block", marginTop: 4 }} />
        </label>
        <input placeholder="Video URL (o URL subida)" value={mx.hero.video_url ?? ""} onChange={(e) => setMx({ ...mx, hero: { ...mx.hero, video_url: e.target.value } })} style={{ padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        {/* Igual que imágenes: subir video. MP4/WebM/MOV/M4V, ≤25 MB. */}
        <label style={{ fontSize: 13, color: "#667085" }}>Subir video (igual que imagen)
          <input
            type="file"
            accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v"
            disabled={uploadingVideo}
            onChange={(e) => uploadMedia(e.target.files?.[0], "hero_video", "video_url", setUploadingVideo)}
            style={{ display: "block", marginTop: 4 }}
          />
        </label>
        <p style={{ fontSize: 11, color: "#667085" }}>Video optimizado MP4 (H.264/AAC) o WebM. No YouTube necesario; YouTube/Vimeo por URL también. ≤25 MB. `Guardar` después.</p>
        <input placeholder="Poster del video (URL) — si vacío, usa la foto de portada" value={mx.hero.poster_url ?? ""} onChange={(e) => setMx({ ...mx, hero: { ...mx.hero, poster_url: e.target.value } })} style={{ padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        <label style={{ fontSize: 13, color: "#667085" }}>Subir poster (igual que imagen)
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif" disabled={uploadingPoster} onChange={(e) => uploadMedia(e.target.files?.[0], "poster", "poster_url", setUploadingPoster)} style={{ display: "block", marginTop: 4 }} />
        </label>
      </section>

      <section style={{ display: "grid", gap: 8, marginBottom: 16 }}>
        <h2 style={{ fontWeight: 700 }}>Paleta</h2>
        {(["primary", "accent", "background", "surface", "text", "muted"] as const).map((k) => (
          <label key={k} style={{ display: "flex", gap: 8, alignItems: "center", textTransform: "capitalize" }}>{k}
            <input type="color" value={/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(mx.theme[k] ?? "") ? (mx.theme[k] ?? "#000000") : "#000000"} onChange={(e) => setMx({ ...mx, theme: { ...mx.theme, [k]: e.target.value } })} />
            <input value={mx.theme[k] ?? ""} onChange={(e) => setMx({ ...mx, theme: { ...mx.theme, [k]: e.target.value } })} style={{ padding: 6, borderRadius: 8, border: "1px solid #ddd", width: 120 }} />
          </label>
        ))}
      </section>

      <section style={{ display: "grid", gap: 8, marginBottom: 16 }}>
        <h2 style={{ fontWeight: 700 }}>Avanzado</h2>
        <label style={{ fontSize: 13, color: "#667085" }}>Horarios propios (si vacío, usa horarios del comercio)
          <input value={mx.hoursOverride ?? ""} onChange={(e) => setMx({ ...mx, hoursOverride: e.target.value || null })} placeholder='lun: 09:00-22:00' style={{ display: "block", width: "100%", marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        </label>
        <label style={{ fontSize: 13, color: "#667085" }}>Idioma
          <input value={mx.locale ?? "es-AR"} onChange={(e) => setMx({ ...mx, locale: e.target.value })} style={{ display: "block", width: 140, marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        </label>
        <label style={{ fontSize: 13, color: "#667085" }}>Logo (URL)
          <input value={mx.brand?.logo_url ?? ""} onChange={(e) => setMx({ ...mx, brand: { ...mx.brand, logo_url: e.target.value || null } })} style={{ display: "block", width: "100%", marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        </label>
        <label style={{ fontSize: 13, color: "#667085" }}>Cover (URL)
          <input value={mx.brand?.cover_url ?? ""} onChange={(e) => setMx({ ...mx, brand: { ...mx.brand, cover_url: e.target.value || null } })} style={{ display: "block", width: "100%", marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        </label>
        <label style={{ fontSize: 13, color: "#667085" }}>Oscurecimiento portada (0–1)
          <input type="number" min={0} max={1} step={0.05} value={mx.hero.overlay ?? 0.45} onChange={(e) => setMx({ ...mx, hero: { ...mx.hero, overlay: Number(e.target.value) } })} style={{ display: "block", width: 100, marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
        </label>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={mx.hero.align === "center"} onChange={(e) => setMx({ ...mx, hero: { ...mx.hero, align: e.target.checked ? "center" : "left" } })} /> Portada centrada</label>
        <label style={{ fontSize: 13, color: "#667085" }}>IDs promos destacados (uno por línea)
          <textarea value={(mx.promoIds ?? []).join("\n")} onChange={(e) => setMx({ ...mx, promoIds: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })} rows={2} style={{ display: "block", width: "100%", marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ddd", fontFamily: "monospace", fontSize: 12 }} />
        </label>
        <label style={{ fontSize: 13, color: "#667085" }}>Orden de categorías (ids, uno por línea)
          <textarea value={(mx.categoryOrder ?? []).join("\n")} onChange={(e) => setMx({ ...mx, categoryOrder: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })} rows={2} style={{ display: "block", width: "100%", marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ddd", fontFamily: "monospace", fontSize: 12 }} />
        </label>
        <label style={{ fontSize: 13, color: "#667085" }}>Featured (JSON)
          <textarea value={JSON.stringify(mx.featured ?? [], null, 2)} onChange={(e) => { try { setMx((m) => ({ ...m, featured: JSON.parse(e.target.value || "[]") })); } catch { /* JSON inválido: no tocar */ } }} rows={3} style={{ display: "block", width: "100%", marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ddd", fontFamily: "monospace", fontSize: 12 }} />
        </label>
        <label style={{ fontSize: 13, color: "#667085" }}>Sections (JSON)
          <textarea value={JSON.stringify(mx.sections ?? [], null, 2)} onChange={(e) => { try { setMx((m) => ({ ...m, sections: JSON.parse(e.target.value || "[]") })); } catch { /* JSON inválido */ } }} rows={3} style={{ display: "block", width: "100%", marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ddd", fontFamily: "monospace", fontSize: 12 }} />
        </label>
        <label style={{ fontSize: 13, color: "#667085" }}>QR (JSON)
          <textarea value={JSON.stringify(mx.qr ?? {}, null, 2)} onChange={(e) => { try { setMx((m) => ({ ...m, qr: JSON.parse(e.target.value || "{}") })); } catch { /* JSON inválido */ } }} rows={3} style={{ display: "block", width: "100%", marginTop: 4, padding: 8, borderRadius: 8, border: "1px solid #ddd", fontFamily: "monospace", fontSize: 12 }} />
        </label>
      </section>

      <section style={{ display: "grid", gap: 6, marginBottom: 16 }}>
        <h2 style={{ fontWeight: 700 }}>Modalidades</h2>
        <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={mx.orderingMethods.pickup} onChange={(e) => setMx({ ...mx, orderingMethods: { ...mx.orderingMethods, pickup: e.target.checked } })} /> Retiro</label>
        <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={mx.orderingMethods.delivery} onChange={(e) => setMx({ ...mx, orderingMethods: { ...mx.orderingMethods, delivery: e.target.checked } })} /> Envío</label>
        <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={mx.orderingMethods.mesa} onChange={(e) => setMx({ ...mx, orderingMethods: { ...mx.orderingMethods, mesa: e.target.checked } })} /> Mesa</label>
        <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={mx.orderingMethods.mostrador === true} onChange={(e) => setMx({ ...mx, orderingMethods: { ...mx.orderingMethods, mostrador: e.target.checked } })} /> Mostrador</label>
      </section>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <button onClick={save} disabled={saving} style={{ padding: "0.7rem 1.1rem", borderRadius: 12, background: "#4f46e5", color: "#fff", border: 0, fontWeight: 700 }}>{saving ? "Guardando…" : "Guardar"}</button>
        {previewUrl && <a href={previewUrl} target="_blank" rel="noopener noreferrer" style={{ padding: "0.7rem 1.1rem", borderRadius: 12, border: "1px solid #ddd", fontWeight: 700 }}>Vista previa real</a>}
        {vendorSlug && <Link href={`/menu/${vendorSlug}`} target="_blank" style={{ padding: "0.7rem 1.1rem", borderRadius: 12, border: "1px solid #ddd", fontWeight: 700 }}>Ver publicada</Link>}
      </div>
      <p style={{ fontSize: 12, color: "#667085", marginTop: 12 }}>F8 QR: `/menu/{vendorSlug ?? "slug"}`, `?table=`, `?campaign=`. Mantener QR `/carta` + `/tienda`.</p>
    </main>
  );
}
