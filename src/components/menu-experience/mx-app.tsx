"use client";

import { useState, useMemo, useEffect } from "react";
import { MxRoot } from "./mx-root";
import { MxHome } from "./mx-home";
import { MxExplore } from "./mx-explore";
import { MxProductDetail } from "./mx-product-detail";
import { MxBottomNav } from "./mx-bottom-nav";
import { MxOrderPanel } from "./mx-order-panel";
import type { MxPublicModel } from "@/lib/menu-experience-server";
import type { MxProductOverride } from "@/lib/menu-experience";
import { mesaNameLabel } from "@/lib/menu-experience";
import { MxListProvider, useMxList } from "@/lib/mx-list";
import { rubroLabel, verticalDisplayName } from "@/lib/config";
import { useCart, type CartVendor } from "@/lib/cart";

type View = "home" | "menu" | "search";

export function MxApp({ model, initialProductId }: { model: MxPublicModel; initialProductId?: string | null }) {
  const vendorId = String(model.vendor.id ?? "");
  return (
    <MxListProvider vendorId={vendorId}>
      <MxAppInner model={model} initialProductId={initialProductId} />
    </MxListProvider>
  );
}

function MxAppInner({ model, initialProductId }: { model: MxPublicModel; initialProductId?: string | null }) {
  const mxList = useMxList();
  const { vendor, mx, products, sections, promos, categories, featuredIds, overrides, ordering, vertical, open, table, methods, hours } = model;
  const navMode = (model.navMode ?? mx.navMode ?? "lista") as "lista" | "carta";
  // QR de mesa válido → directo al menú (ya está sentado: quiere pedir).
  // La portada queda para el QR genérico / links compartidos.
  const [view, setView] = useState<View>(table ? "menu" : "home");
  const [openProduct, setOpenProduct] = useState<any | null>(null);
  const { count: orderCount } = useCart();

  const featuredSet = useMemo(() => new Set(featuredIds), [featuredIds]);
  const featured = useMemo(() => products.filter((p) => featuredSet.has(String(p.id))), [products, featuredSet]);
  const slug = String(vendor.slug ?? "").toLowerCase();
  const isAzahar = slug === "azahar";
  const dbName = String(vendor.store_name ?? vendor.slug ?? "");
  // Azahar: identidad propia; el resto usa la configuración del comercio.
  const vendorName = isAzahar ? "Azahar Café ConSentido" : dbName;
  const rubro = rubroLabel(vendor.category as string | null) ?? verticalDisplayName(vertical);
  const logoUrl = (vendor.logo_url as string | null) ?? (vendor.image_url as string | null) ?? null;
  const coverUrl = mx.brand.cover_url ?? (vendor.image_url as string | null) ?? null;
  const overridesTyped = overrides as Record<string, MxProductOverride>;
  const activeMethods = methods ?? { pickup: true, delivery: true, mesa: false, mostrador: true };
  // La Carta QR es sólo para mesas del salón: sin QR de mesa no hay pedido
  // (a lo sumo, la lista informativa en modo menu_only). El servidor revalida.
  const hasMesaTable = activeMethods.mesa && !!table;
  const effectiveOrdering = ordering && hasMesaTable;
  // Carta sola: no hay pedido, pero sí lista informativa para mostrársela al mozo.
  const informative = mx.mode === "menu_only";
  const canAddToOrder = ordering || informative;

  // Azahar: paleta propia (no naranja coral); el resto conserva su tema.
  const azaharTheme = isAzahar
    ? {
        ...mx.theme,
        mode: "light" as const,
        primary: "#382820",
        accent: "#C87559",
        background: "#F7F3EC",
        surface: "#FFFEFB",
        text: "#382820",
        muted: "#796455",
      }
    : mx.theme;

  const cartVendor: CartVendor = {
    id: String(vendor.id ?? ""),
    slug: String(vendor.slug ?? ""),
    storeName: vendorName,
    whatsapp: String(vendor.whatsapp ?? ""),
    vertical: (vertical as string | null) ?? null,
    deliveryFee: (vendor.delivery_fee as number | null) ?? null,
    freeDeliveryMin: (vendor.free_delivery_min as number | null) ?? null,
    deliveryOptions: (vendor.delivery_options as string | null) ?? null,
    paymentMethods: (vendor.payment_methods as string | null) ?? null,
    cashDiscountPct: (vendor.cash_discount_pct as number | null) ?? null,
    hours: (vendor.hours as string | null) ?? null,
    openOverride: (vendor.open_override as boolean | null) ?? null,
    acceptOrdersWhenClosed: (vendor as { accept_orders_when_closed?: boolean }).accept_orders_when_closed === true,
  };

  // Preservar contexto: producto inicial por ?product=
  useEffect(() => {
    if (initialProductId) {
      const p = products.find((x) => String(x.id) === initialProductId);
      if (p) setOpenProduct(p);
    }
  }, [initialProductId, products]);

  function goToMenu() { setView("menu"); const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches; window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" }); }
  function openById(p: any) { setOpenProduct(p); }

  return (
    <MxRoot
      theme={azaharTheme}
      template={mx.template}
      cardStyle={mx.cardStyle}
      density={mx.density}
      className={isAzahar ? "mx-azahar" : undefined}
      style={{ minHeight: "100dvh", paddingBottom: "calc(96px + env(safe-area-inset-bottom))" }}
    >
      <div className="mx-app-shell">
        {view === "home" ? (
          <MxHome
            mx={mx}
            vendorName={vendorName}
            rubro={rubro}
            logoUrl={logoUrl}
            coverUrl={coverUrl}
            vertical={vertical}
            open={open}
            hoursText={hours ?? mx.hoursOverride ?? null}
            promos={promos as any[]}
            featured={featured as any[]}
            featuredIds={featuredSet}
            overrides={overridesTyped}
            ordering={effectiveOrdering}
            informative={informative}
            onEnterMenu={goToMenu}
            onOpenProduct={openById}
            azahar={isAzahar}
          />
        ) : (
          <MxExplore
            sections={sections as any}
            categories={categories}
            featuredIds={featuredSet}
            overrides={overridesTyped}
            modifiersByProduct={model.modifiersByProduct as any}
            vertical={vertical}
            azahar={isAzahar}
            ordering={effectiveOrdering}
            informative={informative}
            navMode={navMode}
            vendor={canAddToOrder ? cartVendor : null}
            onOpenProduct={openById}
          />
        )}

        {table && (
          <div className="mx-table-pill" aria-live="polite">
            {mesaNameLabel(table.name)}
          </div>
        )}

        {/* QR de mesa que no identificó la mesa: avisar, nunca degradar en silencio. */}
        {!table && model.context?.table ? (
          <div className="mx-table-alert" role="status">
            Este QR no identificó tu mesa. Pedíle al mozo o escaneá el QR que está en tu mesa.
          </div>
        ) : null}

        <MxBottomNav
          view={view === "search" ? "search" : view}
          onNavigate={(v) => {
            setView(v === "search" ? "menu" : v);
            if (v === "search") {
              window.scrollTo({ top: 0 });
              const el = document.querySelector('input[aria-label="Buscar en el menú"]') as HTMLInputElement | null;
              setTimeout(() => el?.focus(), 50);
            }
          }}
          ordering={effectiveOrdering}
          orderCount={informative ? mxList.count : orderCount}
          informative={informative}
          mesa={!!table}
          onOpenOrder={() => window.dispatchEvent(new Event("portal659:open-mx-order"))}
        />
      </div>

      {(effectiveOrdering || informative) && (
        <MxOrderPanel
          vendor={{ id: cartVendor.id, slug: cartVendor.slug, storeName: cartVendor.storeName, whatsapp: cartVendor.whatsapp, vertical: cartVendor.vertical ?? null, hours: cartVendor.hours ?? null }}
          methods={activeMethods}
          mesaName={hasMesaTable ? table?.name ?? null : null}
          tableId={hasMesaTable ? table?.id ?? null : null}
          tableToken={hasMesaTable ? model.context?.tableToken ?? null : null}
          ordering={effectiveOrdering}
          informative={informative}
        />
      )}

      {openProduct && (
        <MxProductDetail
          product={openProduct}
          variants={(model.variantsByProduct[String(openProduct.id)] as any) || []}
          modifiers={(model.modifiersByProduct[String(openProduct.id)] as any) || []}
          images={(model.imagesByProduct[String(openProduct.id)] as any) || []}
          override={overridesTyped[String(openProduct.id)] || null}
          vertical={vertical}
          ordering={effectiveOrdering}
          informative={informative}
          vendor={canAddToOrder ? cartVendor : null}
          mesaName={hasMesaTable ? table?.name ?? null : null}
          whatsapp={String(vendor.whatsapp ?? "") || cartVendor.whatsapp}
          azahar={isAzahar}
          theme={azaharTheme}
          onClose={() => setOpenProduct(null)}
        />
      )}
    </MxRoot>
  );
}
