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
import { mesaNameLabel, mxSkinIdOf, mxSkinClass } from "@/lib/menu-experience";
import { MxListProvider, useMxList } from "@/lib/mx-list";
import { useCart } from "@/lib/cart";
import { rubroLabel, verticalDisplayName } from "@/lib/config";
import type { CartVendor } from "@/lib/cart";

type View = "home" | "menu";

export function MxApp({ model, initialProductId }: { model: MxPublicModel; initialProductId?: string | null }) {
  const vendorId = String(model.vendor.id ?? "");
  return (
    <MxListProvider vendorId={vendorId}>
      <MxAppInner model={model} initialProductId={initialProductId} />
    </MxListProvider>
  );
}

function MxAppInner({ model, initialProductId }: { model: MxPublicModel; initialProductId?: string | null }) {
  const { vendor, mx, products, sections, promos, categories, featuredIds, overrides, ordering, vertical, open, table, methods, hours } = model;
  const navMode = (model.navMode ?? mx.navMode ?? "lista") as "lista" | "carta";
  // QR de mesa válido → directo al menú (ya está sentado: quiere pedir).
  // La portada queda para el QR genérico / links compartidos.
  const [view, setView] = useState<View>(table ? "menu" : "home");
  const [openProduct, setOpenProduct] = useState<any | null>(null);

  const featuredSet = useMemo(() => new Set(featuredIds), [featuredIds]);
  const featured = useMemo(() => products.filter((p) => featuredSet.has(String(p.id))), [products, featuredSet]);
  // Identidad por datos (skin en la configuración del comercio), nunca por slug:
  // el nombre visible es el del comercio y la paleta viene de `mx.theme`
  // (sembrada para los comercios con skin, editable en Diseño).
  const vendorName = String(vendor.store_name ?? vendor.slug ?? "");
  const skin = mxSkinIdOf(mx.brand?.skin);
  const skinClass = mxSkinClass(skin);
  const rubro = rubroLabel(vendor.category as string | null) ?? verticalDisplayName(vertical);
  const logoUrl = (vendor.logo_url as string | null) ?? (vendor.image_url as string | null) ?? null;
  const coverUrl = mx.brand.cover_url ?? (vendor.image_url as string | null) ?? null;
  const overridesTyped = overrides as Record<string, MxProductOverride>;
  const activeMethods = methods ?? { pickup: true, delivery: true, mesa: false, mostrador: true };
  // La Carta QR es sólo para mesas del salón: el pedido directo exige QR de
  // mesa válido (el servidor revalida todo). Pero SIN pedido directo disponible
  // (link general, QR sin mesa, carta sola, local cerrado) la carta NUNCA queda
  // en un callejón de sólo mirar: siempre se puede armar la lista informativa
  // para mostrársela al mozo (almacenamiento propio, jamás crea pedidos).
  const hasMesaTable = activeMethods.mesa && !!table;
  const effectiveOrdering = ordering && hasMesaTable;
  const informative = !effectiveOrdering;
  const canAddToOrder = effectiveOrdering || informative;

  // El acceso al pedido/lista vive en la barra inferior (sin flotante): la app
  // lee la fuente activa (carrito o lista MX) para el badge con cantidad/total.
  const cart = useCart();
  const mxList = useMxList();
  const navOrder = informative
    ? { count: mxList.count, totalLabel: `$${mxList.total.toLocaleString("es-AR")}`, informative: true }
    : { count: cart.count, totalLabel: `$${cart.total.toLocaleString("es-AR")}`, informative: false };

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
    weightStepKg: (vendor.weight_step_kg as number | null) ?? null,
    weightMinKg: (vendor.weight_min_kg as number | null) ?? null,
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
      theme={mx.theme}
      template={mx.template}
      cardStyle={mx.cardStyle}
      density={mx.density}
      className={skinClass ?? undefined}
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
            skin={skin}
          />
        ) : (
          <MxExplore
            sections={sections as any}
            categories={categories}
            featuredIds={featuredSet}
            overrides={overridesTyped}
            modifiersByProduct={model.modifiersByProduct as any}
            vertical={vertical}
            skin={skin}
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

        {/* Sin pedido directo: decirlo y ofrecer la lista para el mozo, nunca
            degradar en silencio a un menú de sólo mirar. */}
        {!hasMesaTable ? (
          <div className="mx-table-alert" role="status">
            {model.context?.table
              ? "Este QR no identificó tu mesa. Armá tu lista y mostrásela al mozo, o escaneá el QR que está en tu mesa para pedir directo a la cocina."
              : mx.mode === "menu_only"
                ? "Estás en la carta para mirar: armá tu lista, mostrásela al mozo y él toma tu pedido."
                : "Para pedir directo a la cocina, escaneá el QR de tu mesa. Mientras tanto, armá tu lista y mostrásela al mozo."}
          </div>
        ) : null}

        <MxBottomNav
          view={view}
          onNavigate={setView}
          order={(effectiveOrdering || informative) && navOrder.count > 0 ? navOrder : null}
          onOrder={() => window.dispatchEvent(new Event("portal659:open-mx-order"))}
        />
      </div>

      {(effectiveOrdering || informative) && (
        <MxOrderPanel
          vendor={{ id: cartVendor.id, slug: cartVendor.slug, storeName: cartVendor.storeName, whatsapp: cartVendor.whatsapp, vertical: cartVendor.vertical ?? null, hours: cartVendor.hours ?? null, weightStepKg: cartVendor.weightStepKg ?? null, weightMinKg: cartVendor.weightMinKg ?? null }}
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
          comboMembers={(model.comboMembersByProduct?.[String(openProduct.id)] as any) || []}
          comboVariantsBy={(model.variantsByProduct as any) || {}}
          modifiers={(model.modifiersByProduct[String(openProduct.id)] as any) || []}
          images={(model.imagesByProduct[String(openProduct.id)] as any) || []}
          override={overridesTyped[String(openProduct.id)] || null}
          vertical={vertical}
          ordering={effectiveOrdering}
          informative={informative}
          vendor={canAddToOrder ? cartVendor : null}
          mesaName={hasMesaTable ? table?.name ?? null : null}
          whatsapp={String(vendor.whatsapp ?? "") || cartVendor.whatsapp}
          skin={skin}
          theme={mx.theme}
          onClose={() => setOpenProduct(null)}
        />
      )}
    </MxRoot>
  );
}
