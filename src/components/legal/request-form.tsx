"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LEGAL } from "@/lib/legal";
import type { LegalRequestKind } from "@/lib/legal-requests";

/**
 * Formulario único de las solicitudes del consumidor (arrepentimiento, baja y
 * reclamo). Los tres comparten endpoint/validación del servidor; lo que cambia
 * son los textos, que llegan por props.
 *
 * Nunca pide cuenta ni registro: la Disposición 954/2025 lo prohíbe. Al enviar
 * muestra el código de gestión que devuelve la API.
 */
export function RequestForm({
  kind,
  referenceLabel,
  reasonLabel,
  reasonPlaceholder,
  showStoreField = false,
  submitLabel,
  note,
}: {
  kind: LegalRequestKind;
  referenceLabel: string;
  reasonLabel: string;
  reasonPlaceholder: string;
  showStoreField?: boolean;
  submitLabel: string;
  note?: string;
}) {
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [reference, setReference] = useState("");
  const [storeName, setStoreName] = useState("");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ code: string; message: string } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/legal/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email || null,
          phone: phone || null,
          reference: reference || null,
          storeName: storeName || null,
          reason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        setError(data.error || "No se pudo enviar la solicitud. Probá de nuevo o escribinos por WhatsApp.");
        setLoading(false);
        return;
      }
      setDone({ code: String(data.code || ""), message: String(data.message || "") });
    } catch {
      setError("No se pudo enviar la solicitud. Probá de nuevo o escribinos por WhatsApp.");
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="rounded-2xl border border-green-300 bg-green-50 px-5 py-4 text-sm text-green-900">
        <p className="font-display text-base font-semibold mb-1">Listo, quedó registrada tu solicitud</p>
        <p className="mb-3">
          Código de gestión:{" "}
          <span className="font-mono font-semibold" data-testid="legal-request-code">
            {done.code}
          </span>
        </p>
        <p className="text-green-900/90">{done.message}</p>
        <p className="mt-3 text-xs text-green-900/70">
          Guardá el código: con eso podemos encontrar tu gestión en cualquier momento. También podés escribir a{" "}
          {LEGAL.contact.email} o por WhatsApp al {LEGAL.contact.whatsappDisplay}.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${kind}-email`}>Tu email</Label>
          <Input
            id={`${kind}-email`}
            type="email"
            placeholder="tu@email.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`${kind}-phone`}>Tu WhatsApp</Label>
          <Input
            id={`${kind}-phone`}
            type="tel"
            placeholder="221 555 1234"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Con uno de los dos alcanza. No necesitás tener una cuenta en el sitio.
      </p>

      <div>
        <Label htmlFor={`${kind}-reference`}>{referenceLabel}</Label>
        <Input
          id={`${kind}-reference`}
          type="text"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
        />
      </div>

      {showStoreField && (
        <div>
          <Label htmlFor={`${kind}-store`}>Comercio (si lo sabés)</Label>
          <Input
            id={`${kind}-store`}
            type="text"
            placeholder="Ej: Almacén Don Pepe"
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
          />
        </div>
      )}

      <div>
        <Label htmlFor={`${kind}-reason`}>{reasonLabel}</Label>
        <textarea
          id={`${kind}-reason`}
          className="flex min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          placeholder={reasonPlaceholder}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
          minLength={3}
          maxLength={2000}
        />
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <Button type="submit" className="w-full" disabled={loading}>
        {loading ? "Enviando..." : submitLabel}
      </Button>

      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </form>
  );
}