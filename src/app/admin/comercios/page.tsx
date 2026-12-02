"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import DataTable, { Column } from "@/components/admin/data-table";
import VendorEditModal from "@/components/admin/vendor-edit-modal";
import VendorCreateModal from "@/components/admin/vendor-create-modal";
import DeleteConfirmModal from "@/components/admin/delete-confirm-modal";
import PlanAssignModal from "@/components/admin/plan-assign-modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { VERTICALS } from "@/lib/config";
import { Pencil, Trash2, ExternalLink, Plus } from "lucide-react";

type Vendor = {
  id: string;
  store_name: string;
  slug: string;
  description: string;
  vertical: string;
  neighborhood: string;
  phone: string;
  whatsapp: string;
  address: string;
  verified: boolean;
  is_admin: boolean;
  visibility: "hidden" | "private" | "public";
  visible?: boolean;
  ficha_completed_at?: string | null;
  logo_url: string | null;
  created_at: string;
  plan_id: string | null;
  plan_status: string;
  plan_expires_at: string | null;
  trial_ends_at: string | null;
  paid_at: string | null;
  payment_method: string | null;
  sub_amount: number | null;
  sub_status: string | null;
  sub_period_end: string | null;
  publish_requested_at: string | null;
  wa_bot_enabled?: boolean;
};

type Plan = {
  id: string;
  slug: string;
  name: string;
  badge: string | null;
};

const VERTICAL_COLORS: Record<string, string> = {
  gastronomia: "bg-orange-100 text-orange-700",
  comercio: "bg-emerald-100 text-emerald-700",
  servicio: "bg-sky-100 text-sky-700",
  moda: "bg-violet-100 text-violet-700",
  salud: "bg-pink-100 text-pink-700",
};

export default function AdminComerciosPage() {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [editVendor, setEditVendor] = useState<Vendor | null>(null);
  const [deleteVendor, setDeleteVendor] = useState<Vendor | null>(null);
  const [filterVertical, setFilterVertical] = useState("");
  const [filterVerified, setFilterVerified] = useState("");
  const [filterVerifiedMode, setFilterVerifiedMode] = useState<"" | "con-plan" | "sin-plan" | "no-activo">("");
  const [filterPending, setFilterPending] = useState(false);
  const [filterPay, setFilterPay] = useState<"all" | "paid" | "unpaid" | "expired">("all");
  const [filterVisibility, setFilterVisibility] = useState<"all" | "hidden" | "private" | "public">("all");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [planModal, setPlanModal] = useState<{ vendor: Vendor; planSlug: string } | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);

  useEffect(() => {
    fetch("/api/subscriptions/plans")
      .then((r) => r.json())
      .then((d) => setPlans(d.plans || []))
      .catch(() => setPlans([]));
  }, []);

  const fetchVendors = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterVertical) params.set("vertical", filterVertical);
      if (filterVerified) params.set("verified", filterVerified);
      if (filterVisibility !== "all") params.set("visibility", filterVisibility);
      const res = await fetch(`/api/admin/comercios?${params}`);
      const data = await res.json();
      if (!data.error) setVendors(data.vendors);
    } finally {
      setLoading(false);
    }
  }, [filterVertical, filterVerified, filterVisibility]);

  useEffect(() => { fetchVendors(); }, [fetchVendors]);

  async function handleToggleVerified(id: string) {
    await fetch("/api/admin/comercios", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorId: id, action: "toggle_verified" }),
    });
    fetchVendors();
  }

  async function handleToggleAdmin(id: string) {
    await fetch("/api/admin/comercios", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorId: id, action: "toggle_admin" }),
    });
    fetchVendors();
  }

  async function handleToggleVisible(id: string) {
    // Con visibility enum, alternamos: hidden -> private -> public -> hidden
    const v = vendors.find((x) => x.id === id);
    if (!v) return;
    const next = v.visibility === "hidden" ? "private" : v.visibility === "private" ? "public" : "hidden";
    await fetch("/api/admin/comercios", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorId: id, action: "set_visibility", visibility: next }),
    });
    fetchVendors();
  }

  async function handleToggleWaBot(id: string) {
    await fetch("/api/admin/comercios", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorId: id, action: "toggle_wa_bot" }),
    });
    fetchVendors();
  }

  async function handleApprovePublish(id: string) {
    await fetch("/api/admin/comercios", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorId: id, action: "approve_publish" }),
    });
    fetchVendors();
  }

  async function handleRejectPublish(id: string) {
    await fetch("/api/admin/comercios", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorId: id, action: "clear_publish_request" }),
    });
    fetchVendors();
  }

  async function handleSetPlan(
    id: string,
    planSlug: string,
    opts?: { days?: number; paymentMethod?: string | null; amount?: number | null }
  ) {
    setSavingPlan(true);
    try {
      await fetch("/api/admin/comercios", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorId: id,
          action: "set_plan",
          planSlug,
          days: opts?.days ?? 30,
          paymentMethod: opts?.paymentMethod ?? null,
          amount: opts?.amount ?? null,
        }),
      });
    } finally {
      setSavingPlan(false);
      setPlanModal(null);
      fetchVendors();
    }
  }

  function hasPaidPlan(v: Vendor) {
    return v.plan_status === "trial" || v.plan_status === "active" || v.plan_status === "expired";
  }

  function planInfo(v: Vendor) {
    const plan = plans.find((p) => p.id === v.plan_id);
    const visible =
      v.plan_status === "trial" || v.plan_status === "active" || v.plan_status === "expired";
    return { plan: plan || plans.find((p) => p.slug === "gratuito"), visible, status: v.plan_status };
  }

  async function handleSaveVendor(data: Partial<Vendor>) {
    if (!editVendor) return;
    await fetch("/api/admin/comercios", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorId: editVendor.id, action: "update", data }),
    });
    fetchVendors();
  }

  async function handleDeleteVendor() {
    if (!deleteVendor) return;
    await fetch("/api/admin/comercios", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorId: deleteVendor.id }),
    });
    setDeleteVendor(null);
    fetchVendors();
  }

  async function handleCreateVendor(data: Record<string, string>) {
    const res = await fetch("/api/admin/comercios", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const json = await res.json();
    if (!res.ok || json.error) {
      return { error: json.error || "Error al crear el comercio" };
    }
    fetchVendors();
    return {};
  }

  const visibleVendors = vendors.filter((v) => {
    if (filterPending && !(v.publish_requested_at && v.visibility === "hidden")) return false;
    if (filterPay === "paid" && !v.paid_at) return false;
    if (filterPay === "unpaid" && !(hasPaidPlan(v) && !v.paid_at)) return false;
    if (filterPay === "expired" && v.plan_status !== "expired") return false;
    if (filterVisibility !== "all" && v.visibility !== filterVisibility) return false;
    if (filterVerifiedMode === "con-plan" && !(v.verified && isPublished(v) && planActive(v))) return false;
    if (filterVerifiedMode === "sin-plan" && !(v.verified && isPublished(v) && !planActive(v))) return false;
    if (filterVerifiedMode === "no-activo" && !(v.verified && !isPublished(v))) return false;
    return true;
  });

  /** Publicado/activo en la app: visible y público (mismo criterio que `activeV` en métricas). */
function isPublished(v: Vendor): boolean {
  return v.visibility === "public" && v.visible !== false;
}

/** Plan pago activo (no vencido; `past_due` sigue vigente con gracia). No es lo mismo que publicado. */
function planActive(v: Vendor): boolean {
  return v.plan_status === "active" || v.plan_status === "past_due";
}

// Inconsistencias: verificados que NO están activos (publicados). No cambia nada.
  const verifiedNotActive = vendors.filter((v) => v.verified && !v.is_admin && !isPublished(v));

  const columns: Column<Vendor>[] = [
    {
      key: "store_name",
      label: "Comercio",
      sortable: true,
      render: (v) => (
        <div className="flex items-center gap-2">
          {v.logo_url ? (
            <img src={v.logo_url} alt="" className="h-8 w-8 rounded-full object-cover" />
          ) : (
            <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center">
              <span className="text-xs font-bold text-muted-foreground">{v.store_name?.charAt(0)}</span>
            </div>
          )}
          <div>
            <Link href={`/admin/comercios/${v.id}`} className="font-medium text-sm hover:underline">
              {v.store_name}
            </Link>
            <p className="text-xs text-muted-foreground">{v.slug}</p>
          </div>
        </div>
      ),
    },
    {
      key: "vertical",
      label: "Vertical",
      sortable: true,
      render: (v) => (
        <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${VERTICAL_COLORS[v.vertical] || "bg-muted text-muted-foreground"}`}>
          {VERTICALS.find((vt) => vt.slug === v.vertical)?.name || v.vertical}
        </span>
      ),
    },
    {
      key: "neighborhood",
      label: "Barrio",
      sortable: true,
      render: (v) => <span className="text-sm">{v.neighborhood || "-"}</span>,
    },
    {
      key: "plan",
      label: "Plan",
      render: (v) => {
        const info = planInfo(v);
        const status =
          v.plan_status === "trial"
            ? { label: "Prueba", cls: "bg-sun/20 text-ink" }
            : v.plan_status === "active"
              ? { label: "Activo", cls: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" }
              : v.plan_status === "expired"
                ? { label: "Vencido", cls: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" }
                : null;
        const paidLabel =
          v.plan_status === "active" || v.plan_status === "trial"
            ? v.paid_at
              ? { label: "Pagado", cls: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" }
              : { label: "Sin pagar", cls: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" }
            : null;
        return (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5">
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${v.plan_status === "gratuito" ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary"}`}>
                {info.plan?.name ?? "Gratuito"}
              </span>
              {status && <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${status.cls}`}>{status.label}</span>}
              {paidLabel && <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${paidLabel.cls}`}>{paidLabel.label}</span>}
            </div>
            {v.plan_expires_at && v.plan_status !== "gratuito" && (
              <span className="text-[10px] text-muted-foreground">
                Vence: {new Date(v.plan_expires_at).toLocaleDateString("es-AR")}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "pago",
      label: "Pago",
      render: (v) => {
        if (!hasPaidPlan(v)) return <span className="text-xs text-muted-foreground">—</span>;
        const methodLabel =
          v.payment_method === "efectivo" ? "Efectivo" :
          v.payment_method === "transferencia" ? "Transf." :
          v.payment_method === "mercadopago" ? "MP" : "";
        if (v.paid_at) {
          return (
            <div className="flex flex-col gap-0.5">
              <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300 w-fit">
                Pagado{methodLabel ? ` · ${methodLabel}` : ""}
              </span>
              <span className="text-[10px] text-muted-foreground">
                {v.sub_amount != null ? `$${Number(v.sub_amount).toLocaleString("es-AR")} · ` : ""}
                {new Date(v.paid_at).toLocaleDateString("es-AR")}
              </span>
            </div>
          );
        }
        return (
          <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300">
            Sin pagar
          </span>
        );
      },
    },
    {
      key: "verified",
      label: "Estado",
      render: (v) => {
        const vis = v.visibility;
        const visBadge =
          vis === "public"
            ? <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300">Público</span>
            : vis === "private"
            ? <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">Privado</span>
            : <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-muted text-muted-foreground">Oculto</span>;
        return (
          <div className="flex items-center gap-1">
            {visBadge}
            {v.verified && <span className="text-[10px] text-blue-600 font-medium">&#10003; Verificado</span>}
            {v.publish_requested_at && vis === "hidden" && (
              <span className="text-[10px] text-violet-700 font-bold">📩 Solicita publicar</span>
            )}
            {v.is_admin && <span className="text-[10px] text-amber-600 font-medium">Admin</span>}
            {!v.verified && !v.is_admin && <span className="text-[10px] text-muted-foreground">Pendiente</span>}
          </div>
        );
      },
    },
    {
      key: "created_at",
      label: "Registro",
      sortable: true,
      render: (v) => (
        <span className="text-xs text-muted-foreground">
          {new Date(v.created_at).toLocaleDateString("es-AR")}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-2xl font-semibold">Comercios</h1>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{vendors.length} comercios</span>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4 mr-1" /> Nuevo comercio
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <select
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={filterVertical}
          onChange={(e) => setFilterVertical(e.target.value)}
        >
          <option value="">Todas las verticales</option>
          {VERTICALS.map((v) => (
            <option key={v.slug} value={v.slug}>{v.name}</option>
          ))}
        </select>
        <select
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={filterVerified}
          onChange={(e) => setFilterVerified(e.target.value)}
        >
          <option value="">Todos los estados</option>
          <option value="true">Verificados</option>
          <option value="false">No verificados</option>
        </select>
        <select
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={filterVisibility}
          onChange={(e) => setFilterVisibility(e.target.value as typeof filterVisibility)}
        >
          <option value="all">Todas las visibilidades</option>
          <option value="public">Público</option>
          <option value="private">Privado</option>
          <option value="hidden">Oculto</option>
        </select>
        <select
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={filterPay}
          onChange={(e) => setFilterPay(e.target.value as typeof filterPay)}
          title="Filtrar por estado de pago"
        >
          <option value="all">Todos los pagos</option>
          <option value="paid">Pagados</option>
          <option value="unpaid">Sin pagar</option>
          <option value="expired">Vencidos</option>
        </select>
        <button
          onClick={() => setFilterPending((v) => !v)}
          className={`h-9 rounded-md border px-3 text-sm transition-colors ${
            filterPending
              ? "border-violet-300 bg-violet-50 text-violet-700 font-semibold"
              : "border-border text-muted-foreground hover:bg-muted"
          }`}
        >
          📩 Pendientes ({vendors.filter((v) => v.publish_requested_at && v.visibility === "hidden").length})
        </button>
        <select
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={filterVerifiedMode}
          onChange={(e) => setFilterVerifiedMode(e.target.value as typeof filterVerifiedMode)}
          title="Verificados por estado"
        >
          <option value="">Verificados: todos</option>
          <option value="con-plan">✓ Verificado + activo con plan</option>
          <option value="sin-plan">✓ Verificado + activo sin plan</option>
          <option value="no-activo">⚠️ Verificado no activo</option>
        </select>
      </div>

      {!loading && verifiedNotActive.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
          <span>
            ⚠️ {verifiedNotActive.length} verificado{verifiedNotActive.length === 1 ? "" : "s"} no está{verifiedNotActive.length === 1 ? "" : "n"} activo{verifiedNotActive.length === 1 ? "" : "s"} (no publicado/oculto).
          </span>
          <button
            onClick={async () => {
              await fetch("/api/admin/comercios", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "reconcile_verified" }),
              }).catch(() => {});
              fetchVendors();
            }}
            className="rounded-md border border-amber-400 px-2 py-1 font-semibold hover:bg-amber-100"
          >
            Arreglar: publicar verificados
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[...Array(5)].map((_, i) => <div key={i} className="h-16 rounded-xl bg-muted animate-pulse" />)}
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={visibleVendors}
          searchPlaceholder="Buscar comercio..."
          searchKeys={["store_name", "slug", "neighborhood"]}
          pageSize={10}
          emptyMessage="No hay comercios"
          actions={(v) => (
            <div className="flex items-center gap-1 justify-end">
              {v.publish_requested_at && v.visibility === "hidden" && (
                <>
                  <button
                    onClick={() => handleApprovePublish(v.id)}
                    className="text-xs px-2 py-1 rounded-md border border-green-300 bg-green-50 text-green-700 font-semibold"
                    title="Publicar comercio"
                  >
                    Aprobar
                  </button>
                  <button
                    onClick={() => handleRejectPublish(v.id)}
                    className="text-xs px-2 py-1 rounded-md border border-border text-muted-foreground hover:bg-muted"
                    title="Rechazar solicitud"
                  >
                    Rechazar
                  </button>
                </>
              )}
              <button
                onClick={() => handleToggleVerified(v.id)}
                className={`text-xs px-2 py-1 rounded-md border transition-colors ${
                  v.verified ? "border-blue-300 bg-blue-50 text-blue-700" : "border-border text-muted-foreground hover:bg-muted"
                }`}
              >
                {v.verified ? "Verificado" : "Verificar"}
              </button>
              <button
                onClick={() => handleToggleAdmin(v.id)}
                className={`text-xs px-2 py-1 rounded-md border transition-colors ${
                  v.is_admin ? "border-amber-300 bg-amber-50 text-amber-700" : "border-border text-muted-foreground hover:bg-muted"
                }`}
              >
                {v.is_admin ? "Admin" : "Admin"}
              </button>
              <button
                onClick={() => handleToggleVisible(v.id)}
                className={`text-xs px-2 py-1 rounded-md border transition-colors ${
                  v.visibility === "public"
                    ? "border-green-300 bg-green-50 text-green-700"
                    : v.visibility === "private"
                    ? "border-amber-300 bg-amber-50 text-amber-700"
                    : "border-border text-muted-foreground hover:bg-muted"
                }`}
                title={
                  v.visibility === "public"
                    ? "Cambiar a Privado"
                    : v.visibility === "private"
                    ? "Cambiar a Oculto"
                    : "Cambiar a Público"
                }
              >
                {v.visibility === "public" ? "Público" : v.visibility === "private" ? "Privado" : "Oculto"}
              </button>
              <button
                onClick={() => handleToggleWaBot(v.id)}
                className={`text-xs px-2 py-1 rounded-md border transition-colors ${
                  v.wa_bot_enabled ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-border text-muted-foreground hover:bg-muted"
                }`}
                title={v.wa_bot_enabled ? "Deshabilitar bot de WhatsApp" : "Habilitar bot de WhatsApp"}
              >
                {v.wa_bot_enabled ? "Bot ON" : "Bot OFF"}
              </button>
              <select
                value={v.plan_id ?? ""}
                onChange={(e) => {
                  const slug = e.target.value;
                  if (!slug) return;
                  if (slug === "gratuito") {
                    handleSetPlan(v.id, slug);
                  } else {
                    setPlanModal({ vendor: v, planSlug: slug });
                  }
                }}
                className="text-xs px-2 py-1 rounded-md border border-border bg-background text-muted-foreground"
                title="Cambiar plan (abre cobro si es pago)"
              >
                <option value="" disabled>Plan...</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.slug}>{p.name}</option>
                ))}
              </select>
              <button onClick={() => setEditVendor(v)} className="p-1.5 rounded-md hover:bg-muted transition-colors">
                <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
              </button>
              <Link href={`/tienda/${v.slug}`} target="_blank" className="p-1.5 rounded-md hover:bg-muted transition-colors">
                <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
              </Link>
              <button onClick={() => setDeleteVendor(v)} className="p-1.5 rounded-md hover:bg-red-50 transition-colors">
                <Trash2 className="h-3.5 w-3.5 text-red-500" />
              </button>
            </div>
          )}
        />
      )}

      <VendorEditModal
        open={!!editVendor}
        vendor={editVendor}
        onClose={() => setEditVendor(null)}
        onSave={handleSaveVendor}
      />

      <VendorCreateModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={handleCreateVendor}
      />

      <DeleteConfirmModal
        open={!!deleteVendor}
        onClose={() => setDeleteVendor(null)}
        onConfirm={handleDeleteVendor}
        title="Eliminar comercio"
        message={`¿Eliminar "${deleteVendor?.store_name}"? Esta acción no se puede deshacer.`}
      />

      <PlanAssignModal
        open={!!planModal}
        vendorName={planModal?.vendor.store_name ?? ""}
        planName={plans.find((p) => p.slug === planModal?.planSlug)?.name ?? planModal?.planSlug ?? ""}
        onClose={() => setPlanModal(null)}
        loading={savingPlan}
        onConfirm={(d) => {
          if (planModal) handleSetPlan(planModal.vendor.id, planModal.planSlug, d);
        }}
      />
    </div>
  );
}
