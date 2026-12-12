"use client";

import { Suspense, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRenderGuard } from "@/hooks/use-render-guard";
import { TabErrorBoundary } from "@/components/dashboard/tab-error-boundary";
import { saveDraft, loadDraft, clearDraft } from "@/lib/draft";
import { refreshSession } from "@/lib/auth-refresh";
import dynamic from "next/dynamic";
import {
  Menu,
  ExternalLink,
  Search,
  AlertTriangle,
  Home,
  Package,
  ChefHat,
  Monitor,
  Table,
  CalendarDays,
  MoreHorizontal,
  Sparkles,
  X,
  Wrench,
  Shirt,
  ShoppingBag,
  Utensils,
  FileText,
  BarChart,
  History,
  Star,
  Banknote,
  Landmark,
  MessageSquare,
  DollarSign,
  Users,
  Receipt,
  Boxes,
  Image,
  Camera,
  BookOpen,
  Share,
  Gift,
} from "lucide-react";
import { Button } from "@/components/ui/button";
// Modal de recorte: solo se carga cuando se abre (fuera del bundle inicial).
const ImageCropModal = dynamic(
  () => import("@/components/ui/image-crop-modal").then((m) => m.ImageCropModal),
  { ssr: false }
);
import { DEFAULT_ZONE } from "@/lib/config";
import { cartelTarget } from "@/lib/cartel";
import { shareVersionFor } from "@/lib/share-version";
import VendorSidebar from "@/components/vendor/vendor-sidebar";
import { configSectionStatus as getConfigSectionStatus, sectionsForVertical, CONFIG_SECTION_GROUPS, configSectionLabel, configSectionIcon } from "@/components/dashboard/config-nav";
import { StatusDot, configEnterState } from "@/components/dashboard/config-sections";
import { NotificationBell } from "@/components/nav/notification-bell";
import { UserMenu } from "@/components/nav/user-menu";
import { DashboardHome } from "@/components/dashboard/dashboard-home";
import { VendorBotCard } from "@/components/dashboard/vendor-bot-card";
import { OrdersKanban } from "@/components/dashboard/orders-kanban";
import { useKeyboardShortcuts } from "@/lib/use-keyboard-shortcuts";
import { buildClientWhatsAppUrl, ORDER_STATUS_COLORS, RETAIL_STATUS_LABELS, flowSteps, orderCondition, orderReadyLabel, orderNeedsKitchen, isSameBusinessDay, CONDITION_META } from "@/lib/order-utils";
import OrderDetailModal from "@/components/dashboard/order-detail-modal";
import { ApartadoModal } from "@/components/dashboard/apartado-modal";
import { apartadoInfo } from "@/lib/apartado";
import { isOrderBooking } from "@/lib/agenda";
import DashboardGastro from "@/components/dashboard/dashboard-gastro";
import DashboardComercio from "@/components/dashboard/dashboard-comercio";
import DashboardServicio from "@/components/dashboard/dashboard-servicio";
import DashboardEstetica from "@/components/dashboard/dashboard-estetica";
import { EsteticaServicesManager } from "@/components/dashboard/estetica-managers";
import DashboardGenerico from "@/components/dashboard/dashboard-generico";
import { GalleryManager } from "@/components/dashboard/gallery-manager";
import { GiftcardsTab } from "@/components/dashboard/giftcards-tab";
import DashboardModa from "@/components/dashboard/dashboard-moda";
import { VendorAnalytics } from "@/components/dashboard/vendor-analytics";
import { VendorReviews } from "@/components/vendor/vendor-reviews";
import { VendorOrderHistory } from "@/components/dashboard/vendor-order-history";
import { RecipeManager } from "@/components/dashboard/recipe-manager";
import { ProductManager } from "@/components/dashboard/product-manager";
import { MenuStudio } from "@/components/dashboard/menu-studio";
import { QuickCapture } from "@/components/vendor/quick-capture";
import { TvScreenManager } from "@/components/vendor/tv-screen-manager";
import ComandaKDS from "@/components/dashboard/comanda-kds";
import { playNewOrderAlert, resumeAudioContext, startTitleFlash, stopTitleFlash, startRepeatAlert, stopRepeatAlert } from "@/lib/sounds";
import { PushAlertCard } from "@/components/dashboard/push-alert-card";
import { WaRemindersCard } from "@/components/dashboard/wa-reminders-card";
import { resolveVendorPlan, daysLeft, type FeatureKey } from "@/lib/plans";
import { PlanBanner } from "@/components/vendor/plan-banner";
import { PlanLock } from "@/components/vendor/plan-lock";
import { Mostrador } from "@/components/vendor/mostrador";
import { Mesas } from "@/components/vendor/mesas";
import { CajaManager } from "@/components/dashboard/caja-manager";
import { ExpensesManager } from "@/components/dashboard/expenses-manager";
import { BankReconciliationManager } from "@/components/dashboard/bank-reconciliation-manager";
import { FiscalConfigSection } from "@/components/dashboard/fiscal-config-section";
import { InventoryTab } from "@/components/dashboard/inventory-tab";
import { CustomersManager } from "@/components/dashboard/customers-manager";
import { PromosSection } from "@/components/dashboard/promos-section";
import { OpenToggle } from "@/components/vendor/open-toggle";
import { DeliveryToggle } from "@/components/vendor/delivery-toggle";
import { PrepTimeControl } from "@/components/vendor/prep-time-control";
import { PrinterStatus } from "@/components/vendor/printer-status";
import { CashShiftPill } from "@/components/vendor/cash-shift-pill";
import { type OwnerStore } from "@/components/vendor/store-switcher";
import { OfflineBanner } from "@/components/vendor/offline-banner";
import { OfflineConflicts } from "@/components/vendor/offline-conflicts";
import { usePendingSyncCount } from "@/hooks/use-online-status";
import { clearVendorData, ensurePersisted, getVendorSnapshot, saveVendorSnapshot } from "@/lib/offline-db";
import { cashPctFromVendor, saveCashFromResponse, saveCatalogFromDashboardLoad, saveTablesFromDashboardLoad } from "@/lib/offline-snapshot";
import { enqueueOrderPatch, isLocalOrderId } from "@/lib/offline-kitchen";
import { getActiveCashBoxId } from "@/lib/cash-boxes";
import { syncOutbox } from "@/lib/sync-engine";
import { useToast } from "@/lib/toast";
import { DeliveryBoard } from "@/components/vendor/delivery-board";
import type { ProductModifier, VendorGallery, Booking, Vertical, Product as DBProduct, Order, ProductVariant, ProductImage, OrderItem, PlanStatus, Plan, Vendor as VendorDB } from "@/types/database";

type Vendor = {
  id: string;
  user_id: string;
  store_name: string;
  slug: string | null;
  category: string | null;
  vertical: Vertical;
  neighborhood: string | null;
  whatsapp: string | null;
  phone: string | null;
  instagram: string | null;
  facebook: string | null;
  payment_methods: string | null;
  delivery_options: string | null;
  services_list: string | null;
  service_area: string | null;
  free_estimate: boolean | null;
  accepting_quotes: boolean;
  verified: boolean;
  hours: string | null;
  open_override?: boolean | null;
  location: string | null;
  address: string | null;
  lat?: number | null;
  lng?: number | null;
  description: string | null;
  image_url: string | null;
  logo_url: string | null;
  prep_time_min: number | null;
  urgent_enabled: boolean;
  /** % de seña por defecto (moda/servicios). NULL = 30. */
  deposit_default_pct?: number | null;
  is_admin: boolean;
  printer_ip: string | null;
  printer_port: number | null;
  paper_size: string | null;
  auto_print: boolean;
  transfer_alias?: string | null;
  transfer_cbu?: string | null;
  transfer_holder?: string | null;
  block_unpaid_orders?: boolean;
  mp_user_id?: number | null;
  mp_connected_at?: string | null;
  food_cost_warn?: number | null;
  food_cost_bad?: number | null;
  accepts_online_orders?: boolean | null;
  scale_label_config?: unknown;
  plan_id: string | null;
  plan_status: PlanStatus;
  plan_expires_at: string | null;
  trial_ends_at: string | null;
  created_at: string;
};

type Offer = DBProduct;

type MenuCategory = { id: string; name: string; position: number };

  type DashTab = "hoy" | "config" | "menu" | "quick" | "orders" | "pedidos" | "mostrador" | "history" | "comanda" | "analytics" | "pos" | "mesas" | "caja" | "gastos" | "bancos" | "clientes" | "reviews" | "recetas" | "fiscal" | "inventario" | "galeria" | "promos" | "tarjetas" | "pantalla" | "servicios" | "taller";

/**
 * Segunda columna de Configuración en desktop (estilo Fudo): la usan todas
 * las verticales con el mismo render; solo cambia la lista de secciones.
 */
function ConfigDesktopNav({
  vendor,
  configSection,
  onSelect,
}: {
  vendor: Vendor | null;
  configSection: string;
  onSelect: (id: string) => void;
}) {
  return (
    <nav className="hidden md:block w-56 flex-shrink-0 md:sticky md:top-24 self-start rounded-xl border border-border bg-card p-3 space-y-4">
      {CONFIG_SECTION_GROUPS.map((g) => {
        const items = (sectionsForVertical(vendor?.vertical) ?? []).filter((id) =>
          g.sections.includes(id)
        );
        if (items.length === 0) return null;
        return (
          <div key={g.id}>
            <p className="px-2 mb-1 text-[10px] font-bold uppercase tracking-wider text-foreground/70">
              {g.label}
            </p>
            <div className="space-y-0.5 border-l-2 border-border/40 ml-2 pl-2">
              {items.map((id) => {
                const Icon = configSectionIcon(id);
                const st = getConfigSectionStatus(id, vendor);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelect(id)}
                    className={`w-full flex items-center gap-2.5 px-2 py-2 rounded-lg text-sm font-medium text-left transition-colors ${
                      configSection === id
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    <Icon className="h-4 w-4 flex-shrink-0" />
                    <span className="flex-1 truncate">{configSectionLabel(id, vendor?.vertical)}</span>
                    {st && <StatusDot status={st} />}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </nav>
  );
}

// Tabs pesados con fetch propio: se memoizan para no re-renderizarlos en cada
// tecla/búsqueda del dashboard (solo cambian cuando cambian sus props).
const MemoMostrador = memo(Mostrador);
const MemoMesas = memo(Mesas);
const MemoCajaManager = memo(CajaManager);
const MemoExpensesManager = memo(ExpensesManager);
const MemoBankReconciliationManager = memo(BankReconciliationManager);
const MemoCustomersManager = memo(CustomersManager);
const MemoComandaKDS = memo(ComandaKDS);
const MemoVendorAnalytics = memo(VendorAnalytics);
const MemoVendorReviews = memo(VendorReviews);
const MemoVendorOrderHistory = memo(VendorOrderHistory);
const MemoProductManager = memo(ProductManager);
const MemoMenuStudio = memo(MenuStudio);
const MemoRecipeManager = memo(RecipeManager);
const MemoDashboardHome = memo(DashboardHome);
const MemoInventoryTab = memo(InventoryTab);
const MemoDeliveryBoard = memo(DeliveryBoard);

const STATUS_LABELS: Record<Order["status"], string> = {
  new: "Nuevo", confirmed: "Confirmado", preparing: "Preparando", ready: "Listo", sent: "Enviado", completed: "Completado", cancelled: "Cancelado",
};

const STATUS_COLORS: Record<Order["status"], string> = {
  new: "bg-sun/20 text-ink", confirmed: "bg-amber-100 text-amber-700", preparing: "bg-orange-100 text-orange-700", ready: "bg-green-100 text-green-700", sent: "bg-purple-100 text-purple-700", completed: "bg-gray-100 text-gray-500", cancelled: "bg-red-100 text-red-700",
};

export default function VendorDashboard() {
  return (
    <Suspense fallback={<div className="container mx-auto px-4 py-8"><p className="text-muted-foreground">Cargando...</p></div>}>
      <VendorDashboardInner />
    </Suspense>
  );
}

function VendorDashboardInner() {
  useRenderGuard("VendorDashboardInner");
  const router = useRouter();
  const searchParams = useSearchParams();
  const impersonatingId = searchParams.get("as");
  const [vendor, setVendor] = useState<Vendor | null>(null);
  const [staffRole, setStaffRole] = useState<"owner" | "delivery" | "staff" | null>(null);
  const [staffLevel, setStaffLevel] = useState<"admin" | "empleado" | null>(null);
  const [previewSession, setPreviewSession] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  // Multi-tienda: comercios propios para el switcher del header.
  const [ownerStores, setOwnerStores] = useState<OwnerStore[]>([]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  // Resumen del día desde el servidor (ventas vendidas vs. cobradas). null =
  // sin dato (offline o respuesta vieja): el panel cae al cálculo local.
  const [salesToday, setSalesToday] = useState<{
    vendido: { count: number; net: number };
    cobrado: { net: number };
    pendiente: number;
  } | null>(null);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [modifiers, setModifiers] = useState<ProductModifier[]>([]);
  const [gallery, setGallery] = useState<VendorGallery[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  // Solicitudes de servicios (para badges y tabs de presupuestos/turnos).
  const [quotes, setQuotes] = useState<Record<string, unknown>[]>([]);
  const [serviceQuota, setServiceQuota] = useState<{ used: number; limit: number | null } | null>(null);
  const [canQuotePrice, setCanQuotePrice] = useState(false);
  const [canDeposits, setCanDeposits] = useState(false);
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [productImages, setProductImages] = useState<ProductImage[]>([]);
  // Componentes de combos por producto (MenuStudio: editor + solapa Combos).
  const [comboItemsByProduct, setComboItemsByProduct] = useState<Record<string, { product_id: string; name: string; price: number; qty: number; image_url?: string | null }[]>>({});
  const [tab, setTab] = useState<DashTab>("hoy");
  // Sección activa de Config (sidebar única): se persiste por vertical con
  // la misma key que usa el shell (ConfigSections) en cada dashboard.
  const [configSection, setConfigSection] = useState<string>("perfil");
  // Filtro inicial del tablero taller (deep-link desde los contadores de Hoy).
  const [goTallerFilter, setGoTallerFilter] = useState<string | null>(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(`portal659-config-${vendor?.vertical || "gastro"}`);
      // "impresora" legacy nunca se restaura (era el bug: quedaba pegada).
      if (saved && saved !== "impresora") setConfigSection(saved);
    } catch {
      /* sin storage: default */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendor?.vertical]);
  const handleConfigSection = useCallback(
    (id: string) => {
      setConfigSection(id);
      setTab("config");
      // La impresora no se persiste (ver ConfigSections.activate).
      if (id === "impresora") return;
      try {
        localStorage.setItem(`portal659-config-${vendor?.vertical || "gastro"}`, id);
      } catch {
        /* noop */
      }
    },
    [vendor?.vertical]
  );
  // Entrar a Configuración arranca siempre en el menú (mobile, drill-down
  // cerrado) / Perfil (desktop). Corre en el handler (sincrónico, antes del
  // re-render) para que el auto-open del shell no lo reabra. Las entradas
  // con sección explícita (sidebar de Config, atajo 🖨️) usan
  // handleConfigSection y no pasan por acá.
  const enterConfigTab = useCallback(() => {
    configEnterState.suppressNextAutoOpen = true;
    setConfigSection("perfil");
    try {
      localStorage.setItem(`portal659-config-${vendor?.vertical || "gastro"}`, "perfil");
      const url = new URL(window.location.href);
      if (url.searchParams.has("seccion")) {
        url.searchParams.delete("seccion");
        window.history.replaceState(window.history.state, "", url.toString());
      }
    } catch {
      /* noop */
    }
    window.dispatchEvent(new Event("portal:config-enter"));
    setTab("config");
  }, [vendor?.vertical]);
  // Las pestañas pesadas (fetch propio: comanda, mostrador, mesas, analytics,
  // reviews) se montan recién cuando el usuario las abre por primera vez.
  // Así el arranque del dashboard hace ~12 requests en vez de ~20 y el pool
  // de la DB no se satura (causa del "no se pudo cargar" en Comanda/Mesas).
  // "menu" NO está en el arranque a propósito: el Catálogo dibuja el listado
  // completo y con catálogos grandes (7000+) montarlo desde el inicio hacía
  // lenta toda la navegación. Se monta al entrar al tab.
  const [mountedTabs, setMountedTabs] = useState<Set<string>>(new Set(["hoy", "orders", "config"]));
  useEffect(() => {
    setMountedTabs((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
  }, [tab]);

  // Atajo desde Configuración → pestaña Menú (la gestión de la carta del
  // comercio gastro vive integrada ahí; Config muestra un acceso directo).
  useEffect(() => {
    const handler = () => setTab("menu");
    window.addEventListener("portal:go-menu", handler);
    return () => window.removeEventListener("portal:go-menu", handler);
  }, []);
  // Atajo desde Catálogo → Etiquetas → solapa Adhesiva: salta directo a la
  // sección de configuración indicada por detail (ej. "balanza").
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail) handleConfigSection(detail);
    };
    window.addEventListener("portal:go-config", handler);
    return () => window.removeEventListener("portal:go-config", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Atajo desde Configuración → pestaña Facturación (misma idea: la
  // operatoria fiscal vive en su propia pestaña; Config muestra el acceso).
  useEffect(() => {
    const handler = () => setTab("fiscal");
    window.addEventListener("portal:open-fiscal-tab", handler);
    return () => window.removeEventListener("portal:open-fiscal-tab", handler);
  }, []);
  // Deep-link ?seccion=fiscal: va directo a la pestaña (el shell de Config
  // igual abre su acceso; la pestaña manda).
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get("seccion") === "fiscal") {
        url.searchParams.delete("seccion");
        window.history.replaceState(window.history.state, "", url.toString());
        setTab("fiscal");
      }
    } catch {
      /* noop */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Modo riel (desktop): la sidebar izquierda se estrecha a íconos y los
  // grupos abren en flyout. Persiste por navegadora; default = riel.
  const [rail, setRail] = useState(false);
  useEffect(() => {
    try {
      // Forzar expandido por defecto para que se vea la reorganización.
      // El usuario puede colapsar manualmente con el botón del sidebar.
      const saved = window.localStorage.getItem("portal659-sidebar-rail-v2");
      if (saved === "1") setRail(true);
      else setRail(false);
    } catch { /* storage bloqueado: default expandido */ }
  }, []);
  const toggleRail = useCallback(() => {
    setRail((v) => {
      const next = !v;
      try { window.localStorage.setItem("portal659-sidebar-rail-v2", next ? "1" : "0"); } catch { /* noop */ }
      return next;
    });
  }, []);
  const [moreOpen, setMoreOpen] = useState(false);
  // Fullscreen del navegador (modo cocina de la Comanda).
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const onFs = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);
  // Modo cocina puro: fullscreen + pestaña Comanda. En sm+ se esconde todo
  // el cromo (sidebar, header, bottom nav); en celu (<sm) no se esconde nada.
  const kitchenMode = isFullscreen && tab === "comanda";
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState("");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [orderUsage, setOrderUsage] = useState<{ ordersThisMonth: number; maxOrdersMonth: number | null }>({
    ordersThisMonth: 0,
    maxOrdersMonth: null,
  });
  const [shareOpen, setShareOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [shareTarget, setShareTarget] = useState<"tienda" | "carta">("tienda");
  // Cache-buster de la tarjeta OG: se renueva al abrir el modal para ver la
  // tarjeta recién generada (la que verá WhatsApp), no la cacheada.
  const [cardPreviewKey, setCardPreviewKey] = useState(0);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);
  const [cropAspect, setCropAspect] = useState(3 / 1);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>("all");
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  // Borrador de UI (24h): pestaña, filtros y pedido abierto sobreviven a recargas.
  const dashDraftReady = useRef(false);
  const pendingOrderId = useRef<string | null>(null);
  const [bookingHighlight, setBookingHighlight] = useState<string | null>(null);
  const VALID_TABS: DashTab[] = ["hoy", "config", "menu", "quick", "orders", "pedidos", "mostrador", "history", "comanda", "analytics", "pos", "mesas", "caja", "gastos", "bancos", "clientes", "reviews", "recetas", "fiscal", "inventario", "promos", "tarjetas", "pantalla", "servicios", "taller"];
  useEffect(() => {
    if (dashDraftReady.current || !vendor?.id) return;
    dashDraftReady.current = true;
    // Deep-link ?tab= (push del recordatorio "Turnos de mañana"): gana sobre
    // el borrador. "turnos" = la agenda del vertical de servicios/estética.
    let deepTab: string | null = null;
    try {
      const raw = new URLSearchParams(window.location.search).get("tab");
      if (raw) {
        deepTab = raw === "turnos" ? "pos" : raw;
        const url = new URL(window.location.href);
        url.searchParams.delete("tab");
        window.history.replaceState(window.history.state, "", url.toString());
      }
    } catch { /* noop */ }
    try {
      const bParam = new URLSearchParams(window.location.search).get("booking");
      if (bParam) {
        setBookingHighlight(bParam);
        const url = new URL(window.location.href);
        url.searchParams.delete("booking");
        window.history.replaceState(window.history.state, "", url.toString());
      }
    } catch { /* noop */ }
    try {
      const d = loadDraft<{ tab?: string; orderSearch?: string; orderStatusFilter?: string; selectedOrderId?: string | null }>(vendor.id, "dashboard");
      const isTabValid = (t?: string | null) => !!t && (VALID_TABS as string[]).includes(t);
      const chosen = isTabValid(deepTab) ? deepTab : isTabValid(d?.tab) ? d!.tab : null;
      if (chosen) setTab(chosen as DashTab);
      if (d) {
        if (typeof d.orderSearch === "string") setOrderSearch(d.orderSearch);
        if (typeof d.orderStatusFilter === "string") setOrderStatusFilter(d.orderStatusFilter);
        if (d.selectedOrderId) pendingOrderId.current = d.selectedOrderId;
      }
    } catch { /* borrador corrupto: se ignora */ }
  }, [vendor?.id]);
  useEffect(() => {
    if (!dashDraftReady.current || !vendor?.id) return;
    const t = setTimeout(() => {
      saveDraft(vendor.id, "dashboard", {
        tab, orderSearch, orderStatusFilter,
        selectedOrderId: selectedOrder?.id || null,
      });
    }, 400);
    return () => clearTimeout(t);
  }, [tab, orderSearch, orderStatusFilter, selectedOrder, vendor?.id]);
  // Reabrir el pedido si sigue en lista (los tildes ya están en el servidor).
  useEffect(() => {
    if (!pendingOrderId.current || selectedOrder || orders.length === 0) return;
    const match = orders.find((o) => o.id === pendingOrderId.current);
    pendingOrderId.current = null;
    if (match) setSelectedOrder(match);
  }, [orders, selectedOrder]);
  const [apartadoOpen, setApartadoOpen] = useState(false);
  const [cropTitle, setCropTitle] = useState("Ajustá tu foto");
  const [cropTarget, setCropTarget] = useState<"cover" | "logo" | "offer">("cover");

  // Callbacks estables para el hook de teclado y los tabs memoizados.
  const { addToast } = useToast();
  const [clientHighlight, setClientHighlight] = useState<{ phone: string; nonce: number } | null>(null);
  const handleTabChange = useCallback((t: DashTab, phone?: string | null) => {
    if (t === "config") { enterConfigTab(); return; }
    setTab(t);
    if (t === "clientes" && phone) setClientHighlight({ phone, nonce: Date.now() });
  }, [enterConfigTab]);
  const openOrderDetail = useCallback((o: Order) => setSelectedOrder(o), []);
  // Atajo Mostrador/Mesas → pestaña Caja (banner "abrí la caja").
  useEffect(() => {
    const handler = () => handleTabChange("caja");
    window.addEventListener("portal:go-caja", handler);
    return () => window.removeEventListener("portal:go-caja", handler);
  }, [handleTabChange]);
  // Atajo Catálogo → pestaña Tarjetas (las filas giftcard se gestionan ahí).
  useEffect(() => {
    const handler = () => handleTabChange("tarjetas");
    window.addEventListener("portal:go-tarjetas", handler);
    return () => window.removeEventListener("portal:go-tarjetas", handler);
  }, [handleTabChange]);
  // Contadores del Hoy (taller) → tab 🛠️ Taller con filtro, o tab Turnos día.
  useEffect(() => {
    const hTaller = (e: Event) => {
      const detail = (e as CustomEvent<{ filter?: string }>).detail || {};
      setGoTallerFilter((detail.filter as any) || null);
      handleTabChange("taller");
    };
    const hTurnos = () => handleTabChange("pos");
    window.addEventListener("portal:go-taller", hTaller);
    window.addEventListener("portal:go-turnos", hTurnos);
    return () => {
      window.removeEventListener("portal:go-taller", hTaller);
      window.removeEventListener("portal:go-turnos", hTurnos);
    };
  }, [handleTabChange]);
  // Gastos automáticos ("Ver origen" en Gastos) → pestaña del origen: compra
  // (Inventario→Compras, con la compra resaltada) o movimiento de caja.
  const [purchaseHighlight, setPurchaseHighlight] = useState<{ id: string; nonce: number } | null>(null);
  useEffect(() => {
    const handler = (ev: Event) => {
      const d = (ev as CustomEvent<{ source?: string; source_id?: string | null }>).detail;
      if (d?.source === "compra" && d.source_id) {
        handleTabChange("inventario");
        setPurchaseHighlight({ id: d.source_id, nonce: Date.now() });
      } else if (d?.source === "caja") {
        handleTabChange("caja");
      }
    };
    window.addEventListener("portal:go-origen", handler);
    return () => window.removeEventListener("portal:go-origen", handler);
  }, [handleTabChange]);
  // Pedido de cierre desde la pill del header: va a Caja y auto-abre el
  // pre-cierre (el tab monta lazy: el contador llega como prop).
  const [cashCloseReq, setCashCloseReq] = useState(0);
  const requestCashClose = useCallback(() => {
    handleTabChange("caja");
    setCashCloseReq((n) => n + 1);
  }, [handleTabChange]);

  // Keyboard shortcuts: Ctrl+1-9 para tabs, Escape para cerrar modales
  useKeyboardShortcuts({
    onTabChange: handleTabChange,
    onEscape: () => {
      if (selectedOrder) setSelectedOrder(null);
      else if (shareOpen) setShareOpen(false);
      else if (cropOpen) setCropOpen(false);
    },
    enabled: !loading && !!vendor,
  });

  async function uploadImage(file: File, folder: string): Promise<string | null> {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("folder", folder);
    try {
      const res = await fetch("/api/vendor/upload", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      return data.url || null;
    } catch {
      return null;
    }
  }
  // Callback del recorte: quien abrió el crop recibe el archivo YA recortado
  // (no una URL blob:, que no existe en el servidor).
  const cropDoneRef = useRef<((file: File) => void) | null>(null);
  const [ordersLoading, setOrdersLoading] = useState(false);

  const loadOrdersOnly = useCallback(async () => {
    setOrdersLoading(true);
    try {
      const res = await fetch("/api/vendor/orders");
      const data = await res.json();
      if (data.orders) setOrders(data.orders);
      if (data.today) setSalesToday(data.today);
    } catch { /* noop */ }
    finally {
      setOrdersLoading(false);
    }
  }, []);

  // Solicitudes de servicios (bandeja + badges). Separado de loadData para
  // refrescar tras responder sin recargar todo el dashboard.
  const loadServiceData = useCallback(async () => {
    try {
      const [qRes, quotaRes] = await Promise.all([
        fetch("/api/vendor/quotes").catch(() => null),
        fetch("/api/vendor/service-quota").catch(() => null),
      ]);
      if (qRes?.ok) {
        const data = await qRes.json().catch(() => ({}));
        if (!data.error) {
          setQuotes(data.quotes || []);
          setCanQuotePrice(data.canQuotePrice === true);
          setCanDeposits(data.canDeposits === true);
        }
      }
      if (quotaRes?.ok) {
        const data = await quotaRes.json().catch(() => ({}));
        if (!data.error) setServiceQuota({ used: data.used || 0, limit: data.limit ?? null });
      }
    } catch { /* noop */ }
  }, []);

  // Bootstrap offline (F6): timestamp del snapshot cuando vendor se hidrató
  // sin red (null = carga normal online). Lo muestra el banner.
  const [bootstrappedAt, setBootstrappedAt] = useState<number | null>(null);

  const loadData = useCallback(async () => {
    // Sesión deslizante: si el access (7d) venció con el panel cerrado, el
    // refresh (cookie de 30d) lo renueva ANTES de las lecturas. Sin esto, un
    // mostrador abierto hace más de una semana moría en "No autenticado" al
    // cobrar. Falla silenciosa: si no se puede renovar, las lecturas siguen
    // su curso (y su 401 manda a login como siempre).
    await refreshSession();
    // Timeout global: un endpoint colgado no puede dejar el dashboard en
    // "Cargando..." para siempre (antes Promise.all esperaba a todos).
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    try {      const [meRes, offersRes, ordersRes, catsRes, modsRes, galRes, bkRes, variantsRes, imagesRes, plansRes, subsMeRes, tablesRes, cashRes] = await Promise.all([
        fetch("/api/vendor/me", { signal: ctrl.signal }).catch(() => null),
        fetch("/api/vendor/offers", { signal: ctrl.signal }).catch(() => null),
        fetch("/api/vendor/orders", { signal: ctrl.signal }).catch(() => null),
        fetch("/api/vendor/categories", { signal: ctrl.signal }).catch(() => null),
        fetch("/api/vendor/modifiers", { signal: ctrl.signal }).catch(() => null),
        fetch("/api/vendor/gallery", { signal: ctrl.signal }).catch(() => null),
        fetch("/api/vendor/bookings", { signal: ctrl.signal }).catch(() => null),
        fetch("/api/vendor/variants", { signal: ctrl.signal }).catch(() => null),
        fetch("/api/vendor/product-images", { signal: ctrl.signal }).catch(() => null),
        fetch("/api/subscriptions/plans", { signal: ctrl.signal }).catch(() => null),
        fetch("/api/subscriptions/me", { signal: ctrl.signal }).catch(() => null),
        // Mesas: con una sola carga online alcanza para operar Mesas sin red
        // (v20: antes el snapshot de mesas se guardaba solo al abrir el tab).
        fetch("/api/vendor/tables", { signal: ctrl.signal }).catch(() => null),
        // Caja default: seed del snapshot offline de la caja (pill/Caja
        // guardan la suya al refrescar). 403 plan_limit si no hay POS: no
        // se guarda nada y el resto del panel sigue igual.
        fetch("/api/vendor/cash-closing", { signal: ctrl.signal }).catch(() => null),
      ]);

      const me = meRes?.ok ? await meRes.json().catch(() => ({})) : (meRes?.status === 401 ? { error: "No autenticado" } : {});
      const off = offersRes?.ok ? await offersRes.json().catch(() => ({})) : {};
      const ord = ordersRes?.ok ? await ordersRes.json().catch(() => ({})) : {};
      const cats = catsRes?.ok ? await catsRes.json().catch(() => ({})) : {};
      const mods = modsRes?.ok ? await modsRes.json().catch(() => ({})) : {};
      const gal = galRes?.ok ? await galRes.json().catch(() => ({})) : {};
      const bk = bkRes?.ok ? await bkRes.json().catch(() => ({})) : {};
      const varData = variantsRes?.ok ? await variantsRes.json().catch(() => ({})) : {};
      const imagesData = imagesRes?.ok ? await imagesRes.json().catch(() => ({})) : {};
      const plansData = plansRes?.ok ? await plansRes.json().catch(() => ({})) : {};
      const subsMeData = subsMeRes?.ok ? await subsMeRes.json().catch(() => ({})) : {};
      const tablesData = tablesRes?.ok ? await tablesRes.json().catch(() => ({})) : {};
      const cashData = cashRes?.ok ? await cashRes.json().catch(() => ({})) : {};

      // Bootstrap offline (F6): si TODOS los fetch fallaron por red, hidratar
      // desde el snapshot (último vendor visto en este equipo). Un 401 es
      // sesión inválida y sigue a login (no confundir: acá solo nulls = red).
      const allFailed = [meRes, offersRes, ordersRes, catsRes, modsRes, galRes, bkRes, variantsRes, imagesRes, plansRes, subsMeRes, tablesRes, cashRes].every((r) => r === null);
      if (allFailed) {
        let ok = false;
        try {
          const lastId = window.localStorage.getItem("portal659_last_vendor");
          const snap = lastId ? await getVendorSnapshot(lastId) : null;
          // Repartidores no operan offline (su vista exige servidor).
          if (snap?.vendor && (snap.staffRole ?? null) !== "delivery") {
            setVendor(snap.vendor as unknown as Vendor);
            if (snap.staffRole) setStaffRole(snap.staffRole as "owner" | "delivery" | "staff");
            if ((snap as { staffLevel?: string }).staffLevel) {
              setStaffLevel((snap as { staffLevel?: string }).staffLevel as "admin" | "empleado");
            }
            if (Array.isArray(snap.plans) && snap.plans.length > 0) {
              setPlans(snap.plans as unknown as Plan[]);
            }
            setBootstrappedAt(snap.cachedAt);
            ok = true;
          }
        } catch {
          /* sin snapshot: cae al flujo normal (setup/login) */
        } finally {
          setLoading(false);
        }
        if (ok) return;
      }

      if (me.error === "No autenticado") { router.push("/login"); return; }
      // Admin sin tienda propia: redirigir al listado de comercios para
      // impersonar uno (Portal 659 no tiene tienda propia).
      if (!me.vendor && me.isAdmin) { router.push("/admin/comercios"); return; }
      if (me.preview) setPreviewSession(true);
      if (me.vendor) {
        setVendor(me.vendor);
        setBootstrappedAt(null);
        try {
          window.localStorage.setItem("portal659_last_vendor", String((me.vendor as any).id || ""));
        } catch {
          /* noop */
        }
      }
      if (Array.isArray(me.vendors)) setOwnerStores(me.vendors);
      if (me.staffRole) setStaffRole(me.staffRole);
      if (me.staffLevel) setStaffLevel(me.staffLevel);
      if (me.userId) setUserId(me.userId);
      if (off.offers) setOffers(off.offers);
      if (off.comboItemsByProduct) setComboItemsByProduct(off.comboItemsByProduct);
      if (ord.orders) setOrders(ord.orders);
      if (ord.today) setSalesToday(ord.today);
      if (cats.categories) setCategories(cats.categories);
      if (mods.modifiers) setModifiers(mods.modifiers);
      if (gal.gallery) setGallery(gal.gallery);
      if (bk.bookings) setBookings(bk.bookings);
      if (varData.variants) setVariants(varData.variants);
      if (imagesData.images) setProductImages(imagesData.images);
      if (plansData.plans) setPlans(plansData.plans);
      if (subsMeData.usage) {
        setOrderUsage({
          ordersThisMonth: subsMeData.usage.ordersThisMonth ?? 0,
          maxOrdersMonth: subsMeData.usage.maxOrdersMonth ?? null,
        });
      }
      // Solicitudes solo para servicios y estética.
      if (me.vendor?.vertical === "servicio" || me.vendor?.vertical === "estetica" || me.vendor?.vertical === "salud" || me.vendor?.vertical === "taller") await loadServiceData();

      // Snapshots offline (v20): con esta carga alcanza para vender sin red
      // (catálogo + mesas). Antes se guardaban solo al abrir Mostrador/Mesas,
      // así que un comercio que no los había abierto no tenía nada guardado.
      if (me.vendor?.id) {
        const vid = String(me.vendor.id);
        saveCatalogFromDashboardLoad(vid, {
          offers: off.offers,
          modifiersByProduct: off.modifiersByProduct,
          comboItemsByProduct: off.comboItemsByProduct,
          variants: varData.variants,
          cashPct: cashPctFromVendor(me.vendor),
          vertical: (me.vendor.vertical as string | undefined) ?? null,
          scaleLabelConfig: (me.vendor as any).scale_label_config ?? null,
        });
        saveTablesFromDashboardLoad(vid, {
          tables: tablesData.tables,
          orders: ord.orders,
          cashPct: cashPctFromVendor(me.vendor),
        });
        // Snapshot de la caja default (por dispositivo, la pill guarda la activa).
        saveCashFromResponse(vid, "__default__", cashData?.summary ? cashData : null);
      }
    } catch (err) {
      console.error("[dashboard] loadData error:", err);
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
  }, [router, loadServiceData]);

  // Auto-refresco de turnos (cada 30s, solo si la pestaña está visible): los
  // turnos nuevos (p. ej. reserva con seña pagada por MP) aparecen sin
  // recargar manualmente.
  useEffect(() => {
    if (!vendor?.id) return;
    let cancelled = false;
    const refreshBookings = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch("/api/vendor/bookings", { credentials: "include" });
        const d = r.ok ? await r.json().catch(() => ({})) : {};
        if (!cancelled && Array.isArray(d?.bookings)) setBookings(d.bookings);
      } catch { /* best-effort */ }
    };
    const interval = setInterval(refreshBookings, 30000);
    const onVis = () => { if (document.visibilityState === "visible") refreshBookings(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { cancelled = true; clearInterval(interval); document.removeEventListener("visibilitychange", onVis); };
  }, [vendor?.id]);

  useEffect(() => {
    if (impersonatingId) {
      // Setear la cookie ANTES de cargar, para que los endpoints /api/vendor/* resuelvan el comercio impersonado.
      document.cookie = `portal659-admin-as=${impersonatingId}; path=/; max-age=7200; samesite=lax`;
    }
    loadData();
  }, [impersonatingId, loadData]);

  // --- Offline vendor (F1) ---
  // Anti-eviction del almacenamiento local (best-effort).
  useEffect(() => {
    ensurePersisted();
  }, []);
  // Snapshot vendor+planes tras cada carga exitosa: es lo que permite el
  // bootstrap offline (catálogo/config/plan sin red) y el plan offline.
  useEffect(() => {
    if (vendor?.id && plans.length > 0) {
      saveVendorSnapshot(vendor.id, {
        vendor: vendor as unknown as Record<string, any>,
        plans: plans as unknown as Record<string, any>[],
        staffRole: staffRole ?? null,
        staffLevel: staffLevel ?? null,
      }).catch(() => {});
    }
  }, [vendor, plans, staffRole, staffLevel]);
  // Protección multi-usuario: al cambiar de comercio (logout/login con otro
  // usuario, impersonación admin) se evictan las cachés de lectura del
  // anterior. El outbox/prints pendientes SE PRESERVA (clearVendorData no lo
  // toca: son ventas cobradas que se sincronizan al volver a ese vendor).
  const prevVendorIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!vendor?.id) return;
    if (prevVendorIdRef.current && prevVendorIdRef.current !== vendor.id) {
      clearVendorData(prevVendorIdRef.current).catch(() => {});
    }
    prevVendorIdRef.current = vendor.id;
  }, [vendor?.id]);

  // --- Sync engine offline (F3): drena el outbox al reconectar ---
  // Triggers: mount, evento outbox-changed (tras encolar/sincronizar),
  // online, pestaña visible y polling 30s (fallback iOS sin Background Sync).
  // Con outbox vacío es 1 lectura IDB, sin red.
  useEffect(() => {
    if (!vendor?.id) return;
    const vendorId = vendor.id;
    let disposed = false;
    const run = async () => {
      if (disposed || typeof navigator === "undefined" || !navigator.onLine) return;
      let summary;
      try {
        summary = await syncOutbox(vendorId);
      } catch {
        return;
      }
      if (disposed) return;
      if (summary.authError) {
        addToast("Sesión vencida: volvé a entrar para sincronizar lo pendiente", "error");
        return;
      }
      if (summary.synced > 0) {
        addToast(
          `✅ ${summary.synced} venta${summary.synced === 1 ? "" : "s"} sincronizada${summary.synced === 1 ? "" : "s"}`,
          "success"
        );
        loadOrdersOnly();
      }
      for (const err of summary.errors.slice(0, 2)) {
        addToast(`⚠️ Sin sincronizar: ${err}`, "error");
      }
    };
    const onOutbox = () => run();
    const onOnline = () => run();
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    window.addEventListener("portal:outbox-changed", onOutbox);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    const interval = setInterval(run, 30000);
    run();
    return () => {
      disposed = true;
      window.removeEventListener("portal:outbox-changed", onOutbox);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(interval);
    };
  }, [vendor?.id, loadOrdersOnly, addToast]);

  // Vuelta del OAuth de Mercado Pago: mostrar feedback al comercio y limpiar la URL.
  useEffect(() => {
    if (!searchParams) return;
    const mp = searchParams.get("mp");
    if (!mp) return;
    if (mp === "connected") {
      setMsg("✅ Mercado Pago conectado — los cobros online ahora entran directo a tu cuenta");
    } else if (mp === "error") {
      setMsg("❌ No se pudo conectar Mercado Pago. Probá de nuevo desde la sección de pagos.");
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("mp");
    url.searchParams.delete("reason");
    window.history.replaceState({}, "", url.toString());
  }, [searchParams]);

  function exitImpersonation() {
    document.cookie = "portal659-admin-as=; path=/; max-age=0";
    router.push("/admin/comercios");
  }

  useEffect(() => {
    const onFirstClick = () => {
      resumeAudioContext();
      if ("Notification" in window && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
      window.removeEventListener("click", onFirstClick);
    };
    window.addEventListener("click", onFirstClick);
    return () => window.removeEventListener("click", onFirstClick);
  }, []);

  useEffect(() => {
    if (!vendor?.id) return;
    // Obtener token para los endpoints protegidos (pedidos, comanda)
    (async () => {
      try {
        const { accessToken: token } = await fetch("/api/auth/token").then((r) => r.json());
        if (token) setAccessToken(token);
      } catch { /* noop */ }
    })();
  }, [vendor?.id]);

  // Ids ya vistos: para detectar pedidos nuevos que llegan por SSE y sonar.
  const seenOrderIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    seenOrderIds.current = new Set(orders.map((o) => o.id));
  }, [orders]);

  // Backstop: si el SSE muere en silencio, recargar al volver a la pestaña.
  // Debounce: visibility+focus disparan en el mismo tick al volver; un solo
  // refetch por retorno (evita doble setOrders simultáneo con el SSE).
  const lastVisibleFetchRef = useRef(0);
  useEffect(() => {
    const maybeReload = () => {
      const now = Date.now();
      if (now - lastVisibleFetchRef.current < 3000) return;
      lastVisibleFetchRef.current = now;
      stopTitleFlash();
      loadOrdersOnly();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") maybeReload();
    };
    const onFocus = () => maybeReload();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // SSE: pedidos en tiempo real
  // Firma del último lote aplicado: si el servidor re-emite lo mismo (típico
  // al reconectar), se omite el setOrders para no re-renderizar todo igual.
  const lastSseSigRef = useRef<string | null>(null);
  useEffect(() => {
    if (!vendor?.id) return;
    let closed = false;
    let es: EventSource | null = null;
    let reconnectTimeout: ReturnType<typeof setTimeout>;
    let retryCount = 0;

    function connect() {
      es = new EventSource("/api/vendor/orders/stream");
      es.onopen = () => { retryCount = 0; };
      es.onmessage = (event) => {
        if (closed) return;
        try {
          const data = JSON.parse(event.data);
          if (data.type === "orders_update" && Array.isArray(data.orders)) {
            const incoming = data.orders as Order[];
            const sig = incoming
              .map((o) => `${o.id}:${o.status}:${(o as any).total}:${(o as any).updated_at || (o as any).closed_at || ""}:${JSON.stringify((o as any).kitchen_done || [])}`)
              .sort()
              .join("|");
            if (sig === lastSseSigRef.current) return;
            lastSseSigRef.current = sig;
            const hasFreshNew = incoming.some(
              (o) => o.status === "new" && !seenOrderIds.current.has(o.id)
            );
            if (hasFreshNew) {
              resumeAudioContext();
              let soundOn = true;
              try { soundOn = localStorage.getItem("portal659-sound-enabled") !== "false"; } catch { /* noop */ }
              if (soundOn) playNewOrderAlert();
              startTitleFlash();
            }
            setOrders((prev) => {
              const map = new Map(prev.map((o) => [o.id, o]));
              for (const order of incoming) {
                map.set(order.id, order);
              }
              return Array.from(map.values()).sort(
                (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
              );
            });
          }
        } catch { /* keepalive comment, ignore */ }
      };
      es.onerror = () => {
        if (closed) return;
        es?.close();
        es = null;
        const delay = Math.min(1000 * Math.pow(2, retryCount), 30000);
        retryCount++;
        reconnectTimeout = setTimeout(connect, delay);
      };
    }

    connect();

    return () => {
      closed = true;
      es?.close();
      clearTimeout(reconnectTimeout);
    };
  }, [vendor?.id]);

  // Repetición de alerta: mientras haya pedidos "new" sin aceptar, el beep
  // suena cada 30s (además del aviso inicial + flash). Se detiene al aceptar
  // o cuando no quedan pendientes.
  const hasNewOrders = orders.some((o) => o.status === "new");
  useEffect(() => {
    if (hasNewOrders) startRepeatAlert(30000);
    else stopRepeatAlert();
    return () => stopRepeatAlert();
  }, [hasNewOrders]);

  const saveVendor = useCallback(async (data: Record<string, unknown>) => {
    setMsg("");
    const res = await fetch("/api/vendor/me", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, neighborhood: DEFAULT_ZONE.neighborhoods[0] }),
    });
    const result = await res.json().catch(() => ({ error: "Error de conexión" }));
    if (result.error) setMsg(result.error);
    else { setVendor(result.vendor); setMsg("Guardado"); }
  }, []);

  async function updateOrderStatus(order: Order, status: Order["status"], reason?: string) {
    // Offline (F5): pedido local o sin red → se encola la transición con
    // optimista local (el sync la aplica con dependencia del create).
    if (
      vendor?.id &&
      (isLocalOrderId(order.id) || (typeof navigator !== "undefined" && !navigator.onLine))
    ) {
      try {
        await enqueueOrderPatch({ vendorId: vendor.id, orderId: order.id, kind: "order_status", status, reason });
      } catch {
        setMsg("Sin conexión: no se pudo encolar el cambio");
        return;
      }
      const label = order.pickup_number != null ? `Nro. ${order.pickup_number}` : order.provisional != null ? `P-${order.provisional}` : `#${order.id.slice(0, 8)}`;
      setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, status } : o)));
      setSelectedOrder((prev) => (prev && prev.id === order.id ? { ...prev, status } : prev));
      setMsg(`Pedido ${label} → ${statusLabels[status]} (pendiente de sync)`);
      return;
    }
    try {
      const payload: Record<string, unknown> = { status };
      if (status === "cancelled" && reason && reason.trim()) payload.cancel_reason = reason.trim();
      // Gastronomía estima minutos de cocina desde la demora configurada (sin hardcodeo);
      // retail (moda/comercio/estética) no maneja tiempos en minutos.
      if (status === "preparing" && !orderFlowRetail) {
        payload.estimated_minutes = (vendor?.prep_time_min ?? 30) || 30;
      }
      const res = await fetch(`/api/vendor/orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.error) {
        setMsg(`Error: ${data.error}`);
        return;
      }
      setMsg(`Pedido Nro. ${order.pickup_number ?? order.id.slice(0, 8)} → ${statusLabels[status]}`);
      loadOrdersOnly();
      if (status === "preparing" && effectivePlan.can("printer") && orderNeedsKitchen(order)) {
        fetch("/api/print", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId: order.id }),
        }).catch(() => {});
      }
    } catch {
      setMsg("Error al actualizar el pedido");
    }
  }

  async function markOrderPaid(orderId: string) {
    // Offline (F5): se encola el pago con optimista local.
    if (vendor?.id && (isLocalOrderId(orderId) || (typeof navigator !== "undefined" && !navigator.onLine))) {
      try {
        await enqueueOrderPatch({ vendorId: vendor.id, orderId, kind: "mark_paid", cashBoxId: getActiveCashBoxId() });
      } catch {
        setMsg("Sin conexión: no se pudo encolar el pago");
        return;
      }
      const nowIso = new Date().toISOString();
      setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, payment_status: "paid", paid_at: nowIso } : o)));
      setSelectedOrder((prev) => (prev && prev.id === orderId ? { ...prev, payment_status: "paid", paid_at: nowIso } : prev));
      setMsg(`Pago confirmado (pendiente de sync) · ${orders.find((o) => o.id === orderId)?.pickup_number ?? orderId.slice(0, 8)}`);
      return;
    }
    try {
      const res = await fetch(`/api/vendor/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payment_status: "paid", cashBoxId: getActiveCashBoxId() || undefined }),
      });
      const data = await res.json();
      if (data.error) {
        setMsg(`Error: ${data.error}`);
        return;
      }
      setMsg(`Pago confirmado · Nro. ${orders.find((o) => o.id === orderId)?.pickup_number ?? orderId.slice(0, 8)}`);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, payment_status: "paid", paid_at: new Date().toISOString() } : o)));
      setSelectedOrder((prev) => (prev && prev.id === orderId ? { ...prev, payment_status: "paid", paid_at: new Date().toISOString() } : prev));
    } catch {
      setMsg("Error al confirmar el pago");
    }
  }

  async function modifyOrder(
    orderId: string,
    items: OrderItem[],
    modificationNotes: string
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(`/api/vendor/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items, modification_notes: modificationNotes }),
      });
      const text = await res.text();
      const data = (() => {
        try {
          return text ? JSON.parse(text) : {};
        } catch {
          return {};
        }
      })();
      if (!res.ok || data.error) {
        const err = data.error || data.message || (data.error_description as string) || `HTTP ${res.status}`;
        setMsg(`Error: ${err}`);
        return { ok: false, error: String(err) };
      }
      const total = Number(data.order?.total ?? items.reduce((sum, item) => sum + item.price * item.qty, 0));
      // El server devuelve items/total recalculados: usar esos (precios DB, no locales).
      const resolvedItems = (data.order?.items as OrderItem[] | undefined) ?? items;
      const resolvedNotes = (data.order?.modification_notes as string | null | undefined) ?? modificationNotes;
      // Cobrar al retirar: modificar en "listo" devuelve el pedido a preparación
      // y el servidor resetea el tildado — reflejarlo en la lista y el detalle.
      const resolvedStatus = (data.order?.status as Order["status"] | undefined) ?? null;
      const resolvedKitchenDone = (data.order?.kitchen_done as boolean[] | undefined) ?? null;
      setMsg(`Pedido ${orders.find((o) => o.id === orderId)?.pickup_number != null ? `Nro. ${orders.find((o) => o.id === orderId)?.pickup_number}` : `#${orderId.slice(0, 8)}`} modificado`);
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                items: resolvedItems,
                modification_notes: resolvedNotes ?? null,
                total,
                ...(resolvedStatus ? { status: resolvedStatus } : {}),
                ...(resolvedKitchenDone ? { kitchen_done: resolvedKitchenDone } : {}),
              }
            : o
        )
      );
      setSelectedOrder((prev) =>
        prev && prev.id === orderId
          ? {
              ...prev,
              items: resolvedItems,
              modification_notes: resolvedNotes ?? null,
              total,
              ...(resolvedStatus ? { status: resolvedStatus } : {}),
              ...(resolvedKitchenDone ? { kitchen_done: resolvedKitchenDone } : {}),
            }
          : prev
      );
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error al modificar el pedido";
      setMsg(`Error: ${message}`);
      return { ok: false, error: message };
    }
  }

  /** Pesables (modo confirmar): guarda los kg reales y sella la confirmación de peso. */
  async function confirmOrderWeight(
    orderId: string,
    items: OrderItem[]
  ): Promise<{ ok: boolean; error?: string; weighed?: { ok: boolean; error?: string } | null }> {
    try {
      const res = await fetch(`/api/vendor/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items, weight_confirm: true }),
      });
      const text = await res.text();
      const data = (() => {
        try {
          return text ? JSON.parse(text) : {};
        } catch {
          return {};
        }
      })();
      if (!res.ok || data.error) {
        const err = data.error || data.message || `HTTP ${res.status}`;
        setMsg(`Error: ${err}`);
        return { ok: false, error: String(err) };
      }
      const updated = data.order as Record<string, unknown> | undefined;
      const newTotal = Number(updated?.total ?? 0);
      // El server ya mandó el WhatsApp al cliente ("preparado y pesado" + total
      // real + datos de pago); el modal avisa si no pudo (bot desconectado).
      const weighed = (data.weighed_wa ?? null) as { ok: boolean; error?: string } | null;
      setMsg(
        weighed
          ? weighed.ok
            ? `⚖️ Peso confirmado · $${newTotal.toLocaleString("es-AR")} · WhatsApp enviado al cliente`
            : `⚖️ Peso confirmado · $${newTotal.toLocaleString("es-AR")} · no se pudo enviar el WhatsApp`
          : `⚖️ Peso confirmado · $${newTotal.toLocaleString("es-AR")}`
      );
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? { ...o, items: (updated?.items as OrderItem[]) ?? o.items, total: newTotal, ...(updated ?? {}) }
            : o
        )
      );
      setSelectedOrder((prev) =>
        prev && prev.id === orderId
          ? ({ ...prev, items: (updated?.items as OrderItem[]) ?? prev.items, total: newTotal, ...(updated ?? {}) } as Order)
          : prev
      );
      return { ok: true, weighed };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error al confirmar el peso";
      setMsg(`Error: ${message}`);
      return { ok: false, error: message };
    }
  }

  const openShare = useCallback(async () => {
    if (!vendor?.slug) return;
    setCopied(false);
    setQrDataUrl(null);
    setCardPreviewKey(Date.now());
    setShareOpen(true);
    try {
      const { default: QRCode } = await import("qrcode");
      const url = shareTarget === "tienda"
        ? `${window.location.origin}/tienda/${vendor.slug}?src=qr-tienda`
        : `${window.location.origin}/carta/${vendor.slug}?src=qr-carta`;
      setQrDataUrl(await QRCode.toDataURL(url, { width: 480, margin: 2, errorCorrectionLevel: "H" }));
    } catch { /* noop */ }
  }, [vendor?.slug, shareTarget]);

  // Regenera el QR si cambia el destino mientras el modal está abierto.
  useEffect(() => {
    if (!shareOpen || !vendor?.slug) return;
    let cancelled = false;
    (async () => {
      try {
        const { default: QRCode } = await import("qrcode");
        const url = shareTarget === "tienda"
          ? `${window.location.origin}/tienda/${vendor.slug}?src=qr-tienda`
          : `${window.location.origin}/carta/${vendor.slug}?src=qr-carta`;
        const data = await QRCode.toDataURL(url, { width: 480, margin: 2, errorCorrectionLevel: "H" });
        if (!cancelled) setQrDataUrl(data);
      } catch { /* noop */ }
    })();
    return () => { cancelled = true; };
  }, [shareTarget, shareOpen, vendor?.slug]);

  const copyLink = useCallback(async () => {
    if (!vendor?.slug) return;
    try {
      const path = shareTarget === "tienda" ? `/tienda/${vendor.slug}` : `/carta/${vendor.slug}`;
      await navigator.clipboard.writeText(`${window.location.origin}${path}`);
      setCopied(true);
    } catch { /* noop */ }
  }, [vendor?.slug, shareTarget]);

  const openCrop = useCallback((target: "cover" | "logo" | "offer", src?: string, onDone?: (file: File) => void) => {
    setCropTarget(target);
    if (target === "cover") { setCropAspect(3 / 1); setCropTitle("Ajustá la foto del comercio"); }
    else if (target === "logo") { setCropAspect(1); setCropTitle("Ajustá el logo"); }
    else { setCropAspect(16 / 9); setCropTitle(vendor?.vertical === "moda" || vendor?.vertical === "comercio" ? "Ajustá la foto del producto" : "Ajustá la foto del plato"); }
    if (src) setCropImageSrc(src);
    // Callback de quien abrió el recorte: recibe el archivo YA recortado para
    // que el panel lo suba al guardar (antes se guardaba la URL blob: del
    // preview, que no existe en el servidor → foto rota en el micrositio y
    // tarjeta de WhatsApp sin la foto del local).
    cropDoneRef.current = onDone || null;
    setCropOpen(true);
  }, [vendor?.vertical]);

  const handleCropComplete = useCallback((file: File, previewUrl: string) => {
    const done = cropDoneRef.current;
    cropDoneRef.current = null;
    setCropOpen(false);
    if (cropImageSrc) URL.revokeObjectURL(cropImageSrc);
    if (done) {
      done(file);
      setMsg(
        cropTarget === "logo"
          ? "Logo recortado. Tocá Guardar para aplicar el cambio."
          : "Foto recortada. Tocá Guardar para aplicar el cambio."
      );
    }
  }, [cropImageSrc, cropTarget, setMsg]);

  // Estos hooks van ANTES de cualquier `return` temprano: si un hook corre en
  // algunos renders y en otros no, React tira error #310 y cae el dashboard.
  // `can` estable entre renders (misma identidad mientras no cambien vendor/planes).
  // --- Offline vendor (F1): pendientes por pestaña (badges del sidebar) ---
  const pendingPosCount = usePendingSyncCount(vendor?.id, "pos");
  const pendingMesasCount = usePendingSyncCount(vendor?.id, "mesas");
  const canFeature = useMemo(
    (): ((feature: FeatureKey) => boolean) =>
      vendor ? resolveVendorPlan(vendor, plans).can : () => false,
    [vendor, plans]
  );

  // Verticales: declarados ANTES del useMemo de dashboardProps para que estén disponibles.
  // Estética opera sobre el circuito de servicios (turnera + presupuestos):
  // comparte bandeja, agenda y cobros con servicios, pero la Configuración
  // es propia (DashboardEstetica: turnera, profesionales, fichas, packs).
  const isEstetica = vendor?.vertical === "estetica" || vendor?.vertical === "salud";
  const isTaller = vendor?.vertical === "taller";
  const isHybrid = isEstetica || isTaller;
  // Seña online (estética): sólo se puede cobrar con Mercado Pago o Stripe
  // conectado; sin ninguno, los campos de seña se muestran deshabilitados.
  const canChargeDeposits = !!((vendor as any)?.mp_user_id || (vendor as any)?.stripe_account_id);
  const isService = vendor?.vertical === "servicio" || isHybrid;
  const isGastro = vendor?.vertical === "gastronomia";
  const isComercio = vendor?.vertical === "comercio";
  const isModa = vendor?.vertical === "moda";
  // Retail (moda y comercio): flow de pedido con aceptación explícita y sin cocina.
  const isRetail = isModa || isComercio;
  // Destino del QR (carta de mesa vs micrositio): lo elige el comercio en el
  // generador del cartel; por defecto los servicios van a la vidriera.
  const shareToTienda = cartelTarget(vendor?.vertical, (vendor as any)?.carta_qr_target) === "tienda";
  useEffect(() => {
    setShareTarget(shareToTienda ? "tienda" : "carta");
  }, [shareToTienda]);
  const sharePath = vendor?.slug ? (shareToTienda ? `/tienda/${vendor.slug}` : `/carta/${vendor.slug}`) : "";
  // Huella de la foto del local: si el comercio cambia la portada, el link
  // que se comparte cambia y WhatsApp vuelve a leer la página (cachea la
  // preview por URL: si no, seguía viendo la tarjeta vieja).
  const shareVersion = shareVersionFor(vendor?.image_url, vendor?.logo_url);
  // Estética vende productos sin cocina: sus pedidos usan el flow retail
  // ("Empaquetando", etc.) aunque no sea vertical retail.
  const orderFlowRetail = isRetail || isHybrid;

  // Usuario del local nivel Empleado: opera (pedidos, mostrador, mesas,
  // comanda, caja con Z, histórico) sin config ni gestión. El Encargado
  // (staff admin) ve todo salvo usuarios/suscripción (eso lo bloquea el server).
  const isEmployee = staffRole === "staff" && staffLevel !== "admin";
  const EMPLOYEE_FORBIDDEN: DashTab[] = ["config", "menu", "analytics", "clientes", "reviews", "recetas", "fiscal", "inventario", "galeria", "promos"];
  useEffect(() => {
    if (isEmployee && EMPLOYEE_FORBIDDEN.includes(tab)) setTab("hoy");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEmployee, tab]);

  // ── Ajuste post-cierre: venta faltante ────────────────────────────────────
  // El modal de Caja manda a cargar la venta en el Mostrador con el cierre
  // como contexto. Se persiste 24h (borrador) para que una recarga a mitad de
  // la venta no pierda el ajuste: si la venta se cobra sin contexto, quedaría
  // una venta normal y el cierre seguiría faltando.
  type AdjustCtx = { closingId: string; closedAt: string; reason: string };
  const [adjustCtx, setAdjustCtx] = useState<AdjustCtx | null>(null);
  const clearAdjustCtx = useCallback(() => {
    setAdjustCtx(null);
    if (vendor?.id) clearDraft(vendor.id, "adjust");
  }, [vendor?.id]);
  useEffect(() => {
    if (!vendor?.id) return;
    const d = loadDraft<AdjustCtx>(vendor.id, "adjust");
    if (d?.closingId) setAdjustCtx(d);
  }, [vendor?.id]);
  useEffect(() => {
    const handler = (ev: Event) => {
      const d = (ev as CustomEvent<Partial<AdjustCtx>>).detail;
      if (!d?.closingId) return;
      const ctx: AdjustCtx = {
        closingId: d.closingId,
        closedAt: d.closedAt || "",
        reason: d.reason || "",
      };
      setAdjustCtx(ctx);
      if (vendor?.id) saveDraft(vendor.id, "adjust", ctx);
      handleTabChange(isHybrid ? "mostrador" : "pos");
    };
    window.addEventListener("portal:adjust-sale", handler);
    return () => window.removeEventListener("portal:adjust-sale", handler);
  }, [handleTabChange, isHybrid, vendor?.id]);

  // Cobrar al retirar: cargar un pedido pendiente en el Mostrador para
  // ajustarlo al retirar (agregar/quitar productos) y volver al detalle.
  type LoadPendingCtx = {
    orderId: string;
    pickupNumber: number | null;
    customerName: string;
    customerPhone: string | null;
    items: OrderItem[];
  };
  const [loadPendingCtx, setLoadPendingCtx] = useState<LoadPendingCtx | null>(null);
  const clearLoadPendingCtx = useCallback(() => setLoadPendingCtx(null), []);
  const handleLoadDone = useCallback(
    (updatedOrder: any, orderId?: string) => {
      setLoadPendingCtx(null);
      handleTabChange("pedidos");
      if (updatedOrder?.id) {
        setOrders((prev) => prev.map((o) => (o.id === updatedOrder.id ? { ...o, ...updatedOrder } : o)));
        setSelectedOrder((prev) =>
          prev && prev.id === updatedOrder.id ? ({ ...prev, ...updatedOrder } as Order) : prev
        );
        if (updatedOrder?.id) {
          setSelectedOrder((prev) =>
            prev?.id === updatedOrder.id
              ? (prev as Order)
              : ({ ...(orders.find((o) => o.id === updatedOrder.id) ?? {}), ...updatedOrder } as Order)
          );
        }
      } else if (orderId) {
        void loadOrdersOnly();
      }
    },
    [handleTabChange, loadOrdersOnly, orders]
  );
  useEffect(() => {
    const handler = (ev: Event) => {
      const d = (ev as CustomEvent<Partial<LoadPendingCtx>>).detail;
      if (!d?.orderId || !Array.isArray(d.items)) return;
      setLoadPendingCtx({
        orderId: d.orderId,
        pickupNumber: d.pickupNumber ?? null,
        customerName: d.customerName || "",
        customerPhone: d.customerPhone ?? null,
        items: d.items as OrderItem[],
      });
      setSelectedOrder(null);
      handleTabChange(isHybrid ? "mostrador" : "pos");
    };
    window.addEventListener("portal:load-pending-order", handler);
    return () => window.removeEventListener("portal:load-pending-order", handler);
  }, [handleTabChange, isHybrid]);

  const dashboardProps = useMemo(() => ({
    vendor, offers, categories, modifiers, gallery, bookings, msg,
    setMsg, reload: loadData, saveVendor, uploading: false, onCrop: openCrop,
    isRetail,
  }), [vendor, offers, categories, modifiers, gallery, bookings, msg, loadData, saveVendor, openCrop, isRetail]);

  if (loading) return <main className="container mx-auto px-4 py-8"><p className="text-muted-foreground">Cargando...</p></main>;

  // Repartidor: vista acotada solo al módulo de entrega.
  if (staffRole === "delivery") {
    return (
      <main className="min-h-screen bg-background">
        <div className="sticky top-14 sm:top-0 z-40 bg-background border-b border-border">
          <div className="container mx-auto px-4 py-3 flex items-center gap-3">
            {vendor && (vendor.logo_url || vendor.image_url) ? (
              <img src={vendor.logo_url || vendor.image_url || ""} alt={vendor.store_name} className="h-10 w-10 rounded-full object-cover flex-shrink-0" />
            ) : (
              <div className="h-10 w-10 rounded-full bg-accent flex items-center justify-center flex-shrink-0"><span className="font-bold text-primary">🛵</span></div>
            )}
            <div className="flex-1 min-w-0">
              <h1 className="font-semibold text-sm truncate">{vendor?.store_name || "Entregas"}</h1>
              <p className="text-xs text-muted-foreground">Módulo del repartidor</p>
            </div>
          </div>
        </div>
        <div className="container mx-auto px-4 py-4 pb-24">
          {vendor && <MemoDeliveryBoard vendorId={vendor.id} userId={userId} />}
        </div>
      </main>
    );
  }

  if (!vendor) {
    return (
      <main className="container mx-auto px-4 py-8 max-w-lg">
        <h1 className="font-display text-2xl font-semibold mb-1">Tu comercio en Portal 659</h1>
        <p className="text-muted-foreground text-sm mb-6">Completá los datos para armar tu vidriera.</p>
        <DashboardGenerico vendor={null} offers={[]} categories={[]} msg={msg} setMsg={setMsg} reload={loadData} saveVendor={saveVendor} uploading={false} onCrop={openCrop} />
      </main>
    );
  }

  // Las constantes isService/isGastro/isComercio/isModa/isRetail ya declaradas arriba.

  // Retail: labels y pasos del flow con aceptación explícita ("Empaquetando", etc.).
  const statusLabels: Record<Order["status"], string> = orderFlowRetail ? RETAIL_STATUS_LABELS : STATUS_LABELS;
  const stepOrder = flowSteps(orderFlowRetail);

  const effectivePlan = resolveVendorPlan(vendor, plans);

  // Controles operativos del header, compartidos con la topbar del modo POS
  // a pantalla completa (mismo estado vía props de esta página).
  const headerControls = vendor ? (
    <>
      {!isEmployee && (
        <>
          <OpenToggle vendor={vendor} onSaved={(v) => setVendor(v)} />
          {(isComercio || isModa) && (vendor.delivery_options || "ambos") !== "retiro" && (
            <DeliveryToggle vendor={vendor} onSaved={(v) => setVendor(v)} />
          )}
          {isGastro && <PrepTimeControl vendor={vendor} onSaved={(v) => setVendor(v)} />}
          {(isGastro || ((isComercio || isModa) && effectivePlan.can("printer"))) && (
            <PrinterStatus
              vendor={vendor}
              onOpenConfig={() => {
                handleConfigSection("impresora");
                window.dispatchEvent(new Event("portal:open-printer-config"));
                window.setTimeout(() => {
                  document.getElementById("printer-config")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }, 120);
              }}
            />
          )}
        </>
      )}
      {effectivePlan.can("pos") && (
        <CashShiftPill visible vendorId={vendor.id} onNavigate={handleTabChange} onRequestClose={requestCashClose} />
      )}
    </>
  ) : null;

  // Alta rápida: mismo formulario de escritura (`/api/vendor/offers`) en todos
  // los verticales con catálogo. Se monta sola en el tab del menú lateral.
  const quickCaptureContent = vendor ? (
    <QuickCapture
      vendorId={vendor.id}
      offers={offers}
      categories={categories}
      scaleLabelConfig={vendor.scale_label_config}
      canEditCost={effectivePlan.can("inventory") || (isGastro && effectivePlan.can("recipes"))}
      onChanged={() => { loadData(); }}
    />
  ) : null;

  const overLimit =
    effectivePlan.maxProducts != null && offers.length > effectivePlan.maxProducts;
  const planBannerData = {
    slug: effectivePlan.slug,
    status: effectivePlan.status,
    name: effectivePlan.plan?.name ?? null,
    eligibleForPaid: effectivePlan.eligibleForPaid,
    trialDaysLeft: effectivePlan.trialActive ? daysLeft(effectivePlan.trialEndsAt) : undefined,
    products: offers.length,
    maxProducts: effectivePlan.maxProducts,
    overLimit,
    ordersThisMonth: orderUsage.ordersThisMonth,
    maxOrdersMonth: orderUsage.maxOrdersMonth,
    ordersOverLimit:
      orderUsage.maxOrdersMonth != null && orderUsage.ordersThisMonth >= orderUsage.maxOrdersMonth,
  } as const;

  const configContent = isHybrid ? (
    <DashboardEstetica {...dashboardProps} configSectionId={configSection} onConfigSectionId={handleConfigSection} />
  ) : isGastro ? (
    <DashboardGastro {...dashboardProps} configSectionId={configSection} onConfigSectionId={handleConfigSection} />
  ) : isComercio ? (
    <DashboardComercio {...dashboardProps} configSectionId={configSection} onConfigSectionId={handleConfigSection} />
  ) : isService ? (
    <DashboardServicio {...dashboardProps} highlightClientPhone={clientHighlight?.phone ?? null} highlightBookingId={bookingHighlight} />
  ) : isModa ? (
    <DashboardModa {...dashboardProps} variants={variants} productImages={productImages} configSectionId={configSection} onConfigSectionId={handleConfigSection} />
  ) : (
    <DashboardGenerico {...dashboardProps} />
  );

  const activeOrders = orders.filter((o) => o.status !== "completed" && o.status !== "cancelled");

  const filteredOrders = orders.filter((o) => {
    if (orderStatusFilter !== "all" && o.status !== orderStatusFilter) return false;
    if (orderSearch) {
      const q = orderSearch.toLowerCase();
      const matchName = o.customer_name?.toLowerCase().includes(q);
      const matchPhone = o.customer_phone?.includes(q);
      const matchId = o.id?.slice(0, 8).includes(q);
      if (!matchName && !matchPhone && !matchId) return false;
    }
    return true;
  });

  // Entregados de la jornada comercial (el corte es a las 5am: un pedido
  // entregado a la 1:30 sigue siendo "de hoy" para quien cierra de madrugada).
  const completedToday = orders.filter(
    (o) => o.status === "completed" && isSameBusinessDay(o.closed_at ?? o.created_at)
  );

  const deliveredTodaySection = (
    <div className="mt-2">
      <div className="flex items-center justify-between mb-2">
        <h3 className="font-semibold text-sm">
          ✅ Entregados de hoy{" "}
          <span className="text-muted-foreground font-bold tabular-nums">({completedToday.length})</span>
        </h3>
        {orderStatusFilter === "completed" ? (
          <button onClick={() => setOrderStatusFilter("all")} className="text-xs font-medium text-primary hover:underline">
            Ver todos →
          </button>
        ) : (
          <button onClick={() => setTab("history")} className="text-xs font-medium text-primary hover:underline">
            Histórico →
          </button>
        )}
      </div>
      {completedToday.length === 0 ? (
        <div className="text-center py-8 rounded-xl border border-dashed border-border">
          <p className="text-muted-foreground text-sm">Sin entregas en esta jornada</p>
          <button onClick={() => setTab("history")} className="text-xs text-primary font-medium hover:underline mt-1">
            Ver histórico de días anteriores →
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {completedToday.map((order) => {
            const endMs = order.closed_at ? new Date(order.closed_at).getTime() : Date.now();
            const elapsed = Math.max(0, Math.floor((endMs - new Date(order.created_at).getTime()) / 60000));
            return (
              <div
                key={order.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedOrder(order)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedOrder(order); } }}
                className="w-full text-left p-3.5 rounded-xl border-2 border-border bg-card transition-all active:scale-[0.98] cursor-pointer hover:border-primary/40 hover:shadow-sm"
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-sm truncate">{order.customer_name}</p>
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${ORDER_STATUS_COLORS[order.status]}`}>
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-current" />
                        {statusLabels[order.status]}
                      </span>
                      {order.is_preview && (
                        <span className="inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-full border bg-violet-100 text-violet-700 border-violet-200">
                          🧪 PRUEBA
                        </span>
                      )}
                      {order.pickup_number != null && (
                        <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-status-new/15 text-status-new border-status-new/20">
                          Nro. {order.pickup_number}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <span className="text-sm font-bold tabular-nums">${Number(order.total).toLocaleString("es-AR")}</span>
                    <p className="text-[10px] font-medium text-muted-foreground">Tardó {elapsed} min</p>
                  </div>
                </div>
                <div className="space-y-0.5 mb-2">
                  {(order.items || []).slice(0, 2).map((item, i) => (
                    <p key={i} className="text-xs text-muted-foreground truncate">
                      {(item as any).unit === "kg"
                        ? `${Number(item.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })}kg ${item.name}`
                        : `${item.qty}x ${item.name}`}
                      {item.modifiers && item.modifiers.length > 0 && (
                        <span className="text-red-500 font-medium"> ({item.modifiers.join(", ")})</span>
                      )}
                    </p>
                  ))}
                  {(order.items || []).length > 2 && (
                    <p className="text-[10px] text-muted-foreground/50">+{order.items.length - 2} más</p>
                  )}
                </div>
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>{new Date(order.closed_at ?? order.created_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}</span>
                  <span className="text-primary font-semibold">Ver detalle →</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const ordersContent = (
    <div className="space-y-3">
      <TabErrorBoundary tab="orders-header">
      {/* Nuevo apartado / seña (moda) */}
      {isModa && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setApartadoOpen(true)}
            className="rounded-xl bg-amber-500 text-white text-sm font-semibold px-4 py-2 hover:bg-amber-600 active:scale-[0.98] transition-all"
          >
            🏷️ Nuevo apartado
          </button>
        </div>
      )}
      {/* Search */}
      <div className="relative">
        <input
          type="text"
          value={orderSearch}
          onChange={(e) => setOrderSearch(e.target.value)}
          placeholder="Buscar nombre, teléfono o #ID..."
          className="w-full h-10 pl-9 pr-3 text-sm rounded-xl border border-input bg-background"
        />
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm h-4 w-4" />
      </div>

      {/* Purga de pedidos de prueba */}
      {orders.some((o) => o.is_preview) && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2">
          <p className="text-xs font-medium text-violet-700">
            🧪 Tenés {orders.filter((o) => o.is_preview).length} pedido{orders.filter((o) => o.is_preview).length === 1 ? "" : "s"} de prueba
          </p>
          <button
            type="button"
            onClick={async () => {
              if (!window.confirm("¿Borrar todos los pedidos de prueba? Se repone el stock reservado.")) return;
              const ids = orders.filter((o) => o.is_preview).map((o) => o.id);
              for (const id of ids) {
                try {
                  await fetch(`/api/vendor/orders/${id}`, { method: "DELETE" });
                } catch { /* noop */ }
              }
              loadOrdersOnly();
            }}
            className="text-xs font-semibold text-violet-700 underline hover:text-violet-900 flex-shrink-0"
          >
            Borrar pruebas
          </button>
        </div>
      )}
      </TabErrorBoundary>

      {orderStatusFilter === "completed" ? (
        <TabErrorBoundary tab="orders-delivered">{deliveredTodaySection}</TabErrorBoundary>
      ) : (
        <>
      {/* Desktop: Kanban board */}
      <div className="hidden lg:block">
        <TabErrorBoundary tab="orders-kanban">
        <OrdersKanban
            orders={filteredOrders}
            isRetail={orderFlowRetail}
            selectedOrder={selectedOrder}
            onSelectOrder={setSelectedOrder}
            onRefresh={loadOrdersOnly}
            isLoading={ordersLoading}
            focusStatus={orderStatusFilter}
            onError={(m) => setMsg(`Error: ${m}`)}
          />
        </TabErrorBoundary>
      </div>

      {/* Mobile: Grid list */}
      <div className="lg:hidden">
        <TabErrorBoundary tab="orders-mobile">
        {ordersLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="p-3.5 rounded-xl border border-skeleton bg-skeleton animate-pulse" />
            ))}
          </div>
        ) : filteredOrders.length === 0 && orders.length > 0 ? (
          <div className="text-center py-12">
            <Search className="text-4xl mb-3 text-muted-foreground mx-auto" />
            <p className="text-muted-foreground text-sm">No se encontraron pedidos</p>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="text-center py-16">
            <Package className="text-4xl mb-3 text-muted-foreground mx-auto" />
            <p className="text-muted-foreground font-medium">Todavía no recibiste pedidos</p>
            <p className="text-xs text-muted-foreground mt-1">Los pedidos aparecerán cuando un cliente compre</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredOrders.map((order) => {
              const statusIdx = stepOrder.indexOf(order.status as any);
              const isCancelled = order.status === "cancelled";
              const isCompleted = order.status === "completed";
              const isTerminal = isCancelled || isCompleted;
              const endMs = isTerminal && order.closed_at ? new Date(order.closed_at).getTime() : Date.now();
              const elapsed = Math.floor((endMs - new Date(order.created_at).getTime()) / 60000);
              const remaining = order.estimated_minutes ? Math.max(0, order.estimated_minutes - elapsed) : null;
              const isOverdue = remaining !== null && remaining <= 0 && !isTerminal;

              return (
                <div
                  key={order.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedOrder(order)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedOrder(order); } }}
                  className={`w-full text-left p-3.5 rounded-xl border-2 transition-all active:scale-[0.98] cursor-pointer ${
                    isOverdue ? "border-red-400 bg-red-50 dark:bg-red-950/20" : "border-border bg-card hover:border-primary/40 hover:shadow-sm"
                  }`}
                >
                  {/* Header row */}
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-sm truncate">{order.customer_name}</p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                          ORDER_STATUS_COLORS[order.status]
                        }`}>
                          <span className="inline-block w-1.5 h-1.5 rounded-full bg-current" />
                          {order.status === "ready" ? orderReadyLabel(order) : statusLabels[order.status]}
                        </span>
                        <span className={`inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border ${CONDITION_META[orderCondition(order)].pillClass}`}>
                          {CONDITION_META[orderCondition(order)].label}
                        </span>
                        {order.is_preview && (
                          <span className="inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-full border bg-violet-100 text-violet-700 border-violet-200">
                            🧪 PRUEBA
                          </span>
                        )}
                        {order.pickup_number != null && (
                          <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-status-new/15 text-status-new border-status-new/20">
                            Nro. {order.pickup_number}
                          </span>
                        )}
                        {order.payment_method === "transferencia" && order.channel === "app" && order.payment_status === "pending" && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-700 border-amber-200">
                            <AlertTriangle className="h-2.5 w-2.5" /> Pago pendiente
                          </span>
                        )}
                        {order.weight_estimated_total != null && !order.weight_confirmed_at && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-amber-100 text-amber-700 border-amber-200">
                            ⚖️ Pendiente de peso
                          </span>
                        )}
                        {order.payment_method === "efectivo" && Number((order as any).cash_amount) > 0 && (
                          <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-green-100 text-green-700 border-green-200">
                            💵 Abona ${Number((order as any).cash_amount).toLocaleString("es-AR")}
                          </span>
                        )}
                        {(() => {
                          const ap = apartadoInfo(order);
                          if (!ap.isApartado || !ap.active) return null;
                          return (
                            <span className={`inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full border ${ap.overdue ? "bg-red-100 text-red-700 border-red-200" : "bg-amber-100 text-amber-800 border-amber-200"}`}>
                              🏷️ Seña ${ap.deposit.toLocaleString("es-AR")} · Saldo ${ap.remainder.toLocaleString("es-AR")}{ap.dueLabel ? ` · ${ap.overdue ? "venció" : "vence"} ${ap.dueLabel}` : ""}
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <span className="text-sm font-bold tabular-nums">${Number(order.total).toLocaleString("es-AR")}</span>
                      <p className={`text-[10px] font-medium ${isOverdue ? "text-red-500" : "text-muted-foreground"}`}>
                        {isTerminal ? (order.status === "completed" ? `Tardó ${elapsed} min` : `${elapsed} min`) : `${elapsed} min`}
                        {!isTerminal && remaining !== null && !isOverdue && ` · ~${remaining} rest`}
                      </p>
                    </div>
                  </div>

                  {/* Progress bar */}
                  {!isCancelled && (
                    <div className="flex items-center gap-0.5 mb-2">
                      {stepOrder.map((step, idx) => (
                        <div key={step} className={`h-1.5 flex-1 rounded-full transition-all ${
                          idx <= statusIdx ? "bg-primary" : "bg-muted"
                        }`} />
                      ))}
                    </div>
                  )}

                  {/* Items preview */}
                  <div className="space-y-0.5 mb-2">
                    {(order.items || []).slice(0, 2).map((item, i) => (
                      <p key={i} className="text-xs text-muted-foreground truncate">
                        {(item as any).unit === "kg"
                          ? `${Number(item.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })}kg ${item.name}`
                          : `${item.qty}x ${item.name}`}
                        {item.modifiers && item.modifiers.length > 0 && (
                          <span className="text-red-500 font-medium"> ({item.modifiers.join(", ")})</span>
                        )}
                      </p>
                    ))}
                    {(order.items || []).length > 2 && (
                      <p className="text-[10px] text-muted-foreground/50">+{order.items.length - 2} más</p>
                    )}
                  </div>

                  {/* Footer */}
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>
                      {order.payment_method === "efectivo" && <Banknote className="mr-1 h-3 w-3" />}
                      {order.payment_method === "transferencia" && <Banknote className="mr-1 h-3 w-3" />}
                      {order.payment_method === "whatsapp" && <MessageSquare className="mr-1 h-3 w-3" />}
                      {new Date(order.created_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}
                    </span>
                    <div className="flex items-center gap-2">
                      {order.customer_phone && order.channel !== "mostrador" && order.channel !== "mesa" && (() => {
                        const digits = order.customer_phone.replace(/\D/g, "");
                        if (!digits) return null;
                        return (
                          <a
                            href={`https://wa.me/${digits}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title="Ir a WhatsApp"
                            className="inline-flex items-center justify-center gap-1 rounded-md border border-green-200 bg-green-50 text-green-700 px-2 py-0.5 font-semibold hover:bg-green-100"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                          </a>
                        );
                      })()}
                      <span className="text-primary font-semibold">Ver detalle →</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </TabErrorBoundary>
      </div>
      {deliveredTodaySection}
        </>
      )}
    </div>
  );

  const kitchenCount = orders.filter((o) => o.status === "new" && orderNeedsKitchen(o)).length;
  const activeOrderCount = activeOrders.length;
  const menuCount = offers.length;
  // Badges de servicios (independientes de los contadores de pedidos).
  const pendingQuotesCount = quotes.filter((q) => q.status === "pending" || q.status === "responded").length;
  // Turnos pendientes (citas con hora) — sin contar órdenes de servicio.
  const pendingBookingsCount = bookings.filter(
    (b: any) => !isOrderBooking(b) && b.status === "pending"
  ).length;
  const pendingDepositsCount = quotes.filter((q) => q.deposit_status === "pending").length;
  // Badge del tab "Taller": órdenes de servicio abiertas (no completadas).
  const openOrdersCount = bookings.filter(
    (b: any) => isOrderBooking(b) && b.status !== "completed" && b.status !== "cancelled"
  ).length;

  const tabTitle =
    tab === "quick" ? "Alta rápida"
    : isService && tab === "orders" ? (isEstetica ? "Consultas" : "Presupuestos")
    : isService && tab === "pos" ? "Turnos"
    : isService && tab === "taller" ? "Taller"
    : isService && tab === "caja" ? "Caja"
    : isService && tab === "config" ? "Configuración"
    : isService && tab === "history" ? "Historial"
    : isService && tab === "clientes" ? "Clientes"
    : isService && tab === "galeria" ? "Galería"
    : isComercio && tab === "galeria" ? "Galería"
    : isHybrid && tab === "pedidos" ? "Pedidos"
    : isHybrid && tab === "mostrador" ? "Mostrador"
    : isHybrid && tab === "menu" ? "Catálogo"
    : isHybrid && tab === "servicios" ? "Servicios"
    : tab === "menu" ? (isRetail ? "Catálogo" : "Menú")
    : tab === "hoy" ? "Hoy"
    : tab === "orders" ? "Pedidos"
    : tab === "comanda" ? "Comanda"
    : tab === "pos" ? "Mostrador"
    : tab === "mesas" ? "Mesas"
    : tab === "caja" ? "Caja"
    : tab === "gastos" ? "Gastos"
    : tab === "bancos" ? "Bancos"
    : tab === "clientes" ? "Clientes"
    : tab === "recetas" ? "Preparación y Costo"
    : tab === "analytics" ? "Estadísticas"
    : tab === "history" ? "Histórico"
    : tab === "reviews" ? "Reseñas"
    : tab === "fiscal" ? "Facturación"
    : tab === "inventario" ? "Inventario"
    : tab === "promos" ? "Promos"
    : tab === "tarjetas" ? "Tarjetas"
    : tab === "pantalla" ? "Pantalla TV"
    : "Configuración";

  const todayLabel = new Date().toLocaleDateString("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div className="ts-ui app-ui min-h-screen bg-background flex">
      {/* Sidebar — desktop: always visible; mobile: slide-in.
          En modo cocina (sm+) se desmonta: pantalla pura para la Comanda. */}
      {!kitchenMode && (
      <VendorSidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        currentTab={tab}
        onTabChange={handleTabChange}
        orderCount={activeOrderCount}
        kitchenCount={kitchenCount}
        menuCount={menuCount}
        storeName={vendor.store_name}
        storeLogo={vendor.logo_url || vendor.image_url || null}
        storeSlug={vendor.slug}
        ownerStores={previewSession ? [] : ownerStores}
        activeVendorId={vendor?.id ?? null}
        impersonating={!!impersonatingId}
        isGastro={isGastro}
        isModa={isModa}
        isComercio={isComercio}
        isService={isService}
        isEstetica={isHybrid}
        isTaller={isTaller}
        pendingQuotesCount={pendingQuotesCount}
        pendingBookingsCount={pendingBookingsCount}
        openOrdersCount={openOrdersCount}
        pendingPosCount={pendingPosCount}
        pendingMesasCount={pendingMesasCount}
        planName={effectivePlan.plan?.name ?? null}
        planSlug={effectivePlan.plan?.slug ?? null}
        canFiscal={effectivePlan.can("fiscal")}
        canInventory={effectivePlan.can("inventory")}
        canPos={effectivePlan.can("pos")}
        canScreens={effectivePlan.can("screens")}
        configNavSections={sectionsForVertical(vendor?.vertical)}
        activeConfigSection={configSection}
        onConfigSection={handleConfigSection}
        configSectionStatus={(id) => getConfigSectionStatus(id, vendor)}
        isEmployee={isEmployee}
        isStaffMember={staffRole === "staff"}
        rail={rail}
        onToggleRail={toggleRail}
      />
      )}

      {/* Content area — min-w-0: evita que el min-content de los controles del
          header (etiquetas nowrap) estire el flex item más allá del viewport
          y desborde en mobile. En modo cocina no hay sidebar: se quita el
          offset lg:ml-64 para usar todo el ancho. */}
      <div className={`flex-1 flex flex-col min-h-screen min-w-0 ${kitchenMode ? "" : rail ? "lg:ml-[76px]" : "lg:ml-64"}`}>
        {impersonatingId && (
          <div className="bg-amber-50 border-b border-amber-200">
            <div className="container mx-auto px-4 py-2 flex items-center justify-between gap-3 text-sm text-amber-900">
              <span className="flex items-center gap-2">
                <span>🛠️</span> Estás cargando <strong>{vendor?.store_name || "este comercio"}</strong> como administrador (modo llave en mano)
              </span>
              <button onClick={exitImpersonation} className="text-xs font-semibold underline whitespace-nowrap">
                Salir del modo edición
              </button>
            </div>
          </div>
        )}

        {/* Sticky header: 2 filas en mobile, 1 en desktop.
            SIN backdrop-blur: sticky + backdrop-filter tiene un bug de
            compositing en Chrome/WebView Android (la barra "desaparece"
            durante el scroll). Fondo sólido va bien en todos lados. */}
        <div className={`sticky top-14 sm:top-0 z-30 bg-background border-b border-border ${kitchenMode ? "sm:hidden" : ""}`}>
          <div className="px-3 sm:px-4 py-2 sm:py-2.5">
            {/* Fila 1: menú + título + compartir (+ controles en desktop) */}
            <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
              {/* Mobile hamburger */}
              <button
                onClick={() => setSidebarOpen(true)}
                className="p-2 rounded-lg hover:bg-muted transition-colors lg:hidden flex-shrink-0"
                aria-label="Abrir menú"
              >
                <Menu className="h-5 w-5" />
              </button>

              {/* Identidad del comercio: primer elemento de la barra superior
                  (antes vivía en la cabecera de la barra lateral). */}
              <div className="flex items-center gap-2 min-w-0 flex-shrink-0">
                {vendor.logo_url || vendor.image_url ? (
                  <img
                    src={vendor.logo_url || vendor.image_url || ""}
                    alt={vendor.store_name}
                    className="h-8 w-8 flex-shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-primary-light text-sm font-bold text-primary">
                    {vendor.store_name.charAt(0)}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold leading-tight max-w-[34vw] sm:max-w-[190px]">
                    {vendor.store_name}
                  </p>
                  {vendor.slug && staffRole !== "staff" && (
                    <a
                      href={`/tienda/${vendor.slug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] leading-none text-primary hover:underline"
                    >
                      Micrositio <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>

              {/* El switcher de tiendas vive en la sidebar izquierda: acá
                  ocupaba el espacio que necesitan los controles operativos. */}

              {/* Título de sección + contexto (mobile sin fecha: gana espacio) */}
              <div className="flex-1 min-w-0">
                <h1 className="text-sm font-semibold truncate leading-tight">{tabTitle}</h1>
                <p className="text-[11px] text-muted-foreground leading-tight truncate">
                  <span className="hidden sm:inline">{todayLabel}</span>
                </p>
              </div>
              {/* Controles operativos en desktop ancho (fila 1). En anchos
                  intermedios bajan a la fila 2 para no recortar "Compartir". */}
              <div className="hidden xl:flex items-center gap-3">
                {headerControls}
              </div>
              <Button size="sm" onClick={openShare} className="flex-shrink-0">
                <Share className="h-4 w-4 sm:mr-1.5" />
                <span className="hidden sm:inline">Compartir</span>
              </Button>
              <div className="hidden lg:flex items-center gap-1 flex-shrink-0">
                <NotificationBell />
                <UserMenu />
              </div>
            </div>

            {/* Fila 2: controles operativos hasta xl (empleado: solo caja).
                Con flex-wrap nada queda fuera de pantalla: "Abrir caja" se ve. */}
            <div className="flex xl:hidden flex-wrap items-center gap-2 pt-2">
              {headerControls}
            </div>
          </div>
        </div>

        {/* Sesión de prueba (link compartido, sin cuenta) */}
        {previewSession && (
          <div className="bg-violet-600 text-white">
            <div className="px-4 py-2 flex items-center justify-between gap-3 text-xs font-medium">
              <span className="min-w-0">🧪 Sesión de prueba — todo lo que hagas queda marcado como prueba.</span>
              <button
                onClick={async () => {
                  try {
                    await fetch("/api/preview/dashboard", { method: "DELETE" });
                  } catch { /* noop */ }
                  router.push("/");
                }}
                className="underline hover:no-underline whitespace-nowrap flex-shrink-0"
              >
                Salir
              </button>
            </div>
          </div>
        )}

        {msg && <div className="px-4 pt-3"><p className="text-sm text-green-600 bg-green-50 rounded-lg px-3 py-2">{msg}</p></div>}

        {/* Estado offline vendor (F1/F4/F6): banner + conflictos con error */}
        <div className="px-4 pt-3 [&:empty]:hidden [&:empty]:pt-0">
          <OfflineBanner vendorId={vendor.id} snapshotAt={bootstrappedAt} />
        </div>
        <div className="px-4 pt-2 [&:empty]:hidden [&:empty]:pt-0">
          <OfflineConflicts vendorId={vendor.id} />
        </div>

        {/* Banner de suscripción — solo en Hoy (el empleado no gestiona el plan) */}
        {tab === "hoy" && !isEmployee && <PlanBanner plan={planBannerData as any} />}

          {/* Stats bar — solo en tab de pedidos (no aplica a servicios: su tab "orders" es Presupuestos/Consultas) */}
        {!isService && tab === "orders" && orders.length > 0 && (
          <div className="px-4 mt-4">
            <div className="grid grid-cols-5 gap-1.5 mb-4">
              {[
                { status: "new", label: "Nuevos", value: orders.filter((o) => o.status === "new").length, bg: "bg-status-new/10 dark:bg-status-new/20", text: "text-status-new" },
                { status: "preparing", label: isRetail ? "Empaquetando" : "Preparando", value: orders.filter((o) => o.status === "preparing").length, bg: "bg-status-preparing/10 dark:bg-status-preparing/20", text: "text-status-preparing" },
                { status: "ready", label: "Listos", value: orders.filter((o) => o.status === "ready").length, bg: "bg-status-ready/10 dark:bg-status-ready/20", text: "text-status-ready" },
                { status: "sent", label: "Enviados", value: orders.filter((o) => o.status === "sent").length, bg: "bg-status-sent/10 dark:bg-status-sent/20", text: "text-status-sent" },
                { status: "completed", label: "Entregados", value: completedToday.length, bg: "bg-muted", text: "text-muted-foreground" },
              ].map((stat) => (
                <button
                  key={stat.label}
                  type="button"
                  onClick={() => {
                    setTab("orders");
                    setOrderStatusFilter((prev) => (prev === stat.status ? "all" : stat.status));
                  }}
                  className={`rounded-xl ${stat.bg} p-2 text-center transition-all active:scale-[0.96] ${tab === "orders" && orderStatusFilter === stat.status ? "ring-2 ring-primary/40" : ""}`}
                >
                  <div className={`text-lg font-bold ${stat.text} tabular-nums animate-count-up`}>{stat.value}</div>
                  <p className="text-[8px] sm:text-[9px] text-muted-foreground font-medium">{stat.label}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Tab content */}
        <div className={`flex-1 px-4 mt-4 pb-28 lg:pb-10 ${tab === "comanda" ? "w-full max-w-none" : `mx-auto w-full ${["orders", "pedidos", "mostrador", "history", "pos", "mesas", "caja", "gastos", "bancos", "clientes", "analytics", "recetas", "inventario", "hoy", "menu", "promos", "tarjetas", "pantalla", "servicios"].includes(tab) ? "max-w-7xl" : "max-w-4xl"}`}`}>
          <TabErrorBoundary tab={tab || "dashboard"}>
          {isService ? (
            <div className="space-y-4">
              {tab === "quick" ? (
                <TabErrorBoundary tab="quick">{quickCaptureContent}</TabErrorBoundary>
              ) : tab === "bancos" ? (
                <TabErrorBoundary tab="bancos">
                  {effectivePlan.can("pos") && !isEmployee ? (
                    <MemoBankReconciliationManager />
                  ) : (
                    <PlanLock
                      title="Bancos y conciliación"
                      description="Libro bancario por cuenta con saldo corrido, descarga Excel/CSV para conciliar a mano e importación del extracto. Parte del plan Gestión integral."
                    />
                  )}
                </TabErrorBoundary>
              ) : isHybrid && tab === "pedidos" ? (
                <TabErrorBoundary tab="orders">{ordersContent}</TabErrorBoundary>
              ) : isHybrid && tab === "menu" ? (
                <TabErrorBoundary tab="menu">
                <MemoProductManager
                  isModa={false}
                  isComercio
                  showCatalogViews
                  showStock
                  showPrep={false}
                  showCosts={false}
                  canEditCost={effectivePlan.can("inventory")}
                  showExpiry={effectivePlan.can("inventory")}
                  showOnlineToggle={isTaller}
                  variants={variants}
                  productImages={productImages}
                  onCrop={openCrop}
                  onChanged={() => loadData()}
                  vendor={vendor}
                  vendorId={vendor?.id}
                />
                </TabErrorBoundary>
              ) : isHybrid && tab === "servicios" ? (
                <TabErrorBoundary tab="servicios">
                <EsteticaServicesManager onChanged={() => loadData()} canChargeDeposits={canChargeDeposits} isEstetica={isEstetica} />
                </TabErrorBoundary>
              ) : isHybrid && tab === "config" ? (
              <div className="flex gap-4 items-start">
                <ConfigDesktopNav vendor={vendor} configSection={configSection} onSelect={handleConfigSection} />
                <div className="flex-1 min-w-0 space-y-4">
                  <TabErrorBoundary tab="config">{configContent}</TabErrorBoundary>
                </div>
              </div>
              ) : tab === "config" ? (
              <div className="flex gap-4 items-start">
                <ConfigDesktopNav vendor={vendor} configSection={configSection} onSelect={handleConfigSection} />
                <div className="flex-1 min-w-0 space-y-4">
                  <DashboardServicio
                    {...dashboardProps}
                    quotes={quotes}
                    quota={serviceQuota}
                    canQuotePrice={canQuotePrice}
                    canDeposits={canDeposits}
                    onQuotesChanged={loadServiceData}
                    configSectionId={configSection}
                    onConfigSectionId={handleConfigSection}
                    section="ficha"
                    onNavigate={handleTabChange}
                    canCrm={effectivePlan.can("crm")}
                  />
                </div>
              </div>
              ) : isHybrid && tab === "mostrador" ? (
                <TabErrorBoundary tab="pos">
                  {effectivePlan.can("pos") ? (
                    <MemoMostrador
                      vendorId={vendor.id}
                      adjustContext={adjustCtx}
                      onAdjustDone={clearAdjustCtx}
                      loadOrder={loadPendingCtx}
                      onLoadDone={handleLoadDone}
                      active={tab === "mostrador"}
                    />
                  ) : (
                    <PlanLock
                      title="Mostrador"
                      description="Venta directa en el local con ticket, sin cocina. Parte del plan Gestión integral."
                    />
                  )}
                </TabErrorBoundary>
              ) : isHybrid && tab === "gastos" ? (
                <TabErrorBoundary tab="gastos">
                  {effectivePlan.can("pos") ? (
                    <MemoExpensesManager />
                  ) : (
                    <PlanLock
                      title="Libro de gastos"
                      description="Gastos manuales, retiros de caja y compras a proveedor en un solo lugar, con reportes. Parte del plan Gestión integral."
                    />
                  )}
                </TabErrorBoundary>
              ) : isHybrid && tab === "fiscal" ? (
                <TabErrorBoundary tab="fiscal">
                  {effectivePlan.can("fiscal") ? (
                    <FiscalConfigSection defaultOpen />
                  ) : (
                    <PlanLock
                      title="Facturación electrónica"
                      description="Emití Factura C y notas de crédito directo a ARCA, con QR en el ticket y reportes por período. Parte del plan Gestión integral."
                    />
                  )}
                </TabErrorBoundary>
              ) : isHybrid && tab === "inventario" ? (
                <TabErrorBoundary tab="inventario">
                  {effectivePlan.can("inventory") ? (
                    <MemoInventoryTab highlightPurchase={purchaseHighlight} />
                  ) : (
                    <PlanLock
                      title="Inventario y compras"
                      description="Proveedores, costos, conteos físicos, kardex y reposición sugerida. Parte del plan Gestión integral."
                    />
                  )}
                </TabErrorBoundary>
              ) : isHybrid && tab === "galeria" ? (
                <TabErrorBoundary tab="galeria">
                  <GalleryManager
                    title="Galería de fotos de tu local"
                    emptyText="Todavía no subiste fotos de tu local."
                    captionPlaceholder="Ej: frente del local, trabajos..."
                  />
                </TabErrorBoundary>
              ) : isHybrid && tab === "analytics" ? (
                <TabErrorBoundary tab="analytics">
                  <MemoVendorAnalytics />
                </TabErrorBoundary>
              ) : (
              <DashboardServicio
                {...dashboardProps}
                quotes={quotes}
                orders={isHybrid ? orders : undefined}
                quota={serviceQuota}
                canQuotePrice={canQuotePrice}
                canDeposits={canDeposits}
                onQuotesChanged={loadServiceData}
                configSectionId={configSection}
                onConfigSectionId={handleConfigSection}
                initialTallerFilter={goTallerFilter}
                section={
                  tab === "orders" ? "presupuestos"
                  : tab === "pos" ? "turnos"
                  : tab === "taller" ? "taller"
                  : tab === "caja" ? "cobros"
                  : tab === "galeria" ? "galeria"
                  : tab === "reviews" ? "reviews"
                  : tab === "history" ? "history"
                  : tab === "clientes" ? "clientes"
                  : "hoy"
                }
                onNavigate={handleTabChange}
                canCrm={effectivePlan.can("crm")}
              />
              )}
              {isHybrid && tab === "caja" && effectivePlan.can("pos") && (
                <TabErrorBoundary tab="caja-z">
                  <MemoCajaManager closeRequest={cashCloseReq} canEditMoney={!isEmployee} vendorId={vendor?.id} />
                </TabErrorBoundary>
              )}
            </div>
          ) : (
            <>
              <div className={tab === "quick" ? "" : "hidden"}>
                <TabErrorBoundary tab="quick">{quickCaptureContent}</TabErrorBoundary>
              </div>
              <div className={tab === "config" ? "" : "hidden"}>
                <div className="flex gap-4 items-start">
                  {/* Segunda columna de secciones (estilo Fudo): solo desktop.
                      El menú principal queda intacto en la sidebar.
                      En mobile mandan el drawer + el drill-down de Config. */}
                    <ConfigDesktopNav vendor={vendor} configSection={configSection} onSelect={handleConfigSection} />
                  <div className="flex-1 min-w-0 space-y-4">
                    {/* Alertas push: en gastro/comercio/moda/estética vive como sección
                        "Alertas" del menú de Configuración; servicio puro la muestra
                        fija acá. */}
                    {isService && !isHybrid && (
                      <div className="space-y-3">
                        <PushAlertCard />
                        <WaRemindersCard />
                      </div>
                    )}
                    <TabErrorBoundary tab="config">{configContent}</TabErrorBoundary>
                  </div>
                </div>
              </div>
              {/* El Catálogo NO se monta al abrir el panel: con catálogos grandes
                  (7000+ productos) la tabla + las cards se dibujaban desde el
                  arranque aunque estuvieras en "Hoy" y toda la navegación se
                  resentía. Se monta al entrar (mountedTabs) como el resto. */}
              <div className={tab === "menu" ? "" : "hidden"}>
                {mountedTabs.has("menu") && (isGastro || isComercio ? (
                  <TabErrorBoundary tab="menu">
                  <MemoMenuStudio
                    offers={offers}
                    categories={categories}
                    reload={loadData}
                    msg={msg}
                    setMsg={setMsg}
                    showCosts={isGastro}
                    hasRecipes={false}
                    isComercio={isComercio}
                    enableHeladeriaKit={isGastro}
                    canEditCost={effectivePlan.can("inventory") || (isGastro && effectivePlan.can("recipes"))}
                    showExpiry={effectivePlan.can("inventory")}
                    vendorId={vendor?.id}
                    vendorLogo={vendor?.logo_url || null}
                    vendorName={vendor?.store_name || null}
                    productImages={productImages}
                    comboItemsByProduct={comboItemsByProduct}
                    vendor={vendor}
                  />
                  </TabErrorBoundary>
                ) : (
                  <TabErrorBoundary tab="menu">
                  <MemoProductManager
                    isModa={isModa}
                    isComercio={isComercio}
                    showStock
                    showPrep={!isModa && !isComercio}
                    showCosts={isGastro}
                    canEditCost={effectivePlan.can("inventory") || (isGastro && effectivePlan.can("recipes"))}
                    showExpiry={effectivePlan.can("inventory")}
                    variants={variants}
                    productImages={productImages}
                    onCrop={openCrop}
                    onChanged={() => loadData()}
                    vendor={vendor}
                    vendorId={vendor?.id}
                  />
                  </TabErrorBoundary>
                ))}
              </div>
              <div className={tab === "orders" ? "" : "hidden"}><TabErrorBoundary tab="orders">{ordersContent}</TabErrorBoundary></div>
              {mountedTabs.has("comanda") && (
                <div className={tab === "comanda" ? "" : "hidden"}>
                  {effectivePlan.can("kds") ? (
                    // Sin red tras bootstrap (F6) no hay token: igual se monta
                    // (sus fetch fallan suave y el ledger local mergea).
                    ((accessToken || bootstrappedAt) && vendor) && (
                      <MemoComandaKDS vendorId={vendor.id} vendorName={vendor.store_name} accessToken={accessToken ?? ""} prepTimeMin={vendor.prep_time_min ?? null} />
                    )
                  ) : (
                    <PlanLock
                      title="Comanda para tu cocina"
                      description="Vos y tu cocina ven los pedidos en orden en este plan. Forma parte del plan Gestión integral."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("pos") && (
                <div className={tab === "pos" ? "" : "hidden"}>
                  {effectivePlan.can("pos") ? (
                    <TabErrorBoundary tab="pos"><MemoMostrador vendorId={vendor.id} adjustContext={adjustCtx} onAdjustDone={clearAdjustCtx} loadOrder={loadPendingCtx} onLoadDone={handleLoadDone} active={tab === "pos"} /></TabErrorBoundary>
                  ) : (
                    <PlanLock
                      title="Mostrador"
                      description="Armá pedidos y cobrá en el local con impresión de ticket. Parte del plan Gestión integral."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("mesas") && (
                <div className={tab === "mesas" ? "" : "hidden"}>
                  {effectivePlan.can("mesas") ? (
                    <MemoMesas vendorId={vendor.id} liveOrders={orders as any} />
                  ) : (
                    <PlanLock
                      title="Gestión de mesas"
                      description="Abrí, cargá consumiciones y cobrá tus mesas. Parte del plan Gestión integral."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("caja") && (
                <div className={tab === "caja" ? "" : "hidden"}>
                  {effectivePlan.can("pos") ? (
                    <MemoCajaManager closeRequest={cashCloseReq} canEditMoney={!isEmployee} vendorId={vendor?.id} />
                  ) : (
                    <PlanLock
                      title="Cierre de caja"
                      description="Cobros del día por medio de pago, arqueo de efectivo y cierre (Z) imprimible. Parte del plan Gestión integral."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("gastos") && (
                <div className={tab === "gastos" ? "" : "hidden"}>
                  {effectivePlan.can("pos") ? (
                    <MemoExpensesManager />
                  ) : (
                    <PlanLock
                      title="Libro de gastos"
                      description="Gastos manuales, retiros de caja y compras a proveedor en un solo lugar, con reportes. Parte del plan Gestión integral."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("bancos") && (
                <div className={tab === "bancos" ? "" : "hidden"}>
                  {effectivePlan.can("pos") && !isEmployee ? (
                    <MemoBankReconciliationManager />
                  ) : (
                    <PlanLock
                      title="Bancos y conciliación"
                      description="Libro bancario por cuenta con saldo corrido, descarga Excel/CSV para conciliar a mano e importación del extracto. Parte del plan Gestión integral."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("clientes") && (
                <div className={tab === "clientes" ? "" : "hidden"}>
                  {effectivePlan.can("crm") ? (
                    <MemoCustomersManager />
                  ) : (
                    <PlanLock
                      title="Libro de clientes"
                      description="Tus clientes con su historial, notas y contacto directo por WhatsApp. Parte del plan Gestión integral."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("promos") && (
                <div className={tab === "promos" ? "" : "hidden"}>
                  <TabErrorBoundary tab="promos">
                    {vendor.slug ? (
                      <PromosSection
                        vendorId={vendor.id}
                        storeName={vendor.store_name}
                        slug={vendor.slug}
                        vertical={vendor.vertical}
                      />
                    ) : (
                      <p className="text-sm text-muted-foreground">Tu local todavía no tiene link público.</p>
                    )}
                  </TabErrorBoundary>
                </div>
              )}
              {mountedTabs.has("fiscal") && (
                <div className={tab === "fiscal" ? "" : "hidden"}>
                  {effectivePlan.can("fiscal") ? (
                    <FiscalConfigSection defaultOpen />
                  ) : (
                    <PlanLock
                      title="Facturación electrónica"
                      description="Emití Factura C y notas de crédito directo a ARCA, con QR en el ticket y reportes por período. Parte del plan Gestión integral."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("inventario") && (
                <div className={tab === "inventario" ? "" : "hidden"}>
                  {effectivePlan.can("inventory") ? (
                    <MemoInventoryTab highlightPurchase={purchaseHighlight} />
                  ) : (
                    <PlanLock
                      title="Inventario y compras"
                      description="Proveedores, costos, conteos físicos, kardex y reposición sugerida. Parte del plan Gestión integral."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("recetas") && (
                <div className={tab === "recetas" ? "" : "hidden"}>
                  {(isGastro || isComercio) && effectivePlan.can("recipes") ? (
                    <MemoRecipeManager isComercio={isComercio} />
                  ) : (
                    <PlanLock
                      title="Preparación y Costo"
                      description="Cargá insumos con su merma, armá la preparación de cada producto y conocé tu costo real. Parte del plan Gestión integral."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("analytics") && (
                <div className={tab === "analytics" ? "" : "hidden"}>
                  <MemoVendorAnalytics />
                </div>
              )}
              {mountedTabs.has("reviews") && (
                <div className={tab === "reviews" ? "" : "hidden"}>
                  {effectivePlan.can("reviews_manage") ? (
                    <MemoVendorReviews />
                  ) : (
                    <PlanLock
                      title="Respondé tus reseñas"
                      description="Leé las opiniones de tus clientes y respondélas en público. Disponible en los planes de pago."
                    />
                  )}
                </div>
              )}
              {mountedTabs.has("history") && (
                <div className={tab === "history" ? "" : "hidden"}>
                  <MemoVendorOrderHistory isRetail={isRetail} vendorId={vendor?.id} onOpenOrder={setSelectedOrder} />
                </div>
              )}
              {(isComercio || isModa || isHybrid) && mountedTabs.has("tarjetas") && (
                <div className={tab === "tarjetas" ? "" : "hidden"}>
                  <TabErrorBoundary tab="tarjetas">
                    <GiftcardsTab
                      vertical={vendor?.vertical ?? null}
                      storeName={(vendor as any)?.store_name || "el local"}
                    />
                  </TabErrorBoundary>
                </div>
              )}
              {!isService && effectivePlan.can("screens") && mountedTabs.has("pantalla") && (
                <div className={tab === "pantalla" ? "" : "hidden"}>
                  <TabErrorBoundary tab="pantalla">
                    <TvScreenManager enabled={effectivePlan.can("screens")} maxScreens={Number(effectivePlan.maxScreens ?? 0)} />
                  </TabErrorBoundary>
                </div>
              )}
              {isComercio && mountedTabs.has("galeria") && (
                <div className={tab === "galeria" ? "" : "hidden"}>
                  <TabErrorBoundary tab="galeria">
                    <GalleryManager
                      title="Galería de fotos de tu vidriera"
                      emptyText="Todavía no subiste fotos de tu local."
                      captionPlaceholder="Ej: frente del local, ofertas..."
                    />
                  </TabErrorBoundary>
                </div>
              )}
              {mountedTabs.has("hoy") && (
                <div className={tab === "hoy" ? "" : "hidden"}>
                  <TabErrorBoundary tab="hoy">
                  <VendorBotCard />
                  <MemoDashboardHome
                    vendor={vendor as unknown as VendorDB}
                    isGastro={isGastro}
                    isModa={isModa}
                    isComercio={isComercio}
                    isService={isService}
                    orders={orders}
                    salesToday={salesToday}
                    bookings={bookings}
                    offerCount={offers.length}
                    can={canFeature}
                    onNavigate={handleTabChange}
                    onShare={openShare}
                    onOpenOrder={openOrderDetail}
                    onChanged={loadData}
                    isPreview={previewSession}
                    isStaffMember={staffRole === "staff"}
                  />
                  </TabErrorBoundary>
                </div>
              )}
            </>
          )}
          </TabErrorBoundary>
        </div>

        {/* Mobile bottom nav — SIN backdrop-blur (fondo sólido): sticky/fixed +
            backdrop-filter tiene un bug de compositing que la hace
            "desaparecer". En modo cocina se oculta en sm+ (celu intacto). */}
        <nav className={`lg:hidden fixed bottom-0 inset-x-0 bg-card border-t border-border z-50 ${kitchenMode ? "sm:hidden" : ""}`} style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
          <div className="flex">
            <button onClick={() => setTab("hoy")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "hoy" ? "text-primary" : "text-muted-foreground"}`}>
              <Home className="h-5 w-5" />Hoy
              {isService && (pendingQuotesCount + pendingBookingsCount + (isHybrid ? activeOrderCount : 0)) > 0 && <span className="absolute top-1 right-1/3 -translate-x-4 bg-red-500 text-white text-[9px] rounded-full h-4 w-4 flex items-center justify-center">{pendingQuotesCount + pendingBookingsCount + (isHybrid ? activeOrderCount : 0)}</span>}
            </button>
            {isService ? (
              isTaller ? (
                // Taller: el tablero primero (operación principal), luego
                // agenda, presupuestos y caja.
                <>
                  <button onClick={() => setTab("taller")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "taller" ? "text-primary" : "text-muted-foreground"}`}>
                    <Wrench className="h-5 w-5" />Taller
                    {openOrdersCount > 0 && <span className="absolute top-1 right-1/3 -translate-x-4 bg-red-500 text-white text-[9px] rounded-full h-4 w-4 flex items-center justify-center">{openOrdersCount}</span>}
                  </button>
                  <button onClick={() => setTab("pos")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "pos" ? "text-primary" : "text-muted-foreground"}`}>
                    <CalendarDays className="h-5 w-5" />Turnos
                    {pendingBookingsCount > 0 && <span className="absolute top-1 right-1/3 -translate-x-4 bg-red-500 text-white text-[9px] rounded-full h-4 w-4 flex items-center justify-center">{pendingBookingsCount}</span>}
                  </button>
                  <button onClick={() => setTab("orders")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "orders" ? "text-primary" : "text-muted-foreground"}`}>
                    <MessageSquare className="h-5 w-5" />Presup.
                    {pendingQuotesCount > 0 && <span className="absolute top-1 right-1/3 -translate-x-4 bg-red-500 text-white text-[9px] rounded-full h-4 w-4 flex items-center justify-center">{pendingQuotesCount}</span>}
                  </button>
                  <button onClick={() => setTab("caja")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "caja" ? "text-primary" : "text-muted-foreground"}`}>
                    <DollarSign className="h-5 w-5" />Cobros
                    {pendingDepositsCount > 0 && <span className="absolute top-1 right-1/3 -translate-x-4 bg-red-500 text-white text-[9px] rounded-full h-4 w-4 flex items-center justify-center">{pendingDepositsCount}</span>}
                  </button>
                </>
              ) : (
                <>
                  <button onClick={() => setTab("orders")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "orders" ? "text-primary" : "text-muted-foreground"}`}>
                    <MessageSquare className="h-5 w-5" />{isEstetica ? "Consultas" : "Presupuestos"}
                    {pendingQuotesCount > 0 && <span className="absolute top-1 right-1/3 -translate-x-4 bg-red-500 text-white text-[9px] rounded-full h-4 w-4 flex items-center justify-center">{pendingQuotesCount}</span>}
                  </button>
                  <button onClick={() => setTab("pos")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "pos" ? "text-primary" : "text-muted-foreground"}`}>
                    <CalendarDays className="h-5 w-5" />Turnos
                    {pendingBookingsCount > 0 && <span className="absolute top-1 right-1/3 -translate-x-4 bg-red-500 text-white text-[9px] rounded-full h-4 w-4 flex items-center justify-center">{pendingBookingsCount}</span>}
                  </button>
                  <button onClick={() => setTab("caja")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "caja" ? "text-primary" : "text-muted-foreground"}`}>
                    <DollarSign className="h-5 w-5" />Cobros
                    {pendingDepositsCount > 0 && <span className="absolute top-1 right-1/3 -translate-x-4 bg-red-500 text-white text-[9px] rounded-full h-4 w-4 flex items-center justify-center">{pendingDepositsCount}</span>}
                  </button>
                </>
              )
            ) : (
              <>
            <button onClick={() => setTab("orders")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "orders" ? "text-primary" : "text-muted-foreground"}`}>
              <Package className="h-5 w-5" />Pedidos
              {activeOrderCount > 0 && <span className="absolute top-1 right-1/3 -translate-x-4 bg-red-500 text-white text-[9px] rounded-full h-4 w-4 flex items-center justify-center">{activeOrderCount}</span>}
            </button>
            {isGastro && (
              <button onClick={() => setTab("comanda")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "comanda" ? "text-primary" : "text-muted-foreground"}`}>
                <ChefHat className="h-5 w-5" />Comanda
                {kitchenCount > 0 && <span className="absolute top-1 right-1/3 -translate-x-4 bg-red-500 text-white text-[9px] rounded-full h-4 w-4 flex items-center justify-center">{kitchenCount}</span>}
              </button>
            )}
            <button onClick={() => setTab("pos")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors relative ${tab === "pos" ? "text-primary" : "text-muted-foreground"}`}>
              <Monitor className="h-5 w-5" />Mostrador
            </button>
            {isGastro && (
              <button onClick={() => setTab("mesas")} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors ${tab === "mesas" ? "text-primary" : "text-muted-foreground"}`}>
                <Table className="h-5 w-5" />Mesas
              </button>
            )}
              </>
            )}
            <button onClick={() => setMoreOpen((v) => !v)} className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors ${["config", "menu", "analytics", "history", "reviews", "recetas", "caja", "gastos", "bancos", "clientes", "inventario", "pedidos", "mostrador", "promos", "tarjetas"].includes(tab) ? "text-primary" : "text-muted-foreground"}`}>
              <span className="text-lg">{moreOpen ? <X className="h-5 w-5" /> : <MoreHorizontal className="h-5 w-5" />}</span>Más
            </button>
          </div>
        </nav>

        {moreOpen && (
          <div className={kitchenMode ? "sm:hidden" : ""}>
          <div className="lg:hidden fixed inset-0 z-40 bg-black/50" onClick={() => setMoreOpen(false)} />
          <div className="lg:hidden fixed bottom-0 inset-x-0 z-50 bg-card rounded-t-2xl border-t border-border p-4 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)] shadow-xl">
            <button onClick={() => setMoreOpen(false)} className="mx-auto block w-10 h-1.5 bg-muted rounded-full mb-4" aria-label="Cerrar" />
            <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wide mb-2">Administración</p>
            <div className="grid grid-cols-2 gap-2">
              {isService ? (
                <>
                  {isTaller && (
                    <button onClick={() => { setTab("taller"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "taller" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                      <Wrench className="h-5 w-5" />Taller
                    </button>
                  )}
                  {!isEmployee && (
                    <button onClick={() => { setTab("galeria"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "galeria" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                      <Image className="h-5 w-5" />Galería
                    </button>
                  )}
                  {!isEmployee && (
                  <button onClick={() => { enterConfigTab(); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "config" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                    <Wrench className="h-5 w-5" />Configuración
                  </button>
                  )}
                  {!isEmployee && (
                  <button onClick={() => { setTab("promos"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "promos" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                    <Share className="h-5 w-5" />Promos
                  </button>
                  )}
                  {isHybrid && (
                  <button onClick={() => { setTab("tarjetas"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "tarjetas" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                    <Gift className="h-5 w-5" />Tarjetas
                  </button>
                  )}
                  {isHybrid && (
                    <>
                      <button onClick={() => { setTab("pedidos"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "pedidos" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                        <Package className="h-5 w-5" />Pedidos
                      </button>
                      <button onClick={() => { setTab("mostrador"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "mostrador" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                        <Monitor className="h-5 w-5" />Mostrador
                      </button>
                      {!isEmployee && (
                        <>
                          <button onClick={() => { setTab("menu"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "menu" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                            <ShoppingBag className="h-5 w-5" />Catálogo ({menuCount})
                          </button>
                          <button onClick={() => { setTab("quick"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "quick" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                            <Camera className="h-5 w-5" />Alta rápida
                          </button>
                        </>
                      )}
                      {!isEmployee && (
                      <button onClick={() => { setTab("servicios"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "servicios" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                        <Sparkles className="h-5 w-5" />Servicios
                      </button>
                      )}
                    </>
                  )}
                  {isHybrid && !isEmployee && (
                    <button onClick={() => { setTab("gastos"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "gastos" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                      <Receipt className="h-5 w-5" />Gastos
                    </button>
                  )}
                  {!isEmployee && effectivePlan.can("pos") && (
                    <button onClick={() => { setTab("bancos"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "bancos" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                      <Landmark className="h-5 w-5" />Bancos
                    </button>
                  )}
                  {isHybrid && effectivePlan.can("fiscal") && !isEmployee && (
                    <button onClick={() => { setTab("fiscal"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "fiscal" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                      <Receipt className="h-5 w-5" />Facturación
                    </button>
                  )}
                  {isHybrid && effectivePlan.can("inventory") && !isEmployee && (
                    <button onClick={() => { setTab("inventario"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "inventario" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                      <Boxes className="h-5 w-5" />Inventario
                    </button>
                  )}
                  {!isEmployee && (
                  <button onClick={() => { setTab("reviews"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "reviews" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                    <Star className="h-5 w-5" />Reseñas
                  </button>
                  )}
                  {/* Clientes (CRM): taller/estética/servicio con el plan que lo trae. */}
                  {canFeature("crm") && (
                    <button onClick={() => { setTab("clientes"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "clientes" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                      <Users className="h-5 w-5" />Clientes
                    </button>
                  )}
                  <button onClick={() => { setTab("history"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "history" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                    <History className="h-5 w-5" />Historial
                  </button>
                  {isHybrid && !isEmployee && (
                    <button onClick={() => { setTab("analytics"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "analytics" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                      <BarChart className="h-5 w-5" />Estadísticas
                    </button>
                  )}
                </>
              ) : (
                <>
              {!isEmployee && (
                <>
                  <button onClick={() => { setTab("menu"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "menu" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                    {isModa ? <Shirt className="h-5 w-5" /> : isComercio ? <ShoppingBag className="h-5 w-5" /> : <Utensils className="h-5 w-5" />}
                    {isRetail ? "Catálogo" : "Menú"} ({menuCount})
                  </button>
                  <button onClick={() => { setTab("quick"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "quick" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                    <Camera className="h-5 w-5" />Alta rápida
                  </button>
                </>
              )}
              {isComercio && !isEmployee && (
                <button onClick={() => { setTab("galeria"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "galeria" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                  <Image className="h-5 w-5" />Galería
                </button>
              )}
              {(isGastro || isComercio) && !isEmployee && (
                <button onClick={() => { setTab("recetas"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "recetas" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                  <FileText className="h-5 w-5" />Preparación y Costo
                </button>
              )}
              {(isGastro || isComercio || isModa) && (
                <button onClick={() => { setTab("caja"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "caja" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                  <DollarSign className="h-5 w-5" />Caja
                </button>
              )}
              {(isGastro || isComercio || isModa) && !isEmployee && (
                <button onClick={() => { setTab("gastos"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "gastos" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                  <Receipt className="h-5 w-5" />Gastos
                </button>
              )}
              {(isGastro || isComercio || isModa) && !isEmployee && effectivePlan.can("pos") && (
                <button onClick={() => { setTab("bancos"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "bancos" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                  <Landmark className="h-5 w-5" />Bancos
                </button>
              )}
              {(isGastro || isComercio || isModa) && !isEmployee && (
                <button onClick={() => { setTab("clientes"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "clientes" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                  <Users className="h-5 w-5" />Clientes
                </button>
              )}
              {(isComercio || isModa) && (
                <button onClick={() => { setTab("tarjetas"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "tarjetas" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                  <Gift className="h-5 w-5" />Tarjetas
                </button>
              )}
              {!isEmployee && (
              <button onClick={() => { setTab("promos"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "promos" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                <Share className="h-5 w-5" />Promos
              </button>
              )}
              {(isGastro || isComercio || isModa) && !isEmployee && (
                <button onClick={() => { setTab("fiscal"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "fiscal" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                  <Receipt className="h-5 w-5" />Facturación
                </button>
              )}
              {(isGastro || isComercio || isModa) && !isEmployee && (
                <button onClick={() => { setTab("inventario"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "inventario" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                  <Boxes className="h-5 w-5" />Inventario
                </button>
              )}
              {!isEmployee && (
              <button onClick={() => { enterConfigTab(); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "config" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                <Wrench className="h-5 w-5" />Configuración
              </button>
              )}
              {!isEmployee && (
              <button onClick={() => { setTab("analytics"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "analytics" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                <BarChart className="h-5 w-5" />Estadísticas
              </button>
              )}
              <button onClick={() => { setTab("history"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "history" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                <History className="h-5 w-5" />Histórico de ventas
              </button>
              {!isEmployee && (
              <button onClick={() => { setTab("reviews"); setMoreOpen(false); }} className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${tab === "reviews" ? "border-primary text-primary bg-primary/5" : "border-border bg-background"}`}>
                <Star className="h-5 w-5" />Reseñas
              </button>
              )}
                </>
              )}
            </div>
            <Link
              href="/manuales"
              onClick={() => setMoreOpen(false)}
              className="mt-2 flex items-center gap-2 p-3 rounded-xl border border-primary/30 bg-primary/5 text-sm font-medium text-primary col-span-2"
            >
              <BookOpen className="h-5 w-5" />📘 Manuales — Guías por rubro
            </Link>
          </div>
          </div>
        )}
      </div>

      {/* Modals (outside layout flow) */}
      {shareOpen && vendor.slug && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setShareOpen(false)}>
          <div className="bg-card rounded-2xl p-6 max-w-sm w-full text-center" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-display text-xl font-semibold mb-1">Compartí tu vidriera</h3>
            <p className="text-sm text-muted-foreground mb-4">
              Eleg\u00ed qu\u00e9 compartir.
            </p>
            <div className="flex gap-2 mb-4">
              <button
                type="button"
                onClick={() => setShareTarget("tienda")}
                className={`flex-1 rounded-xl border-2 py-2 text-xs sm:text-sm font-medium transition-all ${
                  shareTarget === "tienda"
                    ? "border-primary bg-primary/5 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/30"
                }`}
              >
                🛒 tienda
              </button>
              <button
                type="button"
                onClick={() => setShareTarget("carta")}
                className={`flex-1 rounded-xl border-2 py-2 text-xs sm:text-sm font-medium transition-all ${
                  shareTarget === "carta"
                    ? "border-primary bg-primary/5 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/30"
                }`}
              >
                📋 catálogo
              </button>
            </div>
            {qrDataUrl ? <img src={qrDataUrl} alt="QR" className="mx-auto w-48 h-48 mb-4" /> : <div className="mx-auto w-48 h-48 mb-4 bg-skeleton rounded-lg" />}
            <p className="text-xs text-muted-foreground break-all mb-4">{window.location.origin}{shareTarget === "tienda" ? `/tienda/${vendor.slug}?v=${shareVersion}` : `/carta/${vendor.slug}`}</p>
            <div className="space-y-2">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(
                  shareTarget === "tienda"
                    ? `Mir\u00e1 a ${vendor.store_name} en Portal 659 \ud83d\uded2\n${window.location.origin}/tienda/${vendor.slug}?v=${shareVersion}\n\nEscribiles directo por WhatsApp \u2014 0% comisi\u00f3n`
                    : `Mir\u00e1 ${isRetail ? "el cat\u00e1logo" : "la carta"} de ${vendor.store_name} en Portal 659 ${isRetail ? "\ud83d\uded2" : "\ud83d\udccb"}\n${window.location.origin}/carta/${vendor.slug}`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full rounded-xl bg-green-500 text-white text-sm font-medium py-2.5 hover:bg-green-600 transition-colors"
              >
                {shareTarget === "tienda" ? "Compartir tienda" : "Compartir cat\u00e1logo"}
              </a>
              {shareTarget === "tienda" && (
                <a
                  href={`/og/tienda/${vendor.slug}.jpg?cb=${cardPreviewKey}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block w-full rounded-xl border border-border bg-background text-sm font-medium py-2.5 hover:bg-muted transition-colors"
                >
                  🖼️ Ver la tarjeta de WhatsApp
                </a>
              )}
              <div className="grid grid-cols-2 gap-2">
                {qrDataUrl && (
                  <a
                    href={qrDataUrl}
                    download={`qr-${vendor.slug}.png`}
                    className="rounded-xl border border-border bg-background text-sm font-medium py-2.5 hover:bg-muted transition-colors"
                  >
                    ⬇️ QR (PNG)
                  </a>
                )}
                <a
                  href="/vendor/carta-qr"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-xl border border-border bg-background text-sm font-medium py-2.5 hover:bg-muted transition-colors"
                >
                  🖨️ Cartel para imprimir
                </a>
              </div>
              <div className="flex gap-2">
                <Button className="flex-1" onClick={copyLink}>{copied ? "¡Copiado!" : "Copiar link"}</Button>
                <Button variant="outline" className="flex-1" onClick={() => setShareOpen(false)}>Cerrar</Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {cropOpen && cropImageSrc && (
        <ImageCropModal imageSrc={cropImageSrc} aspect={cropAspect} title={cropTitle} onCropComplete={handleCropComplete} onCancel={() => { setCropOpen(false); if (cropImageSrc) URL.revokeObjectURL(cropImageSrc); }} />
      )}

      {selectedOrder && (
        <OrderDetailModal
          order={selectedOrder}
          vendorName={vendor?.store_name || ""}
          vendorLogoUrl={(vendor as any)?.logo_url ?? null}
          isRetail={orderFlowRetail}
          onClose={() => setSelectedOrder(null)}
          onAction={(order, status, reason) => updateOrderStatus(order, status, reason)}
          onModify={modifyOrder}
          onConfirmWeight={confirmOrderWeight}
          offers={offers}
          canPrint={effectivePlan.can("printer")}
          transfer={{
            alias: vendor?.transfer_alias || null,
            cbu: vendor?.transfer_cbu || null,
            holder: vendor?.transfer_holder || null,
          }}
          blockUnpaid={!!vendor?.block_unpaid_orders}
          onMarkPaid={markOrderPaid}
          onRefunded={() => { void loadOrdersOnly(); }}
          onApartadoChanged={(updated) => {
            setOrders((prev) => prev.map((o) => (o.id === updated.id ? { ...o, ...updated } : o)));
            setSelectedOrder((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } as Order : prev));
          }}
          onPacked={(updated) => {
            setOrders((prev) => prev.map((o) => (o.id === updated.id ? { ...o, ...updated } : o)));
            setSelectedOrder((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } as Order : prev));
          }}
          onAssigned={(updated) => {
            // ShipmentBox avisa el alta del envío SIN pedido actualizado (el
            // POST /api/vendor/shipments no toca la orden). Crash garantizado
            // en updated.id si se delegaba entero: guard para no-args y solo
            // la ruta de repartidor (que sí manda el pedido) actualiza.
            if (!updated || typeof updated.id !== "string") return;
            setOrders((prev) => prev.map((o) => (o.id === updated.id ? { ...o, ...updated } : o)));
            setSelectedOrder((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } as Order : prev));
          }}
        />
      )}
      <ApartadoModal
        open={apartadoOpen}
        onClose={() => setApartadoOpen(false)}
        offers={offers}
        variants={variants}
        defaultDepositPct={vendor?.deposit_default_pct ?? null}
        onChanged={loadOrdersOnly}
      />
    </div>
  );
}
