"use client";

import { useState, useMemo, useEffect } from "react";
import { MxRoot } from "./mx-root";
import { MxHome } from "./mx-home";
import { MxExplore } from "./mx-explore";
import { MxProductDetail } from "./mx-product-detail";
import { MxBottomNav } from "./mx-bottom-nav";
import type { MxPublicModel } from "@/lib/menu-experience-server";
import type { MxProductOverride } from "@/lib/menu-experience";
import { rubroLabel, verticalDisplayName } from "@/lib/config";

type View = "home" | "menu" | "search";

export function MxApp({ model, initialProductId }: { model: MxPublicModel; initialProductId?: string | null }) {
  const { vendor, mx, products, sections, promos, categories, featuredIds, overrides, ordering, vertical, open, hours, table } = model;
  const [view, setView] = useState<View>("home");
  const [openProduct, setOpenProduct] = useState<any | null>(null);
  const [orderCount] = useState(0); // F6: wire to cart

  const featuredSet = useMemo(() => new Set(featuredIds), [featuredIds]);
  const featured = useMemo(() => products.filter((p) => featuredSet.has(String(p.id))), [products, featuredSet]);
  const vendorName = String(vendor.store_name ?? vendor.slug ?? "");
  const rubro = rubroLabel(vendor.category as string | null) ?? verticalDisplayName(vertical);
  const logoUrl = (vendor.logo_url as string | null) ?? (vendor.image_url as string | null) ?? null;
  const coverUrl = mx.brand.cover_url ?? (vendor.image_url as string | null) ?? null;
  const overridesTyped = overrides as Record<string, MxProductOverride>;

  // Preservar contexto: producto inicial por ?product=
  useEffect(() => {
    if (initialProductId) {
      const p = products.find((x) => String(x.id) === initialProductId);
      if (p) setOpenProduct(p);
    }
  }, [initialProductId, products]);

  function goToMenu() { setView("menu"); window.scrollTo({ top: 0, behavior: "smooth" }); }
  function openById(p: any) { setOpenProduct(p); }

  return (
    <MxRoot theme={mx.theme} template={mx.template} cardStyle={mx.cardStyle} density={mx.density} style={{ minHeight: "100dvh", paddingBottom: 96 }}>
      {view === "home" ? (
        <MxHome
          mx={mx} vendorName={vendorName} rubro={rubro} logoUrl={logoUrl} coverUrl={coverUrl} vertical={vertical}
          open={open} hoursText={null} promos={promos as any[]} featured={featured as any[]} featuredIds={featuredSet} overrides={overridesTyped}
          ordering={ordering} onEnterMenu={goToMenu} onOpenProduct={openById}
        />
      ) : (
        <MxExplore
          sections={sections as any} categories={categories} featuredIds={featuredSet} overrides={overridesTyped}
          modifiersByProduct={model.modifiersByProduct as any} variantsByProduct={model.variantsByProduct as any} imagesByProduct={model.imagesByProduct as any}
          vertical={vertical} ordering={ordering} onOpenProduct={openById}
        />
      )}

      {table && <div style={{ position: "fixed", top: 8, left: "50%", transform: "translateX(-50%)", zIndex: 45, background: "var(--mx-primary)", color: "#fff", borderRadius: 999, padding: "4px 12px", fontSize: 12, fontWeight: 700 }}>Mesa {table.name}</div>}

      <MxBottomNav
        view={view === "search" ? "search" : view}
        onNavigate={(v) => { setView(v === "search" ? "menu" : v); if (v === "search") { window.scrollTo({ top: 0 }); const el = document.querySelector('input[aria-label="Buscar en el menú"]') as HTMLInputElement | null; setTimeout(() => el?.focus(), 50); } }}
        ordering={ordering} orderCount={orderCount} mesa={!!table}
      />

      {openProduct && (
        <MxProductDetail
          product={openProduct}
          variants={(model.variantsByProduct[String(openProduct.id)] as any) || []}
          modifiers={(model.modifiersByProduct[String(openProduct.id)] as any) || []}
          images={(model.imagesByProduct[String(openProduct.id)] as any) || []}
          override={overridesTyped[String(openProduct.id)] || null}
          vertical={vertical} ordering={ordering} onClose={() => setOpenProduct(null)}
        />
      )}
    </MxRoot>
  );
}
