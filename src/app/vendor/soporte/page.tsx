"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type Msg = {
  id: string;
  subject: string;
  message: string;
  status: string;
  reply: string | null;
  created_at: string;
};
type Reply = { id: string; author_role: string; body: string; created_at: string };

const when = (s: string) => {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString("es-AR");
};
const tone: Record<string, string> = {
  open: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  replied: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  closed: "bg-muted text-muted-foreground",
};

export default function VendorSoportePage() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ message: Msg; replies: Reply[] } | null>(null);
  const [filter, setFilter] = useState("");
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/vendor/support?status=${encodeURIComponent(filter)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || "No se pudo cargar el soporte");
      else { setMessages(data.messages || []); setError(null); }
    } catch { setError("Sin conexión"); }
  }, [filter]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/vendor/support/${id}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setDetail(data);
    } catch {}
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!selected) { setDetail(null); return; }
    loadDetail(selected);
  }, [selected, loadDetail]);

  async function create() {
    if (text.trim().length < 10) return;
    setBusy(true); setError(null); setDone(null);
    try {
      const res = await fetch("/api/vendor/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject, message: text, area: "vendor" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || "No se pudo enviar");
      else {
        setDone(data.emailed ? "Consulta enviada. Te vamos a responder por acá y por mail." : "Consulta guardada (el mail no salió).");
        setSubject(""); setText("");
        await load();
      }
    } catch { setError("Sin conexión"); }
    setBusy(false);
  }

  async function sendReply() {
    if (!selected || reply.trim().length < 2) return;
    setBusy(true); setError(null); setDone(null);
    try {
      const res = await fetch(`/api/vendor/support/${selected}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reply }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || "No se pudo responder");
      else { setReply(""); setDone("Respuesta enviada."); await load(); await loadDetail(selected); }
    } catch { setError("Sin conexión"); }
    setBusy(false);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/vendor/dashboard" className="mb-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Volver al panel
          </Link>
          <h1 className="font-display text-xl font-semibold">Soporte</h1>
          <p className="text-sm text-muted-foreground">Escribinos y seguí la conversación acá.</p>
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

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-3">
            <p className="mb-2 text-xs font-semibold text-muted-foreground">Nueva consulta</p>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Asunto" maxLength={120} />
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Contanos qué necesitás…"
              className="mt-2 min-h-24"
              maxLength={2000}
            />
            <Button type="button" className="mt-2 w-full" onClick={create} disabled={busy || text.trim().length < 10}>
              {busy ? "Enviando…" : "Enviar consulta"}
            </Button>
          </div>

          <div className="rounded-xl border border-border bg-card p-2">
            <div className="max-h-[50vh] space-y-1 overflow-y-auto">
              {messages.length === 0 && <p className="p-3 text-sm text-muted-foreground">Todavía no escribiste.</p>}
              {messages.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => { setSelected(m.id); setReply(""); setDone(null); }}
                  className={`w-full rounded-lg px-3 py-2 text-left transition-colors ${selected === m.id ? "bg-primary-light" : "hover:bg-muted"}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">{m.subject}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone[m.status] || ""}`}>{m.status}</span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">{when(m.created_at)}</p>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          {!detail ? (
            <p className="text-sm text-muted-foreground">Elegí una consulta para ver la conversación.</p>
          ) : (
            <div className="space-y-4">
              <div>
                <h2 className="font-semibold">{detail.message.subject}</h2>
                <p className="text-xs text-muted-foreground">{when(detail.message.created_at)}</p>
              </div>
              <div className="whitespace-pre-wrap rounded-lg bg-muted/40 p-3 text-sm">{detail.message.message}</div>

              {detail.replies.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground">Hilo</p>
                  {detail.replies.map((r) => (
                    <div key={r.id} className={`rounded-lg border p-3 ${r.author_role === "admin" ? "border-primary/40 bg-primary-light/40" : "border-border"}`}>
                      <p className="text-xs font-semibold text-muted-foreground">
                        {r.author_role === "admin" ? "Soporte" : "Vos"}
                        {r.created_at ? ` · ${when(r.created_at)}` : ""}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-sm">{r.body}</p>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="text-xs font-medium" htmlFor="support-reply">Seguir la conversación</label>
                <Textarea id="support-reply" value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Escribí tu respuesta…" className="mt-1 min-h-24" maxLength={4000} />
              </div>
              <Button type="button" onClick={sendReply} disabled={busy || reply.trim().length < 2}>
                {busy ? "Enviando…" : "Enviar respuesta"}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
