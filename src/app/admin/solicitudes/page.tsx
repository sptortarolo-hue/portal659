"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { InviteIncompleteButton } from "@/components/admin/invite-incomplete-button";

type Req = {
  id: string;
  vendor_name: string | null;
  author_name: string | null;
  plan_slug: string | null;
  vertical: string | null;
  current_plan: string | null;
  source: string | null;
  pain: string | null;
  wa_link: string | null;
  support_message_id: string | null;
  status: string;
  created_at: string;
};

const when = (s: string) => {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString("es-AR");
};
const STATUSES = ["new", "contacted", "interview", "quoted", "won", "lost"];
const tone: Record<string, string> = {
  new: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  won: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  lost: "bg-muted text-muted-foreground",
};

export default function AdminSolicitudesPage() {
  const [rows, setRows] = useState<Req[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/plan-requests?status=${encodeURIComponent(filter)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || "No se pudo cargar");
      else { setRows(data.requests || []); setError(null); }
    } catch { setError("Sin conexión"); }
    setLoading(false);
  }, [filter]);

  useEffect(() => { load(); }, [load]);

  async function setStatus(id: string, status: string) {
    await fetch(`/api/admin/plan-requests`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    await load();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold">Solicitudes de escalamiento</h1>
          <p className="text-sm text-muted-foreground">Comercios que quieren subir de plan / hablar con un asesor.</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={filter} onChange={(e) => setFilter(e.target.value)} className="h-9 rounded-md border border-input bg-background px-3 text-sm">
            <option value="">Todas</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <InviteIncompleteButton />
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
      {loading && <p className="text-sm text-muted-foreground">Cargando…</p>}
      {!loading && rows.length === 0 && <p className="text-sm text-muted-foreground">Sin solicitudes.</p>}

      <div className="space-y-3">
        {rows.map((r) => (
          <div key={r.id} className="rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{r.vendor_name || r.author_name || "Comercio"}</p>
                <p className="text-xs text-muted-foreground">
                  {r.vertical || "-"} · actual: {r.current_plan || "-"} · pide: {r.plan_slug || "-"} · {r.source || "-"} · {when(r.created_at)}
                </p>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone[r.status] || ""}`}>{r.status}</span>
            </div>
            {r.pain && <p className="mt-2 whitespace-pre-wrap text-sm">{r.pain}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {r.wa_link && (
                <a href={r.wa_link} target="_blank" rel="noreferrer">
                  <Button type="button" variant="outline" size="sm">WhatsApp</Button>
                </a>
              )}
              {r.support_message_id && (
                <Link href={`/admin/soporte`}>
                  <Button type="button" variant="outline" size="sm">Ver hilo en soporte</Button>
                </Link>
              )}
              <select
                value={r.status}
                onChange={(e) => setStatus(r.id, e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              >
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
