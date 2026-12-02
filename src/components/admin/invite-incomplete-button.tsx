"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

type WaLink = { name: string; phone: string; url: string };

/** Invita incompletos (app + email) y lista links wa.me manuales. */
export function InviteIncompleteButton() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [links, setLinks] = useState<WaLink[]>([]);

  async function loadLinks() {
    const r = await fetch("/api/admin/invite-incomplete/wa-links", { cache: "no-store" }).then((x) => x.json()).catch(() => null);
    setLinks((r?.links || []) as WaLink[]);
  }

  async function run() {
    setBusy(true); setResult(null);
    try {
      const res = await fetch("/api/admin/invite-incomplete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ app: true, email: true }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) setResult(d.error || "No se pudo invitar");
      else {
        setResult(`${d.candidates} incompletos · app ${d.appSent} · mail ${d.mailSent}`);
        await loadLinks();
      }
    } catch { setResult("Sin conexión"); }
    setBusy(false);
  }

  async function copy(url: string) {
    try { await navigator.clipboard.writeText(url); } catch {}
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-col items-end gap-1">
        <Button type="button" variant="outline" onClick={run} disabled={busy}>
          {busy ? "Invitando…" : "Invitar a completar la ficha"}
        </Button>
        {result && <p className="text-xs text-muted-foreground">{result}</p>}
      </div>

      {links.length > 0 && (
        <div className="max-w-md rounded-md border border-border bg-muted/30 p-2 text-xs">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-semibold">WhatsApp manual ({links.length})</span>
            <a href="/api/admin/invite-incomplete/wa-links?format=csv" download className="font-medium text-primary hover:underline">
              Exportar CSV
            </a>
          </div>
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {links.map((l) => (
              <div key={l.phone + l.name} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">{l.name} · {l.phone}</span>
                <span className="flex flex-shrink-0 gap-1">
                  <button type="button" onClick={() => copy(l.url)} className="text-muted-foreground hover:text-foreground">Copiar</button>
                  <a href={l.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">Abrir</a>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
