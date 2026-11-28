"use client";

/**
 * Botón de soporte dentro del panel (v1: mail + fallback de WhatsApp).
 *
 * Componente NUEVO, sin tabla ni estado global. Se muestra por defecto en
 * el header del panel. Se puede ocultar con `?support=0` en la URL o con
 * `localStorage.setItem("portal659-support-ui", "0")`. Si se borra el
 * componente y las dos líneas de los layouts, el panel queda idéntico.
 *
 * No es flotante: va en el header para no chocar con el botón rojo de Comanda
 * (z-70), la bottom-nav (z-50) ni los sheets del dashboard.
 */

import { useEffect, useState } from "react";
import { MessageCircleQuestion } from "lucide-react";
import { useSupportVisible } from "@/lib/use-support-visible";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export function SupportButton({ area }: { area: "vendor" | "admin" }) {
  const enabled = useSupportVisible();
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [history, setHistory] = useState<
    { id: string; subject: string; status: string; reply: string | null; created_at: string }[]
  >([]);

  useEffect(() => {
    if (!open) return;
    fetch("/api/vendor/support", { cache: "no-store" })
      .then((r) => r.json().catch(() => ({})))
      .then((d) => { if (d.ok) setHistory(d.messages || []); })
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener("portal:open-support", onOpen);
    return () => window.removeEventListener("portal:open-support", onOpen);
  }, []);

  async function send() {
    setSending(true);
    setResult(null);
    try {
      const res = await fetch("/api/vendor/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject, message, area }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setResult({ ok: false, text: data.error || "No se pudo enviar. Reintentá." });
      } else {
        setResult({
          ok: true,
          text: data.emailed
            ? "¡Listo! Quedó guardado y te respondemos por email."
            : "Quedó guardado, pero el mail no salió. Si es urgente, escribinos por WhatsApp: https://wa.me/549112010898",
        });
        setMessage("");
        setSubject("");
        setHistory((prev) => [
          {
            id: String(data.id || Date.now()),
            subject,
            status: "open",
            reply: null,
            created_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
    } catch {
      setResult({ ok: false, text: "Sin conexión. Escribinos a soporte@portal659.com.ar" });
    }
    setSending(false);
  }

  if (!enabled) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Hablar con soporte"
        title="Hablar con soporte"
        className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <MessageCircleQuestion className="h-[18px] w-[18px]" />
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Hablar con soporte"
        size="md"
        zIndex={80}
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Contanos qué te pasa y te respondemos por email. Si es urgente,
            usá WhatsApp:{" "}
            <a
              href="https://wa.me/549112010898"
              target="_blank"
              rel="noreferrer"
              className="text-primary hover:underline"
            >
              22 1201 0898
            </a>
            .
          </p>
          <div>
            <label className="text-xs font-medium" htmlFor="support-subject">
              Asunto
            </label>
            <Input
              id="support-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Ej: no puedo imprimir el ticket"
              className="mt-1"
              maxLength={120}
            />
          </div>
          <div>
            <label className="text-xs font-medium" htmlFor="support-message">
              Mensaje
            </label>
            <Textarea
              id="support-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describí lo que necesitás…"
              className="mt-1 min-h-32"
              maxLength={2000}
            />
          </div>
          {history.length > 0 && (
            <div className="border-t border-border pt-3">
              <p className="text-xs font-semibold text-muted-foreground">Mis consultas</p>
              <div className="mt-2 max-h-40 space-y-2 overflow-y-auto">
                {history.slice(0, 10).map((m) => (
                  <div key={m.id} className="rounded-md bg-muted/40 px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{m.subject}</span>
                      <span className="flex-shrink-0 text-muted-foreground">{m.status}</span>
                    </div>
                    {m.reply && <p className="mt-1 text-muted-foreground">↳ {m.reply.slice(0, 160)}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
          {result && (
            <p
              className={`rounded-md px-3 py-2 text-sm ${
                result.ok
                  ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                  : "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200"
              }`}
            >
              {result.text}
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cerrar
            </Button>
            <Button
              type="button"
              onClick={send}
              disabled={sending || message.trim().length < 10}
            >
              {sending ? "Enviando…" : "Enviar"}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
