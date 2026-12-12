"use client";

/**
 * Panel y modal del canal de difusión de la Promoción del barrio
 * (montado desde /admin/promocion).
 *
 * Dos piezas:
 *  - PromoDifusionPanel: estado del canal (número central de WhatsApp,
 *    cuenta de Instagram, config anti-ban), ABM de grupos destino y la
 *    bandeja de la cola con reintentar/descartar.
 *  - DifusionModal: difundir una tarjeta o una lista — textos editables
 *    (snapshot), selección de grupos destino y vista previa de la imagen.
 *
 * Todo pasa por /api/admin/promocion/difusion. Si la migración no está
 * aplicada la API lo dice y acá se muestra el aviso con el comando.
 */

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "@/components/ui/modal";
import { Instagram, Megaphone, RefreshCw, Send, Trash2, X } from "lucide-react";
import { ZONES } from "@/lib/config";
import type { PromoKind } from "@/lib/promocion";
import {
  CANAL_LABELS,
  ESTADO_LABELS,
  IG_MAX_CAPTION,
  type DifusionEstado,
} from "@/lib/promo-difusion";

const MIGRATION_CMD = "docker exec -i portal659-db psql -U portal659 -d portal659 < supabase/self-host/migrate-promo-difusion.sql";

type WaGroup = {
  id: string;
  zone: string;
  nombre: string;
  jid: string;
  active: boolean;
  note: string | null;
};

type DifusionRow = {
  id: string;
  canal: "wa" | "ig";
  destino: string;
  image_url: string;
  estado: DifusionEstado;
  intentos: number;
  error_motivo: string | null;
  next_attempt_at: string;
  enviado_at: string | null;
  product_name: string | null;
  created_at: string;
};

type PanelData = {
  migration: boolean;
  config: {
    habilitado: boolean;
    auto: boolean;
    wa_max_dia: number;
    wa_gap_min: number;
    ig_max_dia: number;
  };
  groups: WaGroup[];
  portalWa: { linked: boolean; waPhone: string | null; reason: string | null };
  ig: {
    igUserId: string | null;
    username: string | null;
    habilitado: boolean;
    tokenExpiraAt: string | null;
    ultimoError: string | null;
  } | null;
  queue: { rows: DifusionRow[]; counts: Record<DifusionEstado, number> };
};

const ZONE_SLUGS = ZONES.map((z) => ({ slug: z.slug, name: z.name }));

const ESTADO_TONE: Record<DifusionEstado, string> = {
  pendiente: "bg-amber-100 text-amber-800",
  enviado: "bg-emerald-100 text-emerald-800",
  error: "bg-red-100 text-red-700",
  descartado: "bg-muted text-muted-foreground",
};

export function PromoDifusionPanel({ zone }: { zone: string }) {
  const [data, setData] = useState<PanelData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState("");

  // Alta/edición de grupo
  const [groupForm, setGroupForm] = useState({ id: "", nombre: "", jid: "", zone });
  const [testing, setTesting] = useState<string | null>(null);

  // Config anti-ban: se edita en local y se guarda al salir del campo (no
  // en cada tecla: evita un POST por carácter).
  const [cfg, setCfg] = useState({ waMaxDia: 8, waGapMin: 15 });
  useEffect(() => {
    if (data) setCfg({ waMaxDia: data.config.wa_max_dia, waGapMin: data.config.wa_gap_min });
  }, [data]);

  // Cuenta de Instagram
  const [igForm, setIgForm] = useState({ igUserId: "", username: "", token: "", expiraAt: "" });
  const [igOpen, setIgOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/promocion/difusion?zone=${encodeURIComponent(zone)}`);
      const json = await res.json();
      if (json.error) {
        setError(json.error);
        return;
      }
      setData(json as PanelData);
    } catch {
      setError("No se pudo cargar el canal de difusión");
    } finally {
      setLoading(false);
    }
  }, [zone]);

  useEffect(() => {
    load();
  }, [load]);

  async function post(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
    setBusy(true);
    setError("");
    setMsg(null);
    try {
      const res = await fetch("/api/admin/promocion/difusion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setError(json.error || "No se pudo");
        return { ok: false, error: json.error };
      }
      return { ok: true };
    } catch {
      setError("No se pudo conectar");
      return { ok: false };
    } finally {
      setBusy(false);
    }
  }

  async function saveGroup() {
    const r = await post({
      action: "save_group",
      id: groupForm.id || undefined,
      zone: groupForm.zone,
      nombre: groupForm.nombre,
      jid: groupForm.jid,
    });
    if (r.ok) {
      setGroupForm({ id: "", nombre: "", jid: "", zone });
      setMsg("Grupo guardado");
      await load();
    }
  }

  async function testGroup(jid: string) {
    setTesting(jid);
    const r = await post({ action: "test_group", jid });
    setMsg(r.ok ? "Mensaje de prueba enviado: revisá el grupo." : `No se pudo: ${r.error}`);
    setTesting(null);
  }

  async function saveConfig(patch: Record<string, unknown>) {
    const r = await post({ action: "config", ...patch });
    if (r.ok) await load();
  }

  async function saveIg() {
    const r = await post({
      action: "save_ig",
      igUserId: igForm.igUserId,
      username: igForm.username || null,
      token: igForm.token,
      expiraAt: igForm.expiraAt || null,
    });
    if (r.ok) {
      setIgForm({ igUserId: "", username: "", token: "", expiraAt: "" });
      setMsg("Cuenta de Instagram guardada");
      await load();
    }
  }

  async function runNow() {
    const r = await post({ action: "run" });
    if (r.ok) {
      setMsg("Cola procesada");
      await load();
    }
  }

  if (loading && !data) {
    return <p className="text-sm text-muted-foreground">Cargando canal de difusión…</p>;
  }

  if (data && !data.migration) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <X className="h-5 w-5 flex-shrink-0 mt-0.5" />
        <div>
          <p className="font-medium">Difusión: falta aplicar la migración</p>
          <p className="mt-1">
            Corré en el contenedor:{" "}
            <code className="rounded bg-amber-100 px-1.5 py-0.5 text-xs">{MIGRATION_CMD}</code>
          </p>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const activos = data.groups.filter((g) => g.active);
  const counts = data.queue?.counts;

  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold flex items-center gap-2">
            <Megaphone className="h-5 w-5" /> Difusión del barrio
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Publicá las promos en grupos de WhatsApp del barrio y en Instagram, desde acá.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={runNow} disabled={busy}>
            <RefreshCw className="h-3.5 w-3.5" /> Procesar ahora
          </Button>
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {msg && (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm" role="status">
          {msg}
        </p>
      )}

      {/* ---- estado del emisor + cuenta ---- */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className={`rounded-lg border p-3 text-sm ${data.portalWa.linked ? "border-emerald-300 bg-emerald-50/60" : "border-amber-300 bg-amber-50/60"}`}>
          <p className="font-medium flex items-center gap-1.5">
            <Send className="h-4 w-4" /> WhatsApp (número central)
          </p>
          <p className="mt-1 text-muted-foreground">
            {data.portalWa.linked
              ? `Vinculado${data.portalWa.waPhone ? ` · ${data.portalWa.waPhone}` : ""} · ${activos.length} grupo(s) activo(s)`
              : data.portalWa.reason || "Sin vincular"}
          </p>
        </div>
        <div className={`rounded-lg border p-3 text-sm ${data.ig?.habilitado ? "border-emerald-300 bg-emerald-50/60" : "border-border"}`}>
          <p className="font-medium flex items-center gap-1.5">
            <Instagram className="h-4 w-4" /> Instagram (cuenta del portal)
          </p>
          <p className="mt-1 text-muted-foreground">
            {data.ig?.habilitado
              ? `@${data.ig?.username || data.ig?.igUserId}`
              : "Sin configurar (se carga abajo)"}
            {data.ig?.ultimoError ? ` · ⚠️ ${data.ig.ultimoError}` : ""}
          </p>
        </div>
      </div>

      {/* ---- config anti-ban ---- */}
      <div className="rounded-lg border border-border p-3 space-y-3">
        <p className="text-sm font-medium">Reglas de publicación</p>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={data.config.habilitado}
              onChange={(e) => saveConfig({ habilitado: e.target.checked })}
              disabled={busy}
            />
            Canal prendido
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={data.config.auto}
              onChange={(e) => saveConfig({ auto: e.target.checked })}
              disabled={busy}
            />
            Difundir solo los nuevos Destacados
          </label>
        </div>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <div>
            <Label className="text-xs">Máx. WhatsApp por día</Label>
            <Input
              type="number"
              className="mt-1 w-28"
              value={cfg.waMaxDia}
              min={1}
              max={200}
              onChange={(e) => setCfg((c) => ({ ...c, waMaxDia: Number(e.target.value) }))}
              onBlur={() => saveConfig({ waMaxDia: cfg.waMaxDia })}
              disabled={busy}
            />
          </div>
          <div>
            <Label className="text-xs">Espera entre envíos (min)</Label>
            <Input
              type="number"
              className="mt-1 w-28"
              value={cfg.waGapMin}
              min={5}
              max={600}
              onChange={(e) => setCfg((c) => ({ ...c, waGapMin: Number(e.target.value) }))}
              onBlur={() => saveConfig({ waGapMin: cfg.waGapMin })}
              disabled={busy}
            />
          </div>
          <div>
            <Label className="text-xs">Máx. Instagram por día</Label>
            <Input
              type="number"
              className="mt-1 w-28"
              value={data.config.ig_max_dia}
              min={1}
              max={50}
              disabled
              title="El cupo real lo impone la API de Meta (se lee antes de publicar)"
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Los envíos salen solo de 9 a 21 h (horario argentino). whatsmeow no es oficial: estos topes
            cuidan el número contra ban.
          </p>
        </div>
      </div>

      {/* ---- grupos destino ---- */}
      <div className="rounded-lg border border-border p-3 space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Grupos de WhatsApp destino</p>
          <span className="text-xs text-muted-foreground">{activos.length} activos</span>
        </div>

        {data.groups.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Todavía no cargaste grupos. Pegá el JID del grupo (termina en <code>@g.us</code>) y mandá un
            mensaje de prueba para confirmar que el número central está dentro.
          </p>
        )}

        {data.groups.length > 0 && (
          <ul className="divide-y divide-border text-sm">
            {data.groups.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="font-medium truncate">
                    {g.nombre}{" "}
                    <span className="text-xs text-muted-foreground">
                      ({ZONE_SLUGS.find((z) => z.slug === g.zone)?.name || g.zone})
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground truncate">{g.jid}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => testGroup(g.jid)}
                    disabled={busy || testing === g.jid}
                    className="text-xs px-2 py-1 rounded hover:bg-muted transition-colors disabled:opacity-30"
                    title="Manda un mensaje de prueba al grupo"
                  >
                    {testing === g.jid ? "Probando…" : "Probar"}
                  </button>
                  <button
                    onClick={() => post({ action: "toggle_group", id: g.id, active: !g.active }).then(load)}
                    disabled={busy}
                    className="text-xs px-2 py-1 rounded hover:bg-muted transition-colors disabled:opacity-30"
                  >
                    {g.active ? "Pausar" : "Activar"}
                  </button>
                  <button
                    onClick={() => post({ action: "delete_group", id: g.id }).then(load)}
                    disabled={busy}
                    className="p-1 rounded hover:bg-red-50 text-red-500 disabled:opacity-30"
                    title="Borrar"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto] items-end">
          <div>
            <Label className="text-xs">Nombre</Label>
            <Input
              className="mt-1"
              placeholder="Vecinos de Sicardi"
              value={groupForm.nombre}
              onChange={(e) => setGroupForm((f) => ({ ...f, nombre: e.target.value }))}
            />
          </div>
          <div>
            <Label className="text-xs">JID del grupo (@g.us)</Label>
            <Input
              className="mt-1"
              placeholder="5491100000000-1234567890@g.us"
              value={groupForm.jid}
              onChange={(e) => setGroupForm((f) => ({ ...f, jid: e.target.value }))}
            />
          </div>
          <div>
            <Label className="text-xs">Zona</Label>
            <select
              className="mt-1 h-10 rounded-md border border-input bg-background px-2 text-sm"
              value={groupForm.zone}
              onChange={(e) => setGroupForm((f) => ({ ...f, zone: e.target.value }))}
            >
              {ZONE_SLUGS.map((z) => (
                <option key={z.slug} value={z.slug}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={saveGroup} disabled={busy}>
          Guardar grupo
        </Button>
      </div>

      {/* ---- cuenta de Instagram ---- */}
      <div className="rounded-lg border border-border p-3 space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Cuenta de Instagram</p>
          <button
            className="text-xs text-primary hover:underline"
            onClick={() => setIgOpen((v) => !v)}
          >
            {igOpen ? "Cerrar" : data.ig?.igUserId ? "Reemplazar token" : "Conectar cuenta"}
          </button>
        </div>
        {!igOpen && (
          <p className="text-sm text-muted-foreground">
            {data.ig?.habilitado
              ? "Cuenta lista: las difusiones con destino Instagram se publican solas."
              : "Sin cuenta configurada: las difusiones salen solo a WhatsApp."}
          </p>
        )}
        {igOpen && (
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <Label className="text-xs">ID de la cuenta de Instagram</Label>
              <Input
                className="mt-1"
                placeholder="17841400000000000"
                value={igForm.igUserId}
                onChange={(e) => setIgForm((f) => ({ ...f, igUserId: e.target.value }))}
              />
            </div>
            <div>
              <Label className="text-xs">Usuario (para mostrarlo)</Label>
              <Input
                className="mt-1"
                placeholder="portal659"
                value={igForm.username}
                onChange={(e) => setIgForm((f) => ({ ...f, username: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <Label className="text-xs">Token de acceso (página, larga duración)</Label>
              <Input
                className="mt-1"
                type="password"
                placeholder="EAAG…"
                value={igForm.token}
                onChange={(e) => setIgForm((f) => ({ ...f, token: e.target.value }))}
              />
            </div>
            <div>
              <Label className="text-xs">Vence el (opcional)</Label>
              <Input
                className="mt-1"
                type="date"
                value={igForm.expiraAt}
                onChange={(e) => setIgForm((f) => ({ ...f, expiraAt: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2 flex items-center gap-2">
              <Button size="sm" onClick={saveIg} disabled={busy}>
                Guardar cuenta
              </Button>
              <span className="text-xs text-muted-foreground">
                Se guarda cifrado (AES-256-GCM). Guía paso a paso en docs/promocion-difusion.md.
              </span>
            </div>
          </div>
        )}
      </div>

      {/* ---- bandeja de la cola ---- */}
      <div className="rounded-lg border border-border p-3 space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Cola de difusión</p>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded bg-amber-100 text-amber-800 px-1.5 py-0.5">
              {counts?.pendiente ?? 0} pend.
            </span>
            <span className="rounded bg-emerald-100 text-emerald-800 px-1.5 py-0.5">
              {counts?.enviado ?? 0} enviadas
            </span>
            <span className="rounded bg-red-100 text-red-700 px-1.5 py-0.5">{counts?.error ?? 0} error</span>
          </div>
        </div>
        {(data.queue?.rows?.length ?? 0) === 0 ? (
          <p className="text-sm text-muted-foreground">Nada encolado todavía.</p>
        ) : (
          <ul className="divide-y divide-border text-sm max-h-72 overflow-y-auto">
            {data.queue.rows.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={r.image_url}
                  alt=""
                  className="h-10 w-10 rounded object-cover border border-border shrink-0"
                  loading="lazy"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate">
                    <span className="font-medium">{CANAL_LABELS[r.canal]}</span>
                    {r.product_name ? ` · ${r.product_name}` : ""}
                    <span className="text-muted-foreground"> → {r.destino}</span>
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    {r.estado === "error" && r.error_motivo
                      ? `⚠️ ${r.error_motivo}`
                      : r.estado === "pendiente"
                        ? `para: ${new Date(r.next_attempt_at).toLocaleString("es-AR")}`
                        : r.enviado_at
                          ? `enviado ${new Date(r.enviado_at).toLocaleString("es-AR")}`
                          : "descartado"}
                  </p>
                </div>
                <span className={`text-xs rounded px-1.5 py-0.5 shrink-0 ${ESTADO_TONE[r.estado]}`}>
                  {ESTADO_LABELS[r.estado]}
                  {r.estado === "pendiente" && r.intentos > 0 ? ` (${r.intentos})` : ""}
                </span>
                {r.estado !== "enviado" && (
                  <div className="flex items-center gap-1 shrink-0">
                    {r.estado !== "descartado" && (
                      <button
                        onClick={() => post({ action: "retry", id: r.id }).then(load)}
                        className="text-xs px-2 py-1 rounded hover:bg-muted transition-colors"
                        title="Reintentar"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      onClick={() => post({ action: "discard", id: r.id }).then(load)}
                      className="text-xs px-2 py-1 rounded hover:bg-red-50 text-red-500"
                      title="Descartar"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Modal de difusión
// ---------------------------------------------------------------------------

export type DifusionTarget = {
  kind: PromoKind;
  scope: "item" | "lista";
  productId?: string | null;
  title: string;
  imageUrl: string;
  waTexto: string;
  igCaption: string;
};

export function DifusionModal({
  open,
  onClose,
  target,
  zone,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  target: DifusionTarget | null;
  zone: string;
  onDone?: () => void;
}) {
  const [waTexto, setWaTexto] = useState("");
  const [igCaption, setIgCaption] = useState("");
  const [groups, setGroups] = useState<WaGroup[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [useIg, setUseIg] = useState(false);
  const [igReady, setIgReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<string | null>(null);

  // Precarga al abrir: textos snapshot (editables) + grupos activos.
  useEffect(() => {
    if (!open || !target) return;
    const t = target;
    setWaTexto(t.waTexto);
    setIgCaption(t.igCaption);
    setError("");
    setDone(null);
    setBusy(false);
    fetch(`/api/admin/promocion/difusion?zone=${encodeURIComponent(zone)}`)
      .then((r) => r.json())
      .then((json: { groups?: WaGroup[]; ig?: { habilitado?: boolean } | null }) => {
        const activos = (json.groups || []).filter((g) => g.active);
        setGroups(activos);
        setPicked(new Set(activos.map((g) => g.id)));
        setIgReady(json.ig?.habilitado === true);
      })
      .catch(() => setGroups([]));
  }, [open, target, zone]);

  if (!open || !target) return null;

  function toggleGroup(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function encolar() {
    if (!target) return;
    const t = target;
    setBusy(true);
    setError("");
    setDone(null);
    try {
      const res = await fetch("/api/admin/promocion/difusion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "enqueue",
          zone,
          kind: t.kind,
          scope: t.scope,
          productId: t.productId ?? null,
          waTexto,
          igCaption: useIg ? igCaption : null,
          imageUrl: t.imageUrl,
          groupIds: [...picked],
          wa: picked.size > 0,
          ig: useIg,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setError(json.error || "No se pudo encolar");
        return;
      }
      setDone(`${json.creadas ?? 0} publicación(es) en cola. Se envían solas respetando los topes.`);
      onDone?.();
    } catch {
      setError("No se pudo conectar");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`📣 Difundir: ${target.title}`} size="lg">
      <div className="grid gap-4 sm:grid-cols-2">
        {/* Vista previa de la tarjeta 4:5 (la misma que va a Instagram). */}
        <div>
          <Label>Tarjeta (4:5)</Label>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={target.imageUrl}
            alt="Vista previa de la tarjeta"
            className="mt-1.5 w-full rounded-xl border border-border object-cover"
          />
          <p className="mt-1.5 text-xs text-muted-foreground">
            Esta es la imagen que se manda al grupo y a Instagram.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <Label>Texto de WhatsApp</Label>
            <Textarea
              className="mt-1.5"
              rows={7}
              value={waTexto}
              onChange={(e) => setWaTexto(e.target.value)}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Se manda como burbuja con la imagen. Editalo antes de encolar: queda fijo en la cola.
            </p>
          </div>

          <div>
            <Label>Grupos destino ({picked.size} de {groups.length})</Label>
            {groups.length === 0 ? (
              <p className="mt-1.5 text-sm text-amber-700">
                No hay grupos activos cargados. Agregalos en la card de Difusión de esta página.
              </p>
            ) : (
              <ul className="mt-1.5 space-y-1 max-h-32 overflow-y-auto">
                {groups.map((g) => (
                  <li key={g.id}>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={picked.has(g.id)} onChange={() => toggleGroup(g.id)} />
                      <span className="truncate">{g.nombre}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {igReady && (
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={useIg} onChange={(e) => setUseIg(e.target.checked)} />
                <Instagram className="h-4 w-4" /> Publicar también en Instagram
              </label>
              {useIg && (
                <>
                  <Textarea
                    rows={5}
                    value={igCaption}
                    onChange={(e) => setIgCaption(e.target.value)}
                    placeholder="Caption de Instagram (sin *negrita*, con hashtags)"
                  />
                  <p className="text-xs text-muted-foreground">
                    {igCaption.length}/{IG_MAX_CAPTION} caracteres. El link no es cliqueable en Instagram:
                    por eso el texto repite la info.
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      {picked.size === 0 && !useIg && (
        <p className="mt-3 text-sm text-red-600">
          Marcá al menos un grupo de WhatsApp o Instagram: sin destino no hay nada que encolar.
        </p>
      )}
      {done && (
        <p className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">
          {done}
        </p>
      )}

      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground max-w-md">
          Los envíos salen de 9 a 21 h (AR), uno por vez y con el tope diario configurado. Publicar en
          grupos con un cliente no oficial de WhatsApp tiene riesgo de ban: por eso nada es automático
          salvo que actives el switch.
        </p>
        <div className="flex gap-2 shrink-0">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cerrar
          </Button>
          <Button onClick={encolar} disabled={busy || (picked.size === 0 && !useIg)}>
            {busy ? "Encolando…" : "Encolar difusión"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}