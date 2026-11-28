"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

type Reply = { id: string; author_role: string; body: string; created_at: string };

type Msg = {
  id: string;
  area: string;
  subject: string;
  message: string;
  status: string;
  reply: string | null;
  replied_at: string | null;
  created_at: string;
  vendor_name: string | null;
  author_name: string | null;
  author_email: string | null;
};

const when = (s: string) => {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString("es-AR");
};

const tone: Record<string, string> = {
  open: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  replied: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  closed: "bg-muted text-muted-foreground",
};

export default function AdminSoportePage() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [thread, setThread] = useState<Reply[]>([]);

  const loadThread = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/admin/support/${id}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setThread(data.replies || []);
    } catch {}
  }, []);

  useEffect(() => {
    if (!selected) { setThread([]); return; }
    loadThread(selected);
  }, [selected, loadThread]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/support?status=${encodeURIComponent(filter)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || "No se pudo cargar la bandeja");
      else {
        setMessages(data.messages || []);
        setError(null);
      }
    } catch {
      setError("Sin conexión");
    }
    setLoading(false);
  }, [filter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (messages.length && !selected) setSelected(messages[0].id);
  }, [messages, selected]);

  const current = messages.find((m) => m.id === selected) || null;

  async function send(status: "replied" | "closed") {
    if (!current || reply.trim().length < 2) return;
    setSending(true);
    setDone(null);
    try {
      const res = await fetch(`/api/admin/support/${current.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reply, status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || "No se pudo responder");
      else {
        setDone(data.emailed ? "Respuesta enviada por mail." : "Respuesta guardada (mail no disponible).");
        setReply("");
        await load();
        await loadThread(current.id);
      }
    } catch {
      setError("Sin conexión");
    }
    setSending(false);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold">Soporte</h1>
          <p className="text-sm text-muted-foreground">Consultas de comercios y del equipo del panel.</p>
        </div>
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="">Todas</option>
          <option value="open">Abiertas</option>
          <option value="replied">Respondidas</option>
          <option value="closed">Cerradas</option>
        </select>
      </div>

      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
      {done && <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{done}</p>}

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <div className="rounded-xl border border-border bg-card p-2">
          {loading && <p className="p-3 text-sm text-muted-foreground">Cargando…</p>}
          {!loading && messages.length === 0 && (
            <p className="p-3 text-sm text-muted-foreground">No hay consultas.</p>
          )}
          <div className="max-h-[65vh] space-y-1 overflow-y-auto">
            {messages.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => { setSelected(m.id); setReply(""); setDone(null); }}
                className={`w-full rounded-lg px-3 py-2 text-left transition-colors ${
                  selected === m.id ? "bg-primary-light" : "hover:bg-muted"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{m.subject}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone[m.status] || ""}`}>
                    {m.status}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {m.vendor_name || m.author_name || m.area} · {when(m.created_at)}
                </p>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          {!current ? (
            <p className="text-sm text-muted-foreground">Elegí una consulta para ver el detalle.</p>
          ) : (
            <div className="space-y-4">
              <div>
                <h2 className="font-semibold">{current.subject}</h2>
                <p className="text-xs text-muted-foreground">
                  {current.author_name || current.vendor_name || "Comercio"}
                  {current.author_email ? ` · ${current.author_email}` : ""} · {when(current.created_at)}
                </p>
              </div>
              <div className="whitespace-pre-wrap rounded-lg bg-muted/40 p-3 text-sm">{current.message}</div>

              {thread.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground">Hilo</p>
                  {thread.map((r) => (
                    <div
                      key={r.id}
                      className={`rounded-lg border p-3 ${r.author_role === "admin" ? "border-primary/40 bg-primary-light/40" : "border-border"}`}
                    >
                      <p className="text-xs font-semibold text-muted-foreground">
                        {r.author_role === "admin" ? "Soporte" : "Comercio"}
                        {r.created_at ? ` · ${when(r.created_at)}` : ""}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-sm">{r.body}</p>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="text-xs font-medium" htmlFor="support-reply">Responder</label>
                <Textarea
                  id="support-reply"
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Escribí la respuesta…"
                  className="mt-1 min-h-32"
                  maxLength={4000}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => send("replied")} disabled={sending || reply.trim().length < 2}>
                  {sending ? "Enviando…" : "Responder por mail"}
                </Button>
                <Button type="button" variant="outline" onClick={() => send("closed")} disabled={sending || reply.trim().length < 2}>
                  Responder y cerrar
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
