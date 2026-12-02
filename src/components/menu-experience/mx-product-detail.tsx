"use client";

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { ProductImage } from "@/components/product-image";
import type { ProductModifier, ProductVariant } from "@/types/database";
import type { MxProductOverride } from "@/lib/menu-experience";
import { activeOptions, isTotalMode, effectiveOptionPrice } from "@/lib/modifier-select";
import { dimSuffix } from "@/lib/variant-utils";
import { MxPrice } from "./mx-price";
import { AddToCartButton } from "@/components/offers/add-to-cart-button";
import { VariantSelector } from "@/components/store/variant-selector";
import type { CartVendor } from "@/lib/cart";

type Props = {
  product: Record<string, unknown> & { id: string; name: string; description?: string | null; image_url?: string | null; category?: string | null; price: number | string; promo_price?: number | string | null; unit?: string | null; pack_size?: number | null; packPrice?: number | string | null; has_variants?: boolean; featured_today?: boolean | null; };
  variants?: ProductVariant[];
  modifiers?: ProductModifier[];
  images?: { image_url: string; color?: string | null; position?: number }[];
  override?: MxProductOverride | null;
  vertical?: string | null;
  ordering?: boolean;
  vendor?: CartVendor | null; // F5/F6: agregar al pedido reutilizando carrito + server revalida
  onAdd?: () => void;
  onClose: () => void;
};

/** Ficha inmersiva contextual. Preserva contexto (no navega profundo). */
export function MxProductDetail({ product, variants = [], modifiers = [], images = [], override, vertical, ordering = false, vendor = null, onAdd, onClose }: Props) {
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
  const currentImg = gallery[imgIdx]?.image_url ?? (product.image_url ? String(product.image_url) : null);

  const ingredients = (override?.ingredients ?? (product.ingredients as string | null) ?? (product.description as string | null) ?? "").toString().trim();
  const allergens = (override?.allergens?.length ? override.allergens : (Array.isArray(product.allergens) ? (product.allergens as string[]) : [])) || [];
  const description = (product.description as string | null) ?? null;
  const packSize = Number(product.pack_size) >= 2 ? Number(product.pack_size) : null;

  const variantPriceRange = variants.length > 0
    ? variants.reduce((acc, v) => { const p = v.promo != null ? Number(v.promo) : Number(v.price); return { min: Math.min(acc.min, p), max: Math.max(acc.max, p) }; }, { min: Infinity, max: -Infinity })
    : null;

  return (
    <div className="mx-root" style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} role="dialog" aria-modal="true" aria-label={product.name}>
      <div style={{ position: "absolute", inset: 0 }} onClick={onClose} aria-hidden="true" />
      <div style={{ position: "relative", background: "var(--mx-background)", color: "var(--mx-text)", borderRadius: "20px 20px 0 0", maxWidth: 640, width: "100%", maxHeight: "92vh", overflowY: "auto", boxShadow: "var(--mx-shadow)" }}>
        <button onClick={onClose} aria-label="Cerrar" style={{ position: "absolute", top: 12, right: 12, zIndex: 2, borderRadius: 999, width: 40, height: 40, background: "var(--mx-surface)", border: "1px solid color-mix(in srgb, var(--mx-text) 12%, transparent)", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <X size={20} />
        </button>

        <div style={{ aspectRatio: "4 / 3", width: "100%", background: "var(--mx-surface)" }}>
          <ProductImage src={currentImg} name={product.name} category={product.category ?? null} vertical={vertical} alt={product.name} className="w-full h-full" eager />
        </div>

        {gallery.length > 1 && (
          <div style={{ display: "flex", gap: 8, overflowX: "auto", padding: "8px 12px" }}>
            {gallery.map((g, i) => (
              <button key={g.image_url + i} onClick={() => setImgIdx(i)} aria-label={`Foto ${i + 1}`} style={{ width: 56, height: 56, borderRadius: 10, overflow: "hidden", flexShrink: 0, border: i === imgIdx ? "2px solid var(--mx-primary)" : "1px solid color-mix(in srgb, var(--mx-text) 12%, transparent)" }}>
                <ProductImage src={g.image_url} name={product.name} alt="" className="w-full h-full" />
              </button>
            ))}
          </div>
        )}

        <div style={{ padding: "1rem 1.25rem 1.5rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
            <div style={{ minWidth: 0 }}>
              <p className="mx-muted" style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: ".04em" }}>{product.category ?? ""}</p>
              <h2 style={{ fontSize: "clamp(1.25rem,4vw,1.6rem)", fontWeight: 800, lineHeight: 1.1, fontFamily: "var(--mx-font-display)" }}>{product.name}</h2>
            </div>
            {(product.featured_today || override?.featured) && <span className="mx-chip mx-chip-primary">Recomendado</span>}
          </div>

          <div style={{ marginTop: 8 }}>
            {variantPriceRange ? (
              <span className="font-bold mx-text" style={{ fontSize: 18 }}>
                {variantPriceRange.min === variantPriceRange.max ? `$${variantPriceRange.min.toLocaleString("es-AR")}` : `$${variantPriceRange.min.toLocaleString("es-AR")} – $${variantPriceRange.max.toLocaleString("es-AR")}`}
              </span>
            ) : (
              <MxPrice price={product.price as number | string | null} promo={product.promo_price as number | string | null} unit={product.unit ?? null} packSize={packSize} packPrice={(product as { packPrice?: number | string | null }).packPrice ?? null} hasPromo={product.promo_price != null} size="lg" />
            )}
          </div>

          {description && description !== ingredients && <p className="mx-muted" style={{ marginTop: 10, fontSize: 14, lineHeight: 1.5 }}>{description}</p>}

          {ingredients && (
            <section style={{ marginTop: 14 }}>
              <h3 style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>Ingredientes</h3>
              <p className="mx-muted" style={{ fontSize: 13, lineHeight: 1.5 }}>{ingredients}</p>
            </section>
          )}

          {allergens.length > 0 && (
            <section style={{ marginTop: 12 }}>
              <h3 style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>Alérgenos informados</h3>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {allergens.map((a) => <span key={a} className="mx-chip mx-chip-muted">{a}</span>)}
              </div>
            </section>
          )}

          {variants.length > 0 && (
            <section style={{ marginTop: 14 }}>
              <h3 style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>Variantes</h3>
              <ul style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {variants.map((v) => (
                  <li key={v.id} className="mx-chip mx-chip-muted">
                    {(v.color || v.talle) ? dimSuffix(v.color, v.talle).replace(/^ \(|\)$/g, "") : "—"}{" "}
                    <span className="mx-muted">${ (v.promo != null ? Number(v.promo) : Number(v.price)).toLocaleString("es-AR") }</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {modifiers.length > 0 && (
            <section style={{ marginTop: 14 }}>
              <h3 style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>Adicionales</h3>
              {modifiers.map((m) => {
                const totalMode = isTotalMode(m);
                const opts = activeOptions(m.options || []);
                return (
                  <div key={m.id ?? m.group_name} style={{ marginBottom: 10 }}>
                    <p style={{ fontSize: 13, fontWeight: 600 }}>
                      {m.group_name}
                      {m.required ? <span className="mx-primary"> · obligatorio</span> : <span className="mx-muted"> · opcional</span>}
                      {m.max_selections > 1 ? <span className="mx-muted"> · hasta {m.max_selections}</span> : null}
                    </p>
                    <ul style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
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

          {/* F5/F6 personalización + agregar; server revalida precio/stock/mods. */}
          {ordering && vendor ? (
            variants.length > 0 ? (
              <div style={{ marginTop: 18 }}>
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
                  onAdded={() => { onAdd?.(); onClose(); }}
                />
              </div>
            ) : (
              <div style={{ marginTop: 18 }}>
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
                  packPrice={packSize ? Number((product as { packPrice?: number | string | null }).packPrice ?? product.price ?? 0) : undefined}
                  image={currentImg}
                  onAdded={() => { onAdd?.(); onClose(); }}
                  showPickerQty
                />
              </div>
            )
          ) : (
            <p className="mx-muted" style={{ marginTop: 16, fontSize: 13 }}>Vista de menú. {product.name} se puede pedir por WhatsApp con el local.</p>
          )}
        </div>
      </div>
    </div>
  );
}
