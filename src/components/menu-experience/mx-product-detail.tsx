"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import { ProductImage } from "@/components/product-image";
import type { ProductModifier, ProductVariant } from "@/types/database";
import type { MxProductOverride, MxSkinId, MxTheme } from "@/lib/menu-experience";
import { mesaNameLabel, mxSkinClass, mxSkinUsesMxImage } from "@/lib/menu-experience";
import { mxRootStyle } from "./mx-theme-engine";
import { activeOptions, isTotalMode, effectiveOptionPrice, selectionHasPromo } from "@/lib/modifier-select";
import { dimSuffix } from "@/lib/variant-utils";
import { readWeightRules, isValidWeight, weightError, weightChips, weightStepLabel, nudgeWeight, weightToInput } from "@/lib/weight-rules";
import { MxPrice } from "./mx-price";
import { MxNoPhoto } from "./mx-no-photo";
import { MxImage } from "./mx-image";
import { AddToCartButton } from "@/components/offers/add-to-cart-button";
import { VariantSelector } from "@/components/store/variant-selector";
import { ComboBuilderSheet } from "@/components/store/combo-builder";
import { ModifierPicker } from "@/components/offers/modifier-picker";
import { useCart, type CartModifier, type CartVendor } from "@/lib/cart";
import { useMxList } from "@/lib/mx-list";
import { useToast } from "@/lib/toast";
import type { ComboMemberRow } from "@/lib/combo";

type Props = {
  product: Record<string, unknown> & {
    id: string;
    name: string;
    description?: string | null;
    image_url?: string | null;
    category?: string | null;
    price: number | string;
    promo_price?: number | string | null;
    unit?: string | null;
    pack_size?: number | null;
    packPrice?: number | string | null;
    has_variants?: boolean;
    featured_today?: boolean | null;
  };
  variants?: ProductVariant[];
  modifiers?: ProductModifier[];
  /** Componentes del combo (combo_items) si el producto es combo: se arma acá. */
  comboMembers?: { product_id: string; name: string; qty: number }[];
  /** Variantes por producto del modelo (para las piezas del combo). */
  comboVariantsBy?: Record<string, ProductVariant[]>;
  images?: { image_url: string; color?: string | null; position?: number }[];
  override?: MxProductOverride | null;
  vertical?: string | null;
  ordering?: boolean;
  /** Carta sola: la ficha suma a la lista informativa, no al pedido. */
  informative?: boolean;
  vendor?: CartVendor | null;
  mesaName?: string | null;
  onAdd?: () => void;
  onClose: () => void;
  /** Skin visual configurado del comercio (preset CSS); null = genérico. */
  skin?: MxSkinId | null;
  whatsapp?: string | null;
  theme: MxTheme;
};

/** Ficha inmersiva contextual. Preserva contexto (no navega profundo). */
export function MxProductDetail({
  product,
  variants = [],
  modifiers = [],
  comboMembers = [],
  comboVariantsBy = {},
  images = [],
  override,
  vertical,
  ordering = false,
  informative = false,
  vendor = null,
  mesaName = null,
  onAdd,
  onClose,
  skin = null,
  whatsapp,
  theme,
}: Props) {
  const gallery = useMemo(() => {
    const seen = new Set<string>();
    const arr = [
      ...(product.image_url ? [{ image_url: String(product.image_url) }] : []),
      ...images.map((i) => ({ image_url: i.image_url })),
      ...(override?.heroImageUrl ? [{ image_url: override.heroImageUrl }] : []),
    ];
    return arr.filter((i) => i.image_url && !seen.has(i.image_url) && (seen.add(i.image_url), true));
  }, [product.image_url, images, override?.heroImageUrl]);

  const [imgIdx, setImgIdx] = useState(0);
  const [mounted, setMounted] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pushedHistoryRef = useRef(false);

  // Foco al abrir (al botón cerrar) y restauración al desmontar.
  useEffect(() => {
    if (!mounted) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    return () => { prevFocus?.focus?.(); };
  }, [mounted]);

  useEffect(() => {
    setMounted(true);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Sensación app nativa: el botón "atrás" cierra la ficha en lugar de salir del menú.
    if (!pushedHistoryRef.current) {
      try { window.history.pushState({ mxProductSheet: true }, ""); pushedHistoryRef.current = true; } catch { /* modo privado */ }
    }
    const onPop = () => onCloseRef.current();
    window.addEventListener("popstate", onPop);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  function closeSheet() {
    const state = window.history.state as { mxProductSheet?: boolean } | null;
    if (state?.mxProductSheet) window.history.back();
    else onCloseRef.current();
  }
  const currentImg = gallery[imgIdx]?.image_url ?? (product.image_url ? String(product.image_url) : null);

  // Cerrar con Escape (accesibilidad).
  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") closeSheet(); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ingredients = (override?.ingredients ?? (product.ingredients as string | null) ?? "").toString().trim();
  const allergens = (override?.allergens?.length ? override.allergens : Array.isArray(product.allergens) ? (product.allergens as string[]) : []) || [];
  const description = (product.description as string | null) ?? null;
  const packSize = Number(product.pack_size) >= 2 ? Number(product.pack_size) : null;
  const available = (product as { available?: boolean }).available !== false;
  const isMesa = !!mesaName;
  const waNumber = String(whatsapp ?? "").replace(/\D/g, "");
  const waHref = waNumber ? `https://wa.me/${waNumber}?text=${encodeURIComponent(`Hola, consulta por ${product.name}`)}` : null;

  // --- Paridad de venta (combo / por kilo): mismos hooks que el micrositio.
  const { addItem } = useCart();
  const mxList = useMxList();
  const { addToast } = useToast();
  const [showCombo, setShowCombo] = useState(false);
  const [kg, setKg] = useState("");
  const [showKgMods, setShowKgMods] = useState(false);
  const unitPrice = product.promo_price != null ? Number(product.promo_price) : Number(product.price ?? 0);
  const isCombo = comboMembers.length > 0;
  const isKgProduct = product.unit === "kg";
  const weightRules = readWeightRules(vendor?.weightStepKg, vendor?.weightMinKg);
  const kgNum = Number(String(kg).trim().replace(",", "."));
  const kgOk = isValidWeight(kgNum, weightRules);
  const kgErr = String(kg).trim() !== "" && !kgOk ? weightError(kgNum, weightRules, product.name) : null;

  function finishAdd(toastMsg: string) {
    addToast(toastMsg);
    onAdd?.();
    closeSheet();
  }

  /** Combo armado (constructor en modo línea): snapshot de piezas + modificadores propios. */
  function addCombo(result: { members: ComboMemberRow[]; mods: { group: string; label: string }[] }) {
    if (!vendor) return;
    // El builder pasa los modificadores elegidos en runtime (con price_mod); el tipo público los angosta a {group,label}.
    const mods = (result.mods as unknown as CartModifier[]) || [];
    if (informative && !ordering) {
      mxList.addItem({
        offerId: product.id, name: product.name, price: unitPrice, qty: 1,
        modifiers: mods.map((m) => ({ group: m.group, label: m.label, price_mod: m.price_mod, price_total: m.price_total })),
        comboMembers: result.members, image: currentImg,
      });
      finishAdd(`${product.name} sumado a tu lista`);
      return;
    }
    addItem(vendor, {
      offerId: product.id, name: product.name, price: unitPrice, qty: 1,
      modifiers: mods.length ? mods : undefined,
      comboMembers: result.members,
      cashExcluded: product.cash_discount_excluded === true || selectionHasPromo(modifiers, mods),
      origPrice: Number(product.price ?? 0), hasPromo: product.promo_price != null,
      image: currentImg,
    });
    finishAdd(`${product.name} agregado a tu pedido`);
  }

  /** Por kilo: cantidad decimal validada con las reglas del comercio (paso/mínimo). */
  function addKg(mods: CartModifier[]) {
    if (!vendor || !kgOk) return;
    if (informative && !ordering) {
      mxList.addItem({
        offerId: product.id, name: product.name, price: unitPrice, qty: kgNum,
        modifiers: mods.map((m) => ({ group: m.group, label: m.label, price_mod: m.price_mod, price_total: m.price_total })),
        unit: "kg", image: currentImg,
      });
      finishAdd(`${product.name} (${kgNum.toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg) sumado a tu lista`);
      return;
    }
    addItem(vendor, {
      offerId: product.id, name: product.name, price: unitPrice, qty: kgNum,
      modifiers: mods.length ? mods : undefined,
      cashExcluded: product.cash_discount_excluded === true || selectionHasPromo(modifiers, mods),
      origPrice: Number(product.price ?? 0), hasPromo: product.promo_price != null,
      unit: "kg", image: currentImg,
    });
    finishAdd(`${product.name} (${kgNum.toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg) agregado a tu pedido`);
  }

  function handleKgAdd() {
    if (!kgOk) return;
    if (modifiers.length > 0) { setShowKgMods(true); return; }
    addKg([]);
  }

  const variantPriceRange =
    variants.length > 0
      ? variants.reduce(
          (acc, v) => {
            const p = v.promo != null ? Number(v.promo) : Number(v.price);
            return { min: Math.min(acc.min, p), max: Math.max(acc.max, p) };
          },
          { min: Infinity, max: -Infinity }
        )
      : null;

  function prevImg() { setImgIdx((i) => (i - 1 + gallery.length) % gallery.length); }
  function nextImg() { setImgIdx((i) => (i + 1) % gallery.length); }

  if (!mounted) return null;
  return createPortal((
    <div
      className={`mx-root mx-product-modal${mxSkinClass(skin) ? ` ${mxSkinClass(skin)}` : ""}`}
      style={{
        ...mxRootStyle(theme, "immersive-hybrid", "stacked"),
        position: "fixed", inset: 0, zIndex: 10000, background: "rgba(0,0,0,0.55)",
        display: "flex", alignItems: "flex-end", justifyContent: "center", width: "100vw", height: "100dvh",
        minHeight: "100dvh", overflow: "hidden", color: "var(--mx-text)",
      }}
      role="dialog"
      aria-modal="true"
      aria-label={product.name}
    >
      <div style={{ position: "absolute", inset: 0 }} onClick={closeSheet} aria-hidden="true" />
      <div className="mx-sheet">
        <button ref={closeBtnRef} onClick={closeSheet} aria-label="Cerrar" className="mx-sheet-close">
          <X size={20} />
        </button>

        <div className="mx-sheet-media">
          {currentImg ? (
            mxSkinUsesMxImage(skin) ? <MxImage src={currentImg} name={product.name} alt={product.name} category={product.category ?? null} className="w-full h-full" eager /> : <ProductImage src={currentImg} name={product.name} category={product.category ?? null} vertical={vertical} alt={product.name} className="w-full h-full" eager />
          ) : (
            <MxNoPhoto name={product.name} category={product.category ?? null} />
          )}

          {gallery.length > 1 && (
            <>
              <button className="mx-gallery-nav mx-gallery-prev" onClick={prevImg} aria-label="Foto anterior">
                <ChevronLeft size={20} />
              </button>
              <button className="mx-gallery-nav mx-gallery-next" onClick={nextImg} aria-label="Foto siguiente">
                <ChevronRight size={20} />
              </button>
            </>
          )}
        </div>

        {gallery.length > 1 && (
          <div className="mx-gallery-thumbs">
            {gallery.map((g, i) => (
              <button
                key={g.image_url + i}
                onClick={() => setImgIdx(i)}
                aria-label={`Foto ${i + 1}`}
                className={i === imgIdx ? "is-active" : ""}
              >
                {mxSkinUsesMxImage(skin) ? <MxImage src={g.image_url} name={product.name} alt="" className="w-full h-full" /> : <ProductImage src={g.image_url} name={product.name} alt="" className="w-full h-full" />}
              </button>
            ))}
          </div>
        )}

        <div className="mx-sheet-body">
          <div className="mx-sheet-heading">
            <div className="mx-sheet-title-wrap">
              {product.category ? <p className="mx-section-kicker">{product.category}</p> : null}
              <h2 className="mx-sheet-title">{product.name}</h2>
              <span className={`mx-availability ${available ? "is-available" : "is-sold"}`}>{available ? "Disponible" : "No disponible"}</span>
              {isMesa && <span className="mx-chip mx-chip-primary">{mesaNameLabel(mesaName)}</span>}
            </div>
            {override?.recommended ? (
              <span className="mx-chip mx-chip-primary">Recomendado</span>
            ) : (product.featured_today || override?.featured) ? (
              <span className="mx-chip mx-chip-primary">Destacado</span>
            ) : null}
          </div>

          <div className="mx-sheet-price">
            {variantPriceRange ? (
              <span>
                {variantPriceRange.min === variantPriceRange.max
                  ? `$${variantPriceRange.min.toLocaleString("es-AR")}`
                  : `$${variantPriceRange.min.toLocaleString("es-AR")} – $${variantPriceRange.max.toLocaleString("es-AR")}`}
              </span>
            ) : (
              <MxPrice
                price={product.price as number | string | null}
                promo={product.promo_price as number | string | null}
                unit={product.unit ?? null}
                packSize={packSize}
                packPrice={product.packPrice ?? product.price ?? null}
                cashDiscountPct={vendor?.cashDiscountPct ?? null}
                excluded={product.cash_discount_excluded === true}
                hasPromo={product.promo_price != null}
                size="lg"
              />
            )}
          </div>

          {description && <p className="mx-sheet-desc">{description}</p>}

          {ingredients && (
            <section className="mx-sheet-section">
              <h3>Ingredientes</h3>
              <p>{ingredients}</p>
            </section>
          )}

          {allergens.length > 0 && (
            <section className="mx-sheet-section">
              <h3>Alérgenos informados</h3>
              <div className="mx-chip-row">
                {allergens.map((a) => <span key={a} className="mx-chip mx-chip-muted">{a}</span>)}
              </div>
            </section>
          )}

          {/* F5/F6 personalización + agregar; server revalida precio/stock/mods.
              Combos (armado por unidad) y venta por kilo (peso con reglas del
              comercio) tienen paridad con el micrositio: se arman/pesan acá. */}
          {(ordering || informative) && vendor ? (
            <>
              <p className="mx-sheet-context">
                {informative
                  ? "Sumar a tu lista para mostrársela al mozo."
                  : isMesa
                  ? `Sumar a la ${mesaNameLabel(mesaName)}.`
                  : "Sumar a tu pedido."}
              </p>
              {isCombo ? (
                <div className="mx-sheet-add" style={{ display: "grid", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setShowCombo(true)}
                    className="mx-bg-primary"
                    style={{ minHeight: 44, padding: "0.8rem 1rem", borderRadius: 14, fontWeight: 700, border: 0, cursor: "pointer" }}
                  >
                    Armar el combo
                  </button>
                  <p className="mx-muted" style={{ fontSize: 12 }}>
                    Incluye: {comboMembers.map((m) => (m.qty > 1 ? `${m.qty}× ${m.name}` : m.name)).join(" + ")}
                  </p>
                </div>
              ) : isKgProduct && variants.length === 0 ? (
                <div style={{ display: "grid", gap: 8 }}>
                  <p style={{ fontSize: 13, fontWeight: 700 }}>¿Cuántos kilos?</p>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <button type="button" aria-label="Menos kilos" onClick={() => setKg(weightToInput(nudgeWeight(kgNum, -1, weightRules)))} style={{ width: 44, height: 44, borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)", fontWeight: 800, cursor: "pointer", flexShrink: 0 }}>−</button>
                    <input
                      value={kg}
                      onChange={(e) => setKg(e.target.value)}
                      inputMode="decimal"
                      placeholder="0,5"
                      aria-label={`Cantidad en kilos de ${product.name}`}
                      style={{ flex: 1, minWidth: 0, minHeight: 44, padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)", textAlign: "center", fontWeight: 700 }}
                    />
                    <button type="button" aria-label="Más kilos" onClick={() => setKg(weightToInput(nudgeWeight(kgNum, 1, weightRules)))} style={{ width: 44, height: 44, borderRadius: 10, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: "var(--mx-surface)", color: "var(--mx-text)", fontWeight: 800, cursor: "pointer", flexShrink: 0 }}>+</button>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {weightChips(weightRules.step).map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setKg(weightToInput(chip))}
                        aria-pressed={kgNum === chip}
                        style={{ minHeight: 36, padding: "0.4rem 0.8rem", borderRadius: 999, border: "1px solid color-mix(in srgb, var(--mx-text) 14%, transparent)", background: kgNum === chip ? "var(--mx-primary)" : "var(--mx-surface)", color: kgNum === chip ? "var(--mx-on-primary, #fff)" : "var(--mx-text)", fontWeight: 700, fontSize: 13, cursor: "pointer" }}
                      >
                        {chip.toLocaleString("es-AR")} kg
                      </button>
                    ))}
                  </div>
                  <p className="mx-muted" style={{ fontSize: 12 }}>
                    {[weightStepLabel(weightRules.step) ? `Se vende ${weightStepLabel(weightRules.step)}` : null, weightRules.min > 0 ? `mínimo ${(weightRules.min * 1000).toLocaleString("es-AR")} g` : null].filter(Boolean).join(" · ") || "Indicá el peso en kilos y te lo cobramos por kilo."}
                  </p>
                  {kgErr ? <p role="alert" style={{ color: "#e11d48", fontSize: 13 }}>{kgErr}</p> : null}
                  {kgOk ? (
                    <p style={{ fontSize: 13 }}>
                      Total: <strong>${(unitPrice * kgNum).toLocaleString("es-AR")}</strong>{" "}
                      <span className="mx-muted">({kgNum.toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg)</span>
                    </p>
                  ) : null}
                  <button
                    type="button"
                    disabled={!kgOk}
                    onClick={handleKgAdd}
                    className="mx-bg-primary"
                    style={{ minHeight: 44, padding: "0.8rem 1rem", borderRadius: 14, fontWeight: 700, border: 0, cursor: kgOk ? "pointer" : "not-allowed", opacity: kgOk ? 1 : 0.55 }}
                  >
                    {informative && !ordering ? "Sumar a mi lista" : "Agregar a mi pedido"}
                  </button>
                </div>
              ) : variants.length > 0 ? (
                <div className="mx-sheet-add">
                  <VariantSelector
                    productId={product.id}
                    name={product.name}
                    variants={variants}
                    vendor={vendor}
                    stockControl={product.stock_control !== false}
                    cashExcluded={product.cash_discount_excluded === true}
                    image={currentImg}
                    sizeGuide={(product.size_guide as string | null) ?? null}
                    allowQty
                    modifiers={modifiers}
                    onAdded={() => { onAdd?.(); closeSheet(); }}
                    target={informative && !ordering ? "mx-list" : "cart"}
                  />
                </div>
              ) : (
                <div className="mx-sheet-add">
                  <AddToCartButton
                    offerId={product.id}
                    name={product.name}
                    price={product.promo_price != null ? Number(product.promo_price) : Number(product.price ?? 0)}
                    vendor={vendor}
                    modifiers={modifiers}
                    cashExcluded={product.cash_discount_excluded === true}
                    origPrice={Number(product.price ?? 0)}
                    hasPromo={product.promo_price != null}
                    packSize={packSize ?? undefined}
                    packPrice={packSize ? Number(product.packPrice ?? product.price ?? 0) : undefined}
                    image={currentImg}
                    onAdded={() => { onAdd?.(); closeSheet(); }}
                    showPickerQty
                    target={informative && !ordering ? "mx-list" : "cart"}
                  />
                </div>
              )}
            </>
          ) : (
            <div className="mx-sheet-fallback">
              <p className="mx-muted" style={{ fontSize: 13 }}>
                Vista de menú. {product.name} se puede consultar con el local.
              </p>
              {waHref && (
                <a className="mx-secondary-action" href={waHref} target="_blank" rel="noopener noreferrer">
                  Consultar por WhatsApp
                </a>
              )}
            </div>
          )}

          {/* Variantes + adicionales siempre visibles cuando existen (informativo). */}
          {variants.length > 0 && (
            <section className="mx-sheet-section">
              <h3>Variantes</h3>
              <ul className="mx-chip-row">
                {variants.map((v) => (
                  <li key={v.id} className="mx-chip mx-chip-muted">
                    {(v.color || v.talle) ? dimSuffix(v.color, v.talle).replace(/^ \(|\)$/g, "") : "—"}{" "}
                    <span className="mx-muted">${(v.promo != null ? Number(v.promo) : Number(v.price)).toLocaleString("es-AR")}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {modifiers.length > 0 && (
            <section className="mx-sheet-section">
              <h3>Adicionales</h3>
              {modifiers.map((m) => {
                const totalMode = isTotalMode(m);
                const opts = activeOptions(m.options || []);
                return (
                  <div key={m.id ?? m.group_name} className="mx-modifier-group">
                    <p>
                      {m.group_name}
                      {m.required ? <span className="mx-primary"> · obligatorio</span> : <span className="mx-muted"> · opcional</span>}
                      {m.max_selections > 1 ? <span className="mx-muted"> · hasta {m.max_selections}</span> : null}
                    </p>
                    <ul className="mx-chip-row">
                      {opts.map((o, i) => {
                        const eff = effectiveOptionPrice(o, totalMode);
                        return <li key={o.label + i} className="mx-chip mx-chip-muted">{o.label}{eff !== 0 ? ` ${eff > 0 ? "+" : ""}$${eff.toLocaleString("es-AR")}` : ""}</li>;
                      })}
                    </ul>
                  </div>
                );
              })}
            </section>
          )}
        </div>
      </div>

      {showCombo && isCombo && (
        <ComboBuilderSheet
          combo={{
            id: product.id,
            name: product.name,
            description: product.description ?? null,
            image_url: currentImg,
            price: Number(product.price ?? 0),
            promo_price: product.promo_price != null ? Number(product.promo_price) : null,
            category: product.category ?? null,
          }}
          members={comboMembers}
          variantsBy={comboVariantsBy as Record<string, { id: string; color?: string | null; talle?: string | null; stock?: number | null; price?: number | null; promo?: number | null }[]>}
          mode="line"
          vendor={vendor}
          mods={modifiers}
          onConfirm={(result) => addCombo(result)}
          onClose={() => setShowCombo(false)}
        />
      )}

      {showKgMods && modifiers.length > 0 && (
        <ModifierPicker
          modifiers={modifiers}
          productName={product.name}
          basePrice={unitPrice}
          onCancel={() => setShowKgMods(false)}
          onConfirm={(selected) => { setShowKgMods(false); addKg(selected); }}
        />
      )}
    </div>
  ), document.body);
}
