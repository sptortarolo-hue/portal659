"use client";

import { useState } from "react";
import { MessageCircleQuestion, MessageCircle } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/**
 * CTA de escalamiento consultivo: "Quiero escalar / hablar con un asesor".
 * Crea una solicitud en la app (hilo + aviso al admin) Y abre WhatsApp.
 * No reemplaza el autoservicio: convive con él.
 */
export function PlanRequestButton({
  planSlug,
  planName,
  source = "app",
  label,
  variant = "outline",
}: {
  planSlug?: string;
  planName?: string;
  source?: string;
  label?: string;
  variant?: "default" | "outline" | "secondary";
}) {
  const [open, setOpen] = useState(false);
  const [pain, setPain] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [wa, setWa] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setDone(null);
    try {
      const res = await fetch("/api/vendor/plan-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planSlug: planSlug ?? null, pain, source }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDone("Listo: te vamos a contactar. Podés seguir el hilo en Soporte.");
        setWa(data.wa_link || null);
      } else {
        setDone(data.error || "No se pudo enviar");
      }
    } catch {
      setDone("Sin conexión. Escribinos por WhatsApp.");
      setWa(`https://wa.me/5492212010898?text=${encodeURIComponent("Quiero escalar mi comercio en Portal 659")}`);
    }
    setBusy(false);
  }

  return (
    <>
      <Button type="button" variant={variant} className="w-full" onClick={() => { setOpen(true); setDone(null); setPain(""); }}>
        <MessageCircleQuestion className="mr-1.5 h-4 w-4" />
        {label || (planName ? `Quiero escalar a ${planName}` : "Quiero escalar / hablar con un asesor")}
      </Button>

      <Modal open={open} onClose={() => setOpen(false)} title="Hablemos para armar tu plan" size="sm">
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Dejanos qué necesita hoy tu comercio y te contactamos para una entrevista. Vos elegís; no te vendemos lo que la app ofrece, te ayudamos con tu problema.
          </p>
          <Textarea
            value={pain}
            onChange={(e) => setPain(e.target.value)}
            placeholder="¿Qué no podés hacer hoy, o qué te está complicando?"
            className="min-h-24"
            maxLength={1000}
          />
          {done && <p className="rounded-md bg-muted/50 px-3 py-2 text-sm">{done}</p>}
          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
            <Button type="button" onClick={create} disabled={busy}>
              {busy ? "Enviando…" : "Crear solicitud en la app"}
            </Button>
            {wa && (
              <a href={wa} target="_blank" rel="noreferrer">
                <Button type="button" variant="outline">
                  <MessageCircle className="mr-1.5 h-4 w-4" /> WhatsApp
                </Button>
              </a>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
