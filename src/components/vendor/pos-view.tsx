"use client";

/**
 * PosView — vista "Mostrador POS" a pantalla completa (como el prototipo v2).
 *
 * Solo se monta en modo POS (la vista clásica no pasa por acá): ocupa todo
 * el viewport con rail de íconos + topbar propios por encima del shell del
 * dashboard. Al volver a Clásico, el shell normal reaparece intacto.
 * Reutiliza los mismos estados/handlers de `Mostrador`: no agrega nada nuevo.
 */
import { useEffect, useState, type ReactNode } from "react";
import {
  Menu,
  Home,
  ShoppingBag,
  Monitor,
  Calculator,
  Receipt,
  Boxes,
  LayoutGrid,
  Wrench,
  Settings,
  MessageCircleQuestion,
} from "lucide-react";
import { PosItemGrid, type PosLineItem } from "@/components/vendor/pos-item-grid";
import { ProductImage } from "@/components/product-image";

export type PosSale = {
  storeName: string | null;
  storeLogo: string | null;
  caja: { active: boolean; openedAt?: string | null; openedByName?: string | null; disponible?: number | null; requireOpenShift?: boolean } | null;
  cashierName: string | null;
  online: boolean;
  pendingSync: number;
  pendingPrints: number;
  items: PosLineItem[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  keyOf: (i: PosLineItem) => string;
  codeOf: (i: PosLineItem) => string;
  imageOf?: (i: PosLineItem) => string | null;
  onQtyDelta: (key: string, delta: number) => void;
  onKg: (key: string, kg: number) => void;
  onPesar?: (key: string) => void;
  onRemove: (key: string) => void;
  kgReading?: boolean;
  onDiscount: () => void;
  onChangeQty: () => void;
  /** Cobro QR de Mercado Pago (mismo flujo diferido que el botón del pie). */
  onChargeQr?: () => void;
  showQr?: boolean;
  qrDisabled?: boolean;
  /** Facturación armada (check Facturar + fiscal listo): badge FACTURA C en el header. */
  fiscalArmed?: boolean;
  /** Switch Clásico/POS del Mostrador (para salir del modo pantalla completa). */
  viewSwitch?: ReactNode;
  /** Buscador/escáner arriba del panel (sobre el ticket, como el prototipo). */
  searchSlot?: ReactNode;
  /** Resultados de búsqueda o referencia de teclas; en clásico, catálogo. */
  scanAndCommandSlot: ReactNode;
  saleDetailsFields: ReactNode;
  orderFooter: ReactNode;
};

function money(n: number | null | undefined) {
  return `$${(Number(n || 0)).toLocaleString("es-AR")}`;
}

const RAIL_ITEMS = [
  { label: "Menú", href: "/vendor/dashboard?tab=config", Icon: Menu },
  { label: "Hoy", href: "/vendor/dashboard?tab=hoy", Icon: Home },
  { label: "Pedidos", href: "/vendor/dashboard?tab=pedidos", Icon: ShoppingBag },
  { label: "Mostr.", href: "/vendor/dashboard?tab=pos", Icon: Monitor, active: true },
  { label: "Caja", href: "/vendor/dashboard?tab=caja", Icon: Calculator },
  { label: "Factura", href: "/vendor/dashboard?tab=fiscal", Icon: Receipt },
  { label: "Invent.", href: "/vendor/dashboard?tab=inventario", Icon: Boxes },
  { label: "Catálogo", href: "/vendor/dashboard?tab=menu", Icon: LayoutGrid },
  { label: "Servicios", href: "/vendor/dashboard?tab=servicios", Icon: Wrench },
  { label: "Config", href: "/vendor/dashboard?tab=config", Icon: Settings },
  { label: "Soporte", href: "/manuales", Icon: MessageCircleQuestion },
];

export function PosView(s: PosSale) {
  const selIndex = s.selectedKey ? s.items.findIndex((i) => s.keyOf(i) === s.selectedKey) : -1;
  const sel = selIndex >= 0 ? s.items[selIndex] : undefined;
  const initial = (s.storeName || "M").trim().charAt(0).toUpperCase();

  // Slug del micrositio para el link "Micrositio ↗" de la topbar (best-effort).
  const [slug, setSlug] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/vendor/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d) return;
        const v = d.vendor || d.vendors?.[0] || d;
        if (v?.slug) setSlug(v.slug);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const fecha = new Date()
    .toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" })
    .replace(/^./, (c) => c.toUpperCase());

  const logoBox = (sizeClass: string) =>
    s.storeLogo ? (
      <ProductImage src={s.storeLogo} name={s.storeName || ""} alt={s.storeName || ""} className={`${sizeClass} rounded-lg object-cover`} />
    ) : (
      <span className={`flex ${sizeClass} flex-shrink-0 items-center justify-center rounded-lg bg-primary font-bold text-primary-foreground`} style={{ fontSize: 15 }} aria-hidden>
        {initial}
      </span>
    );

  return (
    <div className="fixed inset-0 z-50 flex overflow-hidden bg-background text-foreground">
      {/* Rail de íconos (solo POS, como el prototipo; clásico usa el sidebar normal) */}
      <aside className="hidden w-[68px] flex-shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-border bg-card py-2 md:flex" aria-label="Navegación del panel">
        {RAIL_ITEMS.map(({ label, href, Icon, active }) => (
          <a
            key={label}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex w-14 flex-col items-center gap-0.5 rounded-xl px-1 py-2 text-[9px] font-semibold uppercase tracking-wide transition-colors ${
              active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Icon size={19} strokeWidth={2} />
            {label}
          </a>
        ))}
        <a
          href="/vendor/dashboard?tab=hoy"
          className="mt-auto flex h-9 w-9 items-center justify-center rounded-full bg-primary text-[12px] font-bold text-primary-foreground"
          aria-label="Mi comercio"
        >
          {initial}
        </a>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topbar propia del modo POS (prototipo): logo + comercio | Mostrador + fecha | switch + caja + menú */}
        <header className="flex h-14 flex-shrink-0 items-center gap-3 border-b border-border bg-card px-3">
          {logoBox("h-9 w-9")}
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-bold">{s.storeName || "Mostrador"}</p>
            {slug && (
              <a href={`/tienda/${slug}`} target="_blank" rel="noreferrer" className="text-[11px] font-medium text-primary hover:underline">
                Micrositio ↗
              </a>
            )}
          </div>
          <div className="mx-1 hidden h-8 w-px bg-border sm:block" aria-hidden />
          <div className="hidden leading-tight sm:block">
            <p className="text-sm font-bold">Mostrador</p>
            <p className="text-[11px] text-muted-foreground">{fecha}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {s.viewSwitch}
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold sm:inline-flex ${
                s.caja?.active ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "border-border bg-muted text-muted-foreground"
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${s.caja?.active ? "bg-emerald-500" : "bg-muted-foreground/50"}`} aria-hidden />
              {s.caja?.active ? "Caja abierta" : s.caja?.requireOpenShift ? "Caja cerrada" : "Caja"}
            </span>
            <a href="/vendor/dashboard?tab=hoy" className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 text-sm font-semibold text-foreground hover:bg-muted">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-[12px] font-bold text-primary-foreground" aria-hidden>
                {initial}
              </span>
              <span className="hidden lg:inline">Menú</span>
            </a>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
          {s.searchSlot}

          <div className="flex min-h-0 flex-1 gap-3">
            <section className="flex min-w-0 flex-[7] flex-col gap-2">
              {/* Header del ticket (logo + caja/cajero + Cobrar QR), como el prototipo */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  {s.storeLogo ? (
                    <ProductImage src={s.storeLogo} name={s.storeName || ""} alt={s.storeName || ""} className="h-7 w-7 rounded object-cover" />
                  ) : (
                    <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded bg-primary text-[12px] font-bold text-primary-foreground" aria-hidden>
                      {initial}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <p className="truncate text-sm font-semibold">{s.storeName || "Mostrador"}</p>
                      {s.fiscalArmed && (
                        <span className="flex-shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold tracking-wide text-primary">FACTURA C</span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-muted-foreground">
                      Caja:{" "}
                      {s.caja?.active
                        ? `abierta${s.caja.openedByName ? ` · ${s.caja.openedByName}` : ""}${s.caja.disponible != null ? ` · disp. ${money(s.caja.disponible)}` : ""}`
                        : s.caja?.requireOpenShift
                          ? "cerrada"
                          : "—"}
                      {" · "}Cajero: {s.cashierName || "—"}
                    </p>
                  </div>
                </div>
                {s.showQr && s.onChargeQr && (
                  <button
                    type="button"
                    onClick={s.onChargeQr}
                    disabled={s.qrDisabled}
                    className="h-9 flex-shrink-0 rounded-full border border-border bg-background px-3.5 text-[13px] font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                    title="Crear la venta y mostrar el QR de Mercado Pago para que el cliente pague"
                  >
                    💳 Cobrar QR
                  </button>
                )}
              </div>

              <PosItemGrid
                items={s.items}
                selectedKey={s.selectedKey}
                keyOf={s.keyOf}
                codeOf={s.codeOf}
                imageOf={s.imageOf}
                onSelect={s.onSelect}
                onQtyDelta={s.onQtyDelta}
                onKg={s.onKg}
                onPesar={s.onPesar}
                onRemove={(key) => s.onRemove(key)}
                kgReading={s.kgReading}
              />
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-card px-2 py-1.5">
                <span className="mr-1 truncate text-[11px] text-muted-foreground">
                  {sel ? `Fila activa #${selIndex + 1} de ${s.items.length}: ${sel.name}` : "Ningún ítem seleccionado"}
                </span>
                <button type="button" onClick={() => sel && s.onRemove(s.selectedKey!)} disabled={!sel} className="rounded-lg bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-accent disabled:opacity-40">
                  Quitar <span className="opacity-60">Supr</span>
                </button>
                <button type="button" onClick={s.onDiscount} className="rounded-lg bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-accent">
                  Descuento <span className="opacity-60">F3</span>
                </button>
                <button type="button" onClick={s.onChangeQty} disabled={!sel || sel.unit === "kg"} className="rounded-lg bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-accent disabled:opacity-40">
                  Cantidad <span className="opacity-60">+ −</span>
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">{s.scanAndCommandSlot}</div>
            </section>

            <aside className="flex min-w-0 flex-[3] flex-col gap-2 overflow-auto">
              <div className="rounded-xl border border-border bg-card p-3">{s.saleDetailsFields}</div>
              <div className="rounded-xl border border-border bg-card p-3">{s.orderFooter}</div>
            </aside>
          </div>
        </div>

        <footer className="flex flex-shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-4 py-2 text-[11px] text-muted-foreground">
          <span>Caja: {s.caja?.active ? "abierta" : s.caja?.requireOpenShift ? "cerrada" : "—"}</span>
          <span>Cajero: {s.cashierName || "—"}</span>
          <span>{s.online ? "🟢 En línea" : "🔴 Sin conexión"}{s.pendingSync > 0 ? ` · ${s.pendingSync} pend.` : ""}{s.pendingPrints > 0 ? ` · ${s.pendingPrints} impr.` : ""}</span>
        </footer>
      </div>
    </div>
  );
}
