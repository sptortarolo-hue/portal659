"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type MxState = {
  enabled: boolean; published: boolean; mode: "menu_only" | "ordering" | "both";
  template: string; cardStyle: string; density: string;
  hero: { title?: string | null; subtitle?: string | null; cta?: string | null; image_url?: string | null; video_url?: string | null; };
  theme: { primary?: string; accent?: string; background?: string; surface?: string; text?: string; muted?: string; fontDisplay?: string | null; fontBody?: string | null; };
  orderingMethods: { pickup: boolean; delivery: boolean; mesa: boolean; mostrador?: boolean };
  hoursOverride?: string | null;
};

const DEFAULTS: MxState = {
  enabled: true, published: true, mode: "both", template: "immersive-hybrid", cardStyle: "overlay", density: "comfortable",
  hero: {}, theme: {}, orderingMethods: { pickup: true, delivery: true, mesa: false, mostrador: false }, hoursOverride: null,
};

/** F7 — MENU EXPERIENCE admin. `gateRequest`. Preview real + publicar. */
export default function MenuExperienceAdmin() {
  const [vendorSlug, setVendorSlug] = useState<string | null>(null);
  const [mx, setMx] = useState<MxState>(DEFAULTS);
  const [ready, setReady] = useState<boolean | null>(null);
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const me = await fetch("/api/vendor/me").then((r) => r.json()).catch(() => ({}));
        setVendorSlug(me?.vendor?.slug ?? null);
        const r = await fetch("/api/vendor/menu-experience");
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { setMsg(d?.error || "No se pudo cargar"); return; }
        setReady(d.ready ?? null);
        if (d.mx) setMx({ ...DEFAULTS, ...d.mx, hero: { ...d.mx.hero }, theme: { ...d.mx.theme }, orderingMethods: { ...DEFAULTS.orderingMethods, ...(d.mx.orderingMethods || {}) } });
      } catch { setMsg("No se pudo cargar"); }
    })();
  }, []);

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
        <input placeholder="Video URL" value={mx.hero.video_url ?? ""} onChange={(e) => setMx({ ...mx, hero: { ...mx.hero, video_url: e.target.value } })} style={{ padding: 8, borderRadius: 8, border: "1px solid #ddd" }} />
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
