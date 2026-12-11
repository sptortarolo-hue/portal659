"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MpQrModal } from "@/components/vendor/mp-qr-modal";
import { PosSuccessModal, type PosSuccessData } from "@/components/vendor/pos-success-modal";
import { PosPayModal } from "@/components/vendor/pos-pay-modal";
import { ModifierPicker } from "@/components/offers/modifier-picker";
import { ProductPickCard } from "@/components/vendor/product-pick-card";
import { CustomerPicker, type LookupCustomer } from "@/components/vendor/customer-picker";
import { cashAppliesToItem, normalizeCashPct } from "@/lib/cash-discount";
import { parseIvaRate } from "@/lib/iva";
import { bankAccountLabel, needsAccountPicker, pickDefaultAccount } from "@/lib/bank-accounts";
import { BankAccountPickerModal } from "@/components/vendor/bank-account-picker";
import { tenderState } from "@/lib/cash-tender";
import { mirrorVolume } from "@/lib/volume-mirror";
import type { CartItem, CartVolumeGroup } from "@/lib/cart";
import type { VolumeResult } from "@/lib/volume-pricing";
import { normalizeDeliveryMode, resolveDeliveryFee, type DeliverySelection } from "@/lib/delivery";
import { toE164 } from "@/lib/phone";
import { getCatalogSnapshot, saveCatalogSnapshot } from "@/lib/offline-db";
import { enqueueOfflineAction, isNetworkError, newClientKey, nextProvisionalNumber } from "@/lib/offline-actions";
import { checkOfflineAllowed, offlineDeniedMsg } from "@/lib/offline-plan";
import { describePrintError, dispatchOfflinePrint, markPrintsDone } from "@/lib/local-print";
import { printsAdd } from "@/lib/offline-db";
import { saveDraft, loadDraft, clearDraft } from "@/lib/draft";
import { cameraAvailable, cameraError } from "@/lib/camera-error";
import { fetchWithAuthRefresh } from "@/lib/auth-refresh";
import type { ContingencyKind } from "@/lib/offline-print";
import { useCashShift } from "@/lib/use-cash-shift";
import { fmtVence, buildGiftcardWaText, giftcardCardUrl, giftcardWaLink } from "@/lib/gift-card-share";
import { ComboBuilderSheet } from "@/components/store/combo-builder";
import type { ComboMemberRow } from "@/lib/combo";
import { dimSuffix } from "@/lib/variant-utils";
import {
  isWebSerialSupported,
  getCachedScalePort,
  requestScalePort,
  clearCachedScalePort,
  readScaleFromPort,
} from "@/lib/scale-reader";
import {
  fmtScaleKg,
  normalizePlu,
  parseScaleLabel,
  readScaleLabelConfig,
  type ParsedScaleLabel,
  type ScaleLabelConfig,
} from "@/lib/scale-barcode";
import { MostradorViewSwitch } from "@/components/vendor/mostrador-view-switch";
import { PosView } from "@/components/vendor/pos-view";
import { PosPriceCheck } from "@/components/vendor/pos-price-check";
import { PosShortcutsReference, type ShortcutActionId } from "@/components/vendor/pos-shortcuts-reference";
import { PosProductSearch } from "@/components/vendor/pos-product-search";
import type { PosSearchProduct } from "@/components/vendor/pos-product-search-results";
import { MOSTRADOR_PHONE_VIEWPORT_QUERY, readMostradorView, persistMostradorView, resolveMostradorView, type MostradorView } from "@/lib/mostrador-view";
import { useOnlineStatus, usePendingSyncCount, usePendingPrintsCount } from "@/hooks/use-online-status";
import { WeighModal, type WeighProduct } from "@/components/vendor/weigh-modal";
import { readWeightRules } from "@/lib/weight-rules";

const OFFLINE_PAYMENT_LABELS: Record<string, string> = {
  efectivo: "Efectivo",
  transferencia: "Transferencia",
  tarjeta: "Tarjeta",
  mixto: "Mixto",
};
import { SYNC_COMPLETED_EVENT } from "@/lib/sync-engine";
import { FiscalSaleFields } from "@/components/vendor/fiscal-receptor";
import { CashTender } from "@/components/vendor/cash-tender";
import {
  PaymentSplit,
  splitCoversTotal,
  splitNeedsAccount,
  splitPayload,
  type SplitRow,
} from "@/components/vendor/payment-split";

type ModifierOption = { label: string; price_mod: number };
type ProductModifier = {
  id: string;
  product_id: string;
  group_name: string;
  options: ModifierOption[];
  required: boolean;
  max_selections: number;
  position: number;
  created_at: string;
};
type CartModifier = { group: string; label: string; price_mod: number };

type Product = {
  id: string;
  name: string;
  price: number;
  promo_price: number | null;
  available: boolean;
  image_url?: string | null;
  category?: string | null;
  requires_prep?: boolean;
  cash_discount_excluded?: boolean | null;
  manual_discount_excluded?: boolean | null;
  /** Alícuota de IVA incluida en el precio (21 | 10.5 | 0). */
  iva_rate?: number | null;
  /** Venta en packs (ej: 6). El precio es del paquete; la unidad se deriva. */
  pack_size?: number | null;
  /** Moda: el producto se vende por variante (color × talle). */
  has_variants?: boolean;
  modifiers?: ProductModifier[];
  /** Unidad de venta: "kg" = precio por kilo (balanza en mostrador). */
  unit?: string | null;
  /** Código de barras / SKU (búsqueda y escaneo). */
  sku?: string | null;
  /** PLU de balanza (etiquetas de medida variable). Vacío = se usa el SKU. */
  scale_plu?: string | null;
};

/** Variante de producto (moda): precio y promo propios, stock por combinación. */
type ProductVariant = {
  id: string;
  product_id: string;
  color: string;
  talle: string;
  price: number;
  promo: number | null;
  stock: number;
  /** Código interno (SKU): el escáner de mostrador agrega la línea de esta variante. */
  sku?: string | null;
};

/** Tamaño del pack (1 = venta por unidad). */
function packOf(p: Product): number {
  return Number.isInteger(Number(p.pack_size)) && Number(p.pack_size) >= 2 ? Math.floor(Number(p.pack_size)) : 1;
}
/** Precio por unidad a FULL PRECISION (nunca sumar unidades redondeadas:
 *  11500/6 = 1916.66… → ×6 = 11500 exacto tras redondear el total). */
function unitPriceOf(p: Product): number {
  const base = Number(p.promo_price ?? p.price);
  const pk = packOf(p);
  return pk > 1 ? base / pk : base;
}
/** Precio del paquete completo (con promo si aplica). */
function packPriceOf(p: Product): number {
  return Number(p.promo_price ?? p.price);
}

type LineItem = {
  product_id: string;
  /** Variante elegida (moda). El nombre ya lleva " (Color · Talle)" para que
    Kanban, detalle, ticket y WhatsApp la muestren sin resolver nada. */
  variant_id?: string;
  name: string;
  price: number;
  qty: number;
  requires_prep: boolean;
  modifiers?: CartModifier[];
  /** Promo vigente + exclusión: reglas del descuento en efectivo. */
  hasPromo: boolean;
  cashExcluded: boolean;
  /** Excluido permanente de la base del descuento manual ($ y %).
   *  Opcional: borradores viejos sin el campo se tratan como elegibles. */
  manualExcluded?: boolean;
  /** Pack (stepper de a N). */
  packSize?: number;
  /** Unidad de venta ("kg" = fraccionado por peso, sin stock). */
  unit?: string;
  /** Línea manual de mostrador ("Varios"): sin producto ni stock. */
  manual?: boolean;
  /** Componentes elegidos si la línea es un combo (armado por unidad). */
  comboMembers?: ComboMemberRow[];
  /** Firma del armado (JSON de [product, variante, qty]): dos armados
    distintos del mismo combo son líneas separadas. */
  _sig?: string;
  /** Línea creada leyendo una etiqueta de balanza (badge 🏷️). */
  label?: boolean;
  /** Snapshot de la alícuota de IVA del producto (para discriminar offline). */
  iva_rate?: number;
};

/** Firma de las piezas del choosed combo (coincide con comboMembersKey del carrito). */
function comboMembersSignature(m?: { product_id: string; variant_id?: string | null; qty: number }[] | null): string | undefined {
  if (!m || !Array.isArray(m) || m.length === 0) return undefined;
  return JSON.stringify(m.map((x) => [String(x.product_id), String(x.variant_id || ""), Number(x.qty) || 1]));
}

/** Key de línea: producto + variante + modificadores (dos talles del mismo
  producto son líneas distintas). Con combo armado por unidad, además va la
  firma de las piezas (mismo combo con otro armado = otra línea). */
function lineKey(productId: string, variantId: string | undefined, modifiers?: CartModifier[], membersSig?: string): string {
  return `${productId}|${variantId || ""}|${(modifiers || []).map((m) => m.label).sort().join(",")}${membersSig ? `|${membersSig}` : ""}`;
}

type MostradorOrder = {
  id: string;
  total: number;
  payment_method: string;
  paid_at: string | null;
  status: string;
  created_at: string;
  customer_name?: string;
  pickup_number?: number | null;
  method?: string;
  /** Venta offline pendiente de sincronizar (UI optimista, F2). */
  pending?: boolean;
  /** El total es estimado (el servidor recalcula al sincronizar). */
  estimated?: boolean;
  /** Número provisorio del día (P-N): se reemplaza por el Nro. real. */
  provisional?: number | null;
  localId?: string;
};

const PAYMENT_OPTIONS = [
  { key: "efectivo", label: "💵 Efectivo" },
  { key: "transferencia", label: "🏦 Transferencia" },
  { key: "tarjeta", label: "💳 Tarjeta" },
  { key: "mixto", label: "🪙 Combinado" },
  { key: "fiado", label: "📓 Fiado" },
];

// Orden del modal POS: el QR va entre Transferencia y Tarjeta. Clásico
// conserva su orden histórico (QR como pastilla separada al final).
const PAYMENT_OPTIONS_POS = [
  { key: "efectivo", label: "💵 Efectivo" },
  { key: "transferencia", label: "🏦 Transferencia" },
  { key: "qr", label: "📱 Con QR" },
  { key: "tarjeta", label: "💳 Tarjeta" },
  { key: "mixto", label: "🪙 Combinado" },
  { key: "fiado", label: "📓 Fiado" },
];

export type MostradorAdjustContext = {
  closingId: string;
  closedAt?: string | null;
  reason?: string | null;
};

/** Pedido pendiente de cobro cargado para ajustar al retirar (agregar/quitar). */
export type MostradorLoadOrder = {
  orderId: string;
  pickupNumber?: number | null;
  customerName?: string;
  customerPhone?: string | null;
  items: Array<{
    product_id?: string;
    variant_id?: string;
    name: string;
    price: number;
    qty: number;
    pack_size?: number;
    modifiers?: string[];
    requires_prep?: boolean;
    unit?: string;
    manual?: boolean;
    iva_rate?: number | null;
    combo_members?: Array<{
      product_id: string;
      name?: string;
      qty: number;
      variant_id?: string | null;
      color?: string | null;
      talle?: string | null;
    }>;
  }>;
};

export function Mostrador({
  vendorId,
  adjustContext,
  onAdjustDone,
  loadOrder,
  onLoadDone,
  active = true,
}: {
  vendorId?: string | null;
  /** Venta faltante de un ajuste post-cierre: nace directa, pagada y con la
   *  fecha del cierre elegido (el servidor estampa fechas y crea el ajuste). */
  adjustContext?: MostradorAdjustContext | null;
  onAdjustDone?: () => void;
  /** Pedido pendiente de cobro para ajustar al retirar: "cobrar" guarda los
   *  cambios (PATCH de ítems) y vuelve al detalle en vez de crear una venta. */
  loadOrder?: MostradorLoadOrder | null;
  onLoadDone?: (updatedOrder: any, orderId?: string) => void;
  /** El dashboard deja el Mostrador montado pero oculto con CSS al pasar a
   *  otra pestaña. Sus listeners de window (escáner, reenfoque y atajos)
   *  deben vivir solo mientras está en pantalla: si no, el Enter del lector
   *  se come y borra lo que se escribió en el SKU del Catálogo. */
  active?: boolean;
}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [items, setItems] = useState<LineItem[]>([]);
  const [payment, setPayment] = useState("transferencia");
  // Cobrar al retirar (solo Retiro): el pedido se arma sin cobrar y queda
  // pendiente hasta el retiro (se cobra desde el detalle del pedido).
  const [payAtPickup, setPayAtPickup] = useState(false);
  // "¿Con cuánto paga?" (efectivo): opcional, para mostrar el vuelto antes de
  // cobrar y dejarlo en el pedido/ticket. Vacío = no se manda nada.
  const [cashAmount, setCashAmount] = useState("");
  // Pago combinado (split): líneas medio + monto. Vacío = medio único.
  const [splitPayments, setSplitPayments] = useState<SplitRow[]>([]);
  const [bankAccounts, setBankAccounts] = useState<any[] | null>(null);
  const [transferAccountId, setTransferAccountId] = useState<string | null>(null);
  const [accountPickerOpen, setAccountPickerOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  // Canje de giftcard en mostrador (pagos en el acto): se valida y se
  // descuenta del total en vivo; si no nada cambia.
  const [giftcardOpen, setGiftcardOpen] = useState(false);
  const [giftcardAmount, setGiftcardAmount] = useState(0);
  const [giftcardCodeValue, setGiftcardCodeValue] = useState("");
  const [giftcardBusy, setGiftcardBusy] = useState(false);
  const [giftcardErr, setGiftcardErr] = useState("");
  const [giftcardExpires, setGiftcardExpires] = useState<string | null>(null);
  // Códigos emitidos al cobrar (venta de giftcards): se muestran con botón
  // de envío por WhatsApp. Se limpian al iniciar el próximo cobro.
  const [issuedCodes, setIssuedCodes] = useState<{ id: string; code: string; amount: number }[]>([]);
  const [storeBrand, setStoreBrand] = useState<{ name: string; logo: string | null } | null>(null);
  const [mpConfigured, setMpConfigured] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrOrderId, setQrOrderId] = useState<string | null>(null);
  const [qrAmount, setQrAmount] = useState<number>(0);
  // Pantalla de éxito del cobro (Paso 1): activa por defecto. Se puede apagar
  // con ?posSuccess=0 o localStorage portal659-pos-success=0. El toast sigue.
  const [successData, setSuccessData] = useState<PosSuccessData | null>(null);
  const [successEnabled, setSuccessEnabled] = useState(false);
  useEffect(() => {
    try {
      const url = new URLSearchParams(window.location.search);
      const offByUrl = url.get("posSuccess") === "0";
      const offByStorage = window.localStorage.getItem("portal659-pos-success") === "0";
      setSuccessEnabled(!offByUrl && !offByStorage);
    } catch {
      setSuccessEnabled(true);
    }
  }, []);
  // Descuento manual por venta ($ o % con motivo). Lo calcula el servidor
  // (fuente de verdad); acá se espeja en vivo sobre el neto de mercadería.
  // En POS los paneles de Descuento y Monto manual están SIEMPRE visibles
  // (el colapso es cosa de la vista clásica).
  const [discountOpen, setDiscountOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [discountKind, setDiscountKind] = useState<"amount" | "percent">("amount");
  const [discountValue, setDiscountValue] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  // Motivo del descuento: opcional, se muestra solo si se pide (el flujo F3
  // es valor + Enter; el motivo no debe robarte una línea ni el foco).
  const [discountReasonOpen, setDiscountReasonOpen] = useState(false);
  // Descuentos aplicados con F3/Enter: cada entrada es única y se acumula
  // con las demás ($ y % en cualquier orden), calculadas una sobre lo que
  // deja la anterior. El borrador en curso se suma en vivo al final.
  const [discountEntries, setDiscountEntries] = useState<
    { id: string; kind: "amount" | "percent"; value: number; reason: string }[]
  >([]);
  // Modal de cobro (POS): elige medio de pago y confirma; el panel solo lo abre.
  const [payModalOpen, setPayModalOpen] = useState(false);
  // Medio resaltado dentro del modal (←/→ mueven, Enter elige).
  const [payHighlight, setPayHighlight] = useState(0);
  const payHighlightRef = useRef(payHighlight);
  payHighlightRef.current = payHighlight;
  const paymentRef = useRef(payment);
  paymentRef.current = payment;
  // Foco al efectivo al elegir ese medio (para cobrar tipeando el monto).
  const cashInputRef = useRef<HTMLInputElement | null>(null);
  const selectPaymentMethod = (key: string) => {
    // Con "cobrar al retirar" no hay medio elegido todavía (se define al retirar).
    if (payAtPickup) return;
    setPayment(key);
    const idx = PAYMENT_OPTIONS_POS.findIndex((o) => o.key === key);
    if (idx >= 0) {
      setPayHighlight(idx);
      payHighlightRef.current = idx;
    }
    if (key === "fiado") {
      setClientOpen(true);
      const missingCustomer = !customerName.trim() || !customerPhone.trim();
      if (posMode && payModalOpen && missingCustomer) {
        // Sin persona elegida, el modal de cobro abre el selector de cliente
        // por encima (validado al confirmar) y vuelve al cobro.
        setMethodModal("fiado");
        setMethodMsg("");
        window.setTimeout(() => {
          const input = document.querySelector<HTMLInputElement>(
            '#pos-fiado-customer-modal input[placeholder*="cliente"]'
          );
          input?.focus();
          input?.select();
        }, 60);
      } else if (finePointer && method !== "direct") {
        setMethodModal(method as "pickup" | "delivery");
      }
    }
    if (key === "efectivo") {
      requestAnimationFrame(() => cashInputRef.current?.focus());
    }
  };
  // El modal se cierra solo cuando el cobro progresó: venta realizada (modal
  // de éxito) o QR de MP abierto para acreditar por webhook.
  useEffect(() => {
    if (successData || qrOpen) setPayModalOpen(false);
  }, [successData, qrOpen]);
  // Al abrir el modal el foco sale de los campos de atrás (si el medio es
  // efectivo, va directo a su monto) para que ←/→/Enter controlen el modal.
  useEffect(() => {
    if (!payModalOpen) return;
    const idx = PAYMENT_OPTIONS_POS.findIndex((o) => o.key === paymentRef.current);
    if (idx >= 0) {
      setPayHighlight(idx);
      payHighlightRef.current = idx;
    }
    const raf = requestAnimationFrame(() => {
      if (paymentRef.current === "efectivo") cashInputRef.current?.focus();
      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    return () => cancelAnimationFrame(raf);
  }, [payModalOpen]);
  const clearManualDiscount = useCallback(() => {
    setDiscountValue("");
    setDiscountReason("");
    setDiscountKind("amount");
    setDiscountEntries([]);
  }, []);
  const clearSaleForm = useCallback(() => {
    clearDraft(vendorId, "mostrador");
    setItems([]);
    setCustomerQuery("");
    setCustomerName("");
    setCustomerPhone("");
    setCustomerAddress("");
    setPosReferences("");
    setPosOutOfArea(false);
    setPosManualFee("");
    setNotes("");
    setManualName("");
    setManualPrice("");
    setClientOpen(false);
    clearManualDiscount();
    setGiftcardAmount(0);
    setGiftcardCodeValue("");
    setGiftcardExpires(null);
    setGiftcardErr("");
    setGiftcardOpen(false);
    setDiscountOpen(false);
    setManualOpen(false);
    setDesgloseOpen(false);
    setOptionsOpen(false);
    setFiscalReceptorTipo("cf");
    setFiscalReceptorNro("");
    setFiscalReceptorNombre("");
    setFiscalReceptorCond("6");
    setCashAmount("");
    setSplitPayments([]);
    setPayAtPickup(false);
    setMethod("direct");
    setPayModalOpen(false);
    setSheetOpen(false);
    setSaving(false);
  }, [vendorId, clearManualDiscount]);
  // Progressive disclosure: el desglose y las opciones avanzadas se ocultan
  // por defecto para reducir la carga visual (se expanden on-demand).
  const [desgloseOpen, setDesgloseOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  // Modalidad de venta por defecto: DIRECTA (la venta de mostrador nace
  // directa; Retiro/Envío se eligen por venta). Un borrador restaurado
  // conserva la modalidad guardada (es una venta en curso, no una nueva).
  const [method, setMethod] = useState<"pickup" | "delivery" | "direct">("direct");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [loading, setLoading] = useState(true);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  // Switch "exigir caja abierta": sin turno no se cobra (el servidor lo
  // valida igual: 409). Banner + botones deshabilitados.
  const { shift: cashShift, requireOpenShift, loading: cashShiftLoading, disponible: cashDisponible, cashBoxId, selectedCashBoxId, boxes: cashBoxes } = useCashShift(true, 30000, vendorId);
  const activeCashBoxName = cashShift?.cash_box_name || cashBoxes.find((b) => b.id === (cashBoxId ?? selectedCashBoxId))?.name || null;
  const shiftBlocked = requireOpenShift && !cashShiftLoading && !cashShift;
  // Cobrar al retirar efectivo: toggle prendido + modalidad Retiro (el toggle
  // solo se ofrece ahí; un borrador puede traerlo con otra modalidad).
  const payAtPickupEff = payAtPickup && method === "pickup" && !adjustContext?.closingId;
  // Carga de un pedido pendiente para ajustar al retirar (una vez por pedido).
  const loadHandledRef = useRef<string | null>(null);
  useEffect(() => {
    if (!loadOrder?.orderId) {
      loadHandledRef.current = null;
      return;
    }
    if (loadHandledRef.current === loadOrder.orderId) return;
    loadHandledRef.current = loadOrder.orderId;
    if (
      items.length > 0 &&
      !window.confirm("Hay una venta en curso en el Mostrador. ¿La reemplazamos por el pedido pendiente para ajustarlo?")
    ) {
      onLoadDone?.(null, loadOrder.orderId);
      return;
    }
    const mapped: LineItem[] = loadOrder.items.map((it, idx) => ({
      product_id: it.product_id || `manual:${it.name}`,
      variant_id: it.variant_id,
      name: it.name,
      price: Number(it.price) || 0,
      qty: Number(it.qty) || 1,
      requires_prep: it.requires_prep !== false,
      modifiers: (it.modifiers || []).map((label) => ({ label }) as any),
      hasPromo: false,
      cashExcluded: false,
      manualExcluded: false,
      packSize: it.pack_size,
      unit: it.unit,
      manual: it.manual === true || !it.product_id ? true : undefined,
      comboMembers: it.combo_members?.map((m) => ({
        product_id: m.product_id,
        name: m.name || "",
        qty: m.qty,
        variant_id: m.variant_id ?? undefined,
        color: m.color,
        talle: m.talle,
      })) as LineItem["comboMembers"],
      _sig:
        it.manual === true || !it.product_id
          ? `load-manual-${idx}-${loadOrder.orderId}`
          : comboMembersSignature(it.combo_members),
      iva_rate: parseIvaRate(it.iva_rate ?? undefined) ?? undefined,
    }));
    setItems(mapped);
    setCustomerName(loadOrder.customerName || "");
    setCustomerPhone(loadOrder.customerPhone || "");
    setMethod("pickup");
    setPayAtPickup(true);
    setNotes("");
    setWithFiscal(false);
    setGiftcardAmount(0);
    setGiftcardCodeValue("");
    setGiftcardErr("");
    setCashAmount("");
    setSplitPayments([]);
    clearManualDiscount();
    setMsg(
      `Pedido ${loadOrder.pickupNumber != null ? `Nro. ${loadOrder.pickupNumber}` : ""} cargado para ajustar`
    );
    // Solo al llegar un pedido nuevo: el resto de las deps ya están en refs/estado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadOrder?.orderId]);
  const [msg, setMsg] = useState("");
  // El mensaje vive dentro del sheet mobile: al cambiar, se scrollea a la
  // vista (antes los errores quedaban tapados detrás y parecía que no pasaba nada).
  const msgRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (msg) msgRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [msg]);
  useEffect(() => {
    if (!vendorId) return;
    // En preview, el botón aparece igual (el endpoint simula el QR).
    fetch(`/api/payments?vendorId=${encodeURIComponent(vendorId)}`)
      .then((r) => r.json())
      .then((d) => setMpConfigured(d?.configured === true))
      .catch(() => setMpConfigured(false));
  }, [vendorId]);
  // Ajuste post-cierre: la venta faltante se cobra en el acto y directa (la
  // plata ya entró). Si el contexto llega con el mostrador ya montado, se
  // fuerza igual; fiado no aplica (no hay deuda que regularizar).
  useEffect(() => {
    if (!adjustContext?.closingId) return;
    setMethod("direct");
    setPayment((p) => (p === "fiado" ? "efectivo" : p));
  }, [adjustContext?.closingId]);
  const msgIsErr = /^(No se pudo|Sin |Error|Hay |Ingresá|El envío|Completá)/.test(msg) || msg.includes("⚠️");
  const [recent, setRecent] = useState<MostradorOrder[]>([]);
  const [query, setQuery] = useState("");
  // Fila resaltada de la búsqueda por nombre inline (POS). -1 = sin resaltar.
  const [posSearchHighlight, setPosSearchHighlight] = useState(-1);
  // Modal de pesaje (tecla Alt / botón ⚖️). El ref evita que los
  // listeners globales (escáner y atajos) actúen con el modal abierto.
  const [weighOpen, setWeighOpen] = useState(false);
  const weighOpenRef = useRef(false);
  useEffect(() => { weighOpenRef.current = weighOpen; }, [weighOpen]);
  const [activeCat, setActiveCat] = useState<string | null>(null);
  // ── Paginación del catálogo ──
  // Con catálogos grandes (2000+ productos) dibujar TODAS las tarjetas de una
  // trababa la pantalla: cada re-render del Mostrador (tecla del buscador,
  // medio de pago, abrir/cerrar el pedido) volvía a dibujar los miles de
  // cards. Se muestra una página y el cajero pide más; buscar, filtrar por
  // categoría y la pistola siguen operando sobre el catálogo COMPLETO.
  const CATALOG_PAGE = 60;
  const [visibleCount, setVisibleCount] = useState(CATALOG_PAGE);
  // Al cambiar el filtro se vuelve a la primera página (patrón "derived state"
  // de React: se ajusta durante el render, sin effect).
  const [catalogFilter, setCatalogFilter] = useState({ q: query, cat: activeCat });
  if (catalogFilter.q !== query || catalogFilter.cat !== activeCat) {
    setCatalogFilter({ q: query, cat: activeCat });
    setVisibleCount(CATALOG_PAGE);
  }
  // ── Vista de Mostrador: classic (default, sin cambios) + pos (densa/visual + atajos) ──
  // `view` es la preferida (localStorage/URL); `effectiveView` es la que se
  // muestra. Por debajo de 768 px manda clásico siempre (POS es de escritorio).
  const [view, setView] = useState<MostradorView>("classic");
  const [isPhoneViewport, setIsPhoneViewport] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [posPriceCheckOpen, setPosPriceCheckOpen] = useState(false);
  const [cashierName, setCashierName] = useState<string | null>(null);
  const online = useOnlineStatus();
  const pendingSync = usePendingSyncCount(vendorId);
  const pendingPrints = usePendingPrintsCount(vendorId);
  useEffect(() => {
    setView(readMostradorView());
    if (!window.matchMedia) return;
    const mq = window.matchMedia(MOSTRADOR_PHONE_VIEWPORT_QUERY);
    const update = () => setIsPhoneViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  function changeView(v: MostradorView) {
    if (isPhoneViewport) return;
    setView(v);
    persistMostradorView(v);
  }
  const effectiveView = resolveMostradorView(view, isPhoneViewport);
  const posMode = effectiveView === "pos";
  // Al pasar a teléfono el modal POS se cierra (vuelve el cobro clásico);
  // la preferencia POS guardada no se toca.
  useEffect(() => {
    if (!isPhoneViewport) return;
    setPayModalOpen(false);
    setMethodModal((m) => (m === "fiado" ? null : m));
  }, [isPhoneViewport]);
  // Bloqueo del scroll de página SOLO mientras el POS está en pantalla: el
  // dashboard deja el Mostrador montado y oculto al cambiar de pestaña, así
  // que sin `active` el candado quedaba puesto en Caja y demás tabs.
  useEffect(() => {
    if (!posMode || !active) return;
    document.documentElement.classList.add("pos-no-scroll");
    return () => document.documentElement.classList.remove("pos-no-scroll");
  }, [posMode, active]);
  // En POS las opciones de Descuento y Monto están SIEMPRE visibles y la
  // giftcard arranca cerrada (los paneles mismos ignoran el toggle en POS).
  // Al volver a clásico quedan colapsados, como siempre.
  useEffect(() => {
    if (!posMode) {
      setDiscountOpen(false);
      setManualOpen(false);
      setGiftcardOpen(false);
      return;
    }
    setDiscountOpen(true);
    setManualOpen(true);
    setGiftcardOpen(false);
  }, [posMode]);
  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json().catch(() => null))
      .then((d) => {
        const name = d?.staff?.display_name || d?.user?.full_name || d?.user?.name || d?.user?.email || null;
        setCashierName(typeof name === "string" ? name : null);
      })
      .catch(() => {});
  }, []);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [modifiersMap, setModifiersMap] = useState<Record<string, ProductModifier[]>>({});
  const [pickerProduct, setPickerProduct] = useState<Product | null>(null);
  // Variante pendiente cuando el producto tiene variantes Y modificadores
  // (primero se elige variante, después abre el picker de modificadores).
  const [pendingVariant, setPendingVariant] = useState<ProductVariant | null>(null);
  // Producto con variantes tocado: hay que elegir color × talle.
  const [variantPicker, setVariantPicker] = useState<Product | null>(null);
  const [presPicker, setPresPicker] = useState<any | null>(null);
  // Combo armado por unidad tocado: primero se eligen las piezas.
  const [comboPicker, setComboPicker] = useState<Product | null>(null);
  const [variantsMap, setVariantsMap] = useState<Record<string, ProductVariant[]>>({});
  const [convertOrderId, setConvertOrderId] = useState<string | null>(null);
  const [convertPhone, setConvertPhone] = useState("");
  const [convertAddress, setConvertAddress] = useState("");
  const [convertReferences, setConvertReferences] = useState("");
  const [convertZoneId, setConvertZoneId] = useState("");
  const [convertOutOfArea, setConvertOutOfArea] = useState(false);
  const [convertManualFee, setConvertManualFee] = useState("");
  const [converting, setConverting] = useState(false);
  // Envío por zona del comercio (venta directa a domicilio).
  const [deliveryMode, setDeliveryMode] = useState<"flat" | "zones">("flat");
  const [deliveryBaseFee, setDeliveryBaseFee] = useState<number | null>(null);
  const [deliveryFreeMin, setDeliveryFreeMin] = useState<number | null>(null);
  const [deliveryAreaText, setDeliveryAreaText] = useState<string | null>(null);
  const [deliveryZones, setDeliveryZones] = useState<{ id: string; name: string; description: string | null; fee: number }[]>([]);
  const [posZoneId, setPosZoneId] = useState("");
  const [posOutOfArea, setPosOutOfArea] = useState(false);
  const [posManualFee, setPosManualFee] = useState("");
  const [posReferences, setPosReferences] = useState("");
  const [notes, setNotes] = useState("");
  // Bloque cliente colapsado: default = consumidor final. Se despliega para
  // cargar datos; al elegir delivery se abre solo (ahí el teléfono es requerido).
  const [clientOpen, setClientOpen] = useState(false);
  // Modal de modalidad (solo desktop): al elegir retiro/delivery abre el
  // modal con todos los datos que requiere la modalidad; en mobile los
  // campos siguen inline. La directa no abre nada (no hay nada que cargar).
  // "fiado": selector de cliente abierto desde el modal de cobro POS cuando
  // todavía no hay persona elegida (queda por encima del modal de cobro).
  const [methodModal, setMethodModal] = useState<null | "pickup" | "delivery" | "fiado">(null);
  const [methodMsg, setMethodMsg] = useState("");
  /** Elegir modalidad: en desktop abre el modal de datos (retiro/delivery). */
  function selectMethod(m: "pickup" | "delivery" | "direct") {
    setMethod(m);
    if (m === "delivery") setClientOpen(true);
    setMethodMsg("");
    if (finePointer && m !== "direct") setMethodModal(m);
    else setMethodModal(null);
  }
  /** Confirmar el modal: delivery exige teléfono (el cobro lo valida igual). */
  function confirmMethodModal() {
    if (methodModal === "fiado" && (!customerName.trim() || !customerPhone.trim())) {
      setMethodMsg("El fiado requiere nombre y celular real del cliente");
      return;
    }
    if (methodModal === "delivery" && !customerPhone.trim()) {
      setMethodMsg("Falta el teléfono del cliente para el envío");
      return;
    }
    setMethodMsg("");
    setMethodModal(null);
    if (finePointer) searchRef.current?.focus();
  }
  // Campo buscar cliente directo (vacío = consumidor final). Al elegir trae
  // nombre + dirección; si se tipea un teléfono a mano se usa directo.
  const [customerQuery, setCustomerQuery] = useState("");
  // "Avanzado" plegado: monto manual + fiscal (lo diario queda siempre visible).
  const [showAdvanced, setShowAdvanced] = useState(false);
  // Refs de los paneles de Descuento y Monto: los atajos F3/F4 no solo
  // despliegan, dejan el cursor listo para escribir. F4 enfoca el $ (precio):
  // el concepto es opcional (default "Varios"), Enter en el $ agrega la línea.
  const discountValueRef = useRef<HTMLInputElement | null>(null);
  const manualNameRef = useRef<HTMLInputElement | null>(null);
  const manualPriceRef = useRef<HTMLInputElement | null>(null);
  // Ref del buscador de productos: tras agregar con Enter el foco vuelve acá
  // (flujo escáner, solo puntero fino para no levantar el teclado en mobile).
  const searchRef = useRef<HTMLInputElement | null>(null);
  // F3/Enter: aplica el descuento en curso como una entrada más (se acumula
  // con las anteriores, $ o %) y devuelve el cursor al buscador.
  const applyDiscountEntry = useCallback(() => {
    const v = Number(discountValue) || 0;
    if (v > 0) {
      setDiscountEntries((prev) => [
        ...prev,
        {
          id: `d-${Date.now()}-${prev.length}`,
          kind: discountKind,
          value: discountKind === "percent" ? Math.min(v, 100) : v,
          reason: discountReason.trim(),
        },
      ]);
      setDiscountValue("");
      setDiscountReason("");
      setDiscountKind("percent");
    }
    requestAnimationFrame(() => searchRef.current?.focus());
  }, [discountValue, discountKind, discountReason]);
  // Dirección de entrega: foco tras definir cliente en un envío.
  const addrRef = useRef<HTMLInputElement | null>(null);
  // % descuento en efectivo del comercio (0 = sin descuento).
  const [cashPct, setCashPct] = useState(0);
  // Retail (comercio/moda): textos sin referencias a cocina/comida.
  const [isRetail, setIsRetail] = useState(false);
  const [vendorVertical, setVendorVertical] = useState<string | null>(null);
  // Etiquetas de balanza (EAN de medida variable): formato configurado por el
  // comercio en Config → Balanza. Apagado = el escaneo por SKU sigue igual.
  const [scaleCfg, setScaleCfg] = useState<ScaleLabelConfig>(() => readScaleLabelConfig(null));
  // Reglas de peso del comercio para el pesaje a mano (la balanza manda).
  const [weightRules, setWeightRules] = useState(() => readWeightRules(null, null));
  // Fiscal ARCA (plan Gestión + config completa): toggle por venta.
  const [fiscalReady, setFiscalReady] = useState(false);
  const [fiscalAutoEmit, setFiscalAutoEmit] = useState(false);
  const [autoPrint, setAutoPrint] = useState(false);
  const [withFiscal, setWithFiscal] = useState(false);
// Receptor fiscal: consumidor final por default; con documento sale a nombre.
const [fiscalReceptorTipo, setFiscalReceptorTipo] = useState<"cf" | "dni" | "cuit">("cf");
const [fiscalReceptorNro, setFiscalReceptorNro] = useState("");
const [fiscalReceptorNombre, setFiscalReceptorNombre] = useState("");
const [fiscalReceptorCond, setFiscalReceptorCond] = useState("6");  // Pedido con CAE listo para reimprimir con bloque fiscal (el ticket que
  // salió al cobrar no lo trae porque el CAE llega después, en fondo).
  const [fiscalPrintId, setFiscalPrintId] = useState<string | null>(null);
  const [fiscalPrinting, setFiscalPrinting] = useState(false);

  useEffect(() => {
    fetch("/api/vendor/fiscal/config")
      .then((r) => r.json())
      .then((d) => {
        setFiscalReady(d?.ready === true);
        setFiscalAutoEmit(d?.fiscal_auto_emit === true);
      })
      .catch(() => {});
    fetch("/api/vendor/print/status")
      .then((r) => r.json())
      .then((d) => setAutoPrint(d?.vendor?.auto_print === true))
      .catch(() => {});
  }, []);

  // Rechequeo al abrir el sheet: la fiscal se configura en Config (otro tab,
  // mismo árbol montado) — sin esto el check no aparece sin recargar la página.
  useEffect(() => {
    if (!sheetOpen) return;
    fetch("/api/vendor/fiscal/config")
      .then((r) => r.json())
      .then((d) => setFiscalReady(d?.ready === true))
      .catch(() => {});
  }, [sheetOpen]);

  // Rechequeo al ACTIVAR el tab: el formato de etiquetas de balanza se
  // configura en Config (otro tab, mismo árbol montado y oculto con CSS),
  // pero scaleCfg solo se cargaba en el efecto inicial [vendorId,
  // catalogVersion] — que no vuelve a correr al cambiar de pestaña. Resultado:
  // guardar/detectar el formato en Config y volver al Mostrador seguía con la
  // copia vieja (default/apagado) y la pistola no reconocía la etiqueta.
  // Fetch liviano de /me al entrar al tab (mismo patrón que fiscalConfig).
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    fetch("/api/vendor/me")
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.vendor) {
          setScaleCfg(readScaleLabelConfig(d.vendor.scale_label_config));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [active]);

  const total = useMemo(() => items.reduce((s, i) => s + i.price * i.qty, 0), [items]);

  // Grupos de volumen del comercio (espejo visual; el servidor recalcula y
  // manda al cobrar). Sin grupos no hay nada que espejar.
  const [volumeGroups, setVolumeGroups] = useState<CartVolumeGroup[]>([]);
  // Combos: id de producto → componentes (badge 🧩 y desglose en la línea).
  // Con armado por unidad el product_id permite buscar variantes del componente.
  const [comboMap, setComboMap] = useState<Record<string, { product_id: string; name: string; qty: number; price?: number; image_url?: string | null }[]>>({});

  // Líneas en formato carrito para el espejo de volumen (listUnit/promoUnit
  // pack-level como en el micrositio, para matchear al servidor).
  const cartItems: CartItem[] = useMemo(
    () =>
      items.map((i) => {
        const pk = i.packSize && i.packSize >= 2 && !i.variant_id ? i.packSize : 1;
        // Mods por unidad (el price de la línea ya los trae incluidos).
        const mods = (i.modifiers || []).map((m) => ({ group: m.group, label: m.label, price_mod: m.price_mod }));
        const modsUnit = mods.reduce((s, m) => s + (Number(m.price_mod) || 0), 0);
        let listUnit = i.price - modsUnit;
        let promoUnit: number | null = null;
        if (i.variant_id) {
          const v = (variantsMap[i.product_id] || []).find((vv) => vv.id === i.variant_id);
          if (v) {
            listUnit = Number(v.price);
            promoUnit = v.promo != null ? Number(v.promo) : null;
          }
        } else {
          const p = products.find((pp) => pp.id === i.product_id);
          if (p) {
            // product.price es pack-level si hay pack (igual que el micro).
            listUnit = Number(p.price);
            promoUnit = p.promo_price != null ? Number(p.promo_price) : null;
          }
        }
        return {
          offerId: i.product_id,
          variantId: i.variant_id,
          name: i.name,
          // price EXCLUYE mods (ya vienen en `modifiers`): cartLineTotal los
          // suma (price+mods)×qty y matchea i.price×qty sin duplicar.
          price: i.price - modsUnit,
          qty: i.qty,
          modifiers: mods,
          cashExcluded: i.cashExcluded,
          origPrice: listUnit,
          hasPromo: i.hasPromo,
          packSize: pk > 1 ? pk : undefined,
          packPrice: pk > 1 ? (promoUnit != null ? promoUnit : listUnit) : undefined,
          unit: i.unit,
        };
      }),
    [items, products, variantsMap]
  );
  const vol: VolumeResult = useMemo(() => mirrorVolume(cartItems, volumeGroups), [cartItems, volumeGroups]);
  const volumeDiscount = Math.round(vol.volumeDiscount * 100) / 100;
  const volumeLabel =
    vol.applied.length > 0 ? vol.applied.map((a) => `${a.groupName} (${a.label})`).join(" · ") : "";
  const netSubtotal = total - volumeDiscount;

  // Descuento en efectivo EN VIVO (misma fórmula que el servidor y el
  // micrositio): % sobre la NETA DE LA LÍNEA. Con volumen sin combine, la
  // línea no recibe cash; con combine, corre sobre el neto del grupo.
  // Con pack, la base es pack-price × N° de packs (sin drift de decimales).
  const cashResult = useMemo(() => {
    if (!(payment === "efectivo" && cashPct > 0)) return { cashDiscount: 0, cashPct };
    let cashDiscount = 0;
    cartItems.forEach((ci, idx) => {
      const vline = vol.lines[idx];
      if (vline && !vline.cashEligible) return;
      const it = items[idx];
      if (!cashAppliesToItem({ hasPromo: vline?.hasPromo ?? !!it.hasPromo, excluded: it.cashExcluded })) return;
      const lineNet = vline ? vline.netTotal : ci.price * ci.qty;
      cashDiscount += lineNet - Math.round(lineNet * (1 - cashPct / 100) * 100) / 100;
    });
    return { cashDiscount: Math.round(cashDiscount * 100) / 100, cashPct };
  }, [cartItems, items, vol, payment, cashPct]);
  // Cobrar al retirar: todavía no hay medio → sin descuento de efectivo (el
  // servidor tampoco lo aplica; el total en vivo espeja ese mismo total).
  const activeCashDiscount = payAtPickupEff ? 0 : cashResult.cashDiscount;
  // Envío por zona EN VIVO (espejo visual; el servidor recalcula al cobrar).
  // En mostrador el comerciante es autoridad: fuera de zona admite monto manual.
  const posZonesMode = deliveryMode === "zones" && deliveryZones.length > 0;
  const posZoneOut = posZoneId === "__OUT__";
  const posActiveZoneId = posZoneOut ? "" : posZoneId || deliveryZones[0]?.id || "";
  const posSelection: DeliverySelection =
    method !== "delivery"
      ? { kind: "pickup" }
      : posZonesMode
        ? posActiveZoneId
          ? { kind: "zone", zoneId: posActiveZoneId }
          : { kind: "out_of_area", manualFee: Number(posManualFee) || null }
        : posOutOfArea
          ? { kind: "out_of_area", manualFee: Number(posManualFee) || null }
          : { kind: "in_area" };
  const posResolvedDelivery = resolveDeliveryFee({
    mode: deliveryMode,
    baseFee: deliveryBaseFee,
    freeMin: deliveryFreeMin,
    zones: deliveryZones,
    selection: posSelection,
    netSubtotal,
    allowManual: true,
  });
  const posDeliveryFee = method === "delivery" ? posResolvedDelivery.fee : 0;
  const posOutOfAreaFlag = method === "delivery" && posResolvedDelivery.outOfArea;
  // Descuento manual en vivo (espejo; el servidor recalcula y manda): se
  // acumulan las entradas aplicadas (F3 + Enter) y el borrador en curso,
  // cada una sobre lo que deja la anterior. No aplica al fiado.
  // Base ELEGIBLE: neto post-volumen de las líneas no excluidas del manual
  // (flag permanente por producto; las líneas "Varios" siempre elegibles).
  // El % corre sobre esta base y el monto $ se topa a ella — igual que el
  // servidor (pricing.manualEligibleSubtotal + manuales passthrough).
  const manualExcludedLines = (() => {
    const byProduct = new Map<string, { productId: string; name: string; amount: number }>();
    items.forEach((it, idx) => {
      if (it.manualExcluded !== true) return;
      const lineNet = Math.round((vol.lines[idx]?.netTotal ?? it.price * it.qty) * 100) / 100;
      const prev = byProduct.get(it.product_id);
      if (prev) prev.amount = Math.round((prev.amount + lineNet) * 100) / 100;
      else byProduct.set(it.product_id, { productId: it.product_id, name: it.name, amount: lineNet });
    });
    return [...byProduct.values()];
  })();
  const manualExcludedBase = Math.round(manualExcludedLines.reduce((s, x) => s + x.amount, 0) * 100) / 100;
  const discountBase = Math.max(0, Math.round((netSubtotal - manualExcludedBase) * 100) / 100);
  const discountValNum = Number(discountValue) || 0;
  const discountStack: { id: string; kind: "amount" | "percent"; value: number; reason: string }[] = [
    ...discountEntries,
    ...(discountValNum > 0
      ? [{ id: "draft", kind: discountKind, value: discountValNum, reason: discountReason }]
      : []),
  ];
  const manualDiscountAmount =
    payment !== "fiado"
      ? discountStack.reduce((acc, d) => {
          const remaining = Math.max(0, discountBase - acc);
          const amt =
            d.kind === "percent"
              ? Math.min(remaining, Math.round(remaining * Math.min(d.value, 100) * 100) / 10000)
              : Math.min(remaining, Math.round(d.value * 100) / 100);
          return Math.round((acc + amt) * 100) / 100;
        }, 0)
      : 0;
  const payableTotal = Math.max(0, Math.round((netSubtotal - activeCashDiscount + posDeliveryFee - giftcardAmount - manualDiscountAmount) * 100) / 100);
  // "¿Con cuánto paga?" (efectivo): `ok` = el monto escrito alcanza el total
  // y por lo tanto se manda al servidor (si no, se ignora: nunca bloquea).
  const cashTender = tenderState(cashAmount, payableTotal);
  const cashToSend = cashTender.ok && payment === "efectivo" ? cashTender.amount : undefined;
  // Pago combinado: se arma solo con el medio "Combinado" y se habilita el
  // cobro únicamente cuando el desglose cubre el total.
  // Cuenta de transferencia por defecto: la última usada en este comercio
  // (se recuerda en el dispositivo); si ya no existe, la única activa.
  useEffect(() => {
    const active = (bankAccounts || []).filter((a: any) => a.active !== false);
    if (active.length === 0) return;
    let last: string | null = null;
    try {
      last = localStorage.getItem(`portal659-last-bank-account:${vendorId || "default"}`);
    } catch { /* sin storage */ }
    const remembered = last ? active.find((a: any) => a.id === last) : null;
    if (remembered) setTransferAccountId(remembered.id);
    else if (active.length === 1) setTransferAccountId(active[0].id);
  }, [bankAccounts, vendorId]);

  const splitOk = payment === "mixto" && splitCoversTotal(splitPayments, payableTotal) && !splitNeedsAccount(splitPayments, bankAccounts);
  const splitToSend = splitOk ? splitPayload(splitPayments) : undefined;
  const paymentBlocked = !payAtPickupEff && payment === "mixto" && !splitOk;

  // Chips de categoría agrupados por clave normalizada (trim+lowercase):
  // "Pizzas", "pizzas" o " Pizzas" forman un solo chip (igual que el micrositio).
  const normCat = (s: string | null | undefined) => (s || "").trim().toLowerCase();

  const categories = useMemo(() => {
    const map = new Map<string, string>();
    products.forEach((p) => {
      if (p.category && p.category.trim()) {
        const key = normCat(p.category);
        if (!map.has(key)) map.set(key, p.category.trim());
      }
    });
    return Array.from(map.entries())
      .sort((a, b) => a[1].localeCompare(b[1], "es"))
      .map(([key, label]) => ({ key, label }));
  }, [products]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Snapshot local primero (stale-while-revalidate, Track Ventas F1):
      // pinta el catálogo de inmediato y permite operar si no hay red; la
      // red refresca después y reescribe el snapshot.
      if (vendorId) {
        try {
          const snap = await getCatalogSnapshot(vendorId);
          if (snap && !cancelled) {
            setCashPct(snap.cashPct);
            setIsRetail(snap.vertical === "comercio" || snap.vertical === "moda" || snap.vertical === "estetica" || snap.vertical === "salud" || snap.vertical === "taller");
            setModifiersMap((snap.modifiersByProduct || {}) as any);
            if (snap.variantsMap) setVariantsMap(snap.variantsMap as any);
            if (snap.combos) setComboMap(snap.combos as any);
            if (snap.scaleLabelConfig !== undefined) {
              setScaleCfg(readScaleLabelConfig(snap.scaleLabelConfig));
            }
            setProducts(((snap.products || []) as any[]).filter((o: any) => o.available !== false));
          }
        } catch { /* sin snapshot: espera a la red */ }
      }
      try {
        const [offRes, ordRes, meRes, varRes] = await Promise.all([
          fetch("/api/vendor/offers"),
          fetch("/api/vendor/orders"),
          fetch("/api/vendor/me"),
          fetch("/api/vendor/variants").catch(() => null),
        ]);
        const off = await offRes.json();
        const ord = await ordRes.json();
        const me = await meRes.json().catch(() => null);
        const vdata = varRes ? await varRes.json().catch(() => null) : null;
        if (cancelled) return;
        const pct = normalizeCashPct(me?.vendor?.cash_discount_pct);
        const vertical = (me?.vendor?.vertical as string | undefined) ?? null;
        setCashPct(pct);
        setVendorVertical(vertical);
        setScaleCfg(readScaleLabelConfig((me?.vendor as any)?.scale_label_config));
        setWeightRules(readWeightRules((me?.vendor as any)?.weight_step_kg, (me?.vendor as any)?.weight_min_kg));
        setBankAccounts(Array.isArray(me?.bank_accounts) ? me.bank_accounts : []);
        const vName = (me?.vendor as any)?.store_name ?? null;
        const vLogo = (me?.vendor as any)?.logo_url ?? null;
        setStoreBrand((prev) => (prev?.name || prev?.logo ? prev : { name: vName, logo: vLogo }));
        setIsRetail(vertical === "comercio" || vertical === "moda" || vertical === "estetica" || vertical === "salud" || vertical === "taller");
        // Retail: la venta directa es el caso común (retiro con pedido queda opcional).
        if (vertical === "comercio" || vertical === "moda" || vertical === "estetica" || vertical === "salud" || vertical === "taller") {
          setMethod((m) => (m === "pickup" ? "direct" : m));
        }
        // Config de envío por zona (espejo visual; el servidor resuelve).
        setDeliveryMode(normalizeDeliveryMode((me?.vendor as any)?.delivery_mode));
        setDeliveryBaseFee((me?.vendor as any)?.delivery_fee != null ? Number((me?.vendor as any).delivery_fee) : null);
        setDeliveryFreeMin((me?.vendor as any)?.free_delivery_min != null ? Number((me?.vendor as any).free_delivery_min) : null);
        setDeliveryAreaText((me?.vendor as any)?.delivery_area_text != null ? String((me?.vendor as any).delivery_area_text) : null);
        try {
          const zres = await fetch("/api/vendor/delivery-zones");
          const zdata = await zres.json().catch(() => ({}));
          if (zres.ok && Array.isArray(zdata?.zones)) {
            setDeliveryZones(
              (zdata.zones as any[])
                .filter((z) => z && z.active !== false)
                .map((z) => ({ id: String(z.id), name: String(z.name ?? ""), description: z.description != null ? String(z.description) : null, fee: Number(z.fee) || 0 }))
            );
          }
        } catch { /* sin zonas: modo flat */ }
        // Grupos de volumen (espejo visual del descuento por pack; el
        // servidor recalcula y manda al cobrar). Tolerante a todo.
        try {
          const gres = await fetch("/api/vendor/volume-groups");
          const gdata = await gres.json().catch(() => ({}));
          if (gres.ok && Array.isArray(gdata?.groups)) {
            setVolumeGroups(
              (gdata.groups as any[])
                .filter((g) => g && g.active !== false)
                .map((g) => ({
                  id: String(g.id),
                  name: String(g.name ?? ""),
                  productIds: Array.isArray(g.product_ids) ? g.product_ids.map(String) : [],
                  combinePromo: g.combine_promo === true,
                  combineCash: g.combine_cash === true,
                  extrasIncluded: g.extras_mode === "included",
                  tiers: (Array.isArray(g.tiers) ? g.tiers : [])
                    .filter((t: any) => t && (t.kind === "fixed_total" || t.kind === "percent_off" || t.kind === "unit_price"))
                    .map((t: any) => ({ minQty: Number(t.min_qty), kind: t.kind, value: Number(t.value) })),
                }))
                .filter((g) => g.productIds.length > 0 && g.tiers.length > 0)
            );
          }
        } catch { /* sin volumen: totales sin espejo */ }
        const vmap: Record<string, ProductVariant[]> = {};
        for (const v of (vdata?.variants || []) as ProductVariant[]) {
          if (!v || !v.product_id) continue;
          if (!vmap[v.product_id]) vmap[v.product_id] = [];
          vmap[v.product_id].push(v);
        }
        setVariantsMap(vmap);
        const today = new Date().toDateString();
        const modsMap = off.modifiersByProduct || {};
        setModifiersMap(modsMap);
        const comboData = (off.comboItemsByProduct || {}) as Record<string, { product_id: string; name: string; qty: number; price?: number; image_url?: string | null }[]>;
        setComboMap(comboData);
        // Mapeo del catálogo en UNA pasada. Antes, por cada producto se hacía un
        // filter/some sobre TODAS las ofertas: O(n²) — con 2000+ productos
        // eran millones de operaciones cada vez que se abría el Mostrador (y
        // se sentía: la pantalla tardaba en pintar). El Set de ids y el mapa
        // de hijos reemplazan esas búsquedas por O(1).
        const allOffers: any[] = off.offers || [];
        const offerIds = new Set<any>();
        const childrenByParent = new Map<any, any[]>();
        for (const o of allOffers) {
          offerIds.add(o?.id);
          const pid = o?.parent_id;
          if (pid == null || o.available === false) continue;
          const list = childrenByParent.get(pid);
          if (list) list.push(o);
          else childrenByParent.set(pid, [o]);
        }
        const mapped = allOffers
          // Los productos sin precio (available=false + price 0) se muestran
          // grisados para que el cajero sepa que existen y faltan preciar.
          .filter((o: any) => (o.available !== false || Number(o.price) === 0) && !(o.parent_id != null && offerIds.has(o.parent_id)))
          .map((o: any) => {
             const pres = childrenByParent.get(o.id) || [];
             return { ...o, modifiers: modsMap[o.id] || [], presentations: pres.length > 0 ? pres : undefined };
           });
        setProducts(mapped);
        setRecent(
          (ord.orders || [])
            .filter((o: any) => o.channel === "mostrador")
            .filter((o: any) => new Date(o.created_at).toDateString() === today)
            .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        );
        // Snapshot para operar offline (fire-and-forget). Se guardan SOLO los
        // campos que el Mostrador/Mesas consumen: con catálogos grandes el
        // producto completo (descripción incluida) pesaba cientos de KB por
        // producto y serializarlo a IndexedDB en cada apertura del tab era
        // lento. (El snapshot solo se usa con la red caída.)
        const vid = vendorId || (me?.vendor?.id as string | undefined) || null;
          if (vid) {
          saveCatalogSnapshot(vid, {
            products: mapped.map((p: any) => ({
              id: p.id,
              name: p.name,
              price: p.price,
              promo_price: p.promo_price ?? null,
              image_url: p.image_url ?? null,
              category: p.category ?? null,
              available: p.available,
              requires_prep: p.requires_prep,
              cash_discount_excluded: p.cash_discount_excluded,
              manual_discount_excluded: p.manual_discount_excluded,
              iva_rate: p.iva_rate ?? null,
              pack_size: p.pack_size ?? null,
              has_variants: p.has_variants,
              unit: p.unit ?? null,
              sku: p.sku ?? null,
              scale_plu: p.scale_plu ?? null,
              ...(Array.isArray(p.presentations) && p.presentations.length > 0
                // Las presentaciones se guardan COMPLETAS (son pocas y el
                // selector necesita stock, stock_control y presentation_qty).
                ? { presentations: p.presentations }
                : {}),
            })),
            categories: [],
            modifiersByProduct: modsMap,
            variantsMap: vmap as unknown as Record<string, Record<string, any>[]>,
            combos: comboData,
            cashPct: pct,
            vertical,
            scaleLabelConfig: (me?.vendor as any)?.scale_label_config ?? null,
          }).catch(() => {});
        }
      } catch { /* noop */ } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [vendorId, catalogVersion]);

  // Lista plana (raíces + sus presentaciones) para búsqueda/escaneo: las
  // presentaciones están ocultas del catálogo principal pero deben poder
  // encontrarse por código/SKU (etiquetas térmicas, etc.).
  const scanProducts = useMemo(() => {
    const out: Product[] = [];
    for (const p of products) {
      if (p.available === false) continue;
      out.push(p);
      const pres = (p as any).presentations;
      if (Array.isArray(pres)) {
        for (const c of pres) {
          if (c && c.available !== false) out.push(c as Product);
        }
      }
    }
    return out;
  }, [products]);

  // Índice de búsqueda precalculado: el texto en minúsculas se arma UNA vez
  // por producto (al cargar el catálogo), no en cada tecla. Con 2000+
  // productos evita 3-4 toLowerCase + allocations por producto por tecla.
  const searchIndex = useMemo(
    () =>
      products.map((p) => ({
        p,
        hay: `${p.name || ""}|${(p as any).sku || ""}|${(p as any).scale_plu || ""}`.toLowerCase(),
        varSkus: (variantsMap[p.id] || []).map((v) => String(v.sku || "").toLowerCase()),
      })),
    [products, variantsMap]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const cat = activeCat;
    const out: Product[] = [];
    for (const row of searchIndex) {
      const p = row.p;
      if (cat && normCat(p.category) !== cat) continue;
      // Nombre, SKU y PLU por `includes` (cubre también el match exacto que
      // usaba el escáner) + SKU de variantes (moda).
      if (q && !row.hay.includes(q) && !row.varSkus.some((s) => s.includes(q))) continue;
      out.push(p);
    }
    return out;
  }, [searchIndex, query, activeCat]);

  // Búsqueda por nombre inline (POS): filas compactas para la vista Mostrador
  // POS. NO reemplaza a `filtered` (clásico sigue con las tarjetas paginadas):
  // es otra proyección, sobre el catálogo completo en memoria, recortada a 30
  // filas para no dibujar 2000+ filas en cada tecla.
  const POS_SEARCH_LIMIT = 30;
  const posSearchAll = useMemo(
    () => filtered.filter((p) => p.available !== false && Number(p.price) > 0),
    [filtered]
  );
  const posSearchRows = useMemo(
    () => posSearchAll.slice(0, POS_SEARCH_LIMIT),
    [posSearchAll]
  );
  useEffect(() => {
    setPosSearchHighlight(posSearchRows.length > 0 ? 0 : -1);
  }, [posSearchRows]);

  // Enter en el buscador: SKU exacto agrega directo (producto o variante);
  // si el filtro por nombre deja un único producto, también se agrega (carga rápida).
  function findVariantBySku(val: string): { p: Product; v: ProductVariant } | null {
    const low = String(val).trim().toLowerCase();
    if (!low) return null;
    for (const p of products) {
      if (p.available === false) continue;
      const vs = variantsMap[p.id] || [];
      const v = vs.find((vv) => String((vv as ProductVariant).sku || "").toLowerCase() === low);
      if (v) return { p, v };
    }
    return null;
  }

  /** Busca el producto por PLU de balanza (fallback: SKU como PLU). */
  function findProductByScalePlu(plu: string): Product | null {
    const n = normalizePlu(plu);
    if (!n) return null;
    return (
      scanProducts.find((p) => p.available !== false && normalizePlu(p.scale_plu) === n) ||
      scanProducts.find((p) => p.available !== false && normalizePlu(p.sku) === n) ||
      null
    );
  }

  /**
   * Etiqueta de balanza: entra como UNA línea propia con el peso ya cargado.
   * Dos etiquetas del mismo producto NO se fusionan (dos renglones en el
   * ticket, como en el supermercado); el volumen igual suma por producto.
   */
  function addLabelLine(p: Product, kg: number) {
    const rounded = Math.round(kg * 1000) / 1000;
    if (!Number.isFinite(rounded) || rounded <= 0 || rounded > 1000) return;
    const sig = `L${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    setItems((prev) => [
      ...prev,
      {
        product_id: p.id,
        name: p.name,
        price: Number(p.promo_price ?? p.price) || 0,
        qty: rounded,
        requires_prep: p.requires_prep !== false,
        modifiers: [],
        hasPromo: p.promo_price != null,
        cashExcluded: p.cash_discount_excluded === true,
        manualExcluded: p.manual_discount_excluded === true,
        iva_rate: parseIvaRate(p.iva_rate) ?? undefined,
        unit: "kg",
        label: true,
        _sig: sig,
      },
    ]);
    setSelectedKey(lineKey(p.id, undefined, [], sig));
  }

  /**
   * Resuelve una etiqueta ya parseada. PLU conocido + “Por peso” → línea con
   * el peso. PLU desconocido → alta rápida precargada (PLU + Por peso + peso),
   * que al guardar agrega directamente la línea sin repesar.
   *
   * Ojo: el miss de PLU también pasa cuando el producto EXISTE en el server
   * pero la copia local está vieja (el Mostrador queda montado oculto entre
   * pestañas: PLU cargado/editado en Catálogo después de montarlo no entra).
   * Por eso antes de abrir el alta se reintenta UNA vez contra el catálogo
   * fresco; el camino normal no paga ningún fetch extra.
   */
  function handleScaleLabel(label: ParsedScaleLabel) {
    const p = findProductByScalePlu(label.plu);
    if (!p) {
      void retryScaleLabel(label);
      return;
    }
    addLabelFromProduct(p, label);
  }

  const labelRetryAtRef = useRef<Map<string, number>>(new Map());

  async function retryScaleLabel(label: ParsedScaleLabel) {
    const n = normalizePlu(label.plu);
    const last = labelRetryAtRef.current.get(n) || 0;
    labelRetryAtRef.current.set(n, Date.now());
    if (n && Date.now() - last > 60_000) {
      try {
        const res = await fetch("/api/vendor/offers");
        if (res.ok) {
          const off = await res.json().catch(() => null);
          const rawList: any[] = Array.isArray(off?.offers) ? off.offers : [];
          const raw = rawList.find(
            (o) =>
              o &&
              o.available !== false &&
              (normalizePlu(o.scale_plu) === n || normalizePlu(o.sku) === n)
          );
          if (raw) {
            const prod = { ...raw, modifiers: [] } as Product;
            const ids = new Set(rawList.map((o: any) => o?.id));
            const isChild = raw.parent_id != null && ids.has(raw.parent_id);
            if (!isChild) {
              setProducts((prev) =>
                prev.some((x) => x.id === raw.id)
                  ? prev.map((x) =>
                      x.id === raw.id
                        ? { ...x, scale_plu: raw.scale_plu, sku: raw.sku, unit: raw.unit, available: raw.available }
                        : x
                    )
                  : [...prev, prod]
              );
            }
            addLabelFromProduct(prod, label);
            return;
          }
        }
      } catch {
        /* sin red: cae al alta rápida de siempre */
      }
    }
    setQuery("");
    setMsg("");
    openQuickCreate({
      sku: label.pluRaw,
      scalePlu: label.pluRaw,
      unit: "kg",
      labelKg: label.kg ?? null,
    });
    setMsg(`PLU ${label.plu} sin producto: completá el alta y se agrega con el peso leído`);
  }

  function addLabelFromProduct(p: Product, label: ParsedScaleLabel) {
    if (String(p.unit || "") !== "kg") {
      setMsg(`“${p.name}” no está marcado como venta por peso (Catálogo → PLU de balanza)`);
      return;
    }
    if ((p as any).has_variants === true || (variantsMap[p.id] || []).length > 0) {
      setMsg(`“${p.name}” tiene variantes: la etiqueta no puede elegir cuál`);
      return;
    }
    let kg = label.kg || 0;
    if (label.kind === "importe") {
      const price = Number(p.promo_price ?? p.price) || 0;
      if (!(price > 0)) {
        setMsg(`“${p.name}” no tiene precio por kilo`);
        return;
      }
      kg = Math.round(((label.amount || 0) / price) * 1000) / 1000;
    }
    if (!(kg > 0) || kg > 99) {
      setMsg("La etiqueta no tiene un peso válido");
      return;
    }
    addLabelLine(p, kg);
    setMsg(
      `🏷️ ${p.name}: ${fmtScaleKg(kg)}${label.kind === "importe" ? " (por importe)" : ""}`
    );
    setQuery("");
    searchRef.current?.focus();
  }
  /**
   * Resuelve un código leído (escáner) o tipeado (buscador).
   * - SKU exacto del producto → add() (suma cantidad si la línea ya existe).
   * - SKU exacto de una variante → elige variante (picker si hace falta).
   * - Etiqueta de balanza → línea nueva con el peso ya cargado.
   * - Nombre único → add().
   * - Sin match: desde escáner, aviso simple sin popup (el alta rápida sigue
   *   disponible tipeando a mano); desde el buscador, alta rápida como siempre.
   */
  function resolveScanCode(code: string, fromScan: boolean) {
    const q = code.trim().toLowerCase();
    if (!q) {
      searchRef.current?.focus();
      return;
    }
    const hit = scanProducts.find((p) => ((p as any).sku || "").toLowerCase() === q && p.available !== false);
    if (hit) {
      add(hit);
      setQuery("");
      setMsg("");
      searchRef.current?.focus();
      return;
    }
    const vHit = findVariantBySku(q);
    if (vHit) {
      chooseVariant(vHit.p, vHit.v);
      setQuery("");
      setMsg("");
      searchRef.current?.focus();
      return;
    }
    // Etiqueta de balanza: el código trae PLU + peso/importe. Va antes del
    // match por nombre (un número nunca debería caer en un nombre).
    if (scaleCfg.enabled) {
      const label = parseScaleLabel(q, scaleCfg);
      if (label) {
        handleScaleLabel(label);
        return;
      }
    }
    const named = scanProducts.filter(
      (p) => p.available !== false && p.name.toLowerCase().includes(q)
    );
    if (named.length === 1) {
      add(named[0]);
      setQuery("");
      setMsg("");
      searchRef.current?.focus();
      return;
    }
    if (fromScan) {
      setMsg(`Código «${code.trim()}» no encontrado`);
      searchRef.current?.focus();
      return;
    }
    // Sin coincidencia única (tipeo manual): ofrecer crear el producto pre-llenado.
    openQuickCreate(/^\d+$/.test(q) ? { sku: q } : { name: code.trim() });
  }
  // ¿El texto es un código "duro" (SKU de producto/variante o etiqueta de
  // balanza)? Si sí, Enter agrega directo aunque haya resultados por nombre.
  function isExactCodeQuery(raw: string): boolean {
    const q = raw.trim().toLowerCase();
    if (!q) return false;
    if (scanProducts.some((p) => ((p as Product & { sku?: string | null }).sku || "").toLowerCase() === q && p.available !== false)) return true;
    if (findVariantBySku(q)) return true;
    if (scaleCfg.enabled) {
      try {
        if (parseScaleLabel(q, scaleCfg)) return true;
      } catch {
        /* noop: sigue como texto */
      }
    }
    return false;
  }

  /** Resolución para el modal de pesaje: SKU exacto (producto o variante). */
  function findWeighProduct(code: string): WeighProduct | null {
    const q = code.trim().toLowerCase();
    if (!q) return null;
    const hit = scanProducts.find(
      (p) =>
        p.available !== false &&
        (String((p as any).sku || "").trim().toLowerCase() === q ||
          String((p as any).scale_plu || "").trim().toLowerCase() === q)
    );
    if (hit) return hit as unknown as WeighProduct;
    const v = findVariantBySku(q);
    if (v) return v.p as unknown as WeighProduct;
    return null;
  }

  // Agregar desde la búsqueda por nombre inline (POS). Siempre por el mismo
  // camino estable que las tarjetas (`pickProduct`: variantes/combos/mods/
  // presentaciones) y devuelve el foco al buscador para el próximo scan.
  // (Definido más abajo, junto a `pickProduct`, para no romper el orden de hooks.)

  function submitCodeSearch() {
    // POS con resultados por nombre: agregar el producto seleccionado (o el
    // primero si no hay ninguno elegido) y limpiar la búsqueda. La alta
    // rápida solo aparece cuando NO hay coincidencias, como antes.
    if (posMode && query.trim() && posSearchRows.length > 0 && !isExactCodeQuery(query)) {
      const row = posSearchRows[Math.min(Math.max(posSearchHighlight, 0), posSearchRows.length - 1)];
      if (row) pickFromSearch(row);
      return;
    }
    resolveScanCode(query, false);
  }
  // El listener global de escáner (montado con deps []) llama siempre a la
  // versión actual del resolver (catálogo fresco), no a la del montaje.

  /** Elegir un cliente: trae nombre + dirección con el teléfono,
    colapsa el bloque y sigue la venta (foco en lo siguiente útil). */
  function chooseLookupCustomer(c: LookupCustomer) {
    if (c.name) setCustomerName(c.name);
    if (c.phone) {
      setCustomerPhone(c.phone);
      setCustomerQuery(c.phone);
    }
    if (c.address) setCustomerAddress(c.address);
    setMsg("");
    setClientOpen(false);
    // Con el modal de modalidad abierto no se mueve el foco (se sigue ahí).
    if (!methodModal) focusAfterCustomer();
  }

  /** Enter con tipeo directo (sin elegir): teléfono → cliente nuevo;
    nombre → completa el nombre. Colapsa y sigue la venta. */
  function commitDirectCustomer() {
    const v = customerQuery.trim();
    if (!v) {
      setClientOpen(false);
      if (!methodModal) focusAfterCustomer();
      return;
    }
    const digits = v.replace(/[^\d]/g, "");
    if (digits.length >= 7) {
      setCustomerPhone(v);
    } else {
      setCustomerName(v);
      setCustomerQuery("");
    }
    setMsg("");
    setClientOpen(false);
    if (!methodModal) focusAfterCustomer();
  }

  /** Lo tipeado en el buscador: si es un teléfono, vale como teléfono
    (cliente nuevo sin ficha); si es un nombre, no pisa el teléfono. */
  function onCustomerQueryChange(v: string) {
    setCustomerQuery(v);
    const digits = v.replace(/[^\d]/g, "");
    if (digits.length >= 7) setCustomerPhone(v);
  }

  /** Tras definir cliente: delivery → dirección; resto → buscador de
    productos (solo puntero fino, para no levantar el teclado en mobile). */
  function focusAfterCustomer() {
    window.setTimeout(() => {
      if (method === "delivery") {
        addrRef.current?.focus();
        addrRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      } else if (finePointer) {
        searchRef.current?.focus();
      }
    }, 60);
  }

  /** Limpiar cliente: vuelve a consumidor final. */
  function clearCustomer() {
    setCustomerQuery("");
    setCustomerName("");
    setCustomerPhone("");
    setCustomerAddress("");
  }

  // Alta rápida desde mostrador: crea el producto (otros) y lo suma a la venta.
  // Si vino de una línea manual, la reemplaza por el producto real.
  const [qcOpen, setQcOpen] = useState(false);
  const [qcName, setQcName] = useState("");
  const [qcPrice, setQcPrice] = useState("");
  const [qcSku, setQcSku] = useState("");
  const [qcScalePlu, setQcScalePlu] = useState("");
  const [qcUnit, setQcUnit] = useState<"unidad" | "kg">("unidad");
  // Peso ya leído de una etiqueta: al crear, la línea entra con esos kilos.
  const [qcLabelKg, setQcLabelKg] = useState<number | null>(null);
  const [qcRemotePhoto, setQcRemotePhoto] = useState<string | null>(null);
  const [qcLookupMsg, setQcLookupMsg] = useState("");
  const [qcSaving, setQcSaving] = useState(false);
  const [qcMsg, setQcMsg] = useState("");
  const [qcReplaceKey, setQcReplaceKey] = useState<string | null>(null);
  const [qcFromManual, setQcFromManual] = useState(false);
  async function openQuickCreate(prefill: {
    name?: string;
    price?: string;
    sku?: string;
    scalePlu?: string;
    unit?: "unidad" | "kg";
    labelKg?: number | null;
    replaceKey?: string;
    fromManual?: boolean;
  }) {
    setQcName(prefill.name || "");
    setQcPrice(prefill.price || "");
    setQcSku(prefill.sku || "");
    setQcScalePlu(prefill.scalePlu || "");
    setQcUnit(prefill.unit === "kg" ? "kg" : "unidad");
    setQcLabelKg(prefill.labelKg && prefill.labelKg > 0 ? prefill.labelKg : null);
    setQcRemotePhoto(null);
    setQcLookupMsg("");
    setQcMsg("");
    setQcReplaceKey(prefill.replaceKey || null);
    setQcFromManual(!!prefill.fromManual);
    setQcOpen(true);
    // Sugerencia automática por lookup (no pisa nada cargado). Un PLU de
    // balanza es un código interno corto: no se busca en Open Food Facts.
    if (!prefill.scalePlu && prefill.sku && /^\d{8,}$/.test(prefill.sku)) {
      try {
        const res = await fetch(`/api/vendor/barcode-lookup?code=${encodeURIComponent(prefill.sku)}`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.name) {
          if (!prefill.name) setQcName(String(data.name));
          if (data.image_url) setQcRemotePhoto(String(data.image_url));
          setQcLookupMsg(`Datos: ${data.source === "cache" ? "caché propia" : "Open Food Facts (ODbL)"}`);
        }
      } catch { /* sin red: alta manual igual */ }
    }
  }
  async function saveQuickCreate() {
    const name = qcName.trim();
    const price = Number(qcPrice);
    if (!name || !(price > 0)) {
      setQcMsg("Completá nombre y precio");
      return;
    }
    setQcSaving(true);
    setQcMsg("");
    try {
      const res = await fetch("/api/vendor/offers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, price, category: "otros",
          sku: qcSku.trim() || undefined,
          scale_plu: qcScalePlu.trim() || undefined,
          unit: qcUnit,
          image_url: qcRemotePhoto || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.offer) {
        setQcMsg(data?.error || "No se pudo crear");
        return;
      }
      const created = { ...data.offer, modifiers: [] } as Product;
      setProducts((prev) => [...prev, created]);
      if (qcReplaceKey) {
        setItems((prev) => prev.filter((l) => lineKey(l.product_id, l.variant_id, l.modifiers, l._sig) !== qcReplaceKey));
      }
      if (qcFromManual) {
        // La línea manual nunca se agregó: se limpia el borrador.
        setManualName("");
        setManualPrice("");
      }
      if (qcUnit === "kg") {
        if (qcLabelKg && qcLabelKg > 0) {
          // Vino de una etiqueta de balanza: ya sabemos el peso, no se repesa.
          addLabelLine(created, qcLabelKg);
          setQcOpen(false);
          setQuery("");
          setMsg(`Creado “${name}”: ${fmtScaleKg(qcLabelKg)} agregado`);
          searchRef.current?.focus();
        } else {
          const key = lineKey(created.id, undefined, []);
          addLine(created, null, 0, Number(created.price) || 0, []);
          setQcOpen(false);
          gotoKgLine(key);
          setMsg(`Creado “${name}”: cargá los kilos`);
        }
      } else {
        add(created);
        setQcOpen(false);
        setQuery("");
        setMsg(`Creado y agregado: “${name}”`);
      }
    } catch {
      setQcMsg("Sin conexión");
    } finally {
      setQcSaving(false);
    }
  }

  // Escáner de código de barras con la cámara (BarcodeDetector, Chrome/Edge).
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  // Sesión expirada (401 definitivo al cobrar, refresh falló): aviso con
  // salida a login — la venta queda en el borrador local, no se pierde.
  const [sessionExpired, setSessionExpired] = useState(false);
  const scanVideoRef = useRef<HTMLVideoElement | null>(null);
  const scanStopRef = useRef(false);
  async function stopScan() {
    scanStopRef.current = true;
    setScanning(false);
    try {
      const v = scanVideoRef.current;
      const stream = (v as any)?.srcObject as MediaStream | undefined;
      stream?.getTracks().forEach((t) => t.stop());
      if (v) (v as any).srcObject = null;
    } catch { /* noop */ }
  }
  async function startScan() {
    setScanError("");
    const BD = (window as any).BarcodeDetector;
    if (!BD) {
      setScanError("Este navegador no soporta escaneo (usá Chrome o escribí el código)");
      return;
    }
    scanStopRef.current = false;
    setScanning(true);
    if (!cameraAvailable()) {
      setScanError(cameraError({ name: "SecurityError" }, "usá el lector USB o escribí el código"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      const video = scanVideoRef.current;
      if (!video) {
        stream.getTracks().forEach((t) => t.stop());
        await stopScan();
        return;
      }
      (video as any).srcObject = stream;
      await video.play().catch(() => {});
      const detector = new BD({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"] });
      const seen = new Set<string>();
      while (!scanStopRef.current) {
        let codes: any[] = [];
        try {
          codes = await detector.detect(video);
        } catch {
          break;
        }
        const val = String(codes?.[0]?.rawValue || "").trim();
        if (val && !seen.has(val)) {
          seen.add(val);
          // Mismo resolver que el lector USB: SKU, variante o etiqueta de
          // balanza (PLU + peso). No se duplica la lógica.
          resolveScanCode(val, true);
          await stopScan();
          return;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch (err) {
      console.warn("[mostrador] cámara no abrió", (err as { name?: string })?.name, err);
      if (!scanStopRef.current) setScanError(cameraError(err, "usá el lector USB o escribí el código"));
    }
    await stopScan();
  }
  useEffect(() => () => { scanStopRef.current = true; }, []);

  function add(p: Product) {
    // Por peso: si ya está en la venta no se duplica — se lleva a la línea
    // existente para repesar (patrón Loyverse/Odoo).
    if ((p as any).unit === "kg") {
      const key = lineKey(p.id, undefined, []);
      const exists = items.some((i) => lineKey(i.product_id, i.variant_id, i.modifiers, i._sig) === key);
      if (exists) {
        gotoKgLine(key);
        return;
      }
    }
    // Combo con componentes por variante: primero se arma (elegir talle y
    // color de cada pieza). Sin variantes entre los componentes, sigue el
    // camino de siempre (opciones del combo → línea).
    const comboMembers = comboMap[p.id] || [];
    if (comboMembers.length > 0 && comboMembers.some((m) => (variantsMap[m.product_id] || []).length > 0)) {
      setComboPicker(p);
      return;
    }
    // Moda: primero se elige color × talle (el precio y el stock son por combinación).
    const variants = variantsMap[p.id] || [];
    if (p.has_variants && variants.length > 0) {
      setPendingVariant(null);
      setVariantPicker(p);
      return;
    }
    const mods = modifiersMap[p.id] || [];
    if (mods.length > 0) {
      setPendingVariant(null);
      setPickerProduct(p);
      return;
    }
    addLine(p, null, packOf(p), unitPriceOf(p), []);
  }

  /** Variante elegida en el picker: o va directo a la línea, o encadena al
    picker de modificadores (con la base de la variante). */
  function chooseVariant(p: Product, v: ProductVariant) {
    const mods = modifiersMap[p.id] || [];
    if (mods.length > 0) {
      setPendingVariant(v);
      setVariantPicker(null);
      setPickerProduct(p);
      return;
    }
    setVariantPicker(null);
    addLine(p, v, 1, Number(v.promo ?? v.price), []);
  }

  function addLine(p: Product, v: ProductVariant | null, qty: number, unitPrice: number, modifiers?: CartModifier[], comboMembers?: ComboMemberRow[]) {
    const name = v ? `${p.name}${dimSuffix(v.color, v.talle)}` : p.name;
    const sig = comboMembersSignature(comboMembers);
    const key = lineKey(p.id, v?.id, modifiers, sig);
    // Por peso arranca en 0: el peso se carga con balanza o tipeo.
    const startQty = (p as any).unit === "kg" ? 0 : qty;
    // Capado a stock de la variante en cliente (el servidor valida igual).
    const maxStock = v ? Math.max(0, Math.floor(Number(v.stock ?? 0))) : null;
    setItems((prev) => {
      const found = prev.find((i) => lineKey(i.product_id, i.variant_id, i.modifiers, i._sig) === key);
      if (found) {
        if (maxStock != null && found.qty + startQty > maxStock) return prev;
        return prev.map((i) => (i === found ? { ...i, qty: i.qty + startQty } : i));
      }
      if (maxStock != null && startQty > maxStock) return prev;
      return [...prev, {
        product_id: p.id, variant_id: v?.id, name, price: unitPrice, qty: startQty,
        requires_prep: p.requires_prep !== false, modifiers,
        hasPromo: v ? v.promo != null : p.promo_price != null,
        cashExcluded: p.cash_discount_excluded === true,
        manualExcluded: p.manual_discount_excluded === true,
        iva_rate: parseIvaRate(p.iva_rate) ?? undefined,
        packSize: packOf(p),
        unit: (p as any).unit === "kg" ? "kg" : undefined,
        comboMembers: sig ? comboMembers : undefined,
        _sig: sig,
      }];
    });
    // La línea recién agregada (o incrementada) queda activa: la grilla POS
    // scrollea hasta ella sola, así el último ingresado siempre se ve.
    setSelectedKey(key);
    // Producto por peso: enfocar su input de kilos recién agregado.
    if ((p as any).unit === "kg") setFocusKgKey(key);
  }

  function handleModConfirm(selected: CartModifier[], finalPrice: number) {
    if (pickerProduct) {
      const v = pendingVariant;
      if (v) addLine(pickerProduct, v, 1, finalPrice, selected);
      else addLine(pickerProduct, null, packOf(pickerProduct), finalPrice, selected);
    }
    setPickerProduct(null);
    setPendingVariant(null);
  }

  function changeQty(key: string, delta: number) {
    setItems((prev) =>
      prev
        .map((i) => (lineKey(i.product_id, i.variant_id, i.modifiers, i._sig) === key ? { ...i, qty: i.qty + delta * (i.packSize || 1) } : i))
        .filter((i) => i.qty > 0)
    );
  }

  // Quitar una línea (las de peso no tienen stepper −).
  function removeLine(key: string) {
    setItems((prev) => prev.filter((i) => lineKey(i.product_id, i.variant_id, i.modifiers, i._sig) !== key));
  }

  // Monto manual ("Varios"): línea sin producto ni stock, fuera de estadísticas.
  const [manualName, setManualName] = useState("");
  const [manualPrice, setManualPrice] = useState("");
  // Enter en el $ que agregó la línea: el foco vuelve al buscador
  // (escanear); F4 lo trae de nuevo al $ para cargar otro monto. El seq
  // firma cada línea manual: cada carga es una línea nueva (nunca se
  // fusionan dos montos "Varios").
  const manualSeqRef = useRef(0);
  // Borrador de venta (24h): sobrevive a recargas del SO/crash/deploy.
  const [restored, setRestored] = useState(false);
  const draftReady = useRef(false);
  type SaleDraft = {
    items: LineItem[]; customerName: string; customerPhone: string;
    customerAddress: string; posReferences: string; payment: string;
    method: "pickup" | "delivery" | "direct"; notes: string;
    withFiscal: boolean; fiscalReceptorTipo: "cf" | "dni" | "cuit";
    fiscalReceptorNro: string; fiscalReceptorNombre: string;
    fiscalReceptorCond: string; posManualFee: string; sheetOpen: boolean;
    discountKind: "amount" | "percent"; discountValue: string; discountReason: string;
    discountEntries?: { id: string; kind: "amount" | "percent"; value: number; reason: string }[];
    cashAmount: string; splitPayments: SplitRow[]; payAtPickup?: boolean;
  };
  // Restaurar una sola vez al montar (si hay borrador con ítems).
  useEffect(() => {
    if (draftReady.current || !vendorId) return;
    // Con un pedido pendiente cargado para ajustar, manda esa carga: el
    // borrador de venta no debe pisar los ítems recién cargados al montar.
    if (loadOrder) return;
    draftReady.current = true;
    try {
      const d = loadDraft<SaleDraft>(vendorId, "mostrador");
      if (d && Array.isArray(d.items) && d.items.length > 0) {
        setItems(d.items);
        setCustomerName(d.customerName || "");
        setCustomerPhone(d.customerPhone || "");
        setCustomerAddress(d.customerAddress || "");
        setPosReferences(d.posReferences || "");
        // En un ajuste post-cierre la modalidad la manda el ajuste (venta
        // directa, sin fiado): el borrador no la pisa.
        const adjusting = !!adjustContext?.closingId;
        if (d.payment && !adjusting) setPayment(d.payment);
        if (d.payAtPickup === true && d.method === "pickup" && !adjusting) setPayAtPickup(true);
        if (!adjusting && (d.method === "pickup" || d.method === "delivery" || d.method === "direct")) setMethod(d.method);
        setNotes(d.notes || "");
        setWithFiscal(d.withFiscal === true);
        if (d.fiscalReceptorTipo === "cf" || d.fiscalReceptorTipo === "dni" || d.fiscalReceptorTipo === "cuit") {
          setFiscalReceptorTipo(d.fiscalReceptorTipo);
        }
        setFiscalReceptorNro(d.fiscalReceptorNro || "");
        setFiscalReceptorNombre(d.fiscalReceptorNombre || "");
        setFiscalReceptorCond(d.fiscalReceptorCond || "6");
        setPosManualFee(d.posManualFee || "");
        setCashAmount(d.cashAmount || "");
        setSplitPayments(Array.isArray(d.splitPayments) ? d.splitPayments : []);
        if (d.sheetOpen === true) setSheetOpen(true);
        if (d.discountKind === "percent" || d.discountKind === "amount") setDiscountKind(d.discountKind);
        setDiscountValue(d.discountValue || "");
        setDiscountReason(d.discountReason || "");
        setDiscountEntries(
          Array.isArray(d.discountEntries)
            ? d.discountEntries.filter(
                (x) =>
                  x &&
                  (x.kind === "amount" || x.kind === "percent") &&
                  Number.isFinite(Number(x.value)) &&
                  Number(x.value) > 0
              )
            : []
        );
        setRestored(true);
      }
    } catch { /* borrador corrupto: se ignora */ }
  }, [vendorId]);
  // Guardar con debounce mientras se arma la venta; limpiar si queda vacía.
  useEffect(() => {
    if (!draftReady.current || !vendorId) return;
    const t = setTimeout(() => {
      if (items.length === 0 && !customerName && !customerPhone && !notes) {
        clearDraft(vendorId, "mostrador");
        return;
      }
      saveDraft(vendorId, "mostrador", {
        items, customerName, customerPhone, customerAddress, posReferences,
        payment, method, notes, withFiscal, fiscalReceptorTipo,
        fiscalReceptorNro, fiscalReceptorNombre, fiscalReceptorCond, posManualFee,
        sheetOpen, discountKind, discountValue, discountReason, discountEntries,
        cashAmount, splitPayments, payAtPickup,
      } satisfies SaleDraft);
    }, 400);
    return () => clearTimeout(t);
  }, [items, customerName, customerPhone, customerAddress, posReferences, payment, method, notes, withFiscal, fiscalReceptorTipo, fiscalReceptorNro, fiscalReceptorNombre, fiscalReceptorCond, posManualFee, sheetOpen, discountKind, discountValue, discountReason, discountEntries, cashAmount, splitPayments, payAtPickup, vendorId]);
  function discardDraft() {
    clearDraft(vendorId, "mostrador");
    setItems([]);
    setCustomerQuery("");
    setCustomerName("");
    setCustomerPhone("");
    setCustomerAddress("");
    setPosReferences("");
    setNotes("");
    setPosManualFee("");
    setWithFiscal(false);
    setRestored(false);
    clearManualDiscount();
    setGiftcardAmount(0);
    setGiftcardCodeValue("");
    setGiftcardExpires(null);
    setGiftcardErr("");
    setGiftcardOpen(false);
    setCashAmount("");
    setSplitPayments([]);
    setPayAtPickup(false);
    setMethod("direct");
  }
  function addManualLine(): boolean {
    const name = manualName.trim() || "Varios";
    const price = Math.round(Number(manualPrice) * 100) / 100;
    if (!Number.isFinite(price) || price <= 0) {
      setMsg("Ingresá un monto mayor a $0");
      return false;
    }
    // Cada carga es una línea NUEVA en los ítems (F4 + Enter otra vez = otra
    // línea, aunque el monto se repita): nunca se fusiona con la anterior —
    // fusionar por nombre pisaba el precio cuando el segundo monto difería.
    // El _sig único mantiene la identidad de línea (steppers, quitar, foco).
    const seq = ++manualSeqRef.current;
    const sig = `manual-${Date.now()}-${seq}`;
    setItems((prev) => [...prev, {
      product_id: `manual:${name}`, name, price, qty: 1,
      requires_prep: false, modifiers: undefined,
      hasPromo: false, cashExcluded: false, manualExcluded: false, manual: true,
      _sig: sig,
    }]);
    setSelectedKey(lineKey(`manual:${name}`, undefined, undefined, sig));
    setManualName("");
    setManualPrice("");
    setMsg("");
    return true;
  }

  // Peso manual para productos por kilo (balanza o tipeo).
  // focusKgKey: al agregar un producto por peso se enfoca su input de kilos.
  const [focusKgKey, setFocusKgKey] = useState<string | null>(null);
  // flashKgKey: resalta la línea por peso existente al re-tocarla.
  const [flashKgKey, setFlashKgKey] = useState<string | null>(null);
  // Lleva a la línea por peso existente para repesar (scroll + foco + aviso).
  function gotoKgLine(key: string) {
    setSelectedKey(key);
    setFocusKgKey(key);
    setFlashKgKey(key);
    window.setTimeout(() => {
      setFlashKgKey((cur) => (cur === key ? null : cur));
    }, 2000);
    requestAnimationFrame(() => {
      // Se busca por la clave de la línea (no por producto: puede haber varias
      // líneas del mismo producto, por ejemplo una por etiqueta de balanza).
      const el = Array.from(
        document.querySelectorAll<HTMLInputElement>("input[data-kg-line]")
      ).find((n) => n.dataset.kgLine === key);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    setMsg("Ya está agregado: actualizá el peso o tocá Pesar");
  }
  function setLineKg(key: string, kg: number) {
    if (!Number.isFinite(kg) || kg <= 0 || kg > 1000) return;
    const rounded = Math.round(kg * 1000) / 1000;
    setItems((prev) =>
      prev.map((i) => (lineKey(i.product_id, i.variant_id, i.modifiers, i._sig) === key ? { ...i, qty: rounded } : i))
    );
  }

  // Balanza física por Web Serial (Chrome/Edge en la PC del mostrador).
  // La lógica vive en src/lib/scale-reader.ts (universal: barrido de baudios +
  // parser multi-formato + puerto recordado). Acá solo se volca el peso a la línea.
  const [scaleReading, setScaleReading] = useState(false);
  async function readScaleInto(key: string) {
    if (!isWebSerialSupported()) {
      setMsg("Este navegador no soporta balanza directa (usá Chrome en PC o cargá el peso manual)");
      return;
    }
    setScaleReading(true);
    setMsg("Leyendo balanza… si tu balanza no envía solo, apretá su tecla Imprimir/Enviar");
    try {
      let port = getCachedScalePort();
      if (!port) port = await requestScalePort();
      try {
        const { kg } = await readScaleFromPort(port, { vendorId });
        setLineKg(key, kg);
        setMsg("");
      } catch (e: any) {
        if (e?.name === "ScaleUnparsedError" && e.raw) {
          setMsg(`No se pudo leer el peso. La balanza envió: «${String(e.raw).replace(/[^\x20-\x7E]/g, "·").slice(-80)}» — probá de nuevo o cargá el peso a mano (la guía está en Configuración → Balanza)`);
        } else if (e?.name === "ScaleNoDataError") {
          setMsg("No llegó ningún dato de la balanza (revisá el cable y probá de nuevo)");
        } else if (e?.name === "ScalePortError") {
          clearCachedScalePort();
          setMsg("No se pudo abrir la balanza (revisá el cable y el puerto)");
        } else {
          setMsg(e?.message || "No se pudo leer el peso: cargalo a mano");
        }
      }
    } catch (e: any) {
      if (e?.name !== "NotFoundError") setMsg(e?.message || "No se pudo leer el peso: cargalo a mano");
    } finally {
      setScaleReading(false);
    }
  }

  // ── Pesaje con la tecla Alt (manos libres) ────────────────────────────────
  // Desde CUALQUIER lado DEL MOSTRADOR (buscador, cliente, monto, kilos,
  // grilla…) Alt solo abre el modal de pesaje, en la vista clásica y en POS.
  // La barra espaciadora ya no abre nada: escribe espacio normal en los campos.
  // AltGr llega como Ctrl+Alt y queda afuera a propósito (guarda de Ctrl):
  // el atajo es el Alt izquierdo. Con overlays abiertos no se dispara.
  // ⚠️ Gateado por `active`: el dashboard deja el Mostrador montado y oculto
  // en las demás pestañas; sin esto Alt abría el modal desde cualquier tab.
  const scaleShortcutRef = useRef({ reading: false, read: (key: string) => {} });
  scaleShortcutRef.current.reading = scaleReading;
  scaleShortcutRef.current.read = readScaleInto;
  useEffect(() => {
    if (!active) return;
    function onKeyDown(e: KeyboardEvent) {
      if (weighOpenRef.current) return;
      if (e.key !== "Alt") return;
      if (e.repeat || e.isComposing) return;
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      const st = scaleShortcutRef.current;
      if (st.reading) return; // ya hay una lectura en curso: no apilar
      if (document.querySelector("div.fixed.inset-0")) return;
      e.preventDefault();
      setWeighOpen(true);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active]);

  // Wrapper anti-silencio: cualquier excepción inesperada del cobro deja
  // mensaje visible y desbloquea el botón (antes quedaba en "Cobrando..."
  // para siempre y los toques siguientes no hacían nada).
  async function charge(withReceipt: boolean, forcePayment?: string, defer?: boolean, fiscalOverride?: boolean) {
    // Migaja de inicio (fire-and-forget): si el tap llega hasta acá, el
    // servidor lo ve en docker logs aunque todo lo demás falle.
    try {
      fetch("/api/client-error", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: `mostrador:charge:start withReceipt=${withReceipt} fiscalOv=${String(fiscalOverride)} items=${items.length} payment=${forcePayment || payment} method=${method}`,
          pathname: "/vendor (mostrador)",
        }),
      }).catch(() => {});
    } catch { /* noop */ }
    try {
      // "Con QR" (pastilla del pie): cobra diferido por Mercado Pago, igual
      // que el botón "Cobrar con QR" — el webhook completa el pago.
      const effPayment = forcePayment || payment;
      await chargeInner(effPayment === "qr" ? "mercadopago" : effPayment, withReceipt, defer || effPayment === "qr", fiscalOverride);
    } catch (e) {
      console.error("[mostrador] charge", e);
      try {
        fetch("/api/client-error", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: `mostrador:charge:fail ${String((e as Error)?.message || e).slice(0, 200)}`,
            stack: String((e as Error)?.stack || "").slice(0, 1000),
            pathname: "/vendor (mostrador)",
          }),
        }).catch(() => {});
      } catch { /* noop */ }
      setMsg("No se pudo registrar el pedido (error inesperado, reintentá)");
      setSaving(false);
    }
  }

  // Puntero fino (teclado): habilita los hints F2/F8 en los botones de cobro.
  const [finePointer, setFinePointer] = useState(false);
  useEffect(() => {
    try {
      setFinePointer(window.matchMedia?.("(pointer: fine)").matches ?? false);
    } catch { /* noop */ }
  }, []);
  // Refs para leer estado fresco desde el listener sin re-suscribirlo.
  const chargeStateRef = useRef({ method, hasItems: false, saving, blocked: false });
  chargeStateRef.current = { method, hasItems: items.length > 0, saving, blocked: shiftBlocked };
  const chargeFnRef = useRef(charge);
  chargeFnRef.current = charge;
  // Confirmación del modal de cobro (POS): mismo camino que el botón viejo,
  // con el comprobante fiscal elegido en el modal.
  const confirmPosCharge = () => {
    if (items.length === 0 || saving || shiftBlocked || paymentBlocked) return;
    // Cobrar al retirar: sin medio todavía (el QR/elegido no corre).
    if (payAtPickupEff) {
      charge(true, undefined, undefined, false);
      return;
    }
    if (payment === "qr") {
      charge(true, "mercadopago", true, withFiscal);
      return;
    }
    charge(true, undefined, undefined, withFiscal);
  };
  const confirmPosChargeRef = useRef(confirmPosCharge);
  confirmPosChargeRef.current = confirmPosCharge;
  // Doble F9 para restablecer la venta (evita borrar una venta por accidente).
  const lastClearRef = useRef(0);

  // ── Escáner de código de barras "manos libres" ────────────────────────────
  // Un lector USB "tipea" el código y manda Enter a una velocidad que un
  // humano no alcanza. Si el foco NO está en el buscador (quedó en el input
  // de kilos, en el buscador de cliente, en notas o en el body), el scan se
  // perdería: este listener captura la ráfaga y la resuelve igual. El
  // tipeo humano normal (pausas >250ms o teclas no-código) resetea la
  // ventana y no se ve afectado.
  const SCAN_BURST_MS = 250; // pausa máxima entre teclas de una misma lectura
  // Gap máximo entre teclas de un escáner REAL: un lector USB tipea a ~5-30ms.
  // Un humano escribiendo rápido va a ~100-150ms, así que no se confunde con scan.
  const SCAN_MAX_GAP_MS = 100;
  const scanBurstRef = useRef({
    code: "",
    lastAt: 0,
    started: null as null | { el: HTMLInputElement | HTMLTextAreaElement; value: string },
    maxGap: 0,
  });
  const resolveScanRef = useRef<(code: string, fromScan: boolean) => void>(() => {});
  resolveScanRef.current = resolveScanCode;
  function resetScanBurst() {
    scanBurstRef.current = { code: "", lastAt: 0, started: null, maxGap: 0 };
  }
  /** Restaura el valor de un campo donde aterrizó una ráfaga, vía setter
   * nativo + evento input para que React (controlado) también lo registre. */
  function restoreFieldValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
    try {
      const proto =
        el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc?.set) desc.set.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    } catch {
      try { el.value = value; } catch { /* noop */ }
    }
  }
  useEffect(() => {
    if (!active) {
      resetScanBurst();
      return;
    }
    function onKeyDown(e: KeyboardEvent) {
      if (weighOpenRef.current) return; // el modal resuelve su propio código
      if (e.repeat || e.isComposing) return;
      if (e.ctrlKey || e.metaKey || e.altKey) {
        resetScanBurst();
        return;
      }
      const t = e.target as HTMLElement | null;
      const isField = t?.tagName === "INPUT" || t?.tagName === "TEXTAREA" || t?.isContentEditable;
      // Carácter de código (alfanumérico o guion).
      if (e.key.length === 1 && /[A-Za-z0-9-]/.test(e.key)) {
        if (t === searchRef.current) {
          // El buscador resuelve solo: el listener global no interfere.
          resetScanBurst();
          return;
        }
        const now = Date.now();
        const b = scanBurstRef.current;
        if (b.code && now - b.lastAt <= SCAN_BURST_MS) {
          const gap = now - b.lastAt;
          if (gap > b.maxGap) b.maxGap = gap;
          if (isField) {
            // NO preventDefault: la escritura humana debe llegar al campo.
            // El escáner sigue acumulando en paralelo; al Enter se restaura
            // el campo solo si es un scan real (ver rama Enter).
            b.code += e.key;
            b.lastAt = now;
            return;
          }
          // Sin campo enfocado: evitar que el código ensucie el body (como antes).
          e.preventDefault();
          b.code += e.key;
          b.lastAt = now;
          return;
        }
        scanBurstRef.current = {
          code: e.key,
          lastAt: now,
          started: isField
            ? { el: t as HTMLInputElement | HTMLTextAreaElement, value: (t as HTMLInputElement | HTMLTextAreaElement).value }
            : null,
          maxGap: 0,
        };
        return;
      }
      if (e.key === "Enter") {
        // Un campo con acción propia ya atendió este Enter (monto manual:
        // Enter en el $ agrega la línea y en el concepto pasa al $): no
        // reinterpretarlo como escaneo aunque el tipeo haya sido rápido.
        if (e.defaultPrevented) {
          resetScanBurst();
          return;
        }
        const b = scanBurstRef.current;
        const now = Date.now();
        // ≥4 chars: un EAN/ SKU real (un monto o teléfono tipeado a mano nunca
        // entra completo dentro de 250ms entre teclas).
        if (
          b.code.length >= 4 &&
          now - b.lastAt <= SCAN_BURST_MS &&
          // Solo se considera scan real si los gaps entre teclas son de escáner
          // (humano escribe más lento, así que su texto no se borra).
          b.maxGap < SCAN_MAX_GAP_MS
        ) {
          e.preventDefault();
          if (b.started) restoreFieldValue(b.started.el, b.started.value);
          const code = b.code;
          resetScanBurst();
          resolveScanRef.current(code, true);
        } else {
          // No es un scan real: dejar el texto/Enter tal cual (escritura humana).
          resetScanBurst();
        }
        return;
      }
      resetScanBurst();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active]);

  // Manos libres: si nada tiene el foco, vuelve al buscador para el próximo
  // escaneo. Solo PC (finePointer): en mobile abriría el teclado sin pedirlo.
  useEffect(() => {
    if (!active || !finePointer) return;
    const id = window.setInterval(() => {
      // No robar el foco mientras hay un modal/picker abierto o cargando.
      if (loading || payModalOpen || qcOpen || variantPicker || pickerProduct || comboPicker || methodModal) return;
      const active = document.activeElement;
      if (active && active !== document.body) return;
      searchRef.current?.focus();
    }, 400);
    return () => window.clearInterval(id);
  }, [active, finePointer, loading, payModalOpen, qcOpen, variantPicker, pickerProduct, comboPicker, methodModal]);

  // ── Atajos del teclado (Mostrador) ────────────────────────────────────
  // Redefinidos por el pedido del comercio:
  //   F2 = cobrar con ticket · F3 = descuento · F4 = monto manual (cursor en el $)
  //   F5 = consultar precio · F8 = cobrar con comprobante fiscal
  //   Supr = quitar el último ítem agregado · F9 ×2 = restablecer la venta
  //   Enter en el $ = agregar el monto a los ítems y volver el cursor al buscador
  // Se conservan: Enter del lector/buscador (agrega ítems), Alt para
  // balanza, +/− para cantidad y ↑↓ para elegir fila. El cobro por teclado
  // es F2/F8 (sin doble Enter).
  //
  // Las teclas de función NO escriben texto: se atienden siempre (también con
  // el foco en el buscador, que es el estado normal del mostrador) y se frena
  // SIEMPRE su acción nativa (F3 = buscar, F5 = recargar). Las teclas que sí
  // escriben (Supr, +, −, flechas) se ignoran dentro de un campo.
  const posOverlayOpen = !!(
    payModalOpen ||
    weighOpen ||
    sheetOpen ||
    methodModal ||
    variantPicker ||
    presPicker ||
    pickerProduct ||
    comboPicker ||
    qcOpen ||
    posPriceCheckOpen ||
    successData ||
    qrOpen ||
    accountPickerOpen
  );
  useEffect(() => {
    if (!active) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.isComposing) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!t?.isContentEditable;
      const key = e.key;
      const b = scanBurstRef.current;
      const scanInProgress = b.code.length >= 4 && Date.now() - b.lastAt <= SCAN_BURST_MS;
      if (scanInProgress) return; // el escáner procesa su Enter
      // Cualquier tecla que no sea F9 desarma el doble F9 (no borrar por error).
      if (key !== "F9") lastClearRef.current = 0;

      // Con el modal de cobro abierto: las teclas controlan el modal.
      //  ←/→ (o ↑/↓) mueven el resaltado entre medios, Enter elige,
      //  F2 cobra, F8 alterna Factura C. Esc lo cierra el Modal.
      if (payModalOpen) {
        const opts = PAYMENT_OPTIONS_POS.filter((o) => !(adjustContext?.closingId && o.key === "fiado"));
        const cur = payHighlightRef.current ?? Math.max(0, opts.findIndex((o) => o.key === paymentRef.current));
        const isArrow = key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown";
        if (isArrow && !inField) {
          e.preventDefault();
          const dir = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
          const next = (cur + dir + opts.length) % opts.length;
          setPayHighlight(next);
          payHighlightRef.current = next;
          return;
        }
        if (key === "Enter" && !inField) {
          e.preventDefault();
          const opt = opts[Math.min(Math.max(cur, 0), opts.length - 1)];
          if (opt) selectPaymentMethod(opt.key);
          return;
        }
        if (key === "F2") {
          e.preventDefault();
          confirmPosChargeRef.current();
          return;
        }
        if (key === "F8") {
          e.preventDefault();
          if (fiscalReady) setWithFiscal((v) => !v);
          else setMsg("Con comprobante fiscal requiere facturación configurada (Config → Fiscal)");
          return;
        }
        return;
      }

      // F2: en POS abre el modal de cobro (ahí se elige medio y comprobante);
      // en clásico cobra directo con ticket. Es el atajo general del mostrador.
      if (key === "F2") {
        e.preventDefault();
        if (posOverlayOpen) return;
        const st = chargeStateRef.current;
        // En POS F2 solo ABRE el modal: no lo frena un desglose combinado
        // incompleto (se completa adentro); en clásico cobra directo y sí frena.
        if (!st.hasItems || st.saving || st.blocked || (!posMode && paymentBlocked)) return;
        if (posMode) {
          const idx = PAYMENT_OPTIONS_POS.findIndex((o) => o.key === paymentRef.current);
          setPayHighlight(idx >= 0 ? idx : 0);
          payHighlightRef.current = idx >= 0 ? idx : 0;
          setPayModalOpen(true);
          if (paymentRef.current === "efectivo") {
            requestAnimationFrame(() => cashInputRef.current?.focus());
          }
          return;
        }
        chargeFnRef.current(true, undefined, undefined, false);
        return;
      }

      // F5: consultar precio (solo lectura; no recarga la página).
      if (key === "F5") {
        e.preventDefault();
        if (posOverlayOpen) return;
        setPosPriceCheckOpen(true);
        return;
      }

      // F3: abre el descuento, aterriza en el valor con % por defecto; Enter
      // lo aplica (se acumula con los anteriores) y vuelve al buscador.
      if (key === "F3") {
        e.preventDefault();
        if (posOverlayOpen) return;
        setDiscountOpen(true);
        setDiscountKind("percent");
        requestAnimationFrame(() => {
          discountValueRef.current?.focus();
          discountValueRef.current?.select();
        });
        return;
      }

      // F4: cursor en el $ del monto manual ("Varios") para cargar OTRA línea.
      // Si el panel está cerrado lo abre; si ya está abierto (en POS arranca
      // abierto, o quedó abierto tras agregar y volver el foco al buscador)
      // solo enfoca el precio — un toggle ahí lo cerraría en vez de dejarlo
      // listo para escribir el monto. Cada F4 trae el cursor al $ para
      // cargar otro monto (otra línea nueva).
      if (key === "F4") {
        e.preventDefault();
        if (posOverlayOpen) return;
        if (!manualOpen) setManualOpen(true);
        requestAnimationFrame(() => manualPriceRef.current?.focus());
        return;
      }

      // F8: en POS desaparece (el comprobante se elige dentro del modal de
      // cobro); en clásico cobra con Factura C, mismos guards que F2.
      if (key === "F8") {
        e.preventDefault();
        if (posOverlayOpen) return;
        if (posMode) return;
        if (!fiscalReady) {
          setMsg("Con comprobante fiscal requiere facturación configurada (Config → Fiscal)");
          return;
        }
        const st = chargeStateRef.current;
        if (st.hasItems && !st.saving && !st.blocked && !paymentBlocked) chargeFnRef.current(true, undefined, undefined, true);
        return;
      }

      // F9 ×2: restablecer la venta en curso (doble toque, a prueba de errores).
      if (key === "F9") {
        e.preventDefault();
        if (posOverlayOpen) return;
        if (chargeStateRef.current.saving) return;
        if (items.length === 0) {
          lastClearRef.current = 0;
          setMsg("No hay nada que restablecer");
          return;
        }
        const now = Date.now();
        if (now - lastClearRef.current <= 3000) {
          lastClearRef.current = 0;
          clearSaleForm();
          setMsg("Venta restablecida");
        } else {
          lastClearRef.current = now;
          setMsg("F9 otra vez para restablecer la venta");
        }
        return;
      }

      // Supr: quitar ítem. En POS borra la fila activa (↑/↓ o clic); en clásico,
      // el último agregado. Funciona con el foco en el buscador vacío (el estado
      // normal tras escanear/agregar): antes el corte `if (inField) return`
      // estaba antes y Supr nunca llegaba. Con texto en el buscador o en otro
      // campo (kilos, monto, cliente), Supr sigue editando el texto.
      if (key === "Delete" || key === "Del") {
        const onEmptySearch = t === searchRef.current && !(searchRef.current?.value || "").trim();
        if (inField && !onEmptySearch) return;
        e.preventDefault();
        const selLine = posMode && selectedKey
          ? items.find((i) => lineKey(i.product_id, i.variant_id, i.modifiers, i._sig) === selectedKey)
          : undefined;
        const target = selLine ?? items[items.length - 1];
        if (!target) return;
        const targetIdx = items.indexOf(target);
        const targetKey = lineKey(target.product_id, target.variant_id, target.modifiers, target._sig);
        removeLine(targetKey);
        const next = items[targetIdx - 1] ?? items[targetIdx + 1];
        setSelectedKey(next ? lineKey(next.product_id, next.variant_id, next.modifiers, next._sig) : null);
        setMsg(`Quitado: ${target.name}`);
        return;
      }

      // +/−: suben/bajan la cantidad de la línea activa (o la última). Vale
      // también con el foco en el buscador VACÍO (el estado justo después de
      // cargar un producto: el foco vuelve ahí y el + tipeado no tiene que
      // ensuciar la búsqueda). Con texto en el buscador o en otro campo
      // (kilos, monto, cliente), +/− siguen escribiendo normalmente.
      const isPlus = key === "+" || key === "Add" || key === "NumpadAdd";
      const isMinus = key === "-" || key === "Subtract" || key === "NumpadSubtract";
      if (isPlus || isMinus) {
        const onEmptySearch = t === searchRef.current && !(searchRef.current?.value || "").trim();
        if (inField && !onEmptySearch) return;
        e.preventDefault();
        const line =
          (selectedKey ? items.find((i) => lineKey(i.product_id, i.variant_id, i.modifiers, i._sig) === selectedKey) : undefined) ??
          items[items.length - 1];
        if (line && line.unit !== "kg") {
          const targetKey = lineKey(line.product_id, line.variant_id, line.modifiers, line._sig);
          changeQty(targetKey, isPlus ? 1 : -1);
          // Si restar la quita (llega a 0), la activa pasa a la vecina.
          if (!isPlus && line.qty - (line.packSize || 1) <= 0) {
            const idx = items.indexOf(line);
            const next = items[idx - 1] ?? items[idx + 1];
            setSelectedKey(next ? lineKey(next.product_id, next.variant_id, next.modifiers, next._sig) : null);
          }
        }
        return;
      }

      // De acá abajo, teclas que escriben o tienen función nativa en un campo.
      if (inField) return;
      if (key === "ArrowUp" || key === "ArrowDown") {
        e.preventDefault();
        const keys = items.map((i) => lineKey(i.product_id, i.variant_id, i.modifiers, i._sig));
        if (keys.length === 0) return;
        const cur = selectedKey ? keys.indexOf(selectedKey) : -1;
        let next: number;
        if (key === "ArrowUp") next = cur <= 0 ? 0 : cur - 1;
        else next = cur < 0 ? 0 : Math.min(keys.length - 1, cur + 1);
        setSelectedKey(keys[next]);
        return;
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, items, selectedKey, paymentBlocked, posOverlayOpen, fiscalReady, withFiscal, clearSaleForm, manualOpen, posMode]);

  // Teclas rápidas clickeables (grilla POS): mismas acciones y guards que el
  // teclado (F2/F3/F4/F5/F8/Supr/Alt/+−/↑↓ y doble toque en Restablecer).
  const handleShortcutAction = (action: ShortcutActionId) => {
    if (posOverlayOpen) return;
    const st = chargeStateRef.current;
    switch (action) {
      case "cobrar":
        if (!st.hasItems || st.saving || st.blocked || (!posMode && paymentBlocked)) break;
        if (posMode) setPayModalOpen(true);
        else chargeFnRef.current(true, undefined, undefined, false);
        break;
      case "fiscal":
        if (posMode) {
          // En POS el comprobante fiscal se elige en el modal de cobro.
          setPayModalOpen(true);
          break;
        }
        if (!fiscalReady) {
          setMsg("Con comprobante fiscal requiere facturación configurada (Config → Fiscal)");
          break;
        }
        if (st.hasItems && !st.saving && !st.blocked && !paymentBlocked) chargeFnRef.current(true, undefined, undefined, true);
        break;
      case "descuento":
        setDiscountOpen(true);
        setDiscountKind("percent");
        requestAnimationFrame(() => {
          discountValueRef.current?.focus();
          discountValueRef.current?.select();
        });
        break;
      case "monto":
        if (!manualOpen) setManualOpen(true);
        requestAnimationFrame(() => manualPriceRef.current?.focus());
        break;
      case "precio":
        setPosPriceCheckOpen(true);
        break;
      case "quitar": {
        const selLine = posMode && selectedKey
          ? items.find((i) => lineKey(i.product_id, i.variant_id, i.modifiers, i._sig) === selectedKey)
          : undefined;
        const target = selLine ?? items[items.length - 1];
        if (!target) break;
        const targetIdx = items.indexOf(target);
        removeLine(lineKey(target.product_id, target.variant_id, target.modifiers, target._sig));
        const next = items[targetIdx - 1] ?? items[targetIdx + 1];
        setSelectedKey(next ? lineKey(next.product_id, next.variant_id, next.modifiers, next._sig) : null);
        setMsg(`Quitado: ${target.name}`);
        break;
      }
      case "restablecer": {
        if (st.saving) break;
        if (items.length === 0) { setMsg("No hay nada que restablecer"); break; }
        const now = Date.now();
        if (now - lastClearRef.current <= 3000) {
          lastClearRef.current = 0;
          clearSaleForm();
          setMsg("Venta restablecida");
        } else {
          lastClearRef.current = now;
          setMsg("Tocá Restablecer otra vez para vaciar la venta");
        }
        break;
      }
      case "balanza":
        if (weighOpenRef.current || scaleShortcutRef.current.reading) break;
        if (document.querySelector("div.fixed.inset-0")) break;
        setWeighOpen(true);
        break;
      case "buscar":
        searchRef.current?.focus();
        break;
      case "qty-inc":
      case "qty-dec": {
        const line = selectedKey ? items.find((i) => lineKey(i.product_id, i.variant_id, i.modifiers, i._sig) === selectedKey) : undefined;
        if (line && line.unit !== "kg" && selectedKey) changeQty(selectedKey, action === "qty-inc" ? 1 : -1);
        break;
      }
      case "subir":
      case "bajar": {
        const keys = items.map((i) => lineKey(i.product_id, i.variant_id, i.modifiers, i._sig));
        if (keys.length === 0) break;
        const cur = selectedKey ? keys.indexOf(selectedKey) : -1;
        const next = action === "subir" ? (cur <= 0 ? 0 : cur - 1) : Math.min(cur + 1, keys.length - 1);
        setSelectedKey(keys[next]);
        break;
      }
    }
  };

  // Modo ajuste de pedido pendiente: guarda la modificación (PATCH de ítems,
  // el servidor recalcula y devuelve el pedido a preparación si estaba listo)
  // y vuelve al detalle, donde se cobra. No crea una venta nueva.
  async function saveLoadedOrder() {
    if (!loadOrder) return;
    if (items.length === 0) {
      setMsg("El pedido no puede quedar sin productos");
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setMsg("Sin conexión: el ajuste del pedido se guarda online");
      return;
    }
    setSaving(true);
    setMsg("");
    try {
      const res = await fetchWithAuthRefresh(`/api/vendor/orders/${loadOrder.orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: items.map((i) => ({ ...i, modifiers: (i.modifiers || []).map((m) => m.label) })),
          modification_notes: notes.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        setMsg(data.error || "No se pudo guardar el ajuste");
        setSaving(false);
        return;
      }
      const updated = data.order ?? null;
      const orderId = loadOrder.orderId;
      clearSaleForm();
      onLoadDone?.(updated, orderId);
    } catch {
      setMsg("No se pudo guardar el ajuste (error de red)");
      setSaving(false);
    }
  }

  async function chargeInner(payment: string, withReceipt: boolean, defer?: boolean, fiscalOverride?: boolean) {
    if (items.length === 0) return;

    // Multi-cuenta: si hay 2+ cuentas activas y se cobra por transferencia
    // (medio único), pedir elegir la cuenta antes de seguir.
    if (
      payment === "transferencia" &&
      needsAccountPicker(bankAccounts) &&
      !transferAccountId
    ) {
      setAccountPickerOpen(true);
      return;
    }

    // Venta directa: retail sin pedido (nace cerrada). Retiro/delivery = pedido.
    const direct = method === "direct";
    // Fiscal: check por venta (con fiscal = Factura ARCA, sin = ticket no fiscal).
    // F2/F8 fuerzan el modo por teclado (ticket / fiscal) sin tocar el check.
    const useFiscal = fiscalReady && !payAtPickupEff && (fiscalOverride ?? withFiscal);

    // Ítems por peso sin peso cargado: no se puede cobrar.
    const pendingKg = items.find((i) => i.unit === "kg" && !(Number(i.qty) > 0));
    if (pendingKg) {
      setMsg(`Ingresá el peso de "${pendingKg.name}" o tocá Pesar con la balanza`);
      setFocusKgKey(lineKey(pendingKg.product_id, pendingKg.variant_id, pendingKg.modifiers));
      return;
    }

    // Modo ajuste de pedido pendiente: el cobro guarda la modificación y
    // vuelve al detalle (el cobro real sigue desde ahí).
    if (loadOrder) {
      await saveLoadedOrder();
      return;
    }

    // Cobrar al retirar: ticket abierto con nombre (así se lo busca al retirar).
    if (payAtPickupEff && !customerName.trim()) {
      setMsg("El pedido pendiente de cobro requiere el nombre del cliente");
      setClientOpen(true);
      return;
    }

    const isDelivery = method === "delivery";
    // Misma validación que el checkout del cliente: celular real (WhatsApp).
    const deliveryPhoneE164 = isDelivery ? toE164(customerPhone) : null;
    if (isDelivery && !deliveryPhoneE164) {
      setMsg("El envío a domicilio requiere el celular del cliente (ej: 11 5555 1234)");
      return;
    }

    // Solo entra a cocina si al menos un ítem requiere elaboración.
    const needsKitchen = items.some((i) => i.requires_prep !== false);

    // Dirección + referencias en una línea (igual que el checkout web).
    const addrTrim = customerAddress.trim();
    const refTrim = posReferences.trim();
    const fullAddr = addrTrim && refTrim ? `${addrTrim} — Ref: ${refTrim}` : addrTrim || refTrim || undefined;

    // El client_key viaja SIEMPRE (online también): un timeout con reintento
    // no duplica gracias a la idempotencia del servidor (Fase 0).
    const payload = {
      items: items.map((i) => ({ ...i, modifiers: (i.modifiers || []).map((m) => m.label) })),
      total,
      paymentMethod: payAtPickupEff ? "efectivo" : payment,
      deferPayment: defer === true,
      payAtPickup: payAtPickupEff,
      customerName: customerName || "Mostrador",
      // La DB solo admite pickup/delivery: la directa viaja como pickup + flag.
      method: direct ? "pickup" : method,
      direct,
      customerPhone: isDelivery ? deliveryPhoneE164 : (toE164(customerPhone) || undefined),
      customerAddress: isDelivery ? fullAddr : undefined,
      deliveryZoneId: isDelivery && posZonesMode && !posOutOfAreaFlag && posActiveZoneId ? posActiveZoneId : undefined,
      deliveryOutOfArea: isDelivery ? posOutOfAreaFlag : false,
      deliveryManualFee: isDelivery && posOutOfAreaFlag && Number(posManualFee) > 0 ? Number(posManualFee) : undefined,
      giftcardCode: !payAtPickupEff && giftcardAmount > 0 && giftcardCodeValue.trim() ? giftcardCodeValue.trim() : undefined,
      manualDiscount: manualDiscountAmount > 0 && payment !== "fiado"
        ? {
            // Las entradas apiladas se mandan como un único monto (la suma ya
            // calculada acá con la misma regla que el server aplica al $).
            kind: "amount" as const,
            value: manualDiscountAmount,
            reason:
              discountStack.map((d) => d.reason.trim()).filter(Boolean).join(" · ").slice(0, 120) ||
              undefined,
          }
        : undefined,
      notes: notes.trim() || null,
      // "¿Con cuánto paga?" (efectivo, opcional): lo valida el servidor contra
      // el total real. Vacío = no se guarda nada.
      cashAmount: payAtPickupEff ? undefined : cashToSend,
      // Pago combinado: una fila por medio. El server valida la suma contra
      // el total real; si no cierra, la venta sale con medio único.
      payments: payAtPickupEff ? undefined : splitToSend,
      cashBoxId: cashBoxId || selectedCashBoxId || undefined,
      bankAccountId: !payAtPickupEff && payment === "transferencia" ? transferAccountId : undefined,
      // Factura C al contado: el opt-in viaja CON el cobro y la emite el
      // servidor. El QR MP (defer) ya factura desde el webhook.
      ...(useFiscal && !defer
        ? {
            fiscal:
              fiscalReceptorTipo === "cf"
                ? {}
                : {
                    receptorDocTipo: fiscalReceptorTipo === "cuit" ? 80 : 96,
                    receptorDocNro: fiscalReceptorNro.replace(/\D/g, ""),
                    receptorNombre: fiscalReceptorNombre.trim() || undefined,
                    receptorCondIva:
                      fiscalReceptorTipo === "cuit" ? Number(fiscalReceptorCond) || 6 : 5,
                  },
          }
        : {}),
      client_key: newClientKey(),
      occurred_at: new Date().toISOString(),
      // Ajuste post-cierre: el servidor estampa las fechas del cierre elegido
      // y registra el ajuste vinculado en la misma transacción.
      ...(adjustContext?.closingId
        ? {
            adjust_closing_id: adjustContext.closingId,
            adjust_reason: adjustContext.reason || undefined,
          }
        : {}),
    };

    setSaving(true);
    setMsg("");
    setIssuedCodes([]);

    // Camino offline (F2): sin red → encolar + UI optimista con número
    // provisorio. El sync engine (F3) lo envía al reconectar.
    const goOffline = async () => {
      if (!vendorId) {
        setMsg("Sin conexión y sin contexto del comercio: no se puede guardar");
        setSaving(false);
        return;
      }
      // Gate F4: vender offline exige plan verificado dentro del grace period.
      const gate = await checkOfflineAllowed(vendorId);
      if (!gate.allowed) {
        setMsg(offlineDeniedMsg(gate));
        setSaving(false);
        return;
      }
      const prov = nextProvisionalNumber(vendorId);
      // En el payload para que el KDS offline muestre el P-N (el servidor
      // ignora campos desconocidos).
      (payload as any).__provisional = prov;
      const localId = await enqueueOfflineAction({
        vendorId,
        scope: "pos",
        type: "pos_order",
        payload,
      });
      const nowIso = new Date().toISOString();
      // Documentos a imprimir (igual que online: comanda si hay cocina +
      // comprobante si lo pidió). Se encolan y se intentan en listener local.
      const printDocs: { doc: ContingencyKind; kind: "comanda" | "ticket" | "retiro"; payload: Record<string, any> }[] = [];
      // Venta directa: sin comanda (las líneas manuales marcan requires_prep).
      if (needsKitchen && !direct) {
        printDocs.push({
          doc: "COMANDA",
          kind: "comanda",
          payload: { items: payload.items, customerName: payload.customerName },
        });
      }
      if (withReceipt && !isDelivery && !payAtPickupEff) {
        // Venta directa: TICKET completo en todas las verticales.
        const directKind = direct || isRetail;
        const kind = (directKind ? "ticket" : "retiro") as "ticket" | "retiro";
        printDocs.push({
          doc: directKind ? "TICKET" : "RETIRO",
          kind,
          payload: {
            items: payload.items,
            total: payableTotal,
            payment: payload.paymentMethod,
            customerName: payload.customerName,
            method,
          },
        });
      }
      let printedCount = 0;
      const failedDocs: string[] = [];
      for (const d of printDocs) {
        const printId = await printsAdd({
          vendorId,
          orderLocalId: localId,
          doc: d.kind,
          payload: d.payload,
        });
        const items = ((d.payload.items || []) as any[]).map((i) => ({
          qty: Number(i.qty) || 1,
          name: String(i.name || ""),
          price: Number(i.price) || 0,
          iva_rate: parseIvaRate(i.iva_rate) ?? undefined,
          modifiers: Array.isArray(i.modifiers) ? i.modifiers.map((m: any) => String(m)) : [],
          combo_members: Array.isArray(i.comboMembers)
            ? (i.comboMembers as ComboMemberRow[]).map((mm) => (mm.qty > 1 ? `${mm.qty}× ${mm.name}` : mm.name))
            : undefined,
        }));
        const r = await dispatchOfflinePrint(vendorId, {
          kind: d.doc,
          provisional: prov,
          customerName: String(d.payload.customerName || ""),
          items,
          total: Number(d.payload.total ?? 0),
          paymentLabel: OFFLINE_PAYMENT_LABELS[payment] ?? payment,
          cashPct:
            d.doc !== "COMANDA" && payment === "efectivo" && activeCashDiscount > 0
              ? cashResult.cashPct
              : 0,
          cashTotal:
            d.doc !== "COMANDA" && payment === "efectivo" && activeCashDiscount > 0
              ? payableTotal
              : 0,
          // "¿Con cuánto paga?" (efectivo): el ticket offline sale con el vuelto.
          cashAmount:
            d.doc !== "COMANDA" && payment === "efectivo" && cashToSend
              ? cashToSend
              : null,
          // Pago combinado: el ticket offline muestra una línea por medio.
          payments:
            d.doc !== "COMANDA" && payment === "mixto" && splitToSend
              ? splitToSend
              : undefined,
          // Descuento manual (hoy no viajaba: el total ya venía neto pero sin
          // la línea) + excluidos de la base para la trazabilidad del ticket.
          manualDiscount:
            manualDiscountAmount > 0 && payment !== "fiado" ? manualDiscountAmount : undefined,
          manualDiscountExcluded:
            manualExcludedLines.length > 0 && manualDiscountAmount > 0 ? manualExcludedLines : undefined,
          createdAt: Date.now(),
        }).catch(() => ({ printed: false as const }));
        if (r.printed) {
          printedCount++;
          if (printId != null) {
            const { printsPatch } = await import("@/lib/offline-db");
            printsPatch(printId, { printed: true }).catch(() => {});
          }
        } else {
          failedDocs.push(d.doc);
        }
      }
      if (printDocs.length > 0 && printedCount === printDocs.length) {
        await markPrintsDone(vendorId, localId).catch(() => {});
      }
      setRecent((prev) =>
        [{
          id: localId,
          localId,
          total: payableTotal,
          estimated: true,
          pending: true,
          provisional: prov,
          payment_method: payment,
          paid_at: nowIso,
          status: needsKitchen ? "preparing" : "new",
          created_at: nowIso,
          pickup_number: null,
          customer_name: customerName || "Mostrador",
          method,
        }, ...prev].slice(0, 20)
      );
      let offMsg = `📡 Sin conexión: venta P-${prov} guardada en este equipo, se envía al reconectar`;
      if (printDocs.length > 0) {
        offMsg += failedDocs.length === 0
          ? " · 🖨️ impresa local"
          : ` · ⚠️ no salió en local: ${failedDocs.join(" + ")} (en cola para imprimir)`;
      }
      if (useFiscal) offMsg += " · 🧾 sin factura (requiere conexión)";
      setMsg(offMsg);
      clearSaleForm();
    };

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      await goOffline();
      return;
    }

    let res: Response;
    setSessionExpired(false);
    try {
      res = await fetchWithAuthRefresh("/api/vendor/pos/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      // Solo el fallo de conectividad cae al camino offline; cualquier otro
      // error mantiene el comportamiento anterior.
      if (isNetworkError(e)) {
        await goOffline();
        return;
      }
      setMsg("No se pudo registrar el pedido");
      setSaving(false);
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!data.ok) {
      // 401 definitivo (el auto-refresh ya intentó renovar y no pudo): la
      // venta no se pierde — queda en el borrador local de 24h.
      if (res.status === 401 || data.error === "No autenticado") {
        setSessionExpired(true);
        setMsg("⚠️ Tu sesión expiró — iniciá sesión de nuevo para cobrar");
      } else {
        setMsg(data.error || "No se pudo registrar el pedido");
      }
      setSaving(false);
      return;
    }

    // Pago diferido (QR MP): la venta queda pendiente. Se abre el modal QR y
    // la confirmación del pago (webhook) marca como pagada + emite comprobante.
    if (defer) {
      const netTotal = Number(data.order?.total ?? total);
      setQrOrderId(data.orderId as string);
      setQrAmount(netTotal);
      setQrOpen(true);
      setSaving(false);
      return;
    }

    // El servidor recalcula el descuento en efectivo (pos/order): el total
    // cobrado real viene en data.order.total.
    const netTotal = Number(data.order?.total ?? total);
    // "¿Con cuánto paga?" y pago combinado: el vuelto/desglose contra el total
    // REAL (no el estimado del panel). Va dentro de baseMsg para que todos los
    // mensajes de salida lo muestren.
    const splitRows = Array.isArray((data as any)?.payments) ? ((data as any).payments as { method: string; amount: number; tendered?: number | null }[]) : null;
    const tenderMsg = splitRows && splitRows.length > 0
      ? ` · ${splitRows.map((p) => `${p.method} $${Number(p.amount).toLocaleString("es-AR")}`).join(" + ")}`
      : cashToSend && cashToSend >= netTotal - 0.001
        ? ` · abona $${cashToSend.toLocaleString("es-AR")} (vuelto $${Math.max(0, Math.round((cashToSend - netTotal) * 100) / 100).toLocaleString("es-AR")})`
        : "";
    const baseMsg = (payAtPickupEff
      ? `Pedido ${data.order?.pickup_number != null ? `#${data.order.pickup_number} ` : ""}armado · ⏳ cobrar al retirar $${netTotal.toLocaleString("es-AR")}`
      : direct
      ? `Venta registrada $${netTotal.toLocaleString("es-AR")}${withReceipt ? " · comprobante" : ""}`
      : isDelivery
      ? "Pedido a domicilio registrado"
      : `Cobrado $${netTotal.toLocaleString("es-AR")}${withReceipt ? (isRetail ? " · comprobante" : " · comprobante de retiro") : ""}`) + tenderMsg
      + (adjustContext?.closingId ? " · 🧾 Cargada en el cierre ajustado" : "");

    // /api/print responde 200 aunque el trabajo falle (ok:false en el body):
    // hay que leerlo, si no una comanda fallida pasa en silencio y sale
    // solo el retiro. Devuelve el error o null si salió/omitió. Los errores
    // técnicos se traducen a lenguaje operativo (P0 impresión).
    const checkPrintRes = async (p: Promise<Response>, docName: string): Promise<string | null> => {
      try {
        const r = await p;
        const d = await r.json().catch(() => ({} as any));
        if (d && (d.ok || d.skipped)) return null;
        return `${docName} no salió: ${describePrintError(d?.error || "error de impresión")}`;
      } catch {
        return `${docName} no salió: ${describePrintError("Failed to fetch")}`;
      }
    };
    // Venta directa: ticket completo en todas las verticales (sin cartel
    // grande ni talones). No-directa: retail = ticket COMPROBANTE, gastro =
    // comanda si requiere cocina y recién al terminar el stub de retiro
    // (evita dos trabajos concurrentes a la impresora).
    const saleDocName = direct || isRetail ? "El comprobante" : "El comprobante de retiro";
    const printSaleDoc = async (): Promise<string | null> => {
      if (withReceipt && !isDelivery && !payAtPickupEff) {
        return checkPrintRes(
          fetch("/api/print", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orderId: data.orderId, type: direct || isRetail ? "ticket" : "retiro", ...(direct ? { direct: true } : {}) }),
          }),
          saleDocName
        );
      }
      return null;
    };
    // Comanda de cocina: sale al instante siempre (la cocina no espera al CAE).
    // El ticket al cliente sale después: junto al CAE si hay fiscal, o
    // encadenado a la comanda como antes si no hay.
    const wantFiscalTicket = useFiscal && data.orderId && withReceipt && !isDelivery;
    let comandaError: string | null = null;
    // Venta directa: sin comanda (no hay pedido ni cocina que avisar).
    if (needsKitchen && !direct) {
      const comandaP = checkPrintRes(
        fetch("/api/print", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId: data.orderId, type: "comanda" }),
        }),
        "La comanda"
      );
      if (!wantFiscalTicket) {
        comandaP
          .then(async (cerr) => {
            const serr = await printSaleDoc();
            const errs = [cerr, serr].filter(Boolean).join(" · ");
            if (errs) setMsg(`${baseMsg} · ⚠️ ${errs}`);
          })
          .catch(() => {});
      } else {
        // Con fiscal el msg lo arma el flujo del CAE (abajo): solo se guarda
        // el error para incluirlo ahí.
        comandaP.then((cerr) => { comandaError = cerr; }).catch(() => {});
      }
    }
    const comandaSuffix = () => (comandaError ? ` · ⚠️ ${comandaError}` : "");
    setMsg(baseMsg);
    // El ajuste ya quedó registrado junto con la venta: se limpia el contexto
    // (la banda ámbar desaparece) y la modalidad vuelve a la de por defecto
    // (directa) para la próxima venta.
    if (adjustContext?.closingId) {
      onAdjustDone?.();
      setMethod("direct");
    }
    setCatalogVersion((v) => v + 1);
    clearSaleForm();
    setFiscalPrintId(null);

    // La Factura C la emitió el servidor dentro del cobro: acá solo mostramos
    // el CAE y reimprimimos el ticket con el bloque fiscal. No hay segundo
    // fetch: si el navegador se cierra, la venta ya quedó facturada.
    const wantFiscal = useFiscal && !!data.orderId && !defer;
    if (wantFiscal) {
      const fiscalOrderId = data.orderId as string;
      const fdata = (data as any)?.fiscal;
      if (fdata?.ok && fdata.invoice) {
        const inv = fdata.invoice;
        const fiscalMsg =
          `${baseMsg} · 🧾 Factura C ${String(inv.punto_venta).padStart(4, "0")}-${String(inv.cbte_nro).padStart(8, "0")} (CAE …${String(inv.cae).slice(-4)})`;
        if (wantFiscalTicket) {
          const ticketErr = await checkPrintRes(
            fetch("/api/print", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orderId: fiscalOrderId, type: "ticket", ...(direct ? { direct: true } : {}) }),
            }),
            "El ticket fiscal"
          );
          if (!ticketErr) setMsg(`${fiscalMsg}${comandaSuffix()} · 🖨️ Impreso ✓`);
          else {
            setMsg(`${fiscalMsg}${comandaSuffix()} · ⚠️ ${ticketErr}`);
            setFiscalPrintId(fiscalOrderId);
          }
        } else {
          setMsg(`${fiscalMsg}${comandaSuffix()}`);
        }
      } else {
        const detail = fdata?.error
          ? ` ${fdata.error}${fdata.hint ? ` 💡 ${fdata.hint}` : ""}`
          : " ARCA tardó demasiado";
        setMsg(`${baseMsg}${comandaSuffix()} · ⚠️ Cobrado sin fiscal:${detail} (reintentá desde el detalle del pedido)`);
        if (wantFiscalTicket) {
          printSaleDoc().then((serr) => {
            if (serr) setMsg((m) => `${m} · ⚠️ ${serr}`);
          }).catch(() => {});
        }
        setFiscalPrintId(fiscalOrderId);
      }
    } else if (!needsKitchen || direct) {
      // Sin cocina: directo. Venta directa con cocina: tampoco hay comanda
      // (no hay pedido en cocina que avisar), el comprobante sale directo.
      // No-directa con cocina ya salió encadenada arriba: no llega acá.
      printSaleDoc().then((serr) => {
        if (serr) setMsg(`${baseMsg} · ⚠️ ${serr}`);
      }).catch(() => {});
    }
    // Pantalla de éxito (opt-in): el toast de siempre sigue igual, esto se
    // muestra encima con el número de venta, vuelto y comprobante.
    if (successEnabled && data.orderId && !payAtPickupEff) {
      const fOk = (data as any)?.fiscal?.ok && (data as any)?.fiscal?.invoice;
      const methodKey = String(data.order?.payment_method ?? payment);
      const methodLabel =
        splitRows && splitRows.length > 0
          ? splitRows.map((p) => `${PAYMENT_OPTIONS.find((o) => o.key === p.method)?.label || p.method} $${Number(p.amount).toLocaleString("es-AR")}`).join(" + ")
          : PAYMENT_OPTIONS.find((o) => o.key === methodKey)?.label || methodKey;
      setSuccessData({
        orderId: String(data.orderId),
        orderNumber: data.order?.order_number ? String(data.order.order_number) : null,
        total: netTotal,
        paymentLabel: methodLabel,
        cashAmount: !splitRows?.length && methodKey === "efectivo" && cashToSend ? cashToSend : null,
        invoice: fOk
          ? {
              punto_venta: (data as any).fiscal.invoice.punto_venta,
              cbte_nro: (data as any).fiscal.invoice.cbte_nro,
              cae: (data as any).fiscal.invoice.cae,
            }
          : null,
        customerPhone: (data.order as any)?.customer_phone ?? null,
        storeName: (data as any)?.store?.name ?? storeBrand?.name ?? null,
        isRetail,
        isDirect: direct,
      });
    }
    setRecent((prev) =>
      [{ id: data.orderId, total: Number(data.order?.total ?? total), payment_method: data.order?.payment_method ?? payment, paid_at: data.order?.paid_at ?? new Date().toISOString(), status: data.order?.status ?? (direct ? "completed" : "preparing"), created_at: data.order?.created_at ?? new Date().toISOString(), pickup_number: data.order?.pickup_number ?? null, method: data.order?.method ?? (direct ? "pickup" : method) }, ...prev].slice(0, 20)
    );
    // Códigos de giftcards emitidos en esta venta (F2) + marca para el mensaje.
    if (Array.isArray((data as any)?.giftcardIssued) && (data as any).giftcardIssued.length > 0) {
      setIssuedCodes(
        (data as any).giftcardIssued
          .filter((g: any) => g && g.code)
          .map((g: any) => ({ id: String(g.id || ""), code: String(g.code), amount: Math.round(Number(g.amount) || 0) }))
      );
      const st = (data as any)?.store;
      if (st && st.name) setStoreBrand({ name: String(st.name), logo: st.logo != null ? String(st.logo) : null });
    }
  }

  // El cliente no quiere esperar más en el mostrador: convertir el pedido a domicilio.
  async function convertToDelivery(orderId: string) {
    // Celular válido (misma regla que el checkout): es el que recibe los WA.
    const convertPhoneE164 = toE164(convertPhone);
    if (!convertPhoneE164) {
      setMsg("Ingresá un celular válido del cliente (ej: 11 5555 1234)");
      return;
    }
    setConverting(true);
    setMsg("");
    try {
      const cAddr = convertAddress.trim();
      const cRef = convertReferences.trim();
      const cFull = cAddr && cRef ? `${cAddr} — Ref: ${cRef}` : cAddr || cRef || null;
      const cOut = posZonesMode ? convertZoneId === "__OUT__" : convertOutOfArea;
      const cZone = posZonesMode && !cOut ? convertZoneId || deliveryZones[0]?.id || null : null;
      const res = await fetch(`/api/vendor/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method: "delivery",
          customer_phone: convertPhoneE164,
          customer_address: cFull,
          delivery_zone_id: cZone,
          delivery_out_of_area: cOut,
          delivery_manual_fee: cOut && Number(convertManualFee) > 0 ? Number(convertManualFee) : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        setMsg(data.error || "No se pudo convertir a domicilio");
      } else {
        const newTotal = Number((data.order as any)?.total);
        setRecent((prev) =>
          prev.map((o) =>
            o.id === orderId
              ? { ...o, method: "delivery", total: Number.isFinite(newTotal) ? newTotal : o.total }
              : o
          )
        );
        setConvertOrderId(null);
        setConvertPhone("");
        setConvertAddress("");
        setConvertReferences("");
        setConvertZoneId("");
        setConvertOutOfArea(false);
        setConvertManualFee("");
        setMsg(
          Number.isFinite(newTotal)
            ? `Pedido convertido a domicilio · nuevo total $${newTotal.toLocaleString("es-AR")}`
            : "Pedido convertido a envío a domicilio"
        );
      }
    } catch {
      setMsg("Error de conexión al convertir");
    } finally {
      setConverting(false);
    }
  }

  // Al sincronizar (F3), las ventas pendientes se reemplazan por los datos
  // reales del servidor (Nro. definitivo, total recalculado). Los localIds
  // descartados desde el visor de conflictos (F4) se eliminan del listado.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent)?.detail as
        | {
            mappings?: Record<string, { orderId: string; pickup_number?: number | null; total?: number | null; order?: any }>;
            syncedLocalIds?: string[];
          }
        | undefined;
      const mappings = detail?.mappings ?? {};
      const synced = new Set(detail?.syncedLocalIds ?? []);
      if (Object.keys(mappings).length === 0 && synced.size === 0) return;
      setRecent((prev) =>
        prev
          .filter((o) => {
            if (!o.localId || !synced.has(o.localId)) return true;
            // Sincronizado con pedido real → se reemplaza abajo; descartado
            // (sin mapping) → se elimina del listado.
            return !!mappings[o.localId]?.orderId;
          })
          .map((o) => {
            if (!o.localId) return o;
            const m = mappings[o.localId];
            if (!m?.orderId) return o;
            const ord = m.order as any | undefined;
            return {
              ...o,
              id: m.orderId,
              pending: false,
              estimated: false,
              provisional: null,
              total: Number(m.total ?? ord?.total ?? o.total),
              payment_method: ord?.payment_method ?? o.payment_method,
              paid_at: ord?.paid_at ?? o.paid_at,
              status: ord?.status ?? o.status,
              created_at: ord?.created_at ?? o.created_at,
              pickup_number: m.pickup_number ?? ord?.pickup_number ?? null,
              method: ord?.method ?? o.method,
            };
          })
      );
    };
    window.addEventListener(SYNC_COMPLETED_EVENT, handler);
    return () => window.removeEventListener(SYNC_COMPLETED_EVENT, handler);
  }, []);

  // Callback ESTABLE para la tarjeta memoizada: si cada render pasara una
  // función nueva, el memo de ProductPickCard no serviría y con catálogos
  // grandes se volvería a dibujar todo en cada tecla.
  // ⚠️ ESTOS HOOKS VAN ANTES del `if (loading) return`. Si se llaman recién
  // cuando cargó, el primer render tiene menos hooks que el segundo y React
  // revienta con "Rendered more hooks than during the previous render"
  // → TabErrorBoundary muestra "Error en la pestaña «pos»" y no dibuja el
  // Mostrador (pasó en el deploy del 04-12-2026).
  const addRef = useRef(add);
  addRef.current = add;
  const pickProduct = useCallback((p: Product) => {
    if (p.available === false || Number(p.price) === 0) return;
    if (Array.isArray((p as any).presentations) && (p as any).presentations.length > 0) {
      setPresPicker(p);
      return;
    }
    addRef.current(p);
  }, []);

  if (loading) return <p className="text-sm text-muted-foreground">Cargando mostrador...</p>;

  // Agregar desde la búsqueda por nombre inline (POS). Mismo camino estable
  // que las tarjetas (`pickProduct`: variantes/combos/mods/presentaciones) y
  // devuelve el foco al buscador para el próximo escaneo.
  function pickFromSearch(p: PosSearchProduct) {
    pickProduct(p as unknown as Product);
    setQuery("");
    setPosSearchHighlight(-1);
    searchRef.current?.focus();
  }

  // Catálogo en tarjetas (vista clásica). En POS se reemplaza por la referencia
  // de teclas rápidas, pero el buscador/escáner/alta rápida se mantienen.
  const catalogCards = (
    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2">
      {/* Solo la página visible: buscar/filtrar/escanea operan sobre `filtered`
          COMPLETO (memoria), nunca sobre lo dibujado. */}
      {filtered.slice(0, visibleCount).map((p) => (
        <ProductPickCard
          key={p.id}
          product={p}
          hasModifiers={(modifiersMap[p.id] || []).length > 0}
          isCombo={(comboMap[p.id] || []).length > 0}
          comboMembers={comboMap[p.id]}
          vertical={vendorVertical}
          disabled={p.available === false || Number(p.price) === 0}
          disabledLabel={Number(p.price) === 0 ? "Sin precio" : "Agotado"}
          onAdd={pickProduct}
        />
      ))}
      {filtered.length === 0 && <p className="text-xs text-muted-foreground col-span-full text-center py-6">Sin productos</p>}
      {filtered.length > visibleCount && (
        <div className="col-span-full flex flex-col items-center gap-1 pt-1">
          <button
            type="button"
            onClick={() => setVisibleCount((v) => v + CATALOG_PAGE)}
            className="w-full max-w-xs rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-semibold text-primary hover:border-primary"
          >
            Ver {Math.min(CATALOG_PAGE, filtered.length - visibleCount)} más
          </button>
          <p className="text-[11px] text-muted-foreground">
            Mostrando {Math.min(visibleCount, filtered.length)} de {filtered.length} productos
          </p>
        </div>
      )}
      {filtered.length > 0 && filtered.length <= visibleCount && (query.trim() || activeCat) && (
        <p className="col-span-full text-center text-[11px] text-muted-foreground pt-1">
          {filtered.length} {filtered.length === 1 ? "resultado" : "resultados"}
        </p>
      )}
    </div>
  );

  // Buscador (compartido): en clásico va pegado arriba del catálogo; en POS
  // se monta sobre el ticket, arriba de todo el panel (como el prototipo).
  const posSearchBar = (
      <div className="sticky top-24 z-30 -mx-4 px-4 py-2 bg-background sm:static sm:mx-0 sm:px-0 sm:py-0">
        <div className="flex gap-1.5">
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              // POS + resultados por nombre: ↑/↓/Enter/Esc operan sobre la lista.
              // Un código "duro" (SKU / etiqueta) tiene prioridad y agrega directo.
              if (posMode && query.trim() && posSearchRows.length > 0 && !isExactCodeQuery(query)) {
                // Solo frenar las flechas y Escape; Enter se deja pasar para no
                // romper el teclado virtual en móvil.
                const handledKey = ["ArrowDown", "ArrowUp", "Escape"].includes(e.key);
                if (handledKey) e.preventDefault();
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  setPosSearchHighlight((h) => {
                    const n = posSearchRows.length;
                    const cur = h < 0 ? -1 : h;
                    const next = e.key === "ArrowDown" ? cur + 1 : cur - 1;
                    if (next < 0) return n - 1;
                    if (next > n - 1) return 0;
                    return next;
                  });
                  return;
                }
                if (e.key === "Escape") {
                  setQuery("");
                  setPosSearchHighlight(-1);
                  return;
                }
                if (e.key === "Enter") {
                  const row = posSearchRows[Math.min(Math.max(posSearchHighlight, 0), posSearchRows.length - 1)];
                  if (row) pickFromSearch(row);
                  return;
                }
                return;
              }
              if (e.key === "Enter") submitCodeSearch();
            }}
            placeholder="Escaneá el código o buscá por nombre…"
            className="flex-1 min-w-0 h-10 px-3 text-sm rounded-xl border border-input bg-background"
          />
          <button
            type="button"
            onClick={submitCodeSearch}
            className="h-10 w-11 flex-shrink-0 rounded-xl border border-border bg-card hover:bg-accent"
            title="Agregar producto seleccionado"
            aria-label="Agregar producto"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => setWeighOpen(true)}
            className="h-10 w-11 flex-shrink-0 rounded-xl border border-border bg-card text-lg hover:border-primary"
            title="Pesar con balanza (tecla Alt)"
            aria-label="Pesar con balanza"
          >
            ⚖️
          </button>
          <button
            type="button"
            onClick={startScan}
            className="h-10 w-11 flex-shrink-0 rounded-xl border border-border bg-card text-lg hover:border-primary"
            title="Escanear código de barras con la cámara"
            aria-label="Escanear código de barras"
          >
            📷
          </button>
        </div>
        {scanError && <p className="text-[11px] text-amber-700 pt-1">{scanError}</p>}
        {qcOpen && (
          <div className="mt-2 rounded-xl border border-primary/40 bg-card p-2.5 space-y-2">
            <p className="text-xs font-semibold">＋ Crear producto y agregarlo a la venta</p>
            <input
              type="text"
              value={qcName}
              onChange={(e) => setQcName(e.target.value)}
              placeholder="Nombre del producto"
              className="w-full h-9 px-3 text-xs rounded-lg border border-input bg-background"
            />
            <div className="flex gap-1.5">
              <input
                type="number"
                inputMode="decimal"
                min="0"
                value={qcPrice}
                onChange={(e) => setQcPrice(e.target.value)}
                placeholder={qcUnit === "kg" ? "$ por kilo" : "$ precio"}
                className="flex-1 min-w-0 h-9 px-3 text-xs rounded-lg border border-input bg-background"
              />
              <select
                value={qcUnit}
                onChange={(e) => setQcUnit(e.target.value as "unidad" | "kg")}
                className="h-9 px-2 text-xs rounded-lg border border-input bg-background"
              >
                <option value="unidad">Unidad</option>
                <option value="kg">Por peso</option>
              </select>
            </div>
            {qcUnit === "kg" && (
              <div className="space-y-1">
                <input
                  type="text"
                  value={qcScalePlu}
                  onChange={(e) => setQcScalePlu(e.target.value.trim())}
                  placeholder="PLU de balanza (opcional)"
                  className="w-full h-9 px-3 text-xs rounded-lg border border-input bg-background font-mono"
                />
                {qcLabelKg && qcLabelKg > 0 && (
                  <p className="text-[11px] text-green-700 dark:text-green-400">
                    🏷️ Etiqueta leída: {fmtScaleKg(qcLabelKg)} — se agrega con ese peso.
                  </p>
                )}
              </div>
            )}
            {qcSku && <p className="text-[11px] text-muted-foreground">Código: {qcSku}</p>}
            {(qcLookupMsg || qcRemotePhoto) && (
              <p className="text-[11px] text-muted-foreground">
                {qcRemotePhoto ? "Foto sugerida: se descarga al guardar ✓ · " : ""}{qcLookupMsg}
              </p>
            )}
            {qcMsg && <p className="text-[11px] text-amber-700">{qcMsg}</p>}
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={saveQuickCreate}
                disabled={qcSaving}
                className="flex-1 h-9 rounded-lg bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-50"
              >
                {qcSaving ? "Guardando…" : "Guardar y agregar"}
              </button>
              <button
                type="button"
                onClick={() => setQcOpen(false)}
                className="h-9 px-3 rounded-lg bg-muted text-xs font-medium"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
        {!posMode && categories.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto pb-1 pt-2 scrollbar-hide">
            <button
              onClick={() => setActiveCat(null)}
              className={`flex-shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                activeCat === null ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
            >
              Todos
            </button>
            {categories.map((c) => (
              <button
                key={c.key}
                onClick={() => setActiveCat(activeCat === c.key ? null : c.key)}
                className={`flex-shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeCat === c.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
        {!posMode && products.length > 0 && !products.some((p) => (p as any).unit === "kg") && (
          <p className="text-[11px] text-muted-foreground">
            Tip: marcá productos “Por peso” en el Catálogo para pesar con balanza o cargar kilos acá.
          </p>
        )}
      </div>
    );
  const posCommandSlot = (
    <>
      {/* Con el tab en otra pestaña el dashboard deja el Mostrador montado
          pero oculto: no dibujamos el catálogo así no queda vivo atrás (con
          paginación ya no pesa, pero esto lo deja en cero). */}
      {!active ? null
        : posMode
          ? query.trim()
            ? (
              <PosProductSearch
                query={query.trim()}
                rows={posSearchRows}
                total={posSearchAll.length}
                variantsMap={variantsMap}
                selectedIndex={posSearchRows.length === 0 ? -1 : Math.min(Math.max(posSearchHighlight, 0), posSearchRows.length - 1)}
                onPick={pickFromSearch}
                onHighlight={setPosSearchHighlight}
              />
            )
            : null
          : catalogCards}
      {scanning && (
        <div className="fixed inset-0 z-[70] bg-black/80 flex flex-col items-center justify-center gap-3 p-4" onClick={stopScan}>
          <p className="text-white text-sm font-medium">Apuntá al código de barras</p>
          <video ref={scanVideoRef} playsInline muted className="w-full max-w-sm rounded-xl bg-black aspect-[3/4] object-cover" />
          <Button type="button" variant="outline" onClick={stopScan}>
            Cancelar
          </Button>
        </div>
      )}
    </>
  );
  const productsGrid = (
    <div className="space-y-2">
      {posSearchBar}
      {posCommandSlot}
    </div>
  );

  // Cuerpo del pedido (scrolleable): líneas + avanzado + modalidad +
  // cliente + pago. El pie (totales + Cobrar) va fijo abajo.
  // Campos de cliente + entrega (fragmento compartido: inline en mobile,
  // modal de modalidad en desktop). Usa los mismos estados en ambos lados.
  const saleDetailsFields = (
    <>
        {/* Cliente: buscador directo (vacío = consumidor final) + detalles plegables */}
        <div className="rounded-xl border border-border">
          <button
            type="button"
            onClick={() => setClientOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted/50 rounded-t-xl"
            aria-expanded={clientOpen}
          >
            <span className="truncate">
              👤 {customerName.trim() || customerPhone.trim()
                ? `${customerName.trim() || "Cliente"}${customerPhone.trim() ? ` · ${customerPhone.trim()}` : ""}`
                : "Cliente: Consumidor final"}
            </span>
            <span className="flex-shrink-0">{clientOpen ? "▾" : "▸"}</span>
          </button>
          <div className="px-2 pt-2">
            <CustomerPicker
              query={customerQuery}
              onQueryChange={onCustomerQueryChange}
              onSelect={chooseLookupCustomer}
              onEnterKey={commitDirectCustomer}
              placeholder={method === "delivery" ? "🔍 Teléfono o nombre del cliente *" : "🔍 Consumidor final — buscar cliente…"}
            />
          </div>
          {clientOpen && (
            <div className="space-y-2 px-2 pb-2 pt-2">
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Nombre del cliente (opcional)"
                  data-space-writes="1"
                  className="flex-1 min-w-0 h-9 px-3 text-xs rounded-lg border border-input bg-background"
                />
                {(customerName.trim() || customerPhone.trim()) && (
                  <button
                    type="button"
                    onClick={clearCustomer}
                    title="Volver a consumidor final"
                    className="h-9 px-2.5 rounded-lg bg-muted hover:bg-accent text-xs font-medium text-muted-foreground flex-shrink-0"
                  >
                    ✕
                  </button>
                )}
              </div>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                data-space-writes="1"
                placeholder={isRetail ? "📝 Notas de la venta (ej: bolsa extra, envolver para regalo)" : "📝 Instrucciones especiales (ej: sin cebolla, extra picante, cortar al medio)"}
                className="w-full h-9 px-3 text-xs rounded-lg border border-input bg-background"
              />
              {method === "delivery" && (
                <>
                  {posZonesMode ? (
                    <select
                      value={posZoneOut ? "__OUT__" : posActiveZoneId}
                      onChange={(e) => setPosZoneId(e.target.value)}
                      className="w-full h-9 px-2 text-xs rounded-lg border border-input bg-background"
                    >
                      {deliveryZones.map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.name} — ${Number(z.fee).toLocaleString("es-AR")}
                        </option>
                      ))}
                      <option value="__OUT__">Otra zona (monto manual)</option>
                    </select>
                  ) : (
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPosOutOfArea(false)}
                        className={`rounded-lg py-1.5 text-[11px] font-medium border transition-colors ${
                          !posOutOfArea ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"
                        }`}
                      >
                        Dentro{deliveryAreaText ? ` (${deliveryAreaText.slice(0, 24)}${deliveryAreaText.length > 24 ? "…" : ""})` : ""}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPosOutOfArea(true)}
                        className={`rounded-lg py-1.5 text-[11px] font-medium border transition-colors ${
                          posOutOfArea ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"
                        }`}
                      >
                        Fuera de zona
                      </button>
                    </div>
                  )}
                  {posOutOfAreaFlag && (
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      value={posManualFee}
                      onChange={(e) => setPosManualFee(e.target.value)}
                      placeholder={`Monto del envío $ (vacío = provisorio $${Number(deliveryBaseFee || 0).toLocaleString("es-AR")})`}
                      className="w-full h-9 px-3 text-xs rounded-lg border border-input bg-background"
                    />
                  )}
                  <input
                    ref={addrRef}
                    type="text"
                    value={customerAddress}
                    onChange={(e) => setCustomerAddress(e.target.value)}
                    placeholder="Dirección de entrega"
                    data-space-writes="1"
                    className="w-full h-9 px-3 text-xs rounded-lg border border-input bg-background"
                  />
                  <input
                    type="text"
                    value={posReferences}
                    onChange={(e) => setPosReferences(e.target.value)}
                    placeholder="Referencias (opcional: casa verde, portón…)"
                    data-space-writes="1"
                    className="w-full h-9 px-3 text-xs rounded-lg border border-input bg-background"
                  />
                </>
              )}
            </div>
          )}
        </div>
    </>
  );

  const orderBody = (
    <>
      <div className="space-y-1.5">
      <div className={method === "direct" ? "" : "sm:hidden"}>{saleDetailsFields}</div>
        {items.length === 0 && <p className="text-xs text-muted-foreground text-center py-6">Tocá productos para armar el pedido</p>}
        {items.map((i) => (
          <div
            key={lineKey(i.product_id, i.variant_id, i.modifiers, i._sig)}
            className={`flex items-center gap-2 text-sm rounded-lg transition-colors ${
              i.unit === "kg" && flashKgKey === lineKey(i.product_id, i.variant_id, i.modifiers, i._sig)
                ? "bg-primary/10 outline outline-2 outline-primary/40"
                : ""
            }`}
          >
            <span className="flex-1 min-w-0 line-clamp-2 break-words">
              {i.name}
              {i.label && (
                <span
                  className="ml-1 rounded bg-emerald-100 px-1 text-[10px] text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                  title="Leída de la etiqueta de la balanza"
                >
                  🏷️
                </span>
              )}
              {i.unit === "kg" && (
                <span className="ml-1 rounded bg-muted px-1 text-[10px] text-muted-foreground">$/kg</span>
              )}
              {i.unit !== "kg" && ((i.comboMembers || []).length > 0 || (comboMap[i.product_id] || []).length > 0) && (
                <span className="block text-[10px] text-violet-700 break-words">
                  🧩 {((i.comboMembers || []).length > 0
                    ? (i.comboMembers || []).map((mm) => (mm.qty > 1 ? `${mm.qty}× ${mm.name}` : mm.name)).join(" + ")
                    : (comboMap[i.product_id] || []).map((c) => (c.qty > 1 ? `${c.qty}× ${c.name}` : c.name)).join(" + "))}
                </span>
              )}
              {(i.modifiers || []).length > 0 && (
                <span className="block text-[10px] text-muted-foreground truncate">
                  {(i.modifiers || []).map((m) => m.label).join(", ")}
                </span>
              )}
            </span>
            {i.unit === "kg" ? (
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.001"
                  data-kg-line={lineKey(i.product_id, i.variant_id, i.modifiers, i._sig)}
                  value={i.qty}
                  onChange={(e) => setLineKg(lineKey(i.product_id, i.variant_id, i.modifiers, i._sig), Number(e.target.value))}
                  ref={(el) => {
                    const k = lineKey(i.product_id, i.variant_id, i.modifiers, i._sig);
                    if (focusKgKey === k && el) {
                      el.focus();
                      el.select();
                      setFocusKgKey(null);
                    }
                  }}
                  className="w-20 h-9 px-1 text-xs text-center tabular-nums rounded-md border border-input bg-background"
                  aria-label={`Peso en kilos de ${i.name}`}
                />
                <span className="text-[10px] text-muted-foreground">kg</span>
                <button
                  type="button"
                  onClick={() => readScaleInto(lineKey(i.product_id, i.variant_id, i.modifiers, i._sig))}
                  disabled={scaleReading}
                  className="h-9 px-2 rounded-md bg-primary/10 text-primary hover:bg-primary/20 text-xs font-semibold whitespace-nowrap"
                  title="Leer peso de la balanza (Chrome en PC)"
                >
                  {scaleReading ? "Leyendo…" : "Pesar"}
                </button>
                <button
                  type="button"
                  onClick={() => removeLine(lineKey(i.product_id, i.variant_id, i.modifiers, i._sig))}
                  className="h-9 w-7 rounded-md text-muted-foreground hover:text-red-600 hover:bg-red-50 text-sm"
                  title={`Quitar ${i.name}`}
                  aria-label={`Quitar ${i.name}`}
                >
                  ×
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <button onClick={() => changeQty(lineKey(i.product_id, i.variant_id, i.modifiers, i._sig), -1)} className="h-6 w-6 rounded-md bg-muted hover:bg-accent">−</button>
                <span className="w-5 text-center tabular-nums">{i.qty}</span>
                <button onClick={() => changeQty(lineKey(i.product_id, i.variant_id, i.modifiers, i._sig), 1)} className="h-6 w-6 rounded-md bg-muted hover:bg-accent">+</button>
                <button
                  type="button"
                  onClick={() => removeLine(lineKey(i.product_id, i.variant_id, i.modifiers, i._sig))}
                  className="h-6 w-6 rounded-md text-muted-foreground hover:text-red-600 hover:bg-red-50 text-sm"
                  title={`Quitar ${i.name}`}
                  aria-label={`Quitar ${i.name}`}
                >
                  ×
                </button>
              </div>
            )}
            <span className="w-16 text-right tabular-nums">${(Math.round(i.price * i.qty * 100) / 100).toLocaleString("es-AR")}</span>
          </div>
        ))}
      </div>

      {/* (Eliminado: el bloque "Más opciones" / ruedita ya no se usa; monto manual y fiscal están en el footer.) */}

      <div className="mt-3 space-y-2 pt-3 border-t border-border">
        {/* Modalidad de venta movida al footer (cobro) para quedar fija arriba del botón Cobrar. */}

        {/* Desktop: resumen de los datos + editar (los campos viven en el modal) */}
        {(method === "pickup" || method === "delivery") && (
          <button
            type="button"
            onClick={() => setMethodModal(method)}
            className="hidden sm:flex w-full items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-xs text-muted-foreground hover:border-primary"
          >
            <span className="truncate">
              {method === "delivery" ? "🛵" : "🛍️"}{" "}
              {customerName.trim() || customerPhone.trim()
                ? `${customerName.trim() || "Cliente"}${customerPhone.trim() ? ` · ${customerPhone.trim()}` : ""}`
                : "Sin datos del cliente"}
              {method === "delivery" && customerAddress.trim() ? ` · ${customerAddress.trim()}` : ""}
            </span>
            <span className="flex-shrink-0">✎</span>
          </button>
        )}

        {/* Mobile: campos inline. En desktop van en el modal de modalidad. */}

        {/* Modalidad de pago movida al footer (cobro). */}

        {/* Fin del cuerpo: el pie (totales + Cobrar) va fijo abajo. */}
        </div>
      </>
    );

    // Paneles de descuento/monto manual para la columna izquierda en POS
    // (abajo de las teclas, como el prototipo). En clásico quedan en el pie.
    const discountPanelPos = (posMode || discountOpen) && (
      <div id="pos-descuento" className="rounded-xl border border-[var(--ts-warning)]/40 bg-[var(--ts-warning)]/10 p-2">
        {posMode ? (
          <p className="mb-1 text-[11px] font-semibold text-[var(--ts-warning)]">
            🏷️ Descuento — se aplica al total ($ o % y motivo)
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setDiscountOpen((v) => !v)}
            className="mb-1 flex w-full items-center justify-between gap-2 text-left text-[11px] font-semibold text-[var(--ts-warning)]"
          >
            🏷️ Descuento — se aplica al total ($ o % y motivo)
            <span aria-hidden>{discountOpen ? "▲" : "▼"}</span>
          </button>
        )}
        <div className="flex gap-1.5">
          <div className="flex rounded-lg border border-input overflow-hidden flex-shrink-0">
            {(["amount", "percent"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setDiscountKind(k)}
                className={`h-9 px-3 text-xs font-semibold ${discountKind === k ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              >
                {k === "amount" ? "$" : "%"}
              </button>
            ))}
          </div>
          <input
            ref={discountValueRef}
            type="number"
            inputMode="decimal"
            min="0"
            value={discountValue}
            onChange={(e) => setDiscountValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              // Enter aplica el descuento como entrada acumulada y vuelve al
              // buscador (mismo ritmo que F4 con el monto manual).
              e.preventDefault();
              if (e.repeat) return;
              applyDiscountEntry();
            }}
            placeholder={discountKind === "percent" ? "%" : "$"}
            className="flex-1 min-w-0 h-8 px-2.5 text-xs rounded-lg border border-input bg-background tabular-nums"
          />
          {(discountValue || discountReason) && (
            <button
              type="button"
              onClick={clearManualDiscount}
              title="Quitar descuento"
              className="h-8 px-2.5 rounded-lg bg-muted hover:bg-accent text-xs font-medium text-muted-foreground flex-shrink-0"
            >
              ✕
            </button>
          )}
        </div>
        {discountReasonOpen || discountReason ? (
          <input
            type="text"
            value={discountReason}
            onChange={(e) => setDiscountReason(e.target.value)}
            placeholder="Motivo (ej: cliente frecuente)"
            maxLength={120}
            className="w-full h-8 px-2.5 text-xs rounded-lg border border-input bg-background mt-1.5"
          />
        ) : (
          <button
            type="button"
            onClick={() => setDiscountReasonOpen(true)}
            className="mt-1 text-[10px] font-medium text-muted-foreground underline-offset-2 hover:underline"
          >
            ＋ motivo (opcional)
          </button>
        )}
        {discountEntries.length > 0 && (
          <div className="mt-1.5 space-y-1">
            {discountEntries.map((d, idx) => (
              <div
                key={d.id}
                className="flex items-center justify-between gap-2 rounded-md bg-background/70 px-2 py-1 text-[11px]"
              >
                <span className="min-w-0 truncate">
                  <span className="font-semibold">{idx + 1}.</span>{" "}
                  {d.kind === "percent" ? `${d.value}%` : `$${d.value.toLocaleString("es-AR")}`}
                  {d.reason ? ` · ${d.reason}` : ""}
                </span>
                <button
                  type="button"
                  aria-label={`Quitar descuento ${idx + 1}`}
                  title="Quitar"
                  onClick={() => setDiscountEntries((prev) => prev.filter((x) => x.id !== d.id))}
                  className="flex-shrink-0 text-muted-foreground hover:text-red-600"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
        {manualExcludedLines.length > 0 && (
          <p className="text-[11px] text-muted-foreground mt-1">
            Excluido del descuento manual: {manualExcludedLines.map((x) => x.name).join(", ")} (−${manualExcludedBase.toLocaleString("es-AR")} fuera de la base)
          </p>
        )}
        {payment === "fiado" && discountValNum > 0 && (
          <p className="text-[11px] text-amber-700">📓 El descuento manual no aplica al fiado.</p>
        )}
      </div>
    );
    const manualPanelPos = (posMode || manualOpen) && (
      <div className="rounded-xl border border-[var(--color-primary)]/40 bg-[var(--color-primary)]/10 p-2">
        {posMode ? (
          <p className="mb-1 text-[11px] font-semibold text-[var(--color-primary)]">
            ＋ Monto manual — agrega una línea sin producto
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setManualOpen((v) => !v)}
            className="mb-1 flex w-full items-center justify-between gap-2 text-left text-[11px] font-semibold text-[var(--color-primary)]"
          >
            ＋ Monto manual — agrega una línea sin producto
            <span aria-hidden>{manualOpen ? "▲" : "▼"}</span>
          </button>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={manualNameRef}
            type="text"
            value={manualName}
            onChange={(e) => setManualName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (e.repeat) return;
              // Concepto escrito: el cursor sigue al $ (F4 ya aterriza ahí).
              manualPriceRef.current?.focus();
            }}
            placeholder="Monto manual (ej: Varios)"
            className="flex-1 min-w-[120px] h-8 px-2.5 text-xs rounded-lg border border-input bg-background"
          />
          <input
            ref={manualPriceRef}
            type="number"
            inputMode="decimal"
            min="0"
            value={manualPrice}
            onChange={(e) => {
              setManualPrice(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (e.repeat) return;
              // Enter con monto: agrega la línea y el cursor VUELVE al
              // buscador. El cobro por teclado es F2/F8.
              if (addManualLine()) searchRef.current?.focus();
            }}
            placeholder="$"
            aria-label="Monto manual ($)"
            title="Enter: agregar y volver a escanear · F2: cobrar"
            className="w-20 h-8 px-2 text-xs rounded-lg border border-input bg-background"
          />
          <button
            type="button"
            onClick={addManualLine}
            className="h-8 px-2.5 rounded-lg bg-muted hover:bg-accent text-xs font-medium"
          >
            ＋ Monto
          </button>
          <button
            type="button"
            title="Guardar esta línea como producto del catálogo"
            onClick={() => openQuickCreate({ name: manualName.trim(), price: manualPrice, fromManual: true })}
            disabled={!manualName.trim() && !manualPrice}
            className="h-8 px-2 rounded-lg bg-muted hover:bg-accent text-xs font-medium disabled:opacity-50"
          >
            💾 Grabar
          </button>
        </div>
      </div>
    );

    // Pie fijo: totales + Cobrar siempre visibles (desktop y sheet mobile).
    // Controles del medio de cobro: en clásico viven en el pie; en POS
    // viajan al modal de cobro (el pie solo muestra monto manual y descuento).
    const payControls = (
      <>
              {/* Cobrar al retirar (solo Retiro): se arma sin cobrar; el medio
                  real se define al entregar, desde el detalle del pedido. */}
              {method === "pickup" && !adjustContext?.closingId && (
                <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={payAtPickup}
                    onChange={(e) => {
                      const next = e.target.checked;
                      if (next && giftcardAmount > 0) {
                        setMsg("Quitá la giftcard aplicada: con cobrar al retirar se canjea recién al cobrar.");
                        return;
                      }
                      setPayAtPickup(next);
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-border"
                    aria-label="Cobrar al retirar"
                  />
                  <span>
                    ⏳ <strong>Cobrar al retirar</strong> — el pedido se prepara sin cobrar y se cobra cuando el
                    cliente retire (sin descuento de efectivo).
                  </span>
                </label>
              )}
              {payAtPickupEff && (
                <p className="pt-1 text-[11px] leading-snug text-amber-700">
                  {customerName.trim()
                    ? "Al armar no se cobra: queda pendiente de cobro y el medio real se registra al entregar."
                    : "⚠️ El pedido pendiente requiere el nombre del cliente (cargalo arriba)."}
                </p>
              )}
              {!payAtPickupEff && (<>
              {/* Medios de pago: en el modal se recorren con ←/→ y Enter
                  elige (mismo efecto que el clic). El QR va entre
                  Transferencia y Tarjeta. */}
              <div className="flex flex-wrap gap-1.5 pt-1" role="radiogroup" aria-label="Medio de pago">
                {(posMode ? PAYMENT_OPTIONS_POS : PAYMENT_OPTIONS).filter((o) => !(adjustContext?.closingId && o.key === "fiado")).map((o, idx) => {
                  const selected = payment === o.key;
                  const highlighted = posMode && !selected && idx === payHighlight;
                  return (
                    <button
                      key={o.key}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => selectPaymentMethod(o.key)}
                      className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                        selected
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground"
                      } ${highlighted ? "ring-2 ring-primary ring-offset-1" : ""}`}
                    >
                      {o.label}
                    </button>
                  );
                })}
                {!posMode && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={payment === "qr"}
                    onClick={() => selectPaymentMethod("qr")}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                      payment === "qr" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    📱 Con QR
                  </button>
                )}
              </div>
              {payment === "qr" && (
                <p className="pt-1 text-[11px] leading-snug text-muted-foreground">
                  📱 Al cobrar se genera el QR de Mercado Pago por el total.
                </p>
              )}
              {payment === "transferencia" && needsAccountPicker(bankAccounts) && (
                <div className="flex items-center gap-2 pt-1">
                  {transferAccountId ? (
                    <button
                      type="button"
                      onClick={() => setAccountPickerOpen(true)}
                      className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      🏦 {bankAccountLabel((bankAccounts || []).find((a: any) => a.id === transferAccountId))} · cambiar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAccountPickerOpen(true)}
                      className="rounded-full border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-[11px] font-bold text-destructive hover:bg-destructive/20"
                    >
                      ⚠️ Elegir cuenta
                    </button>
                  )}
                </div>
              )}
              {payment === "transferencia" && !needsAccountPicker(bankAccounts) && (bankAccounts || []).filter((a: any) => a.active).length === 1 && (
                <div className="pt-1 text-[10px] text-muted-foreground">
                  🏦 {(bankAccounts || []).filter((a: any) => a.active)[0]?.label}
                </div>
              )}
              {mpConfigured && items.length > 0 && (
                <button
                  onClick={() => charge(true, "mercadopago", true)}
                  disabled={saving || shiftBlocked}
                  className="w-full rounded-lg py-2 text-xs font-semibold border border-primary bg-primary/5 text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
                >
                  💳 Cobrar con QR de Mercado Pago
                </button>
              )}
              {payment === "fiado" && (
                <p className="text-[11px] text-amber-700">
                  📓 El fiado requiere nombre y celular del cliente.
                </p>
              )}
              </>)}

              {/* Fiscal: check embebido + receptor colapsable */}
              {fiscalReady && !payAtPickupEff && (
                <div className="space-y-1.5 pt-1">
                  {withFiscal && (
                    <FiscalSaleFields
                      withFiscal={withFiscal}
                      onWithFiscal={setWithFiscal}
                      receptor={{ tipo: fiscalReceptorTipo, nro: fiscalReceptorNro, nombre: fiscalReceptorNombre, cond: fiscalReceptorCond }}
                      onReceptor={(r) => {
                        setFiscalReceptorTipo(r.tipo);
                        setFiscalReceptorNro(r.nro);
                        setFiscalReceptorNombre(r.nombre);
                        setFiscalReceptorCond(r.cond);
                      }}
                      payableTotal={payableTotal}
                    />
                  )}
                </div>
              )}

              {/* "¿Con cuánto paga?" (efectivo): el vuelto en vivo antes de cobrar. */}
              {payment === "efectivo" && !payAtPickupEff && (
                <CashTender
                  total={payableTotal}
                  value={cashAmount}
                  onChange={setCashAmount}
                  disabled={saving}
                  compact
                  inputRef={cashInputRef}
                />
              )}
              {/* Pago combinado: desglose por medio con el saldo en vivo. */}
              {payment === "mixto" && !payAtPickupEff && (
                <PaymentSplit
                  total={payableTotal}
                  rows={splitPayments}
                  onChange={setSplitPayments}
                  subject="la venta"
                  disabled={saving}
                  compact
                  accounts={bankAccounts}
                />
              )}
      </>
    );

    const orderFooter = (
      <>
        <div className={posMode ? "space-y-1.5 pt-1" : "space-y-1 pt-1"}>
          {/* Total prominente (siempre visible). En POS va apilado tipo
              display de caja: etiqueta arriba en chico y el monto ocupando
              todo el ancho a 54px; la clásica conserva su fila. */}
          <div className={posMode ? "flex flex-col gap-1 rounded-xl border border-border bg-background/60 px-3 pt-1.5 pb-2" : "flex items-center justify-between"}>
            <span className={posMode ? "text-xs font-bold uppercase tracking-widest text-muted-foreground" : "text-base font-semibold"}>
              Total
              {posMode && (
                <span className="ml-1.5 font-medium normal-case tracking-normal">
                  · {items.length} ítems · {method === "direct" ? "Directa" : method === "pickup" ? "Retiro" : "Envío"}
                </span>
              )}
            </span>
            <span
              className={
                posMode
                  ? "font-display text-[44px] font-bold leading-[1.05] tabular-nums text-right"
                  : "font-display font-bold text-xl tabular-nums"
              }
            >
              ${payableTotal.toLocaleString("es-AR")}
            </span>
          </div>
          {/* Desglose (siempre visible) */}
          <>
              {(activeCashDiscount > 0 || volumeDiscount > 0) && (
                <>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Subtotal</span>
                    <span className="tabular-nums">${total.toLocaleString("es-AR")}</span>
                  </div>
                  {activeCashDiscount > 0 && (
                  <div className="flex items-center justify-between text-xs font-medium text-green-600 dark:text-green-400">
                    <span>💵 Desc. efectivo ({cashResult.cashPct}%)</span>
                    <span className="tabular-nums">−${activeCashDiscount.toLocaleString("es-AR")}</span>
                  </div>
                  )}
                </>
              )}
              {volumeDiscount > 0 && (
                <div className="flex items-center justify-between text-xs font-medium text-violet-700 dark:text-violet-400">
                  <span className="truncate">🎁 Desc. pack{volumeLabel ? ` · ${volumeLabel}` : ""}</span>
                  <span className="tabular-nums flex-shrink-0">−${volumeDiscount.toLocaleString("es-AR")}</span>
                </div>
              )}
              {giftcardAmount > 0 && (
                <div className="flex items-center justify-between text-xs font-medium text-primary">
                  <span className="truncate">🎁 Giftcard{giftcardCodeValue ? ` (${giftcardCodeValue})` : ""}</span>
                  <span className="tabular-nums flex-shrink-0">−${giftcardAmount.toLocaleString("es-AR")}</span>
                </div>
              )}
              {manualDiscountAmount > 0 && (
                <div className="flex items-center justify-between text-xs font-medium text-orange-700 dark:text-orange-400">
                  <span className="truncate">🏷️ Desc. manual{discountReason.trim() ? ` · ${discountReason.trim()}` : ""}</span>
                  <span className="tabular-nums flex-shrink-0">−${manualDiscountAmount.toLocaleString("es-AR")}</span>
                </div>
              )}
              {method === "delivery" && (
                <>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Productos</span>
                    <span className="tabular-nums">${total.toLocaleString("es-AR")}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Envío{posResolvedDelivery.zoneName ? ` (${posResolvedDelivery.zoneName})` : ""}</span>
                    {posOutOfAreaFlag && !(Number(posManualFee) > 0) ? (
                      <span className="font-semibold text-amber-700">A convenir*</span>
                    ) : posResolvedDelivery.freeShipping ? (
                      <span className="font-semibold text-green-600">🎉 ¡Gratis!</span>
                    ) : (
                      <span className="tabular-nums">${posDeliveryFee.toLocaleString("es-AR")}{posOutOfAreaFlag ? "*" : ""}</span>
                    )}
                  </div>
                </>
              )}
            </>
          {/* Chips de ajustes aplicados (removibles) */}
          {(giftcardAmount > 0 || manualDiscountAmount > 0 || volumeDiscount > 0) && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {giftcardAmount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 text-primary px-2.5 py-1 text-[11px] font-medium">
                  🎁 Giftcard −${giftcardAmount.toLocaleString("es-AR")}
                  <button
                    type="button"
                    onClick={() => { setGiftcardAmount(0); setGiftcardCodeValue(""); setGiftcardExpires(null); }}
                    className="ml-0.5 hover:text-primary/70"
                    aria-label="Quitar giftcard"
                  >
                    ✕
                  </button>
                </span>
              )}
              {manualDiscountAmount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400 px-2.5 py-1 text-[11px] font-medium">
                  🏷️ Desc. −${manualDiscountAmount.toLocaleString("es-AR")}
                  <button
                    type="button"
                    onClick={clearManualDiscount}
                    className="ml-0.5 hover:opacity-70"
                    aria-label="Quitar descuento"
                  >
                    ✕
                  </button>
                </span>
              )}
              {volumeDiscount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400 px-2.5 py-1 text-[11px] font-medium">
                  🎁 Pack −${volumeDiscount.toLocaleString("es-AR")}
                </span>
              )}
            </div>
          )}
          {/* 3 desplegables independientes. En clásico: pills. En POS: arrancan
              abiertos (Descuento y Monto) con paneles separados por tono. */}
          {!posMode && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setGiftcardOpen((v) => !v)}
              className="rounded-full px-2.5 py-1 text-[11px] font-medium bg-muted text-muted-foreground"
            >
              🎁 Giftcard {giftcardOpen ? "▲" : "▼"}
            </button>
            <button
              type="button"
              onClick={() => setDiscountOpen((v) => !v)}
              className="rounded-full px-2.5 py-1 text-[11px] font-medium bg-muted text-muted-foreground"
            >
              🏷️ Descuento {discountOpen ? "▲" : "▼"}
            </button>
            <button
              type="button"
              onClick={() => setManualOpen((v) => !v)}
              className="rounded-full px-2.5 py-1 text-[11px] font-medium bg-muted text-muted-foreground"
            >
              ＋ Monto {manualOpen ? "▲" : "▼"}
            </button>
          </div>
          )}
          {posMode && (
            <button
              type="button"
              onClick={() => setGiftcardOpen((v) => !v)}
              className="mt-2 flex w-full items-center justify-between gap-2 rounded-xl border border-[var(--ts-success)]/40 bg-[var(--ts-success)]/10 px-2.5 py-1.5 text-left text-[11px] font-semibold text-[var(--ts-success)]"
            >
              🎁 Giftcard
              <span aria-hidden>{giftcardOpen ? "▲" : "▼"}</span>
            </button>
          )}
          {giftcardOpen && (
            <div className={posMode ? "mt-2 rounded-xl border border-[var(--ts-success)]/40 bg-[var(--ts-success)]/10 p-2.5" : "mt-2 space-y-2"}>
              <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={giftcardCodeValue}
                          onChange={(e) => { setGiftcardCodeValue(e.target.value.toUpperCase()); setGiftcardErr(""); }}
                          placeholder="Código (ej: ABC-123456)"
                          className="flex-1 h-9 min-w-0 rounded-lg border border-input bg-background px-2.5 text-sm font-mono"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-9"
                          disabled={giftcardBusy || !giftcardCodeValue.trim()}
                          onClick={async () => {
                            const code = giftcardCodeValue.trim();
                            if (!code || !vendorId) return;
                            if (payAtPickupEff) {
                              setGiftcardErr("Con cobrar al retirar, la giftcard se canjea recién al cobrar.");
                              return;
                            }
                            setGiftcardBusy(true);
                            setGiftcardErr("");
                            try {
                              const res = await fetch(`/api/giftcards/validate?vendorId=${encodeURIComponent(vendorId)}&code=${encodeURIComponent(code)}`);
                              const data = await res.json();
                              if (data.ok) {
                                const balance = Number(data.balance);
                                setGiftcardAmount(Math.min(balance, netSubtotal - activeCashDiscount));
                                setGiftcardExpires(typeof data.expires_at === "string" ? data.expires_at : null);
                              } else {
                                setGiftcardErr(data.error || "Código no válido");
                                setGiftcardAmount(0);
                                setGiftcardExpires(null);
                              }
                            } catch {
                              setGiftcardErr("Error de conexión");
                              setGiftcardAmount(0);
                              setGiftcardExpires(null);
                            } finally {
                              setGiftcardBusy(false);
                            }
                          }}
                        >
                          {giftcardBusy ? "..." : "Aplicar"}
                        </Button>
                      </div>
                      {giftcardErr && <p className="text-[11px] text-red-600">{giftcardErr}</p>}
                      {giftcardAmount > 0 && (
                        <p className="text-[11px] text-muted-foreground">Saldo: ${(giftcardAmount).toLocaleString("es-AR")}{giftcardExpires ? ` · Vence ${fmtVence(giftcardExpires)}` : " · Sin vencimiento"}</p>
                      )}
                    </div>
                  )}

                {!posMode && discountOpen && (
                  <div className="mt-2 space-y-2">
                      {posMode && (
                        <button
                          type="button"
                          onClick={() => setDiscountOpen((v) => !v)}
                          className="mb-1.5 flex w-full items-center justify-between gap-2 text-left text-[11px] font-semibold text-[var(--ts-warning)]"
                        >
                          🏷️ Descuento — se aplica al total ($ o % y motivo)
                          <span aria-hidden>{discountOpen ? "▲" : "▼"}</span>
                        </button>
                      )}
                      <div className="flex gap-1.5">
                        <div className="flex rounded-lg border border-input overflow-hidden flex-shrink-0">
                          {(["amount", "percent"] as const).map((k) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() => setDiscountKind(k)}
                              className={`h-9 px-3 text-xs font-semibold ${discountKind === k ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
                            >
                              {k === "amount" ? "$" : "%"}
                            </button>
                          ))}
                        </div>
                        <input
                          ref={discountValueRef}
                          type="number"
                          inputMode="decimal"
                          min="0"
                          value={discountValue}
                          onChange={(e) => setDiscountValue(e.target.value)}
                          placeholder={discountKind === "percent" ? "%" : "$"}
                          className="flex-1 min-w-0 h-9 px-3 text-xs rounded-lg border border-input bg-background tabular-nums"
                        />
                        {(discountValue || discountReason) && (
                          <button
                            type="button"
                            onClick={clearManualDiscount}
                            title="Quitar descuento"
                            className="h-9 px-2.5 rounded-lg bg-muted hover:bg-accent text-xs font-medium text-muted-foreground flex-shrink-0"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={discountReason}
                        onChange={(e) => setDiscountReason(e.target.value)}
                        placeholder="Motivo (ej: cliente frecuente)"
                        maxLength={120}
                        className="w-full h-9 px-3 text-xs rounded-lg border border-input bg-background"
                      />
                      {manualExcludedLines.length > 0 && (
                        <p className="text-[11px] text-muted-foreground">
                          Excluido del descuento manual: {manualExcludedLines.map((x) => x.name).join(", ")} (−${manualExcludedBase.toLocaleString("es-AR")} fuera de la base)
                        </p>
                      )}
                      {payment === "fiado" && discountValNum > 0 && (
                        <p className="text-[11px] text-amber-700">📓 El descuento manual no aplica al fiado.</p>
                      )}
                    </div>
                  )}

                {!posMode && manualOpen && (
                  <div className="mt-2 space-y-2">
                      {posMode && (
                        <button
                          type="button"
                          onClick={() => setManualOpen((v) => !v)}
                          className="mb-1.5 flex w-full items-center justify-between gap-2 text-left text-[11px] font-semibold text-[var(--color-primary)]"
                        >
                          ＋ Monto manual — agrega una línea sin producto
                          <span aria-hidden>{manualOpen ? "▲" : "▼"}</span>
                        </button>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          ref={manualNameRef}
                          type="text"
                          value={manualName}
                          onChange={(e) => setManualName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                            e.preventDefault();
                            if (e.repeat) return;
                            // Concepto escrito: el cursor sigue al $ (F4 ya
                            // aterriza ahí; esto es para quien tipeó el nombre).
                            manualPriceRef.current?.focus();
                          }}
                          placeholder="Monto manual (ej: Varios)"
                          className="flex-1 min-w-[120px] h-8 px-2.5 text-xs rounded-lg border border-input bg-background"
                        />
                        <input
                          ref={manualPriceRef}
                          type="number"
                          inputMode="decimal"
                          min="0"
                          value={manualPrice}
                          onChange={(e) => {
                            setManualPrice(e.target.value);
                          }}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                            e.preventDefault();
                            if (e.repeat) return;
                            // Enter con monto: agrega la línea a los ítems y el
                            // cursor VUELVE al buscador para seguir escaneando;
                            // F4 lo trae de nuevo al $ para cargar otro monto
                            // (otra línea nueva). El cobro es F2/F8.
                            if (addManualLine()) searchRef.current?.focus();
                          }}
                          placeholder="$"
                          aria-label="Monto manual ($)"
                          title="Enter: agregar y volver a escanear · F2: cobrar"
                          className="w-20 h-8 px-2 text-xs rounded-lg border border-input bg-background"
                        />
                        <button
                          type="button"
                          onClick={addManualLine}
                          className="h-8 px-2.5 rounded-lg bg-muted hover:bg-accent text-xs font-medium"
                        >
                          ＋ Monto
                        </button>
                        <button
                          type="button"
                          title="Guardar esta línea como producto del catálogo"
                          onClick={() => openQuickCreate({ name: manualName.trim(), price: manualPrice, fromManual: true })}
                          disabled={!manualName.trim() && !manualPrice}
                          className="h-8 px-2 rounded-lg bg-muted hover:bg-accent text-xs font-medium disabled:opacity-50"
                        >
                          💾 Grabar
                        </button>
                      </div>
                    </div>
                  )}
          {/* Total ya se muestra arriba (prominente); acá solo el hint de efectivo. */}
          {cashResult.cashPct > 0 && payment !== "efectivo" && cashResult.cashDiscount > 0 && (
            <p className="text-[11px] leading-snug text-green-700 dark:text-green-400">
              💵 Pagando en efectivo: ${(netSubtotal - cashResult.cashDiscount).toLocaleString("es-AR")}
            </p>
          )}
          {/* Descuento manual movido justo encima del Total. */}

          {/* Modalidad de venta (fija arriba del cobro). En un ajuste la venta
              ya ocurrió: nace directa y no se puede cambiar la modalidad. */}
          {!adjustContext?.closingId && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            <button
              onClick={() => selectMethod("direct")}
              className={`flex-1 min-w-[90px] rounded-lg py-1.5 text-xs font-medium border transition-colors ${
                method === "direct" ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"
              }`}
            >
              ⚡ Directa
            </button>
            <button
              onClick={() => selectMethod("pickup")}
              className={`flex-1 min-w-[90px] rounded-lg py-1.5 text-xs font-medium border transition-colors ${
                method === "pickup" ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"
              }`}
            >
              🛍️ Retiro
            </button>
            <button
              onClick={() => selectMethod("delivery")}
              className={`flex-1 min-w-[90px] rounded-lg py-1.5 text-xs font-medium border transition-colors ${
                method === "delivery" ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"
              }`}
            >
              🛵 Envío
            </button>
          </div>
          )}

          {!posMode && payControls}
        </div>

        {accountPickerOpen && (
          <BankAccountPickerModal
            accounts={bankAccounts}
            open={accountPickerOpen}
            onClose={() => setAccountPickerOpen(false)}
            onPick={(acc) => {
              setTransferAccountId(acc.id);
              // La próxima transferencia arranca con esta cuenta.
              try {
                localStorage.setItem(`portal659-last-bank-account:${vendorId || "default"}`, acc.id);
              } catch { /* sin storage */ }
              setAccountPickerOpen(false);
            }}
            title="¿A qué cuenta va la transferencia?"
            hint="La cuenta elegida queda registrada en el cobro y en los informes."
          />
        )}
        {loadOrder && (
          <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-amber-900">
                ✏️ Ajustando pedido {loadOrder.pickupNumber != null ? `Nro. ${loadOrder.pickupNumber}` : ""} · {loadOrder.customerName}
              </p>
              <p className="text-[11px] leading-snug text-amber-900/90">
                Agregá o quitá productos y tocá <strong>Guardar cambios</strong>: el pedido vuelve al detalle (si estaba
                listo, regresa a preparación para re-empaquetar) y desde ahí se cobra.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveLoadedOrder()}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {saving ? "Guardando…" : "💾 Guardar cambios"}
              </button>
              <button
                type="button"
                onClick={() => {
                  clearSaleForm();
                  onLoadDone?.(null, loadOrder.orderId);
                }}
                className="text-xs font-medium text-amber-900 underline"
              >
                Descartar
              </button>
            </div>
          </div>
        )}
        {adjustContext?.closingId && (
          <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-amber-900">🧾 Ajuste post-cierre · venta faltante</p>
              <p className="text-[11px] leading-snug text-amber-900/90">
                Esta venta se registra en el cierre
                {adjustContext.closedAt
                  ? ` del ${new Date(adjustContext.closedAt).toLocaleString("es-AR", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}`
                  : " elegido"}
                . Se cobra en el acto (directa) y el stock se descuenta ahora.
                {adjustContext.reason ? ` Motivo: ${adjustContext.reason}.` : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onAdjustDone?.()}
              className="text-xs font-medium text-amber-900 underline flex-shrink-0"
            >
              Cancelar
            </button>
          </div>
        )}
        {restored && (
          <div className={`flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 ${posMode ? "px-2 py-1" : "px-3 py-2"}`}>
            <p className={`font-medium text-primary ${posMode ? "text-[10px]" : "text-xs"}`}>Recuperamos tu venta en curso</p>
            <button
              type="button"
              onClick={discardDraft}
              className="text-xs font-medium text-muted-foreground hover:text-foreground underline flex-shrink-0"
            >
              Descartar
            </button>
          </div>
        )}
        {sessionExpired && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
            <p className="text-xs font-medium text-amber-900">
              Tu venta queda guardada en este equipo: volvé a entrar y la cobrás sin recargarla.
            </p>
            <a
              href={`/login?next=${encodeURIComponent("/vendor/dashboard?tab=pos")}`}
              className="text-xs font-semibold text-amber-900 underline flex-shrink-0"
            >
              Iniciar sesión
            </a>
          </div>
        )}
        {msg && (
          <p
            ref={msgRef}
            className={`text-sm rounded-lg px-3 py-2 ${msgIsErr ? "text-red-700 bg-red-50" : "text-green-600 bg-green-50"}`}
          >
            {msg}
          </p>
        )}
        {issuedCodes.length > 0 && (
          <div className="rounded-xl border border-violet-200 bg-violet-50 p-3 space-y-2">
            <p className="text-sm font-semibold">🎁 Tarjetas generadas ({issuedCodes.length})</p>
            {issuedCodes.map((c) => (
              <div key={c.id || c.code} className="flex items-center gap-2 rounded-lg bg-white px-2.5 py-2">
                <div className="flex-1 min-w-0">
                  <p className="font-mono font-bold text-sm">{c.code}</p>
                  <p className="text-xs text-muted-foreground">${c.amount.toLocaleString("es-AR")} de saldo</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    try {
                      navigator.clipboard?.writeText(c.code);
                    } catch { /* noop */ }
                  }}
                  title="Copiar para escribir en la tarjeta física"
                >
                  Copiar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    const text = buildGiftcardWaText({
                      storeName: storeBrand?.name || "el local",
                      amount: c.amount,
                      code: c.code,
                      expiresAt: null,
                      cardUrl: giftcardCardUrl(window.location.origin, c.code),
                    });
                    fetch("/api/vendor/giftcards", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "mark_sent", id: c.id }),
                    }).catch(() => {});
                    window.open(giftcardWaLink(toE164(customerPhone) || "", text), "_blank");
                  }}
                >
                  Enviar WA
                </Button>
              </div>
            ))}
            <p className="text-[11px] text-muted-foreground">
              Se abre WhatsApp con el mensaje listo + link a la tarjeta diseñada.
            </p>
          </div>
        )}
        {shiftBlocked && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            🔒 Abrí la caja{cashBoxes.length > 1 && activeCashBoxName ? ` ${activeCashBoxName}` : ""} para cobrar.{" "}
            <button type="button" className="underline font-semibold" onClick={() => window.dispatchEvent(new Event("portal:go-caja"))}>
              Ir a la caja →
            </button>
          </div>
        )}
        {/* POS: monto manual y descuento ocupan el lugar de los medios de
            pago (que ahora viven en el modal), y un único Cobrar lo abre. */}
        {posMode && (
          <>
            <div className="space-y-2">
              {manualPanelPos}
              {discountPanelPos}
            </div>
            <Button
              className="sticky bottom-0 z-10 w-full"
              disabled={items.length === 0 || saving || shiftBlocked}
              onClick={() => setPayModalOpen(true)}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span>{saving ? (loadOrder ? "Guardando..." : "Armando...") : loadOrder ? <>💾 Guardar cambios{finePointer && <span className="opacity-70 font-normal"> F2</span>}</> : payAtPickupEff ? <>Armar pedido · cobrar al retirar{finePointer && <span className="opacity-70 font-normal"> F2</span>}</> : <>Cobrar{finePointer && <span className="opacity-70 font-normal"> F2</span>}</>}</span>
                <span className="font-semibold tabular-nums">${payableTotal.toLocaleString("es-AR")}</span>
              </span>
            </Button>
          </>
        )}
        {!posMode && (method === "direct" ? (
          <>
          <Button
            className="w-full"
            disabled={items.length === 0 || saving || shiftBlocked || paymentBlocked}
            onClick={() => charge(true)}
            title={finePointer ? "Atajo: F2 para cobrar con ticket" : undefined}
          >
            <span className={posMode ? "flex w-full items-center justify-between gap-2" : "flex items-center justify-center gap-2"}>
              <span className="flex items-center gap-2">
              {fiscalReady && (
                <span
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1"
                >
                  <input
                    type="checkbox"
                    checked={withFiscal}
                    onChange={(e) => setWithFiscal(e.target.checked)}
                    className="h-4 w-4 rounded border-border"
                    aria-label="Facturar (Factura C)"
                  />
                  <span className="text-[11px] opacity-90">Facturar</span>
                </span>
              )}
              <span>{saving ? "Cobrando..." : <>Cobrar{finePointer && <span className="opacity-70 font-normal"> F2</span>}</>}</span>
              </span>
              {posMode && <span className="font-semibold tabular-nums">${payableTotal.toLocaleString("es-AR")}</span>}
            </span>
          </Button>
          <Button
            className="w-full"
            variant="outline"
            disabled={items.length === 0 || saving || shiftBlocked || paymentBlocked}
            onClick={() => { if (!fiscalReady) { setMsg("Con comprobante fiscal requiere facturación configurada (Config → Fiscal)"); return; } charge(true, undefined, undefined, true); }}
          >
            <span className="flex max-w-full items-center justify-center gap-2"><span className="truncate">🧾 Con comprobante fiscal</span>{finePointer && <span className="flex-shrink-0 opacity-70 font-normal text-[11px]">F8</span>}</span>
          </Button>
          <Button
            className="w-full"
            variant="outline"
            disabled={items.length === 0 || saving || shiftBlocked || paymentBlocked}
            onClick={() => charge(false)}
          >
            Cobrar sin comprobante
          </Button>
          </>
        ) : (
          <>
            <Button className="w-full" disabled={items.length === 0 || saving || shiftBlocked || paymentBlocked} onClick={() => charge(true)}>
              <span className={posMode ? "flex w-full items-center justify-between gap-2" : "flex items-center justify-center gap-2"}>
                <span className="flex min-w-0 items-center gap-2">
                  {fiscalReady && (
                    <span onClick={(e) => e.stopPropagation()} className="inline-flex flex-shrink-0 items-center gap-1">
                      <input
                        type="checkbox"
                        checked={withFiscal}
                        onChange={(e) => setWithFiscal(e.target.checked)}
                        className="h-4 w-4 rounded border-border"
                        aria-label="Facturar (Factura C)"
                      />
                      <span className="text-[11px] opacity-90">Facturar</span>
                    </span>
                  )}
                  <span className={posMode ? "truncate" : undefined}>{saving ? (loadOrder ? "Guardando..." : "Cobrando...") : loadOrder ? "💾 Guardar cambios" : payAtPickupEff ? "Armar pedido · cobrar al retirar" : posMode ? "Cobrar" : method === "pickup" ? (isRetail ? "Cobrar + comprobante" : "Cobrar + comprobante de retiro") : "Cobrar y despachar"}</span>
                  {finePointer && !saving && <span className="flex-shrink-0 opacity-70 font-normal text-[11px]">F2</span>}
                </span>
                {posMode && <span className="flex-shrink-0 font-semibold tabular-nums">${payableTotal.toLocaleString("es-AR")}</span>}
              </span>
            </Button>
            {!payAtPickupEff && (<>
            <Button className="w-full" variant="outline" disabled={items.length === 0 || saving || shiftBlocked || paymentBlocked} onClick={() => { if (!fiscalReady) { setMsg("Con comprobante fiscal requiere facturación configurada (Config → Fiscal)"); return; } charge(true, undefined, undefined, true); }}>
              <span className="flex max-w-full items-center justify-center gap-2"><span className="truncate">🧾 Con comprobante fiscal</span>{finePointer && <span className="flex-shrink-0 opacity-70 font-normal text-[11px]">F8</span>}</span>
            </Button>
            <Button className="w-full" variant="outline" disabled={items.length === 0 || saving || shiftBlocked || paymentBlocked} onClick={() => charge(false)}>
              {method === "pickup" ? "Cobrar sin comprobante" : "Cobrar sin imprimir comprobante"}
            </Button>
            </>)}
          </>
        ))}
      </>
    );

  const posKeyOf = (i: LineItem) => lineKey(i.product_id, i.variant_id, i.modifiers, i._sig);
  const posCodeOf = (i: LineItem) => {
    if (i.manual) return "";
    const p = products.find((pp) => pp.id === i.product_id);
    const v = i.variant_id ? (variantsMap[i.product_id] || []).find((vv) => vv.id === i.variant_id) : undefined;
    return (v?.sku || p?.sku || "").trim();
  };
  const posImageOf = (i: LineItem) => {
    if (i.manual) return null;
    const p = products.find((pp) => pp.id === i.product_id) as (Product & { image_url?: string | null }) | undefined;
    return p?.image_url ?? null;
  };
  const posSale = {
    storeName: storeBrand?.name ?? null,
    storeLogo: storeBrand?.logo ?? null,
    active,
    // El switch Clásico/POS vive en el header del ticket en la vista POS.
    viewSwitch: <MostradorViewSwitch view={effectiveView} onChange={changeView} />,
    caja: {
      active: !!cashShift,
      openedAt: cashShift?.opened_at ?? null,
      openedByName: cashShift?.opened_by_name ?? null,
      disponible: cashDisponible,
      requireOpenShift,
    },
    cashierName,
    online,
    pendingSync,
    pendingPrints,
    items,
    selectedKey,
    onSelect: setSelectedKey,
    keyOf: posKeyOf,
    codeOf: posCodeOf,
    imageOf: posImageOf,
    onQtyDelta: changeQty,
    onKg: setLineKg,
    onPesar: readScaleInto,
    onRemove: (key: string) => { removeLine(key); setSelectedKey((cur) => (cur === key ? null : cur)); },
    kgReading: scaleReading,
    onDiscount: () => {
      setDiscountOpen(true);
      window.requestAnimationFrame(() => {
        document.getElementById("pos-descuento")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    },
    onChangeQty: () => {
      const line = selectedKey ? items.find((i) => posKeyOf(i) === selectedKey) : undefined;
      if (line && line.unit !== "kg" && selectedKey) changeQty(selectedKey, 1);
    },
    // Cobro QR de Mercado Pago: mismo flujo diferido que el botón del pie
    // (crea la venta pendiente y abre el modal QR con polling/webhook).
    showQr: mpConfigured,
    onChargeQr: () => charge(true, "mercadopago", true),
    qrDisabled: items.length === 0 || saving || shiftBlocked,
    fiscalArmed: fiscalReady && withFiscal,
    // Las teclas rápidas bajan al pie del POS: su espacio se lo queda el ticket.
    shortcutsSlot: <PosShortcutsReference onAction={handleShortcutAction} />,
    searchSlot: posSearchBar,
    scanAndCommandSlot: posCommandSlot,
    saleDetailsFields,
    orderFooter,
  };

  return (
    <div className="space-y-4">
      {/* En POS el switch viaja adentro del header del ticket (reemplaza al
          logo): así no gasta una línea propia arriba. Clásico queda igual. */}
      {!posMode && !isPhoneViewport && (
        <div className="flex items-center justify-between gap-2">
          <MostradorViewSwitch view={effectiveView} onChange={changeView} />
          <span className="text-[11px] text-muted-foreground">Mostrador clásico</span>
        </div>
      )}
      {posMode ? <PosView {...posSale} /> : null}
      {!posMode && (
        <>
      {fiscalPrintId && (
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          disabled={fiscalPrinting}
          onClick={async () => {
            setFiscalPrinting(true);
            try {
              const res = await fetch("/api/print", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ orderId: fiscalPrintId, type: "ticket" }),
              });
              const data = await res.json().catch(() => ({}));
              setMsg(
                data.ok || data.skipped
                  ? `${msg} · 🖨️ Ticket fiscal impreso ✓`
                  : `${msg} · ⚠️ No se pudo imprimir: ${data.error || "revisá la impresora"}`
              );
              if (data.ok) setFiscalPrintId(null);
            } catch {
              setMsg(`${msg} · ⚠️ Sin conexión con la impresora`);
            }
            setFiscalPrinting(false);
          }}
        >
          {fiscalPrinting ? "🖨️ Imprimiendo…" : "🖨️ Imprimir factura fiscal"}
        </Button>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <div className="min-w-0">
          <div className="sm:hidden mb-3">{saleDetailsFields}</div>
          {productsGrid}
        </div>

        {/* Desktop sidebar: cuerpo con scroll + pie fijo con totales y Cobrar */}
        <div className="hidden sm:flex rounded-2xl border border-border bg-card p-4 flex-col max-h-[70vh] lg:sticky lg:top-24 lg:h-[calc(100vh-7rem)] lg:max-h-none">
          <h3 className="font-display font-semibold text-sm mb-2 flex-shrink-0">Pedido actual</h3>
          <div className="flex-1 min-h-0 overflow-y-auto">{orderBody}</div>
          <div className="flex-shrink-0 border-t border-border mt-2 pt-2">{orderFooter}</div>
        </div>
      </div>

      {/* Mobile bottom bar */}
      {items.length > 0 && (
        <div className="sm:hidden fixed bottom-14 left-0 right-0 z-40 px-3 pb-3">
          <button
            onClick={() => setSheetOpen(true)}
            className="w-full flex items-center justify-between rounded-xl bg-primary text-primary-foreground px-4 py-3 shadow-lg"
          >
            <span className="text-sm font-semibold">{items.length} {items.length === 1 ? "producto" : "productos"}</span>
            <span className="text-base font-bold">${payableTotal.toLocaleString("es-AR")}</span>
          </button>
        </div>
      )}

      {/* Mobile fullscreen modal del pedido */}
      {sheetOpen && (
        <div className="sm:hidden fixed inset-0 z-[60] bg-background flex flex-col">
          <header className="relative flex items-center border-b border-border px-3 py-3">
            {/* Volver/agregar más productos: mismo patrón que el modal de Mesas */}
            <button
              onClick={() => setSheetOpen(false)}
              className="shrink-0 h-8 w-8 rounded-full hover:bg-muted flex items-center justify-center text-muted-foreground"
              aria-label="Volver y agregar más productos"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <div className="flex-1 min-w-0 text-center">
              <h3 className="font-display font-semibold leading-tight">Pedido actual</h3>
              <p className="text-[11px] text-muted-foreground">{items.length} {items.length === 1 ? "producto" : "productos"} · ${payableTotal.toLocaleString("es-AR")}</p>
            </div>
            <button
              onClick={() => setItems([])}
              disabled={items.length === 0}
              className="shrink-0 h-8 px-2 rounded-lg text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-40"
            >
              Limpiar
            </button>
          </header>
          <div className="flex-1 min-h-0 overflow-y-auto p-4">
            {orderBody}
          </div>
          <div className="flex-shrink-0 border-t border-border bg-background px-4 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
            {orderFooter}
          </div>
        </div>
      )}

      {recent.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-4">
          <h3 className="font-display font-semibold text-sm mb-3">Ventas de hoy en mostrador</h3>
          <div className="space-y-1.5">
            {recent.map((o) => {
              const canConvert =
                !o.pending &&
                (o.method !== "delivery") &&
                o.status !== "completed" &&
                o.status !== "cancelled";
              return (
                <div key={o.id} className="space-y-2">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <Badge variant="secondary" className="text-[9px]">{o.payment_method}</Badge>
                      {o.pending ? (
                        <Badge className="text-[9px] bg-amber-100 text-amber-800">
                          📡 P-{o.provisional} · pendiente{o.estimated ? " (est.)" : ""}
                        </Badge>
                      ) : (
                        o.pickup_number != null && (
                          <Badge className="text-[9px] bg-status-new/15 text-status-new">Nro. {o.pickup_number}</Badge>
                        )
                      )}
                      {o.method === "delivery" && (
                        <Badge className="text-[9px] bg-blue-100 text-blue-700">🛵 A domicilio</Badge>
                      )}
                      <span className="text-muted-foreground truncate">{o.customer_name || "Mostrador"}</span>
                      <span className="text-muted-foreground/60 shrink-0">{new Date(o.created_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}</span>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {canConvert && (
                        <button
                          type="button"
                          title="Convertir a envío a domicilio"
                          onClick={() => {
                            if (convertOrderId === o.id) { setConvertOrderId(null); return; }
                            setConvertOrderId(o.id); setConvertPhone(""); setConvertAddress("");
                            setConvertReferences(""); setConvertZoneId(""); setConvertOutOfArea(false); setConvertManualFee("");
                          }}
                          className="h-6 w-6 rounded-md bg-blue-50 text-blue-600 border border-blue-200 hover:bg-blue-100 flex items-center justify-center text-xs"
                        >
                          🛵
                        </button>
                      )}
                      <span className="font-semibold tabular-nums">${Number(o.total).toLocaleString("es-AR")}</span>
                    </div>
                  </div>
                  {convertOrderId === o.id && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-2 space-y-1.5">
                      <p className="text-[10px] font-semibold text-blue-800">Enviar este pedido a domicilio</p>
                      <input
                        type="tel"
                        value={convertPhone}
                        onChange={(e) => setConvertPhone(e.target.value)}
                        placeholder="Teléfono del cliente *"
                        className="w-full h-8 px-2 text-xs rounded-lg border border-input bg-background"
                      />
                      <input
                        type="text"
                        value={convertAddress}
                        onChange={(e) => setConvertAddress(e.target.value)}
                        placeholder="Dirección de entrega (opcional)"
                        className="w-full h-8 px-2 text-xs rounded-lg border border-input bg-background"
                      />
                      <input
                        type="text"
                        value={convertReferences}
                        onChange={(e) => setConvertReferences(e.target.value)}
                        placeholder="Referencias (opcional)"
                        className="w-full h-8 px-2 text-xs rounded-lg border border-input bg-background"
                      />
                      {posZonesMode ? (
                        <select
                          value={convertZoneId === "__OUT__" ? "__OUT__" : convertZoneId || deliveryZones[0]?.id || ""}
                          onChange={(e) => setConvertZoneId(e.target.value)}
                          className="w-full h-8 px-1 text-xs rounded-lg border border-input bg-background"
                        >
                          {deliveryZones.map((z) => (
                            <option key={z.id} value={z.id}>
                              {z.name} — ${Number(z.fee).toLocaleString("es-AR")}
                            </option>
                          ))}
                          <option value="__OUT__">Otra zona (monto manual)</option>
                        </select>
                      ) : (
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConvertOutOfArea(false)}
                            className={`rounded-lg py-1 text-[11px] font-medium border ${!convertOutOfArea ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"}`}
                          >
                            Dentro
                          </button>
                          <button
                            type="button"
                            onClick={() => setConvertOutOfArea(true)}
                            className={`rounded-lg py-1 text-[11px] font-medium border ${convertOutOfArea ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"}`}
                          >
                            Fuera de zona
                          </button>
                        </div>
                      )}
                      {(convertZoneId === "__OUT__" || (!posZonesMode && convertOutOfArea)) && (
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          value={convertManualFee}
                          onChange={(e) => setConvertManualFee(e.target.value)}
                          placeholder="Monto del envío $ (vacío = provisorio)"
                          className="w-full h-8 px-2 text-xs rounded-lg border border-input bg-background"
                        />
                      )}
                      <div className="flex gap-1.5">
                        <Button size="sm" className="h-7 text-xs flex-1" disabled={converting} onClick={() => convertToDelivery(o.id)}>
                          {converting ? "..." : "Confirmar envío"}
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setConvertOrderId(null)}>Cancelar</Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
        </>
      )}

      {pickerProduct && (
        <ModifierPicker
          modifiers={modifiersMap[pickerProduct.id] || []}
          productName={pendingVariant ? `${pickerProduct.name}${dimSuffix(pendingVariant.color, pendingVariant.talle)}` : pickerProduct.name}
          basePrice={pendingVariant ? Number(pendingVariant.promo ?? pendingVariant.price) : unitPriceOf(pickerProduct)}
          onConfirm={handleModConfirm}
          onCancel={() => { setPickerProduct(null); setPendingVariant(null); }}
        />
      )}

      {comboPicker && (
        <ComboBuilderSheet
          combo={{
            id: comboPicker.id,
            name: comboPicker.name,
            description: (comboPicker as any).description ?? null,
            image_url: (comboPicker as any).image_url ?? null,
            price: Number(comboPicker.price),
            promo_price: comboPicker.promo_price != null ? Number(comboPicker.promo_price) : null,
            category: comboPicker.category ?? null,
          }}
          members={(comboMap[comboPicker.id] || []).map((m) => ({ product_id: m.product_id, name: m.name, qty: m.qty }))}
          variantsBy={variantsMap as any}
          mode="line"
          mods={modifiersMap[comboPicker.id] || []}
          onConfirm={({ members: rows, mods: pickedMods }) => {
            addLine(comboPicker, null, 1, unitPriceOf(comboPicker), pickedMods.length > 0 ? (pickedMods as CartModifier[]) : undefined, rows);
            setComboPicker(null);
          }}
          onClose={() => setComboPicker(null)}
        />
      )}

      {variantPicker && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/50 p-4" onClick={() => setVariantPicker(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-card border border-border p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <h3 className="font-display text-base font-semibold">{variantPicker.name}</h3>
              <button onClick={() => setVariantPicker(null)} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" aria-label="Cerrar">✕</button>
            </div>
            <p className="text-xs text-muted-foreground mb-3">Elegí la variante</p>
            <div className="space-y-1.5 max-h-72 overflow-y-auto">
              {(variantsMap[variantPicker.id] || []).map((v) => {
                const stock = Math.max(0, Math.floor(Number(v.stock ?? 0)));
                const price = Number(v.promo ?? v.price);
                return (
                  <button
                    key={v.id}
                    disabled={stock <= 0}
                    onClick={() => chooseVariant(variantPicker, v)}
                    className="w-full flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm text-left hover:border-primary disabled:opacity-40"
                  >
                    <span className="flex-1 min-w-0">
                      <span className="font-medium">{dimSuffix(v.color, v.talle).trim() || "Único"}</span>
                      <span className="block text-[11px] text-muted-foreground">
                        {stock <= 0 ? "Sin stock" : stock <= 5 ? `¡Quedan ${stock}!` : `Stock: ${stock}`}
                      </span>
                    </span>
                    <span className="tabular-nums font-semibold">
                      {v.promo != null && (
                        <span className="mr-1.5 text-xs text-muted-foreground line-through font-normal">
                          ${Number(v.price).toLocaleString("es-AR")}
                        </span>
                      )}
                      ${price.toLocaleString("es-AR")}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {presPicker && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/50 p-4" onClick={() => setPresPicker(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-card border border-border p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <h3 className="font-display text-base font-semibold">{presPicker.name}</h3>
              <button onClick={() => setPresPicker(null)} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" aria-label="Cerrar">✕</button>
            </div>
            <p className="text-xs text-muted-foreground mb-3">Elegí la presentación</p>
            <div className="space-y-1.5 max-h-72 overflow-y-auto">
              {(presPicker.presentations || []).map((p: any) => {
                const hasStockControl = p.stock_control === true;
                const stock = p.stock == null ? null : Math.max(0, Math.floor(Number(p.stock)));
                const price = Number(p.promo_price ?? p.price);
                const qty = Number(p.presentation_qty) || 1;
                const perKg = qty > 0 ? price / qty : 0;
                return (
                  <button
                    key={p.id}
                    disabled={hasStockControl && (stock ?? 0) <= 0}
                    onClick={() => { add(p); setPresPicker(null); }}
                    className="w-full flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm text-left hover:border-primary disabled:opacity-40"
                  >
                    <span className="flex-1 min-w-0">
                      <span className="font-medium">{p.presentation_label || p.name}</span>
                      <span className="block text-[11px] text-muted-foreground">
                        {hasStockControl && (stock ?? 0) <= 0
                          ? "Sin stock"
                          : stock == null
                            ? "Disponible"
                            : stock <= 5
                              ? `¡Quedan ${stock}!`
                              : `Stock: ${stock}`}
                        {perKg > 0 && ` · $${Math.round(perKg).toLocaleString("es-AR")}/kg`}
                      </span>
                    </span>
                    <span className="tabular-nums font-semibold">
                      ${price.toLocaleString("es-AR")}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {/* Modal de modalidad (solo desktop): datos que requiere retiro/delivery */}
      {methodModal && (
        <div
          id="pos-fiado-customer-modal"
          className="hidden sm:flex fixed inset-0 z-[80] items-center justify-center bg-black/50 p-4"
          onClick={() => { setMethodModal(null); setMethodMsg(""); }}
          onKeyDown={(e) => {
            // Esc cierra solo este selector, no el modal de cobro de abajo.
            if (e.key === "Escape") {
              e.stopPropagation();
              setMethodModal(null);
              setMethodMsg("");
            }
          }}
        >
          <div className="w-full max-w-md rounded-2xl bg-card border border-border shadow-xl flex flex-col max-h-[85vh]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 pt-4 pb-1">
              <div>
                <h3 className="font-display text-base font-semibold">
                  {methodModal === "fiado"
                    ? "📓 Fiado — elegí el cliente"
                    : methodModal === "delivery"
                      ? "🛵 Datos del envío"
                      : "🛍️ Datos del retiro"}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {methodModal === "fiado"
                    ? "El fiado requiere nombre y celular real del cliente."
                    : methodModal === "delivery"
                      ? "El teléfono es obligatorio para el envío."
                      : "Opcional: asociá el cliente para la ficha y avisos."}
                </p>
              </div>
              <button onClick={() => { setMethodModal(null); setMethodMsg(""); }} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" aria-label="Cerrar">✕</button>
            </div>
            <div className="px-4 py-2 overflow-y-auto">{saleDetailsFields}</div>
            {methodMsg && (
              <p className="mx-4 mb-1 text-xs rounded-lg px-3 py-2 text-red-700 bg-red-50">{methodMsg}</p>
            )}
            <div className="flex gap-2 px-4 pb-4 pt-1">
              <Button className="flex-1" onClick={confirmMethodModal}>
                Listo
              </Button>
              <Button variant="outline" onClick={clearCustomer}>
                Limpiar
              </Button>
            </div>
          </div>
        </div>
      )}
      <WeighModal
        open={weighOpen}
        vendorId={vendorId}
        rules={weightRules}
        resolveCode={findWeighProduct}
        priceOf={(p) => unitPriceOf(p as Product)}
        onAddKg={(p, kg) => {
          addLine(p as Product, null, kg, unitPriceOf(p as Product), []);
          // addLine arranca las líneas por kilo en 0 (se pesan en la línea);
          // sin esto el peso del modal se perdía y el ítem quedaba en $0.
          setLineKg(lineKey(p.id, undefined, []), kg);
          setFocusKgKey(null);
          setMsg(`Pesado ${kg.toLocaleString("es-AR", { minimumFractionDigits: 3, maximumFractionDigits: 3 })} kg · ${p.name}`);
          searchRef.current?.focus();
        }}
        onAddUnit={(p) => add(p as Product)}
        onNotice={setMsg}
        onClose={() => setWeighOpen(false)}
      />
      {posMode && (
        <PosPayModal
          open={payModalOpen}
          onClose={() => setPayModalOpen(false)}
          total={payableTotal}
          meta={
            <p className="text-[11px] text-muted-foreground">
              {items.length} ítems · {method === "direct" ? "Directa" : method === "pickup" ? "Retiro" : "Envío"}
              {" · "}
              {payAtPickupEff ? "⏳ Cobrar al retirar" : payment === "qr" ? "📱 Con QR" : PAYMENT_OPTIONS.find((o) => o.key === payment)?.label || payment}
              {manualDiscountAmount > 0 ? ` · descuento −$${manualDiscountAmount.toLocaleString("es-AR")}` : ""}
              {withFiscal && fiscalReady && !payAtPickupEff ? " · Factura C" : ""}
            </p>
          }
          footer={
            <div className="w-full space-y-2">
              <label
                className="flex items-center gap-2 text-xs font-medium"
                onClick={(e) => {
                  if (!fiscalReady) {
                    e.preventDefault();
                    setMsg("Con comprobante fiscal requiere facturación configurada (Config → Fiscal)");
                  }
                }}
              >
                <input
                  type="checkbox"
                  checked={withFiscal}
                  disabled={!fiscalReady || payAtPickupEff}
                  onChange={(e) => setWithFiscal(e.target.checked)}
                  className="h-4 w-4 rounded border-border"
                />
                🧾 Emitir Factura C{payAtPickupEff ? " (al cobrar en el retiro)" : ""}
                <kbd className="rounded border border-border bg-muted px-1 py-px font-mono text-[9px] font-semibold text-muted-foreground">
                  F8
                </kbd>
                {!fiscalReady && (
                  <span className="font-normal text-muted-foreground">(requiere configurar fiscal)</span>
                )}
              </label>
              {msg && <p className="text-[11px] leading-snug text-red-600">{msg}</p>}
              <p className="text-center text-[10px] text-muted-foreground">
                {payAtPickupEff ? "F2 armar pedido (sin cobrar)" : "← → medios · Enter elegir · F2 cobrar · F8 factura"}
              </p>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setPayModalOpen(false)}>
                  Cancelar <span className="opacity-60">Esc</span>
                </Button>
                <Button
                  type="button"
                  className="flex-1"
                  disabled={items.length === 0 || saving || shiftBlocked || paymentBlocked}
                  onClick={confirmPosCharge}
                >
                  {saving ? (loadOrder ? "Guardando..." : "Armando...") : loadOrder ? "💾 Guardar cambios" : payAtPickupEff ? `Armar pedido $${payableTotal.toLocaleString("es-AR")} · cobrar al retirar` : `Cobrar $${payableTotal.toLocaleString("es-AR")}`}
                  <span className="ml-1 opacity-70">F2</span>
                </Button>
              </div>
            </div>
          }
        >
          {payControls}
        </PosPayModal>
      )}
      <PosSuccessModal data={successData} onClose={() => setSuccessData(null)} />
      <MpQrModal
        open={qrOpen}
        onClose={() => {
          setQrOpen(false);
          setQrOrderId(null);
        }}
        amount={qrAmount || payableTotal}
        orderId={qrOrderId}
        isDirect={method === "direct"}
        concept={`Cobro ${storeBrand?.name || ""}`.trim()}
        storeName={storeBrand?.name ?? null}
        storeLogo={storeBrand?.logo ?? null}
        fiscalAutoEmit={fiscalAutoEmit}
        onPaid={(id) => {
          if (!qrOrderId) return;
          // La factura la emite el servidor (webhook de MP / markPaid del QR).
          // Antes la emitía acá y al cerrar el navegador nunca se facturaba.
          // Impresión no fiscal si auto_print está ON.
          if (autoPrint) {
            fetch("/api/print", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orderId: qrOrderId, type: "ticket", ...(method === "direct" ? { direct: true } : {}) }),
            }).catch(() => {});
          }
          clearSaleForm();
        }}
      />
      <PosPriceCheck
        open={posPriceCheckOpen}
        onClose={() => setPosPriceCheckOpen(false)}
        products={products}
        variantsMap={variantsMap}
      />
    </div>
  );
}
