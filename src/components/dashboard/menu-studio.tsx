"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { MoreActionsMenu } from "@/components/dashboard/more-actions-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PhotoPicker } from "@/components/ui/photo-picker";
import { Modal } from "@/components/ui/modal";
import { StickerPanel } from "@/components/dashboard/sticker-issuer";
import { GondolaA4Panel } from "@/components/dashboard/gondola-a4-panel";
import { readLabelPrinterConfig } from "@/lib/label-spec";
import {
  OfferForm,
  OfferList,
  CategoryManager,
  apiJson,
  getJson,
  useFormDraft,
} from "@/components/dashboard/shared";
import { clearDraft } from "@/lib/draft";
import { getPricingStatus } from "@/lib/pricing-status";
import { toDateOnly } from "@/lib/expiry";
import { HeladeriaKitCard, ProductModifiersBlock } from "@/components/dashboard/modifier-editor";
import { ProductOptionsEditor } from "@/components/dashboard/product-options-editor";
import { VolumeEditor } from "@/components/dashboard/volume-editor";
import { PresentationGenerator } from "@/components/dashboard/presentation-generator";
import { MarginListsManager, type MarginList } from "@/components/dashboard/margin-lists-manager";
import {
  ProductPackagingSection,
  type PackagingCatalogItem,
  type PackagingDraftLine,
} from "@/components/dashboard/product-packaging-section";
import { CategoryPackagingManager } from "@/components/dashboard/category-packaging-manager";
import { categoryKey } from "@/lib/product-packaging";
import { priceForProduct } from "@/lib/price-input";
import { normalizeIvaRate } from "@/lib/iva";
import {
  applyRounding,
  describeRounding,
  isDefaultRounding,
  resolveRounding,
  type Rounding,
} from "@/lib/price-rounding";
import { SuggestionsManager } from "@/components/dashboard/suggestions-manager";
import { MenuImportModal } from "@/components/dashboard/menu-import";
import { MenuImportWaModal } from "@/components/dashboard/menu-import-wa";
import { ProductsTable } from "@/components/dashboard/products-table";
import { ProductImage } from "@/components/product-image";
import { ProductDrawer } from "@/components/dashboard/product-drawer";
import { RecipeEditor, type RecipeLinkInfo } from "@/components/dashboard/recipe-editor";
import { PlanLock } from "@/components/vendor/plan-lock";
import type { Ingredient, Recipe, RecipeItem } from "@/types/database";

type MenuCategory = { id: string; name: string; position: number };
/** Solapas del modal de etiquetas. `a4` es solo PDF (nunca imprime en térmica). */
type LabelsTab = "gondola" | "adhesiva" | "a4";

type Offer = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  category: string | null;
  available: boolean;
  featured_today: boolean;
  suggestible?: boolean;
  image_url: string | null;
  stock: number | null;
  stock_low_threshold: number | null;
  stock_control?: boolean;
  promo_price: number | null;
  requires_prep?: boolean;
  cash_discount_excluded?: boolean;
  manual_discount_excluded?: boolean;
  /** Alícuota de IVA incluida en el precio (21 | 10.5 | 0). */
  iva_rate?: number | null;
  /** Venta en packs (ej: 6). El precio es del paquete. */
  pack_size?: number | null;
  /** Solo sale en la sección Promo (no figura en el menú). */
  promo_only?: boolean;
  /** Unidad de venta: 'unidad' o 'kg' (precio por kilo). */
  unit?: string | null;
  /** Código de barras / SKU (etiquetas de góndola). */
  sku?: string | null;
  /** PLU de balanza (etiquetas de medida variable). */
  scale_plu?: string | null;
  /** Presentaciones: parent_id si es hija, label/qty/unit si es presentación. */
  parent_id?: string | null;
  presentation_label?: string | null;
  presentation_qty?: number | null;
  presentation_unit?: string | null;
};

type CostInfo = { cost: number | null; pct: number | null; status: "ok" | "warn" | "bad" | "none" };

type RecipeCtx = {
  ingredients: Ingredient[];
  recipes: Recipe[];
  allItems: RecipeItem[];
  links: RecipeLinkInfo[];
  thresholds: { warn: number; bad: number };
};

type Props = {
  offers: Offer[];
  categories: MenuCategory[];
  reload: () => void;
  msg: string;
  setMsg: (m: string) => void;
  /** Muestra el chip de food-cost por plato y habilita la preparación en el drawer. */
  showCosts?: boolean;
  isComercio?: boolean;
  /** Plan del comercio: si no tiene preparación, la solapa Preparación muestra PlanLock. */
  hasRecipes?: boolean;
  /** Permite editar el costo de compra manual (plan Gestión: inventory o recipes). */
  canEditCost?: boolean;
  /** Muestra el campo de vencimiento del stock (plan Gestión con inventario). */
  showExpiry?: boolean;
  /** Para el borrador del formulario (24h). */
  vendorId?: string | null;
  /** Todas las fotos extra (portada + extras del micrositio). Solo lectura para precarga. */
  productImages?: { product_id: string; image_url: string; color?: string | null }[];
  /** Componentes de combos por producto (linear del editor combos). */
  comboItemsByProduct?: Record<string, { product_id: string; name: string; price: number; qty: number; image_url?: string | null }[]>;
  /** Muestra el Kit heladería en la solapa Opciones (solo gastronomía). */
  enableHeladeriaKit?: boolean;
  /** Logo del comercio (vista previa de etiquetas de góndola). */
  vendorLogo?: string | null;
  /** Nombre del comercio (fallback del preview de etiquetas). */
  vendorName?: string | null;
  /** Comercios completo (la solapa Adhesiva necesita label_printer_config + scale_label_config). */
  vendor?: Record<string, any> | null;
};

type View = "productos" | "categorias" | "opciones" | "volumen" | "combos" | "listas" | "sugerencias";
type StatusFilter = "all" | "active" | "paused" | "nostock" | "incomplete" | "sin_costo" | "falta_lista" | "falta_precio";

const STATUS_OPTIONS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "active", label: "Activos" },
  { id: "paused", label: "Pausados" },
  { id: "nostock", label: "Sin stock" },
  { id: "incomplete", label: "Flujo incompleto" },
  { id: "sin_costo", label: "Sin costo" },
  { id: "falta_lista", label: "Falta lista" },
  { id: "falta_precio", label: "Falta precio" },
];

/**
 * Vista previa de la etiqueta de góndola (estilo supermercado): nombre
 * (hasta 2 líneas) a la izquierda + logo del comercio justificado a la
 * derecha; debajo precio grande (/kg si es por peso), bloque promo y
 * código de barras visual (barras derivadas del SKU — no escaneable).
 */
function LabelPreview({
  offer,
  logoUrl,
  storeName,
}: {
  offer: Offer | null;
  logoUrl: string | null;
  storeName: string | null;
}) {
  if (!offer) {
    return (
      <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        Elegí productos para ver la vista previa de la etiqueta.
      </div>
    );
  }
  const sku = (offer.sku || "").trim();
  const isKg = String(offer.unit || "").trim().toLowerCase() === "kg";
  const price = Number(offer.promo_price ?? offer.price) || 0;
  const oldPrice = offer.promo_price != null ? Number(offer.price) : null;
  const hasPromo = oldPrice != null && Math.round(oldPrice * 100) !== Math.round(price * 100);
  const saving = hasPromo ? Math.round((oldPrice - price) * 100) / 100 : 0;
  const fmt = (n: number) =>
    n.toLocaleString("es-AR", {
      minimumFractionDigits: isKg ? 2 : 0,
      maximumFractionDigits: 2,
    });

  const seed = sku || "000000000000";
  const bars: number[] = [];
  for (let i = 0; i < 40; i++) {
    const c = seed.charCodeAt(i % seed.length) + i * 7;
    bars.push(1 + (c % 3));
  }

  return (
    <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-sm leading-tight break-words line-clamp-2">{offer.name}</p>
        </div>
        {logoUrl && (
          <ProductImage
            src={logoUrl}
            name={storeName || "?"}
            alt={storeName || "Logo"}
            className="h-10 w-10 rounded-full flex-shrink-0"
          />
        )}
      </div>
      <div className="text-center mt-2">
        {hasPromo && <p className="text-xs text-muted-foreground">ANTES: ${fmt(oldPrice)}</p>}
        <p className="text-2xl font-bold tabular-nums leading-tight">
          ${fmt(price)}
          {isKg && <span className="text-sm font-semibold">/kg</span>}
        </p>
        {hasPromo && saving > 0 && (
          <p className="inline-block bg-yellow-200 text-yellow-900 rounded px-1.5 py-0.5 text-[11px] font-medium mt-0.5">
            AHORRÁS ${fmt(saving)}
          </p>
        )}
      </div>
      {sku && (
        <div className="mt-2">
          <div className="flex items-stretch justify-center gap-px h-9">
            {bars.map((w, i) => (
              <span key={i} className="bg-black" style={{ width: w }} />
            ))}
          </div>
          <p className="text-center text-[10px] tracking-widest text-muted-foreground mt-1">{sku}</p>
        </div>
      )}
    </div>
  );
}

const VIEWS: { id: View; icon: string; label: string }[] = [
  { id: "productos", icon: "🍽️", label: "Productos" },
  { id: "categorias", icon: "🗂️", label: "Categorías" },
  { id: "opciones", icon: "⚙️", label: "Opciones" },
  { id: "volumen", icon: "📦", label: "Precios por volumen" },
  { id: "combos", icon: "🧩", label: "Combos" },
  { id: "listas", icon: "🏷️", label: "Listas" },
  { id: "sugerencias", icon: "🛒", label: "Sugerencias" },
];

type BulkOp = "pct_up" | "pct_down" | "add" | "set" | "markup_pct" | "margin_pct";

const BULK_OPS: { id: BulkOp; label: string }[] = [
  { id: "pct_up", label: "Subir %" },
  { id: "pct_down", label: "Bajar %" },
  { id: "add", label: "Sumar $" },
  { id: "set", label: "Precio fijo $" },
  { id: "markup_pct", label: "Recargo % sobre costo" },
  { id: "margin_pct", label: "Margen % sobre precio" },
];

/** Ops basadas en costo: solo tienen sentido con costo cargado (cost_last). */
const COST_BULK_OPS: BulkOp[] = ["markup_pct", "margin_pct"];

function applyOp(price: number, op: BulkOp, value: number, cost?: number | null, rounding?: Rounding): number {
  if (op === "markup_pct" || op === "margin_pct") {
    if (cost == null || !isFinite(cost) || cost < 0) return NaN;
    return op === "markup_pct"
      ? applyRounding((cost * (100 + value)) / 100, rounding)
      : applyRounding(cost / (1 - value / 100), rounding);
  }
  const n =
    op === "pct_up"
      ? (price * (100 + value)) / 100
      : op === "pct_down"
        ? (price * (100 - value)) / 100
        : op === "add"
          ? price + value
          : value;
  return Math.max(0, applyRounding(n, rounding));
}

/**
 * Productos dibujados por página en el Catálogo. Con catálogos grandes (7000+
 * productos) dibujar todas las filas de la tabla + todas las cards mobile en
 * cada render volvía lenta cualquier pestaña del panel. La búsqueda, los
 * filtros y las operaciones masivas siguen operando sobre el catálogo COMPLETO;
 * el slice es solo de dibujo (mismo patrón que el Mostrador).
 */
const CATALOG_PAGE = 50;

/**
 * Panel integrado del menú (gastro): productos, categorías, biblioteca de
 * opciones/modificadores, precios por volumen e importación por Excel.
 * Desktop (≥lg): tabla densa + drawer lateral con Datos/Opciones/Preparación y
 * acción masiva de precios. Mobile (<lg): mismas cards + edición inline de
 * siempre (OfferList).
 */
export function MenuStudio({
  offers,
  categories,
  reload,
  msg,
  setMsg,
  showCosts = false,
  hasRecipes = false,
  isComercio = false,
  enableHeladeriaKit = false,
  canEditCost = false,
  showExpiry = false,
  vendorId = null,
  vendorLogo = null,
  vendorName = null,
  vendor = null,
  productImages = [],
  comboItemsByProduct = {},
}: Props) {
  // Galería simple: portada + hasta 3 extras (sin color, a diferencia de moda).
  const MAX_EXTRA_IMAGES = 3;
  const [galleryUrls, setGalleryUrls] = useState<{ url: string }[]>([]);
  const [view, setView] = useState<View>(() => {
    if (typeof window === "undefined") return "productos";
    const v = new URLSearchParams(window.location.search).get("vista");
    return v && VIEWS.some((x) => x.id === v) ? (v as View) : "productos";
  });
  const [showImport, setShowImport] = useState(false);
  const [showImportWa, setShowImportWa] = useState(false);
  // Import del catálogo Portal (round-trip export → edición → import por _id).
  const portalImportRef = useRef<HTMLInputElement>(null);
  const [portalImporting, setPortalImporting] = useState(false);

  async function handlePortalImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPortalImporting(true);
    setMsg("");
    try {
      const fdAnalyze = new FormData();
      fdAnalyze.append("file", file);
      fdAnalyze.append("action", "analyze");
      const aRes = await fetch("/api/vendor/products/import", { method: "POST", body: fdAnalyze });
      const aData = await aRes.json().catch(() => ({}));
      if (!aRes.ok || aData.error) {
        setMsg(`Error al analizar el Excel: ${aData.error || `HTTP ${aRes.status}`}`);
        return;
      }
      const ok = window.confirm(
        `Se encontraron ${aData.newCount ?? 0} ${itemLabelPlural} nuevos y ${aData.updateCount ?? 0} para actualizar (${aData.errorCount ?? 0} con errores).\n\n¿Aplicar los cambios?`
      );
      if (!ok) {
        setMsg("Importación cancelada; no se aplicaron cambios.");
        return;
      }
      const fd = new FormData();
      fd.append("file", file);
      fd.append("action", "import");
      const res = await fetch("/api/vendor/products/import", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        setMsg(`Error al importar: ${data.error || `HTTP ${res.status}`}`);
        return;
      }
      setMsg(`✅ Catálogo importado: ${data.imported ?? 0} nuevos, ${data.updated ?? 0} actualizados.`);
      setView("productos");
      reload();
    } catch {
      setMsg("Error al importar el archivo");
    } finally {
      setPortalImporting(false);
      if (portalImportRef.current) portalImportRef.current.value = "";
    }
  }
  // Etiquetas de góndola (requiere impresora + SKU en el producto).
  const [showLabels, setShowLabels] = useState(false);
  const LABELS_TAB_KEY = "portal659-labels-tab";
  const [labelsTab, setLabelsTab] = useState<LabelsTab>(() => {
    try {
      const saved = localStorage.getItem(LABELS_TAB_KEY);
      return saved === "adhesiva" || saved === "a4" ? saved : "gondola";
    } catch {
      return "gondola";
    }
  });
  const pickLabelsTab = useCallback((tab: LabelsTab) => {
    setLabelsTab(tab);
    try {
      localStorage.setItem(LABELS_TAB_KEY, tab);
    } catch {
      /* noop */
    }
  }, []);
  // ¿Está habilitada la impresora de etiquetas adhesivas (PL-500)?
  const labelPrinterCfg = useMemo(
    () => readLabelPrinterConfig((vendor as any)?.label_printer_config),
    [vendor]
  );
  const labelPrinterReady =
    !!vendor &&
    Object.prototype.hasOwnProperty.call(vendor, "label_printer_config") &&
    labelPrinterCfg.enabled &&
    !!labelPrinterCfg.usbName;
  const [labelProductId, setLabelProductId] = useState("");
  const [labelChecked, setLabelChecked] = useState<Set<string>>(new Set());
  const [labelSearch, setLabelSearch] = useState("");
  const [labelCopies, setLabelCopies] = useState("5");
  const [labelBusy, setLabelBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [costByProduct, setCostByProduct] = useState<Record<string, CostInfo>>({});
  const [costsNonce, setCostsNonce] = useState(0);
  const itemLabel = isComercio ? "producto" : "plato";
  const itemLabelPlural = isComercio ? "productos" : "platos";

  // Estado del formulario de plato (alta/edición; lo comparten el inline de
  // mobile y el drawer de desktop).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [genSource, setGenSource] = useState<Offer | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [offName, setOffName] = useState("");
  const [offDesc, setOffDesc] = useState("");
  const [offPrice, setOffPrice] = useState("");
  const [offCategory, setOffCategory] = useState(isComercio ? "otros" : "empanadas");
  const [offFile, setOffFile] = useState<File | null>(null);
  const [offPreview, setOffPreview] = useState<string | null>(null);
  const [offStock, setOffStock] = useState<number>(0);
  const [offStockControl, setOffStockControl] = useState<boolean>(false);
  const [offPromoPrice, setOffPromoPrice] = useState("");
  const [offStockLowThreshold, setOffStockLowThreshold] = useState<number>(5);
  const [offRequiresPrep, setOffRequiresPrep] = useState<boolean>(!isComercio);
  const [offCashExcluded, setOffCashExcluded] = useState(false);
  const [offManualExcluded, setOffManualExcluded] = useState(false);
  const [offIvaRate, setOffIvaRate] = useState(21);
  // "Se vende de a N" (pack). Vacío = se vende por unidad.
  const [offPackSize, setOffPackSize] = useState("");
  // Unidad de venta (balanza): "unidad" o "kg" (precio por kilo).
  const [offUnit, setOffUnit] = useState("unidad");
  // Costo de compra manual (inventario): convive con el food-cost de preparación.
  const [offCost, setOffCost] = useState("");
  // Código de barras / SKU (búsqueda y etiquetas en mostrador).
  const [offSku, setOffSku] = useState("");
  // PLU de balanza (etiquetas de medida variable): vacío = usa el SKU.
  const [offScalePlu, setOffScalePlu] = useState("");
  const [offCountPack, setOffCountPack] = useState(false);
  const [offPackagePrice, setOffPackagePrice] = useState("");
  // Empaque por producto (migrate-product-packaging.sql): se guarda aparte
  // del producto, después del POST/PATCH, cuando ya tenemos el id.
  const [offPackagingEnabled, setOffPackagingEnabled] = useState(false);
  const [offPackagingLines, setOffPackagingLines] = useState<PackagingDraftLine[]>([]);
  const [offPackagingMode, setOffPackagingMode] = useState("none");
  const [offPackagingCatalog, setOffPackagingCatalog] = useState<PackagingCatalogItem[]>([]);
  const [pkgDefaults, setPkgDefaults] = useState<
    { id: string; category_key: string; category: string | null; lines: PackagingDraftLine[] }[]
  >([]);
  // Proveedor habitual y vencimiento (inventario).
  const [offSupplierId, setOffSupplierId] = useState("");
  const [offExpiresAt, setOffExpiresAt] = useState("");
  // Foto remota sugerida por lookup (se descarga al guardar).
  const [offRemotePhoto, setOffRemotePhoto] = useState<string | null>(null);
  // Combos: líneas de componentes (solo cuando isCombo). El estado vive acá;
  // el editor se renderiza en OfferForm (shared) y propaga cambios acá.
  const [offIsCombo, setOffIsCombo] = useState(false);
  const [offComboItems, setOffComboItems] = useState<
    { product_id: string; name: string; price: number; qty: number; image_url?: string | null }[]
  >([]);
  const [offAllProducts, setOffAllProducts] = useState<
    { id: string; name: string; price: number; image_url?: string | null; available?: boolean }[]
  >([]);

  // Empaque: biblioteca de insumos + líneas del producto en edición.
  const loadPackaging = useCallback(async (productId?: string | null) => {
    try {
      const d = await getJson<{
        ingredients?: PackagingCatalogItem[];
        products?: {
          id: string;
          mode: string;
          lines: { ingredient_id: string; name: string; qty: number; unit_cost: number; base_unit?: string | null }[];
        }[];
        defaults?: { id: string; category_key: string; category: string | null; lines: PackagingDraftLine[] }[];
      }>(productId ? `/api/vendor/product-packaging?productId=${productId}` : "/api/vendor/product-packaging");
      if (!d) return;
      setOffPackagingCatalog(d.ingredients || []);
      setPkgDefaults(d.defaults || []);
      const p = productId ? d.products?.[0] : null;
      if (p) {
        setOffPackagingMode(p.mode);
        setOffPackagingEnabled(p.mode === "simple" || p.mode === "category");
        setOffPackagingLines(
          (p.lines || []).map((l) => ({
            ingredient_id: l.ingredient_id, name: l.name, qty: l.qty,
            unit_cost: l.unit_cost, base_unit: l.base_unit,
          }))
        );
      }
    } catch { /* sin migración: sección queda vacía con el aviso */ }
  }, []);
  useEffect(() => {
    if (isComercio && canEditCost) loadPackaging();
  }, [isComercio, canEditCost, loadPackaging]);

  // Modo de cálculo de precios (migrate-price-auto.sql): default manual.
  useEffect(() => {
    if (!canEditCost) return;
    getJson<{ mode?: string }>("/api/vendor/pricing/auto-mode")
      .then((d) => setAutoMode(d?.mode === "auto"))
      .catch(() => {});
  }, [canEditCost]);

  // Producto NUEVO: hereda el empaque por defecto de la categoría elegida
  // (si tiene uno). Cambiar de categoría re-evalúa el default.
  useEffect(() => {
    if (editingId || !showForm) return;
    const has = pkgDefaults.some((d) => d.category_key === categoryKey(offCategory));
    setOffPackagingMode(has ? "category" : "none");
    setOffPackagingEnabled(has);
    if (!has) setOffPackagingLines([]);
  }, [editingId, showForm, offCategory, pkgDefaults]);

  // Drawer (desktop).
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Toolbar desktop: búsqueda + filtros + selección.
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() => {
    if (typeof window === "undefined") return "all";
    const f = new URLSearchParams(window.location.search).get("filtro");
    return f === "sin_costo" || f === "falta_lista" || f === "falta_precio" || f === "incomplete"
      ? f
      : "all";
  });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** Buscador/filtros en celular (los mismos estados que el toolbar desktop). */
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  // Paginación del listado: se dibuja una página, se busca/filtra sobre todo.
  const [visibleCount, setVisibleCount] = useState(CATALOG_PAGE);

  // Precios masivos.
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkOp, setBulkOp] = useState<BulkOp>("pct_up");
  const [bulkValue, setBulkValue] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkIncludePromos, setBulkIncludePromos] = useState(false);

  // Empaque masivo (selección múltiple del catálogo).
  const [packBulkOpen, setPackBulkOpen] = useState(false);
  const [packModalTab, setPackModalTab] = useState<"categorias" | "productos">("categorias");
  const [packModalKey, setPackModalKey] = useState(0);
  const [packBulkMode, setPackBulkMode] = useState<"simple" | "category" | "none">("category");
  const [packBulkIng, setPackBulkIng] = useState("");
  const [packBulkQty, setPackBulkQty] = useState("1");
  const [packBulkSaving, setPackBulkSaving] = useState(false);

  // Listas de margen: estado del select del editor + solapa Listas.
  const [marginLists, setMarginLists] = useState<MarginList[] | null>(null);
  const [marginListsError, setMarginListsError] = useState<string | null>(null);
  const [autoMode, setAutoMode] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [offMarginListId, setOffMarginListId] = useState("");
  const refreshMarginLists = useCallback(async () => {
    if (!canEditCost) return;
    try {
      const res = await fetch("/api/vendor/margin-lists");
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.ok) {
        setMarginLists(d.lists ?? []);
        setMarginListsError(null);
        return;
      }
      setMarginLists([]);
      setMarginListsError(d.error || "No se pudieron cargar las listas");
    } catch {
      setMarginLists([]);
      setMarginListsError("No se pudieron cargar las listas");
    }
  }, [canEditCost]);
  useEffect(() => { refreshMarginLists(); }, [refreshMarginLists]);

  // Regla global de redondeo (vendors.price_round_*, migrate-price-rounding.sql):
  // la muestra del modal masivo calcula igual que el server (que la aplica
  // por defecto). Lectura tolerante: sin migración, default neutro.
  const [vendorRound, setVendorRound] = useState<Rounding>(() => resolveRounding(null));
  useEffect(() => {
    let alive = true;
    fetch("/api/vendor/me")
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        setVendorRound(
          resolveRounding({
            step: d?.vendor?.price_round_step,
            mode: d?.vendor?.price_round_mode,
            tail: d?.vendor?.price_round_tail,
          })
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Contexto de preparación: se carga lazy la primera vez que se abre el drawer.
  const [recipeCtx, setRecipeCtx] = useState<RecipeCtx | null>(null);
  const recipeCtxLoadingRef = useRef(false);
  const [recipeCtxLoading, setRecipeCtxLoading] = useState(false);

  const refreshRecipeCtx = useCallback(async () => {
    const [ing, r, c] = await Promise.all([
      getJson<{ ingredients: Ingredient[] }>("/api/vendor/ingredients"),
      getJson<{ recipes: Recipe[]; items: RecipeItem[] }>("/api/vendor/recipes"),
      getJson<{ links: RecipeLinkInfo[]; thresholds: { warn: number; bad: number } }>(
        "/api/vendor/recipes/costs"
      ),
    ]);
    setRecipeCtx({
      ingredients: ing?.ingredients || [],
      recipes: r?.recipes || [],
      allItems: r?.items || [],
      links: c?.links || [],
      thresholds: c?.thresholds || { warn: 30, bad: 35 },
    });
    setCostsNonce((n) => n + 1);
  }, []);

  const ensureRecipeCtx = useCallback(async () => {
    // Se llama al abrir el drawer: recarga fresca por si el usuario tocó
    // el tab Preparación y Costo entre aperturas. El ref evita requests duplicados.
    if (recipeCtxLoadingRef.current) return;
    recipeCtxLoadingRef.current = true;
    setRecipeCtxLoading(true);
    try {
      await refreshRecipeCtx();
    } finally {
      recipeCtxLoadingRef.current = false;
      setRecipeCtxLoading(false);
    }
  }, [refreshRecipeCtx]);

  // Food-cost por plato (módulo Preparación y Costo): 403 si el plan no lo incluye, se ignora.
  useEffect(() => {
    if (!showCosts) return;
    let cancelled = false;
    (async () => {
      const data = await getJson<{ costs: any[] }>("/api/vendor/recipes/costs");
      if (cancelled || !data?.costs) return;
      const map: Record<string, CostInfo> = {};
      for (const row of data.costs) {
        if (row.has_recipe) map[row.product_id] = { cost: row.cost, pct: row.food_cost_pct, status: row.status };
      }
      setCostByProduct(map);
    })();
    return () => {
      cancelled = true;
    };
  }, [showCosts, offers, costsNonce]);

  const isDesktop = () =>
    typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;

  function resetForm() {
    clearDraft(vendorId, "menu-studio");
    setPhotoNotice(false);
    setEditingId(null);
    setShowForm(false);
    setOffName("");
    setOffDesc("");
    setOffPrice("");
    setOffCategory(isComercio ? "otros" : "empanadas");
    setOffFile(null);
    setOffPreview(null);
    setOffStock(0);
    setOffStockControl(false);
    setOffPromoPrice("");
    setOffStockLowThreshold(5);
    setOffRequiresPrep(!isComercio);
    setOffCashExcluded(false);
    setOffManualExcluded(false);
    setOffIvaRate(21);
    setOffPackSize("");
    setOffUnit("unidad");
    setOffSku("");
    setOffScalePlu("");
    setOffCountPack(false);
    setOffPackagePrice("");
    setOffPackagingEnabled(false);
    setOffPackagingLines([]);
    setOffPackagingMode("none");
    setOffSupplierId("");
    setOffMarginListId("");
    setOffExpiresAt("");
    setOffRemotePhoto(null);
    setOffIsCombo(false);
    setOffComboItems([]);
    setOffAllProducts([]);
    // Carga productos del local para el picker de componentes del combo.
    try {
      fetch("/api/vendor/offers")
        .then((r) => r.json())
        .then((d) => {
          if (Array.isArray(d?.offers)) {
            setOffAllProducts(
              d.offers
                .filter((o: any) => o && o.id && o.available !== false)
                .map((o: any) => ({ id: String(o.id), name: String(o.name), price: Number(o.price) || 0, image_url: o.image_url != null ? String(o.image_url) : null, available: o.available !== false }))
            );
          }
        })
        .catch(() => {});
    } catch { /* noop */ }
    setOffCost("");
    setGalleryUrls([]);
  }

  const imagesByProduct = useCallback(() => {
    const map: Record<string, { url: string }[]> = {};
    for (const pi of productImages || []) {
      if (!map[pi.product_id]) map[pi.product_id] = [];
      map[pi.product_id].push({ url: pi.image_url });
    }
    return map;
  }, [productImages]);

  async function handleGalleryUpload(files: FileList | null) {
    if (!files) return;
    const room = MAX_EXTRA_IMAGES - galleryUrls.length;
    if (room <= 0) {
      setMsg(`Máximo ${MAX_EXTRA_IMAGES} fotos extra (más la portada)`);
      return;
    }
    const added: { url: string }[] = [];
    for (const f of Array.from(files).slice(0, room)) {
      const fd = new FormData();
      fd.append("file", f);
      fd.append("folder", "offers");
      const upRes = await fetch("/api/vendor/upload", { method: "POST", body: fd });
      const upData = await upRes.json().catch(() => ({ url: null }));
      if (upData.url) added.push({ url: upData.url });
    }
    setGalleryUrls((prev) => [...prev, ...added].slice(0, MAX_EXTRA_IMAGES));
    if (files.length > room) setMsg(`Se agregaron ${room}; máximo ${MAX_EXTRA_IMAGES} fotos extra`);
  }

  function moveGalleryUrl(i: number, dir: -1 | 1) {
    setGalleryUrls((prev) => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  function makeCoverFromGallery(i: number) {
    setGalleryUrls((prev) => {
      const item = prev[i];
      if (!item) return prev;
      setOffPreview(item.url);
      setOffFile(null);
      return prev.filter((_, idx) => idx !== i);
    });
  }

  function startEdit(offer: Offer) {
    setEditingId(offer.id);
    setGalleryUrls((imagesByProduct()[offer.id] || []).slice(0, MAX_EXTRA_IMAGES));
    setOffName(offer.name);
    setOffDesc(offer.description || "");
    setOffPrice(String(offer.price));
    setOffCategory(offer.category || (isComercio ? "otros" : "otras"));
    setOffFile(null);
    setOffPreview(offer.image_url || null);
    setOffStock(offer.stock ?? 0);
    setOffStockControl(!!offer.stock_control);
    setOffPromoPrice(offer.promo_price ? String(offer.promo_price) : "");
    setOffStockLowThreshold(offer.stock_low_threshold ?? 5);
    setOffRequiresPrep(isComercio ? false : offer.requires_prep !== false);
    setOffCashExcluded(!!offer.cash_discount_excluded);
    setOffManualExcluded(!!offer.manual_discount_excluded);
    setOffIvaRate(normalizeIvaRate(offer.iva_rate));
    setOffPackSize(offer.pack_size ? String(offer.pack_size) : "");
    setOffUnit((offer as any).unit === "kg" ? "kg" : "unidad");
    setOffSku((offer as any).sku ? String((offer as any).sku) : "");
    setOffScalePlu((offer as any).scale_plu ? String((offer as any).scale_plu) : "");
    setOffCountPack((offer as any).count_pack === true);
    setOffPackagePrice((offer as any).package_price != null ? String((offer as any).package_price) : "");
    const pkLines = ((offer as any).packaging_lines || []) as PackagingDraftLine[];
    const pkMode = (offer as any).packaging_mode || "none";
    setOffPackagingMode(pkMode);
    setOffPackagingEnabled(pkMode === "simple" && pkLines.length > 0);
    setOffPackagingLines(pkLines);
    if (isComercio && canEditCost) loadPackaging(offer.id);
    setOffCost((offer as any).cost_last != null ? String((offer as any).cost_last) : "");
    setOffMarginListId((offer as any).margin_list_id ? String((offer as any).margin_list_id) : "");
    setOffSupplierId((offer as any).supplier_id ? String((offer as any).supplier_id) : "");
    setOffExpiresAt(toDateOnly((offer as any).expires_at) || "");
    setOffRemotePhoto(null);
    // Combos: carga líneas si las hay (tolerante a DB sin la tabla).
    const comboRows = (comboItemsByProduct as any)?.[offer.id] || [];
    setOffIsCombo(Array.isArray(comboRows) && comboRows.length > 0);
    setOffComboItems(
      Array.isArray(comboRows)
        ? comboRows.map((c: any) => ({
            product_id: String(c.product_id),
            name: String(c.name),
            price: Number(c.price) || 0,
            qty: Math.max(1, Math.round(Number(c.qty) || 1)),
            image_url: c.image_url != null ? String(c.image_url) : null,
          }))
        : []
    );
    setShowForm(true);
    setMsg("");
  }

  // Borrador del formulario (24h): sobrevive a recargas. La foto (File) no
  // se puede persistir: se avisa para re-elegirla.
  type MenuDraft = {
    editingId: string | null; offName: string; offDesc: string; offPrice: string;
    offCategory: string; offPreview: string | null; offStock: number;
    offStockControl: boolean; offPromoPrice: string; offStockLowThreshold: number;
    offRequiresPrep: boolean; offCashExcluded: boolean; offManualExcluded: boolean; offIvaRate: number; offPackSize: string;
    offUnit: string; offSku: string; offScalePlu: string; offCost: string;
    offCountPack: boolean; offPackagePrice: string;
    offPackagingEnabled: boolean; offPackagingMode: string; offPackagingLines: PackagingDraftLine[];
    offSupplierId: string; offExpiresAt: string;
    offRemotePhoto: string | null; hadFile: boolean;
    galleryUrls: { url: string }[];
  };
  const [photoNotice, setPhotoNotice] = useState(false);
  const menuDraft = useFormDraft<MenuDraft>({
    vendorId,
    key: "menu-studio",
    watch: [showForm, editingId, offName, offDesc, offPrice, offCategory, offPreview, offStock, offStockControl, offPromoPrice, offStockLowThreshold, offRequiresPrep, offCashExcluded, offManualExcluded, offIvaRate, offPackSize, offUnit, offSku, offScalePlu, offCost, offSupplierId, offExpiresAt, offRemotePhoto, galleryUrls, offCountPack, offPackagePrice, offPackagingEnabled, offPackagingMode, offPackagingLines],
    snapshot: () => {
      if (!showForm) return null;
      if (!editingId && !offName.trim() && !offPrice && !offDesc.trim() && galleryUrls.length === 0) return null;
      return {
        editingId, offName, offDesc, offPrice, offCategory, offPreview, offStock,
        offStockControl, offPromoPrice, offStockLowThreshold, offRequiresPrep,
        offCashExcluded, offManualExcluded, offIvaRate, offPackSize, offUnit, offSku, offScalePlu, offCost, offSupplierId, offExpiresAt, offRemotePhoto,
        galleryUrls,
        hadFile: offFile != null,
        offCountPack,
        offPackagePrice,
        offPackagingEnabled,
        offPackagingMode,
        offPackagingLines,
      };
    },
    restore: (d) => {
      const stillThere = d.editingId && offers.some((o) => o.id === d.editingId);
      setEditingId(stillThere ? d.editingId : null);
      setOffName(d.offName || "");
      setOffDesc(d.offDesc || "");
      setOffPrice(d.offPrice || "");
      setOffCategory(d.offCategory || (isComercio ? "otros" : "otras"));
      setOffFile(null);
      setOffPreview(d.offPreview || null);
      setOffStock(typeof d.offStock === "number" ? d.offStock : 0);
      setOffStockControl(d.offStockControl === true);
      setOffPromoPrice(d.offPromoPrice || "");
      setOffStockLowThreshold(typeof d.offStockLowThreshold === "number" ? d.offStockLowThreshold : 5);
      setOffRequiresPrep(isComercio ? false : d.offRequiresPrep !== false);
      setOffCashExcluded(d.offCashExcluded === true);
      setOffManualExcluded(d.offManualExcluded === true);
      setOffIvaRate(normalizeIvaRate((d as { offIvaRate?: unknown }).offIvaRate));
      setOffPackSize(d.offPackSize || "");
      setOffUnit(d.offUnit === "kg" ? "kg" : "unidad");
      setOffSku(d.offSku || "");
      setOffScalePlu(d.offScalePlu || "");
      setOffCountPack(d.offCountPack === true);
      setOffPackagePrice(d.offPackagePrice || "");
      setOffPackagingEnabled(d.offPackagingEnabled === true);
      setOffPackagingMode(d.offPackagingMode || "none");
      setOffPackagingLines(Array.isArray(d.offPackagingLines) ? d.offPackagingLines : []);
      setOffCost(d.offCost || "");
      setOffSupplierId(d.offSupplierId || "");
      setOffExpiresAt(d.offExpiresAt || "");
      setOffRemotePhoto(d.offRemotePhoto || null);
      if (Array.isArray(d.galleryUrls)) setGalleryUrls(d.galleryUrls.filter((g) => g && g.url).slice(0, MAX_EXTRA_IMAGES));
      setPhotoNotice(d.hadFile === true);
    },
    onRestored: () => setShowForm(true),
  });

  /** Edición desde la tabla desktop: abre el drawer lateral. */
  function openEdit(offer: Offer) {
    startEdit(offer);
    setDrawerOpen(true);
    if (hasRecipes) ensureRecipeCtx();
  }

  /** Nuevo ítem: drawer en desktop, form inline en mobile. */
  function openNewForm() {
    resetForm();
    setShowForm(true);
    if (isDesktop()) setDrawerOpen(true);
  }

  /** Nuevo combo: mismo form con el toggle 🧩 ya prendido. Abre el drawer
   * siempre (en mobile es full-width): la solapa Combos no tiene form inline. */
  function openNewCombo() {
    resetForm();
    setOffIsCombo(true);
    setShowForm(true);
    setDrawerOpen(true);
  }

  function closeEditor() {
    setDrawerOpen(false);
    resetForm();
  }

  async function handleOfferSubmit() {
    if (!offName.trim()) {
      setMsg("Completá el nombre");
      return;
    }
    // Precio vacío = 0 = producto pausado hasta que se calcule con costo + lista.
    const { price: parsedPrice } = priceForProduct(offPrice);
    setSaving(true);
    setMsg("");

    let imageUrl = editingId
      ? offers.find((o) => o.id === editingId)?.image_url || null
      : null;
    if (offFile) {
      const fd = new FormData();
      fd.append("file", offFile);
      fd.append("folder", "offers");
      const res = await fetch("/api/vendor/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (data.url) imageUrl = data.url;
    } else if (offRemotePhoto) {
      // Foto sugerida por lookup: el servidor la descarga a uploads.
      imageUrl = offRemotePhoto;
    }

    const payload = {
      name: offName.trim(),
      description: offDesc,
      price: parsedPrice,
      category: offCategory,
      image_url: imageUrl,
      stock: offStockControl ? offStock : null,
      stock_control: offStockControl,
      promo_price: offPromoPrice ? Number(offPromoPrice) : null,
      stock_low_threshold: offStockControl ? offStockLowThreshold : null,
      requires_prep: isComercio ? false : offRequiresPrep,
      cash_discount_excluded: offCashExcluded,
      manual_discount_excluded: offManualExcluded,
      iva_rate: offIvaRate,
      pack_size: offPackSize ? Math.floor(Number(offPackSize)) : null,
      unit: offUnit,
      sku: isComercio && offSku.trim() ? offSku.trim() : null,
      scale_plu:
        isComercio && offUnit === "kg" && offScalePlu.trim() ? offScalePlu.trim() : null,
      count_pack: isComercio && offUnit === "kg" ? offCountPack : false,
      package_price:
        isComercio && offUnit === "kg"
          ? offCountPack &&
            offPackagePrice.trim() !== "" &&
            Number.isFinite(Number(offPackagePrice))
            ? Math.round(Number(offPackagePrice) * 100) / 100
            : null
          : undefined,
      cost_last: canEditCost && offCost.trim() !== "" && Number.isFinite(Number(offCost)) ? Math.round(Number(offCost) * 100) / 100 : undefined,
      supplier_id: !offIsCombo && canEditCost ? offSupplierId || null : undefined,
      margin_list_id: !offIsCombo && canEditCost ? offMarginListId || null : undefined,
      expires_at: !offIsCombo && showExpiry ? offExpiresAt || null : undefined,
      is_combo: offIsCombo,
      combo_items: offIsCombo ? offComboItems.map((c) => ({ product_id: c.product_id, qty: c.qty })) : [],
    };

    const res = editingId
      ? await fetch(`/api/vendor/offers/${editingId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
      : await fetch("/api/vendor/offers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
    const data = await res.json();
    setSaving(false);
    if (data.error) {
      setMsg(data.error);
    } else {
      setMsg(editingId ? `${itemLabel} actualizado` : `${itemLabel} agregado`);
      menuDraft.clear();
      // Galería extra (portada + hasta 3): reemplazo total por producto.
      const savedId = editingId || data.offer?.id;
      if (savedId) {
        await fetch("/api/vendor/product-images", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ product_id: savedId, images: galleryUrls.slice(0, MAX_EXTRA_IMAGES).map((g) => ({ image_url: g.url, color: null })) }),
        }).catch(() => {});
      }
      // Empaque por producto: se guarda aparte, después del alta/edición.
      if (savedId && isComercio && canEditCost && (offPackagingEnabled || offPackagingMode !== "none")) {
        const nextMode =
          (offPackagingMode === "in_recipe" || offPackagingMode === "category") && !offPackagingEnabled
            ? offPackagingMode
            : offPackagingEnabled
              ? offPackagingMode === "category"
                ? "category"
                : "simple"
              : "none";
        await fetch("/api/vendor/product-packaging", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId: savedId,
            mode: nextMode,
            lines: nextMode === "simple"
              ? offPackagingLines.map((l) => ({ ingredient_id: l.ingredient_id, qty: l.qty }))
              : [],
          }),
        }).catch(() => {});
      }
      if (!editingId && drawerOpen && data.offer?.id) {
        // Alta desde el drawer desktop: queda abierto en modo edición para
        // cargar opciones/preparación sin reabrir.
        setEditingId(data.offer.id);
        if (hasRecipes) ensureRecipeCtx();
      } else {
        closeEditor();
      }
      reload();
    }
  }

  async function toggleFeatured(offer: Offer) {
    await fetch(`/api/vendor/offers/${offer.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ featured_today: !offer.featured_today }),
    });
    reload();
  }

  async function toggleSuggestible(offer: Offer) {
    const res = await fetch(`/api/vendor/offers/${offer.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ suggestible: !offer.suggestible }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setMsg(d?.error || "No se pudo marcar como sugerible");
    }
    reload();
  }

  async function togglePromoOnly(offer: Offer) {
    const toPromo = !offer.promo_only;
    if (toPromo && !(offer.promo_price != null && Number(offer.promo_price) > 0)) {
      setMsg("Poné un precio promo antes de mandarlo a Solo promo");
      return;
    }
    await fetch(`/api/vendor/offers/${offer.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promo_only: toPromo }),
    });
    setMsg(toPromo ? `"${offer.name}" ahora sale solo en Promo` : `"${offer.name}" volvió al menú`);
    reload();
  }

  async function toggleAvailable(offer: Offer) {
    await fetch(`/api/vendor/offers/${offer.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ available: !offer.available }),
    });
    reload();
  }

  async function deleteOffer(offer: Offer) {
    if (!confirm(`¿Eliminar "${offer.name}"? Esta acción no se puede deshacer.`)) return;
    await fetch(`/api/vendor/offers/${offer.id}`, { method: "DELETE" });
    if (editingId === offer.id) closeEditor();
    setSelected((prev) => {
      if (!prev.has(offer.id)) return prev;
      const next = new Set(prev);
      next.delete(offer.id);
      return next;
    });
    setMsg(`${itemLabel} eliminado`);
    reload();
  }

  // --- Categorías (misma lógica que antes vivía en Config) ---------------
  async function addCategory(name: string) {
    const r = await apiJson("/api/vendor/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!r.ok) setMsg(r.error || "No se pudo crear la categoría");
    reload();
  }

  async function renameCategory(id: string, name: string) {
    const r = await apiJson(`/api/vendor/categories/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!r.ok) setMsg(r.error || "No se pudo renombrar");
    reload();
  }

  async function deleteCategory(cat: MenuCategory) {
    const r = await apiJson(`/api/vendor/categories/${cat.id}`, { method: "DELETE" });
    if (!r.ok) setMsg(r.error || "No se pudo eliminar");
    reload();
  }

  async function moveCategory(cat: MenuCategory, dir: -1 | 1) {
    const idx = categories.findIndex((c) => c.id === cat.id);
    const target = idx + dir;
    if (target < 0 || target >= categories.length) return;
    const reordered = [...categories];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(target, 0, moved);
    await Promise.all(
      reordered.map((c, i) =>
        apiJson(`/api/vendor/categories/${c.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ position: i }),
        })
      )
    );
    reload();
  }

  const stats = {
    total: offers.length,
    active: offers.filter((o) => o.available).length,
    noPhoto: offers.filter((o) => !o.image_url).length,
    lowStock: offers.filter(
      (o) => o.stock_control && o.stock !== null && o.stock <= (o.stock_low_threshold ?? 5)
    ).length,
  };

  // Contadores del header: visibles también en celular (antes eran desktop-only).
  const statsChips = (
    <>
      <span className="rounded-full border border-border px-2 py-0.5 tabular-nums">
        {stats.total} {itemLabelPlural}
      </span>
      <span className="rounded-full border border-border px-2 py-0.5 tabular-nums">
        {stats.active} activos
      </span>
      {stats.noPhoto > 0 && (
        <span className="rounded-full border border-border px-2 py-0.5 tabular-nums">
          {stats.noPhoto} sin foto
        </span>
      )}
      {stats.lowStock > 0 && (
        <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 tabular-nums text-red-700">
          {stats.lowStock} stock bajo
        </span>
      )}
    </>
  );

  // --- Toolbar: filtrado ---------------------------------------------------
  // Derivado durante el render (patrón Mostrador): al cambiar cualquier filtro
  // volvemos a la página 1 sin un effect que provoque un render extra.
  const [lastFilters, setLastFilters] = useState({ search, catFilter, statusFilter });
  if (lastFilters.search !== search || lastFilters.catFilter !== catFilter || lastFilters.statusFilter !== statusFilter) {
    setLastFilters({ search, catFilter, statusFilter });
    setVisibleCount(CATALOG_PAGE);
  }

  const filteredOffers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return offers.filter((o) => {
      if (q && !(o.name.toLowerCase().includes(q) || (o.sku || "").toLowerCase().includes(q) || (o.scale_plu || "").toLowerCase().includes(q))) return false;
      if (catFilter !== "all" && (o.category || "") !== catFilter) return false;
      if (statusFilter === "active" && !o.available) return false;
      if (statusFilter === "paused" && o.available) return false;
      if (statusFilter === "nostock" && !(o.stock_control && o.stock !== null && o.stock === 0))
        return false;
      // getPricingStatus construye arrays/objetos: con 7000 productos y 4
      // filtros de precio llamarlo por cada condición era ~28k llamadas por
      // tecla. Se calcula UNA vez por producto y se reutiliza.
      const st = statusFilter === "all" || statusFilter === "active" || statusFilter === "paused" || statusFilter === "nostock"
        ? null
        : getPricingStatus(o);
      if (statusFilter === "incomplete" && st?.stage === "listo") return false;
      if (statusFilter === "sin_costo" && !st?.missing.includes("costo")) return false;
      if (statusFilter === "falta_lista" && st?.missing.includes("lista") === false) return false;
      if (statusFilter === "falta_precio" && !st?.missing.includes("precio")) return false;
      return true;
    });
  }, [offers, search, catFilter, statusFilter]);

  // Solo se dibuja una página; el resto sigue disponible para buscar/filtrar
  // y para las operaciones masivas (que usan `filteredOffers`, no este slice).
  const visibleOffers = useMemo(
    () => filteredOffers.slice(0, visibleCount),
    [filteredOffers, visibleCount]
  );

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll(ids: string[]) {
    setSelected((prev) => {
      const all = ids.length > 0 && ids.every((id) => prev.has(id));
      const next = new Set(prev);
      if (all) ids.forEach((id) => next.delete(id));
      else ids.forEach((id) => next.add(id));
      return next;
    });
  }

  const hasActiveFilters = search.trim() !== "" || catFilter !== "all" || statusFilter !== "all";
  const activeFilterChips: { label: string; clear: () => void }[] = [
    ...(search.trim() ? [{ label: `🔍 ${search.trim()}`, clear: () => setSearch("") }] : []),
    ...(catFilter !== "all" ? [{ label: `🗂️ ${catFilter}`, clear: () => setCatFilter("all") }] : []),
    ...(statusFilter !== "all"
      ? [{ label: `⚙️ ${STATUS_OPTIONS.find((o) => o.id === statusFilter)?.label ?? statusFilter}`, clear: () => setStatusFilter("all" as StatusFilter) }]
      : []),
  ];

  function clearFilters() {
    setSearch("");
    setCatFilter("all");
    setStatusFilter("all");
  }

  // Disparadores compartidos por el toolbar desktop y el sheet «Más» del celular.
  // Sin selección, las acciones masivas aplican a los productos filtrados.
  function openBulkPrice() {
    if (filteredOffers.length === 0) return;
    setBulkOpen(true);
  }

  function openPackBulk() {
    if (filteredOffers.length === 0) return;
    setPackBulkIng(offPackagingCatalog[0]?.id || "");
    setPackModalTab("categorias");
    setPackModalKey((k) => k + 1);
    setPackBulkOpen(true);
  }

  // Etiquetas: toggle del lote + el preview sigue al último tildado.
  function toggleLabelCheck(id: string) {
    setLabelChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setLabelProductId(id);
  }

  const labelSearchOffers = useMemo(() => {
    const q = labelSearch.trim().toLowerCase();
    if (!q) return offers;
    return offers.filter((o) => o.name.toLowerCase().includes(q) || (o.sku || "").toLowerCase().includes(q));
  }, [offers, labelSearch]);

  // --- Precios masivos -----------------------------------------------------
  const bulkTargets = useMemo(() => {
    const scoped = selected.size > 0 ? offers.filter((o) => selected.has(o.id)) : filteredOffers;
    return scoped;
  }, [offers, selected, filteredOffers]);

  const isCostBulkOp = bulkOp === "markup_pct" || bulkOp === "margin_pct";
  const visibleBulkOps = canEditCost ? BULK_OPS : BULK_OPS.filter((o) => !COST_BULK_OPS.includes(o.id));

  async function applyBulkPackaging() {
    if (bulkTargets.length === 0) return;
    const qty = Number(packBulkQty);
    if (packBulkMode === "simple" && (!packBulkIng || !Number.isFinite(qty) || qty <= 0)) {
      setMsg("Elegí el insumo de empaque y una cantidad válida");
      return;
    }
    setPackBulkSaving(true);
    try {
      const res = await fetch("/api/vendor/product-packaging", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIds: bulkTargets.map((o) => o.id),
          mode: packBulkMode,
          lines: packBulkMode === "simple" ? [{ ingredient_id: packBulkIng, qty }] : [],
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || d.ok === false) throw new Error(d.error || "No se pudo aplicar el empaque");
      setMsg(`Empaque aplicado a ${d.written ?? bulkTargets.length} ${itemLabelPlural}.`);
      setPackBulkOpen(false);
      await loadPackaging();
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "No se pudo aplicar el empaque");
    } finally {
      setPackBulkSaving(false);
    }
  }

  async function changeAutoMode(next: boolean) {
    setAutoBusy(true);
    const prev = autoMode;
    setAutoMode(next);
    try {
      const res = await fetch("/api/vendor/pricing/auto-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: next ? "auto" : "manual" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data?.error || "No se pudo guardar el modo");
      if (next && !prev && typeof window !== "undefined" &&
          window.confirm("¿Calcular todos los precios ahora con costo + empaque + lista?")) {
        await calculateAllPrices();
      } else {
        setMsg(next
          ? "Modo automático prendido: los precios se recalculan solos con costo + empaque + lista."
          : "Modo manual: los precios solo cambian cuando los recalculás.");
      }
    } catch (e) {
      setAutoMode(prev);
      setMsg(e instanceof Error ? e.message : "No se pudo cambiar el modo");
    } finally {
      setAutoBusy(false);
    }
  }

  async function calculateAllPrices() {
    const ids = offers
      .filter((o) => (o as any).margin_list_id && (o as any).cost_last != null &&
        !(o as any).is_combo && !(o.sku || "").startsWith("GC-"))
      .map((o) => o.id);
    if (ids.length === 0) {
      setMsg("No hay productos con costo y lista asignada para calcular");
      return;
    }
    setAutoBusy(true);
    try {
      const res = await fetch("/api/vendor/pricing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productIds: ids, apply: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data?.error || "No se pudieron calcular los precios");
      setMsg(`Precios calculados: ${data.applied ?? 0} productos con costo + empaque + lista.`);
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "No se pudieron calcular los precios");
    } finally {
      setAutoBusy(false);
    }
  }

  async function applyBulkPrice() {
    const value = Number(bulkValue);
    if (!bulkValue || !isFinite(value) || value < 0) {
      setMsg("Ingresá un valor válido para modificar precios");
      return;
    }
    if (bulkOp === "markup_pct" && value > 1000) {
      setMsg("El recargo sobre costo no puede superar el 1000%");
      return;
    }
    if (bulkOp === "margin_pct" && value >= 100) {
      setMsg("El margen debe ser menor al 100%");
      return;
    }
    if (bulkTargets.length === 0) return;
    setBulkSaving(true);
    try {
      const res = await fetch("/api/vendor/offers/bulk-price", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ids: bulkTargets.map((o) => o.id),
          op: bulkOp,
          value,
          includePromos: isCostBulkOp && bulkIncludePromos,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setMsg(data.error || "No se pudieron actualizar los precios");
        return;
      }
      const parts = [`${data.updated ?? 0} ${itemLabelPlural}`];
      if (data.variantsUpdated > 0) parts.push(`${data.variantsUpdated} variantes`);
      if (data.promosUpdated > 0) parts.push(`${data.promosUpdated} promos`);
      const tail = data.skippedNoCost > 0 ? ` · ${data.skippedNoCost} sin costo omitidos` : "";
      setMsg(`Precios actualizados en ${parts.join(" + ")}${tail}`);
      setSelected(new Set());
      setBulkOpen(false);
      setBulkValue("");
      setBulkIncludePromos(false);
      reload();
    } finally {
      setBulkSaving(false);
    }
  }

  // --- Nodos compartidos ----------------------------------------------------
  // El OfferForm puro (una sola instancia de estado): se monta inline en
  // mobile o dentro del drawer (solapa Datos) en desktop.
  const offerForm = (
    <OfferForm
      categories={categories}
      editingId={editingId}
      offName={offName}
      setOffName={setOffName}
      offDesc={offDesc}
      setOffDesc={setOffDesc}
      offPrice={offPrice}
      setOffPrice={setOffPrice}
      offCategory={offCategory}
      setOffCategory={setOffCategory}
      offFile={offFile}
      setOffFile={setOffFile}
      offPreview={offPreview}
      setOffPreview={setOffPreview}
      saving={saving}
      onSubmit={handleOfferSubmit}
      showStock
      offStock={offStock}
      setOffStock={setOffStock}
      offStockControl={offStockControl}
      setOffStockControl={setOffStockControl}
      offPromoPrice={offPromoPrice}
      setOffPromoPrice={setOffPromoPrice}
      offStockLowThreshold={offStockLowThreshold}
      setOffStockLowThreshold={setOffStockLowThreshold}
      showPrep={!isComercio}
      noun={isComercio ? "producto" : "plato"}
      offRequiresPrep={offRequiresPrep}
      setOffRequiresPrep={setOffRequiresPrep}
      offCashExcluded={offCashExcluded}
      setOffCashExcluded={setOffCashExcluded}
      offManualExcluded={offManualExcluded}
      setOffManualExcluded={setOffManualExcluded}
      offIvaRate={offIvaRate}
      setOffIvaRate={setOffIvaRate}
      offPackSize={offPackSize}
      setOffPackSize={setOffPackSize}
      showUnit={true}
      offUnit={offUnit}
      setOffUnit={setOffUnit}
      showSku={isComercio}
      offSku={offSku}
      setOffSku={setOffSku}
      offScalePlu={offScalePlu}
      setOffScalePlu={setOffScalePlu}
      showEnvasado={isComercio}
      offCountPack={offCountPack}
      setOffCountPack={setOffCountPack}
      offPackagePrice={offPackagePrice}
      setOffPackagePrice={setOffPackagePrice}
      showCost={canEditCost}
      offCost={offCost}
      setOffCost={setOffCost}
      costLabel={showCosts ? "Costo compra ($)" : "Costo ($)"}
      packagingSection={
        isComercio && canEditCost ? (
          <ProductPackagingSection
            mode={offPackagingMode}
            enabled={offPackagingEnabled}
            lines={offPackagingLines}
            catalog={offPackagingCatalog}
            onEnabled={setOffPackagingEnabled}
            onLines={setOffPackagingLines}
            onMode={setOffPackagingMode}
            productCost={offCost.trim() !== "" && Number.isFinite(Number(offCost)) ? Number(offCost) : null}
            categoryName={offCategory}
            hasCategoryDefault={pkgDefaults.some((d) => d.category_key === categoryKey(offCategory))}
            categoryLines={
              pkgDefaults.find((d) => d.category_key === categoryKey(offCategory))?.lines || []
            }
          />
        ) : null
      }
      showSupplier={canEditCost}
      offSupplierId={offSupplierId}
      setOffSupplierId={setOffSupplierId}
      showMarginLists={canEditCost && !offIsCombo && !marginListsError}
      marginLists={marginLists ?? []}
      offMarginListId={offMarginListId}
      setOffMarginListId={setOffMarginListId}
      showExpiry={showExpiry}
      offExpiresAt={offExpiresAt}
      setOffExpiresAt={setOffExpiresAt}
      remotePhoto={offRemotePhoto}
      onRemotePhoto={setOffRemotePhoto}
      // Combos: el editor vive en OfferForm; acá solo el estado.
      offIsCombo={offIsCombo}
      setOffIsCombo={setOffIsCombo}
      offComboItems={offComboItems}
      setOffComboItems={setOffComboItems}
      offAllProducts={offAllProducts}
      onClose={closeEditor}
    />
  );

  // Mobile (inline): form + modificadores debajo, como venía funcionando.
  const galleryNode = (
    <div>
      <Label>Fotos extra ({galleryUrls.length}/{MAX_EXTRA_IMAGES}) — frente, opciones, variantes</Label>
      <PhotoPicker multiple disabled={galleryUrls.length >= MAX_EXTRA_IMAGES} onFiles={(files) => { handleGalleryUpload(files as any); }} />
      {galleryUrls.length > 0 && (
        <div className="flex gap-2 mt-2 flex-wrap">
          {galleryUrls.map((g, i) => (
            <div key={`${g.url}-${i}`} className="relative h-16 w-16 rounded-lg overflow-hidden border border-border">
              <ProductImage src={g.url} name={offName || "foto"} alt={offName || "foto"} className="w-full h-full object-cover" />
              <button
                type="button"
                onClick={() => setGalleryUrls((prev) => prev.filter((_, idx) => idx !== i))}
                title="Quitar"
                className="absolute top-0 right-0 bg-black/60 text-white text-xs h-4 w-4 rounded-full"
              >
                ✕
              </button>
              <div className="absolute bottom-0 left-0 right-0 flex justify-center gap-1 bg-black/50">
                <button type="button" disabled={i === 0} onClick={() => moveGalleryUrl(i, -1)} title="Mover antes" className="text-white text-[10px] px-1 disabled:opacity-30">◀</button>
                <button type="button" onClick={() => makeCoverFromGallery(i)} title="Hacer portada" className="text-amber-300 text-[10px] px-1">★</button>
                <button type="button" disabled={i === galleryUrls.length - 1} onClick={() => moveGalleryUrl(i, 1)} title="Mover después" className="text-white text-[10px] px-1 disabled:opacity-30">▶</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
  const offerFormInline = (
    <div className="space-y-3">
      {menuDraft.restored && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
          <p className="text-xs font-medium text-primary">Recuperamos tu carga en curso{photoNotice ? " (volvé a elegir la foto)" : ""}</p>
          <button
            type="button"
            onClick={() => { menuDraft.discard(); resetForm(); }}
            className="text-xs font-medium text-muted-foreground hover:text-foreground underline flex-shrink-0"
          >
            Descartar
          </button>
        </div>
      )}
      {offerForm}
      {galleryNode}
      {editingId && <ProductModifiersBlock productId={editingId} productName={offName} />}
      {editingId && (
        <div className="pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              const eo = offers.find((o) => o.id === editingId);
              if (eo) setGenSource(eo);
            }}
          >
            🧬 Presentaciones
          </Button>
          <span className="ml-2 text-xs text-muted-foreground">
            Generar tamaños/contenidos a partir de este producto
          </span>
        </div>
      )}
    </div>
  );

  const editingOffer = editingId ? offers.find((o) => o.id === editingId) : undefined;

  let recetaNode: ReactNode = null;
  if (editingId) {
    if (!hasRecipes) {
      recetaNode = (
        <PlanLock
          title="Preparación y Costo"
          description={isComercio ? "La preparación por producto (escandallo) y el semáforo de food cost forman parte del plan Gestión integral." : "La preparación por plato (escandallo) y el semáforo de food cost forman parte del plan Gestión integral."}
        />
      );
    } else if (!recipeCtx) {
      recetaNode = (
        <p className="text-sm text-muted-foreground py-6 text-center">
          {recipeCtxLoading ? "Cargando insumos y preparaciones…" : "Preparando editor…"}
        </p>
      );
    } else if (editingOffer) {
      recetaNode = (
        <RecipeEditor
          key={editingId}
          target={{ productId: editingOffer.id }}
          title={editingOffer.name}
          subtitle={isComercio ? "Preparación del producto (cantidades netas por porción)" : "Preparación del plato (cantidades netas por porción)"}
          salePrice={Number(editingOffer.price) || 0}
          ingredients={recipeCtx.ingredients.filter((i) => i.active)}
          recipes={recipeCtx.recipes}
          allItems={recipeCtx.allItems}
          products={offers.map((o) => ({ id: o.id, name: o.name, price: Number(o.price) || 0 }))}
          links={recipeCtx.links}
          thresholds={recipeCtx.thresholds}
          onSaved={refreshRecipeCtx}
          onDeleted={refreshRecipeCtx}
          onLinksChanged={refreshRecipeCtx}
        />
      );
    }
  }

  const sample = bulkTargets[0];
  const bulkValueNum = Number(bulkValue);
  const sampleCostRaw = sample ? (sample as { cost_last?: number | null }).cost_last : null;
  const sampleCostNum = sampleCostRaw != null && isFinite(Number(sampleCostRaw)) ? Number(sampleCostRaw) : null;
  const sampleCost = sampleCostNum != null && sampleCostNum >= 0 ? sampleCostNum : null;
  const samplePromoRaw = sample ? (sample as { promo_price?: number | null }).promo_price : null;
  const samplePromo = samplePromoRaw != null && isFinite(Number(samplePromoRaw)) ? Number(samplePromoRaw) : null;
  const samplePriceNum = sample ? Number(sample.price) : NaN;
  const previewNewPrice =
    sample && bulkValue && isFinite(bulkValueNum) && bulkValueNum >= 0
      ? applyOp(samplePriceNum, bulkOp, bulkValueNum, sampleCost, vendorRound)
      : NaN;
  const previewPromoRatio =
    isFinite(samplePriceNum) && samplePriceNum > 0 && samplePromo != null
      ? Math.min(Math.max(samplePromo, 0), samplePriceNum) / samplePriceNum
      : null;
  const previewNewPromo =
    isCostBulkOp && bulkIncludePromos && previewPromoRatio != null && isFinite(previewNewPrice)
      ? Math.min(previewNewPrice, Math.max(0, applyRounding(previewNewPrice * previewPromoRatio, vendorRound)))
      : null;

  return (
    <div className="space-y-4">
      <input
        ref={portalImportRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={handlePortalImportFile}
      />
      {/* Header: título + contadores (desktop) + solapas */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="font-display text-xl font-semibold flex-shrink-0">{isComercio ? "Catálogo" : "Menú"}</h2>
          <div className="hidden lg:flex items-center gap-1.5 text-[11px] text-muted-foreground">
            {statsChips}
          </div>
        </div>
        <div className="flex rounded-xl border border-border overflow-x-auto max-w-full text-sm font-medium">
          {(canEditCost ? VIEWS : VIEWS.filter((v) => v.id !== "listas")).map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setView(v.id)}
              className={`px-3 sm:px-4 py-2 whitespace-nowrap text-xs sm:text-sm transition-colors ${
                view === v.id
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted/60"
              }`}
            >
              {v.icon} {v.label}
              {v.id === "productos"
                ? ` (${offers.length})`
                : v.id === "categorias"
                  ? ` (${categories.length})`
                  : v.id === "combos"
                    ? ` (${offers.filter((o) => (comboItemsByProduct?.[o.id] || []).length > 0).length})`
                    : ""}
            </button>
          ))}
        </div>
      </div>

      {/* Contadores en celular (en desktop van al lado del título). */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground lg:hidden">
        {statsChips}
      </div>

      {view === "productos" && (
        <div className="space-y-3">
          {/* Toolbar: desktop con buscador/filtros/precios masivos; mobile = misma fila de siempre */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-sm text-muted-foreground lg:hidden">{isComercio ? "El catálogo que ven tus clientes." : "La carta que ven tus clientes."}</p>
            <div className="hidden lg:flex items-center gap-2 flex-1 min-w-0">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="🔍 Buscar producto…"
                className="w-48"
              />
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                aria-label="Filtrar por categoría"
              >
                <option value="all">Todas las categorías</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as StatusFilter)
                }
                className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                aria-label="Filtrar por estado"
              >
                {STATUS_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => { window.location.href = "/vendor/precios/asistente"; }}
                title="Completar costo, lista y precio paso a paso"
              >
                Asistente de precios
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="hidden lg:inline-flex"
                disabled={filteredOffers.length === 0}
                onClick={openBulkPrice}
              >
                💲 Modificar precios{selected.size > 0 ? ` (${selected.size})` : ""}
              </Button>
              {isComercio && canEditCost && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="hidden lg:inline-flex"
                  disabled={filteredOffers.length === 0}
                  onClick={openPackBulk}
                >
                  📦 Empaque{selected.size > 0 ? ` (${selected.size})` : ""}
                </Button>
              )}
              <MoreActionsMenu
                groups={[
                  {
                    label: "Buscar y filtrar",
                    items: [
                      {
                        label: "Buscar y filtrar",
                        icon: "🔍",
                        detail: hasActiveFilters
                          ? `${filteredOffers.length} de ${offers.length} ${itemLabelPlural}`
                          : `${offers.length} ${itemLabelPlural}`,
                        onClick: () => setMobileFiltersOpen(true),
                      },
                    ],
                  },
                  {
                    label: "Precios y empaque",
                    items: [
                      {
                        label: "Modificar precios",
                        icon: "💲",
                        detail: selected.size > 0 ? `${selected.size} seleccionados` : `${filteredOffers.length} filtrados`,
                        disabled: filteredOffers.length === 0,
                        onClick: openBulkPrice,
                      },
                      ...(isComercio && canEditCost
                        ? [{
                            label: "Empaque",
                            icon: "📦",
                            detail: selected.size > 0 ? `${selected.size} seleccionados` : `${filteredOffers.length} filtrados`,
                            disabled: filteredOffers.length === 0,
                            onClick: openPackBulk,
                          }]
                        : []),
                      {
                        label: "Asistente de precios",
                        icon: "🧮",
                        detail: "Completar costo, lista y precio",
                        onClick: () => { window.location.href = "/vendor/precios/asistente"; },
                      },
                    ],
                  },
                  {
                    label: "Importar",
                    items: [
                      { label: "Importar Excel (catálogo Portal)", icon: "📥", detail: portalImporting ? "Importando…" : "Actualiza por _id/SKU", disabled: portalImporting, onClick: () => portalImportRef.current?.click() },
                      { label: "Importar Excel genérico / FUDO", icon: "📋", detail: "Plantilla clásica o FUDO", onClick: () => setShowImport(true) },
                      { label: "Importar WhatsApp", icon: "💬", onClick: () => setShowImportWa(true) },
                      { label: "Exportar (Excel)", icon: "⬇️", onClick: () => { window.location.href = "/api/vendor/products/export"; } },
                      { label: "Descargar plantilla", icon: "📄", onClick: () => { window.location.href = "/api/vendor/products/template"; } },
                    ],
                  },
                ]}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const first = offers.find((o) => o.sku);
                  setLabelProductId(first ? first.id : offers[0]?.id || "");
                  setLabelChecked(new Set(first ? [first.id] : []));
                  setLabelSearch("");
                  setLabelCopies("5");
                  setShowLabels(true);
                }}
              >
                🏷️ Etiquetas
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  if (editingId || showForm) closeEditor();
                  else openNewForm();
                }}
              >
                {editingId || showForm ? "Cancelar" : "+ " + (isComercio ? "Producto" : "Plato")}
              </Button>
            </div>
          </div>

          {msg && <p className="text-sm text-green-700">{msg}</p>}

          {/* Filtros activos en celular: se pueden quitar sin reabrir el menú. */}
          {hasActiveFilters && (
            <div className="lg:hidden flex flex-wrap items-center gap-1.5">
              {activeFilterChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={chip.clear}
                  className="rounded-full border border-border bg-muted/50 px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-muted"
                  title="Quitar filtro"
                >
                  {chip.label} ✕
                </button>
              ))}
              <button
                type="button"
                onClick={clearFilters}
                className="text-[11px] text-primary underline underline-offset-2"
              >
                Limpiar filtros
              </button>
            </div>
          )}

          {showForm && !editingId && <div className="lg:hidden">{offerFormInline}</div>}

          {/* Mobile: cards filtradas. Desktop: tabla densa. */}
          <div className="lg:hidden">
            <OfferList
              offers={filteredOffers}
              onEdit={startEdit}
              onToggleFeatured={toggleFeatured}
              onToggleSuggestible={toggleSuggestible}
              onToggleAvailable={toggleAvailable}
              onDelete={deleteOffer}
              editingId={editingId}
              editForm={editingId ? offerFormInline : undefined}
              onEditModifiers={(offer) => startEdit(offer)}
              costByProduct={showCosts ? costByProduct : undefined}
              showBuyCost={canEditCost}
              autoMode={autoMode}
              emptyText={
                offers.length === 0
                  ? isComercio ? "Todavía no cargaste productos." : undefined
                  : "No hay productos con esos filtros."
              }
              onTogglePromoOnly={togglePromoOnly}
            />
          </div>
          <div className="hidden lg:block">
            {filteredOffers.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-10 rounded-xl border border-border bg-card">
                {offers.length === 0
                  ? `Todavía no cargaste ${itemLabelPlural}.`
                  : "No hay productos con esos filtros."}
              </p>
            ) : (
              <ProductsTable
                offers={visibleOffers}
                allOffers={filteredOffers}
                costByProduct={showCosts ? costByProduct : undefined}
                showBuyCost={canEditCost}
                autoMode={autoMode}
                selected={selected}
                onToggleSelect={toggleSelect}
                onToggleAll={toggleSelectAll}
                onEdit={openEdit}
                onToggleFeatured={toggleFeatured}
                onToggleSuggestible={toggleSuggestible}
               onToggleAvailable={toggleAvailable}
                onDelete={deleteOffer}
                onTogglePromoOnly={togglePromoOnly}
              />
            )}
            {filteredOffers.length > 0 && (
              <div className="flex flex-col items-center gap-1.5 pt-2">
                <p className="text-xs text-muted-foreground tabular-nums">
                  Mostrando {Math.min(visibleCount, filteredOffers.length)} de{" "}
                  {filteredOffers.length} {itemLabelPlural}
                </p>
                {visibleCount < filteredOffers.length && (
                  <button
                    type="button"
                    onClick={() => setVisibleCount((n) => n + CATALOG_PAGE)}
                    className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-primary hover:bg-muted/50"
                  >
                    Ver {Math.min(CATALOG_PAGE, filteredOffers.length - visibleCount)} más
                  </button>
                )}
              </div>
            )}
          </div>

          {selected.size > 0 && (
            <p className="hidden lg:block text-xs text-muted-foreground tabular-nums">
              {selected.size} seleccionado{selected.size === 1 ? "" : "s"} · sin selección el cambio
              de precios aplica a los {filteredOffers.length} filtrados
            </p>
          )}
        </div>
      )}

      {view === "categorias" && (
        <>
          {msg && <p className="text-sm text-green-700">{msg}</p>}
          <CategoryManager
            defaultOpen
            categories={categories}
            onAdd={addCategory}
            onRename={renameCategory}
            onDelete={deleteCategory}
            onMove={moveCategory}
          />
          <p className="text-xs text-muted-foreground">
            Las categorías ordenan {isComercio ? "el catálogo" : "la carta"} del micrositio. Usá ↑↓ para cambiar el orden.
          </p>
        </>
      )}

      {view === "opciones" && (
        <ProductOptionsEditor
          products={offers.map((o) => ({ id: o.id, name: o.name }))}
          initialProductId={editingId}
          isComercio={isComercio}
          onChanged={reload}
          header={enableHeladeriaKit ? <HeladeriaKitCard onDone={reload} /> : undefined}
        />
      )}

      {view === "volumen" && (
        <VolumeEditor
          products={offers.map((o) => ({ id: o.id, name: o.name, category: o.category, price: Number(o.price) || 0, unit: (o as any).unit ?? null }))}
          categories={categories}
        />
      )}

      {view === "combos" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-sm text-muted-foreground flex-1 min-w-[240px]">
              Varios productos juntos por un precio. La ficha del micrositio muestra qué incluye y el stock se descuenta por componente al vender.
            </p>
            <Button size="sm" onClick={() => { if (editingId || showForm) closeEditor(); openNewCombo(); }}>
              + Nuevo combo
            </Button>
          </div>
          {msg && <p className="text-sm text-green-700">{msg}</p>}
          {(() => {
            const combos = offers.filter((o) => (comboItemsByProduct?.[o.id] || []).length > 0);
            if (combos.length === 0) {
              return (
                <div className="rounded-xl border border-border bg-card p-6 text-center">
                  <p className="text-sm text-muted-foreground">
                    Todavía no cargaste combos. Armá uno con tus productos y poné un precio entre la suma de costos y la de venta.
                  </p>
                </div>
              );
            }
            return (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {combos.map((o) => {
                  const members = comboItemsByProduct?.[o.id] || [];
                  const sumaVenta = members.reduce((s, m) => s + (Number(m.price) || 0) * (Number(m.qty) || 1), 0);
                  const price = Number(o.promo_price ?? o.price) || 0;
                  const oldPrice = o.promo_price != null ? Number(o.price) : null;
                  const hasPromo = oldPrice != null && Math.round(oldPrice * 100) !== Math.round(price * 100);
                  return (
                    <div key={o.id} className="rounded-xl border border-border bg-card p-3 flex gap-3">
                      {o.image_url ? (
                        <ProductImage src={o.image_url} name={o.name} alt={o.name} className="h-20 w-20 rounded-lg object-cover flex-shrink-0" />
                      ) : (
                        <div className="h-20 w-20 rounded-lg bg-muted text-2xl flex items-center justify-center flex-shrink-0">🧩</div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-sm line-clamp-2 break-words">{o.name}</p>
                        <p className="text-sm tabular-nums">
                          <span className="font-bold">${price.toLocaleString("es-AR", { maximumFractionDigits: 2 })}</span>
                          {hasPromo && <span className="ml-1 text-xs text-muted-foreground line-through">${(Number(o.price) || 0).toLocaleString("es-AR")}</span>}
                          <span className="ml-2 text-xs text-muted-foreground">Σ venta: ${sumaVenta.toLocaleString("es-AR", { maximumFractionDigits: 2 })}</span>
                        </p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {members.slice(0, 5).map((m, i) => (
                            <span key={`${m.product_id}-${i}`} className="rounded-full border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground truncate max-w-[130px]">
                              {(Number(m.qty) || 1) > 1 ? `${m.qty}× ` : ""}{m.name}
                            </span>
                          ))}
                          {members.length > 5 && (
                            <span className="rounded-full border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              +{members.length - 5}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-2">
                          <button
                            type="button"
                            onClick={() => openEdit(o)}
                            className="text-xs font-medium text-primary hover:underline"
                          >
                            ✏️ Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleAvailable(o)}
                            className="text-xs text-muted-foreground hover:text-foreground"
                          >
                            {o.available !== false ? "⏸ Pausar" : "▶ Activar"}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}

      {view === "listas" && (
        <MarginListsManager
          offers={offers as any}
          lists={marginLists}
          error={marginListsError}
          onRefresh={refreshMarginLists}
          onChanged={reload}
          autoMode={autoMode}
          autoBusy={autoBusy}
          onAutoModeChange={changeAutoMode}
          onCalculateAll={calculateAllPrices}
        />
      )}

      {view === "sugerencias" && (
        <SuggestionsManager vendorId={vendorId} onChanged={reload} />
      )}

      <MenuImportModal
        open={showImport}
        onClose={() => setShowImport(false)}
        onImported={(sum) => {
          setView("productos");
          reload();
          setMsg(
            `${isComercio ? "Catálogo" : "Menú"} importado: ${sum.imported} ${itemLabelPlural} nuevos, ${sum.updated} actualizados, ${sum.createdCategories.length} categorías creadas.`
          );
        }}
        isComercio={isComercio}
      />

      <MenuImportWaModal
        open={showImportWa}
        onClose={() => setShowImportWa(false)}
        onImported={(sum) => {
          setView("productos");
          reload();
          setMsg(
            `${isComercio ? "Catálogo" : "Menú"} importado desde WhatsApp: ${sum.imported} ${itemLabelPlural} nuevos, ${sum.updated} actualizados.`
          );
        }}
        isComercio={isComercio}
      />

      {/* Etiquetas de góndola estilo supermercado (requiere SKU + impresora con plan) */}
      <Modal
        open={showLabels}
        onClose={() => setShowLabels(false)}
        title="Etiquetas"
        size={labelsTab === "gondola" ? "md" : "lg"}
        footer={
          labelsTab === "gondola" ? (
          <>
            <Button
              type="button"
              className="flex-1"
              disabled={labelBusy || labelChecked.size === 0}
              onClick={async () => {
                setLabelBusy(true);
                try {
                  const res = await fetch("/api/print", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      type: "label",
                      productIds: Array.from(labelChecked),
                      copies: Math.min(50, Math.max(1, Math.floor(Number(labelCopies) || 1))),
                    }),
                  });
                  const data = await res.json().catch(() => ({}));
                  if (res.ok && data.ok) {
                    const sin =
                      Array.isArray(data.sinCodigo) && data.sinCodigo.length > 0
                        ? ` · Sin código: ${data.sinCodigo.join(", ")}`
                        : "";
                    setMsg(`Etiquetas enviadas a la impresora ✓ (${data.printed ?? 0}/${data.total ?? 0})${sin}`);
                    setShowLabels(false);
                  } else {
                    setMsg(data.error || "No se pudieron imprimir");
                  }
                } catch {
                  setMsg("Sin conexión con la impresora");
                }
                setLabelBusy(false);
              }}
            >
              {labelBusy
                ? "Imprimiendo…"
                : `Imprimir ${labelChecked.size * Math.max(1, Math.floor(Number(labelCopies) || 1))} etiquetas`}
            </Button>
            <Button type="button" variant="outline" onClick={() => setShowLabels(false)}>
              Cancelar
            </Button>
          </>
          ) : undefined
        }
      >
        {/* Solapas: góndola (térmica) | adhesiva (PL-500) | A4 (solo PDF) */}
        <div className="mb-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => pickLabelsTab("gondola")}
            className={`h-9 px-4 rounded-md border text-sm font-medium transition-colors ${
              labelsTab === "gondola"
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border hover:bg-accent"
            }`}
          >
            🏷️ Góndola (térmica)
          </button>
          <button
            type="button"
            onClick={() => pickLabelsTab("adhesiva")}
            className={`h-9 px-4 rounded-md border text-sm font-medium transition-colors ${
              labelsTab === "adhesiva"
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border hover:bg-accent"
            }`}
          >
            📦 Adhesiva (PL-500)
          </button>
          <button
            type="button"
            onClick={() => pickLabelsTab("a4")}
            className={`h-9 px-4 rounded-md border text-sm font-medium transition-colors ${
              labelsTab === "a4"
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border hover:bg-accent"
            }`}
          >
            🗂️ A4 (hoja PDF)
          </button>
        </div>

        {labelsTab === "gondola" ? (
        <div className="space-y-3">
          <LabelPreview
            offer={offers.find((o) => o.id === labelProductId) || null}
            logoUrl={vendorLogo}
            storeName={vendorName}
          />
          <div>
            <div className="flex items-center justify-between gap-2">
              <Label>Productos (con código)</Label>
              <span className="text-xs text-muted-foreground tabular-nums">
                {labelChecked.size} seleccionado{labelChecked.size === 1 ? "" : "s"}
              </span>
            </div>
            <Input
              value={labelSearch}
              onChange={(e) => setLabelSearch(e.target.value)}
              placeholder="🔍 Buscar…"
              className="mt-1 h-9"
            />
            <div className="mt-2 rounded-md border border-input max-h-56 overflow-y-auto divide-y divide-border">
              {labelSearchOffers.length === 0 && (
                <p className="p-3 text-sm text-muted-foreground text-center">
                  {offers.length === 0 ? "Sin productos." : "Nada coincide con la búsqueda."}
                </p>
              )}
              {labelSearchOffers.map((o) => {
                const sku = o.sku || "";
                const checked = labelChecked.has(o.id);
                return (
                  <label
                    key={o.id}
                    className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-muted/50"
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary flex-shrink-0"
                      checked={checked}
                      onChange={() => toggleLabelCheck(o.id)}
                      aria-label={`Seleccionar ${o.name}`}
                    />
                    <span className="min-w-0 flex-1 truncate">{o.name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums flex-shrink-0">
                      {sku ? sku : "sin código — se generará"}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
          <div>
            <Label>Copias por producto (1-50)</Label>
            <Input
              type="number"
              min={1}
              max={50}
              value={labelCopies}
              onChange={(e) => setLabelCopies(e.target.value)}
              className="mt-1"
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Logo + nombre + precio (con promo) + código de barras. Usá papel de etiquetas (no el rollo de tickets).
          </p>
        </div>
        ) : labelsTab === "a4" ? (
          <GondolaA4Panel offers={offers} />
        ) : labelPrinterReady ? (
          <StickerPanel vendor={vendor} offers={offers} />
        ) : (
          <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
            <p className="font-medium">La impresora de etiquetas adhesivas no está configurada.</p>
            <p className="mt-1">
              En <strong>Config → Balanza → 🏷️ Impresora de etiquetas adhesivas</strong>: prendé el
              switch, elegí la cola USB de la PL-500 (con “🔎 Buscar colas”), los píxeles del rollo y
              calibrá el lenguaje con los botones Probar TSPL / ZPL / ESC-POS.
            </p>
            <button
              type="button"
              onClick={() => {
                setShowLabels(false);
                window.dispatchEvent(new CustomEvent("portal:go-config", { detail: "balanza" }));
              }}
              className="mt-3 h-9 px-4 rounded-md bg-amber-600 text-white text-xs font-medium hover:bg-amber-700"
            >
              Ir a configurar la impresora →
            </button>
          </div>
        )}
      </Modal>

      {/* Buscador y filtros del catálogo en celular (mismos estados que el toolbar desktop). */}
      <Modal
        open={mobileFiltersOpen}
        onClose={() => setMobileFiltersOpen(false)}
        title="🔍 Buscar y filtrar"
        size="sm"
        zIndex={1000}
        footer={
          <>
            <Button type="button" className="flex-1" onClick={() => setMobileFiltersOpen(false)}>
              Ver {filteredOffers.length} {itemLabelPlural}
            </Button>
            <Button type="button" variant="outline" onClick={clearFilters}>
              Limpiar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <Label htmlFor="mobile-catalog-search">Buscar</Label>
            <Input
              id="mobile-catalog-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nombre, SKU o PLU"
              className="mt-1"
            />
          </div>
          <div>
            <Label htmlFor="mobile-catalog-category">Categoría</Label>
            <select
              id="mobile-catalog-category"
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="all">Todas las categorías</option>
              {categories.map((c) => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="mobile-catalog-status">Estado</Label>
            <select
              id="mobile-catalog-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              {STATUS_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {filteredOffers.length} de {offers.length} {itemLabelPlural}
          </p>
        </div>
      </Modal>

      {/* Precios masivos (desktop) */}
      <Modal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Modificar precios"
        footer={
          <>
            <Button
              type="button"
              className="flex-1"
              disabled={bulkSaving || !bulkValue}
              onClick={applyBulkPrice}
            >
              {bulkSaving ? "Aplicando…" : `Aplicar a ${bulkTargets.length}`}
            </Button>
            <Button type="button" variant="outline" onClick={() => setBulkOpen(false)}>
              Cancelar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {selected.size > 0
              ? `Se aplica a los ${bulkTargets.length} ${itemLabelPlural} seleccionados.`
              : `Sin selección: se aplica a los ${bulkTargets.length} ${itemLabelPlural} filtrados.`}{" "}
            {isCostBulkOp ? (
              <>
                Se calcula con el <strong>último costo</strong> (cost_last); productos y variantes sin costo se saltean
                y se reportan. Los combos no se tocan.{" "}
                {bulkIncludePromos
                  ? "Las promos se recalculan manteniendo el descuento que ya tenían."
                  : "Las promos no se modifican."}
              </>
            ) : (
              "Los precios promo no se modifican."
            )}
          </p>
          <div className="flex gap-2">
            <select
              value={bulkOp}
              onChange={(e) => setBulkOp(e.target.value as BulkOp)}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
              aria-label="Tipo de cambio"
            >
              {visibleBulkOps.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            <Input
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              placeholder={
                bulkOp === "pct_up" || bulkOp === "pct_down"
                  ? "10"
                  : bulkOp === "markup_pct"
                    ? "100"
                    : bulkOp === "margin_pct"
                      ? "50"
                      : "500"
              }
              value={bulkValue}
              onChange={(e) => setBulkValue(e.target.value)}
              className="flex-1"
            />
          </div>
          {!isDefaultRounding(vendorRound) && (
            <p className="text-xs text-muted-foreground">
              🎯 Redondeo del comercio: {describeRounding(vendorRound)} (cambiálo en Catálogo → Listas).
            </p>
          )}
          {isCostBulkOp && (
            <div className="rounded-lg border border-border bg-card px-3 py-2">
              <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={bulkIncludePromos}
                  onChange={(e) => setBulkIncludePromos(e.target.checked)}
                  className="h-4 w-4 accent-lime-500"
                />
                Incluir promos (manteniendo el descuento)
              </label>
              {bulkIncludePromos && (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  La promo se recalcula conservando su proporción sobre el precio. Ej.: $10.000 → $8.000 (–20%); al
                  aplicar el aumento pasa a mantener –20% sobre el nuevo precio.
                </p>
              )}
            </div>
          )}
          {sample && bulkValue && isFinite(bulkValueNum) && bulkValueNum >= 0 && (
            isCostBulkOp && bulkOp === "margin_pct" && bulkValueNum >= 100 ? (
              <p className="text-sm rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                El margen debe ser menor al 100%.
              </p>
            ) : isCostBulkOp ? (
              sampleCost == null ? (
                <p className="text-sm rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                  Ej.: {sample.name} no tiene costo cargado: se saltearía.
                </p>
              ) : (
                <p className="text-sm rounded-lg bg-muted px-3 py-2 tabular-nums">
                  Ej.: {sample.name} costo ${sampleCost.toLocaleString("es-AR")} → precio{" "}
                  <strong>${previewNewPrice.toLocaleString("es-AR")}</strong>
                  {previewNewPromo != null && previewPromoRatio != null && (
                    <>
                      {" "}
                      · promo <strong>${previewNewPromo.toLocaleString("es-AR")}</strong> (mantiene −
                      {Math.round((1 - previewPromoRatio) * 100)}%)
                    </>
                  )}
                </p>
              )
            ) : (
              <p className="text-sm rounded-lg bg-muted px-3 py-2 tabular-nums">
                Ej.: {sample.name} ${Number(sample.price).toLocaleString("es-AR")} →{" "}
                <strong>${previewNewPrice.toLocaleString("es-AR")}</strong>
              </p>
            )
          )}
        </div>
      </Modal>

      {/* Empaque: default por categoría + asignación a selección */}
      <Modal
        open={packBulkOpen}
        onClose={() => setPackBulkOpen(false)}
        title="📦 Empaque"
        footer={
          packModalTab === "categorias" ? (
            <Button type="button" variant="outline" onClick={() => setPackBulkOpen(false)}>
              Cerrar
            </Button>
          ) : (
            <>
              <Button
                type="button"
                className="flex-1"
                disabled={packBulkSaving || bulkTargets.length === 0 ||
                  (packBulkMode === "simple" && (!packBulkIng || !Number(packBulkQty)))}
                onClick={applyBulkPackaging}
              >
                {packBulkSaving ? "Aplicando…" : `Aplicar a ${bulkTargets.length}`}
              </Button>
              <Button type="button" variant="outline" onClick={() => setPackBulkOpen(false)}>
                Cancelar
              </Button>
            </>
          )
        }
      >
        <div className="space-y-4">
          <div className="flex gap-1 rounded-lg bg-muted p-1">
            <button
              type="button"
              onClick={() => setPackModalTab("categorias")}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                packModalTab === "categorias" ? "bg-background shadow-sm" : "text-muted-foreground"
              }`}
            >
              Default por categoría
            </button>
            <button
              type="button"
              onClick={() => setPackModalTab("productos")}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                packModalTab === "productos" ? "bg-background shadow-sm" : "text-muted-foreground"
              }`}
            >
              Aplicar a productos
            </button>
          </div>

          {packModalTab === "categorias" ? (
            <CategoryPackagingManager
              categories={categories}
              refreshKey={packModalKey}
              onChange={() => { loadPackaging(); reload(); }}
            />
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {selected.size > 0
                  ? `Se aplica a los ${bulkTargets.length} ${itemLabelPlural} seleccionados.`
                  : `Sin selección: se aplica a los ${bulkTargets.length} ${itemLabelPlural} filtrados.`}{" "}
                Los precios no se recalculan: el empaque solo entra en el costo y en el precio sugerido.
              </p>
              <div className="space-y-1">
                <Label className="text-xs">Opción</Label>
                <select
                  value={packBulkMode}
                  onChange={(e) => setPackBulkMode(e.target.value as "simple" | "category" | "none")}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="category">Usar empaque por defecto de la categoría</option>
                  <option value="simple">Cargar empaque (override) en estos productos</option>
                  <option value="none">Quitar empaque</option>
                </select>
              </div>
              {packBulkMode === "simple" && (
                <div className="flex gap-2">
                  <select
                    value={packBulkIng}
                    onChange={(e) => setPackBulkIng(e.target.value)}
                    className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {offPackagingCatalog.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} — ${c.unit_cost}</option>
                    ))}
                  </select>
                  <Input
                    type="number"
                    min={0.001}
                    step="any"
                    value={packBulkQty}
                    onChange={(e) => setPackBulkQty(e.target.value)}
                    className="w-20"
                    aria-label="Cantidad de empaque"
                  />
                </div>
              )}
              {offPackagingCatalog.length === 0 && packBulkMode === "simple" && (
                <p className="text-xs text-muted-foreground">
                  Cargá bolsas/etiquetas como insumos antes de aplicar el empaque.
                </p>
              )}
            </>
          )}
        </div>
      </Modal>

      {/* Drawer de edición (desktop; en mobile el inline sigue vigente: el
          drawer solo se abre desde la tabla ≥lg o desde "+ Nuevo" en ≥lg) */}
      <ProductDrawer
        open={drawerOpen}
        onClose={closeEditor}
        title={
          editingId
            ? offName || (offIsCombo ? "Editar combo" : isComercio ? "Editar producto" : "Editar plato")
            : offIsCombo
              ? "Nuevo combo"
              : isComercio
                ? "Nuevo producto"
                : "Nuevo plato"
        }
        subtitle={
          editingId
            ? editingOffer?.category || undefined
            : "Completá los datos y guardá; después asignás opciones y preparación."
        }
        isNew={!editingId}
        hasRecipes={hasRecipes}
        datosNode={<div className="space-y-3">
          {editingId && (
            <div className="pt-2 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const eo = offers.find((o) => o.id === editingId);
                  if (eo) setGenSource(eo);
                }}
              >
                🧬 Presentaciones
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!editingId) return;
                  setLabelChecked(new Set([editingId]));
                  setLabelProductId(editingId);
                  setShowLabels(true);
                }}
              >
                🏷️ Etiqueta
              </Button>
              {(() => {
                const eo = offers.find((o) => o.id === editingId);
                const hasPres = eo && offers.some((o) => o.parent_id === eo.id);
                if (!hasPres) return null;
                return (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      const eo2 = offers.find((o) => o.id === editingId);
                      if (!eo2) return;
                      const familyIds = [eo2.id, ...offers.filter((o) => o.parent_id === eo2.id).map((o) => o.id)];
                      const val = prompt("Recargo % sobre costo (ej. 30):");
                      if (val == null) return;
                      const pct = Number(val);
                      if (!Number.isFinite(pct)) return;
                      const res = await fetch("/api/vendor/offers/bulk-price", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ ids: familyIds, ops: [{ kind: "markup_pct", value: pct }] }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (res.ok) {
                        setMsg(`Se recalcularon ${familyIds.length} presentaciones.`);
                        reload();
                      } else {
                        setMsg(data?.error || "No se pudieron recalcular los precios");
                      }
                    }}
                  >
                    💰 Recalcular precios
                  </Button>
                );
              })()}
            </div>
          )}
          {menuDraft.restored && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
            <p className="text-xs font-medium text-primary">Recuperamos tu carga en curso{photoNotice ? " (volvé a elegir la foto)" : ""}</p>
            <button
              type="button"
              onClick={() => { menuDraft.discard(); resetForm(); }}
              className="text-xs font-medium text-muted-foreground hover:text-foreground underline flex-shrink-0"
            >
              Descartar
            </button>
          </div>
        )}{offerForm}{galleryNode}</div>}
        opcionesNode={
          editingId ? <ProductModifiersBlock productId={editingId} productName={offName} /> : null
        }
        recetaNode={recetaNode}
      />
      {genSource && (
        <PresentationGenerator
          source={genSource}
          onClose={() => setGenSource(null)}
          onCreated={() => { setGenSource(null); reload(); }}
        />
      )}
    </div>
  );
}
