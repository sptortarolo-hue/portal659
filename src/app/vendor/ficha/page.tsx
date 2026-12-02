"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { HoursEditor } from "@/components/dashboard/hours-editor";
import { PlanRequestButton } from "@/components/subscription/plan-request-button";

const VERTICALS = [
  ["comercio", "Comercio de barrio"],
  ["gastronomia", "Gastronomía"],
  ["moda", "Moda"],
  ["servicio", "Servicio / Oficio"],
  ["estetica", "Estética / Peluquería"],
  ["taller", "Taller / Reparación"],
  ["salud", "Salud"],
  ["otro", "Otro"],
];

type V = Record<string, any>;

export default function FichaPage() {
  const [vendor, setVendor] = useState<V | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState<{ published: boolean } | null>(null);
  const [createName, setCreateName] = useState("");

  // Campos
  const [storeName, setStoreName] = useState("");
  const [vertical, setVertical] = useState("comercio");
  const [category, setCategory] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [address, setAddress] = useState("");
  const [hours, setHours] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [phone, setPhone] = useState("");
  const [description, setDescription] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await fetch("/api/vendor/me", { cache: "no-store" }).then((r) => r.json());
      const v = d?.vendor ?? null;
      setVendor(v);
      if (v) {
        setStoreName(v.store_name ?? "");
        setVertical(v.vertical ?? "comercio");
        setCategory(v.category ?? "");
        setNeighborhood(v.neighborhood ?? "");
        setAddress(v.address ?? "");
        setHours(v.hours ?? "");
        setWhatsapp(v.whatsapp ?? "");
        setPhone(v.phone ?? "");
        setDescription(v.description ?? "");
      }
    } catch {}
    setLoaded(true);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function createVendor() {
    if (createName.trim().length < 2) return;
    setBusy(true);
    try {
      const res = await fetch("/api/vendor/stores", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ store_name: createName, vertical }),
      });
      if (res.ok) { await load(); }
      else setMsg((await res.json().catch(() => ({}))).error || "No se pudo crear");
    } catch { setMsg("Sin conexión"); }
    setBusy(false);
  }

  async function publish() {
    setBusy(true); setMsg(null);
    try {
      const saveRes = await fetch("/api/vendor/me", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          store_name: storeName, vertical, category, neighborhood, address, hours,
          whatsapp, phone, description,
        }),
      });
      if (!saveRes.ok) {
        setMsg((await saveRes.json().catch(() => ({}))).error || "No se pudo guardar");
        setBusy(false); return;
      }
      const res = await fetch("/api/vendor/ficha-complete", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) { setDone({ published: !!data.published }); setStep(4); }
      else setMsg((data.missing ? `Falta: ${data.missing.join(", ")}. ` : "") + (data.error || "Completá los datos mínimos"));
    } catch { setMsg("Sin conexión"); }
    setBusy(false);
  }

  if (!loaded) return <div className="mx-auto max-w-xl p-6 text-sm text-muted-foreground">Cargando…</div>;

  // Profile sin comercio: alta rápida.
  if (!vendor) {
    return (
      <div className="mx-auto max-w-md space-y-4 p-6">
        <h1 className="font-display text-xl font-semibold">Creá tu comercio</h1>
        <p className="text-sm text-muted-foreground">Para aparecer en Portal 659 necesitás una ficha. Empezá por el nombre.</p>
        <Input value={createName} onChange={(e) => setCreateName(e.target.value)} placeholder="Nombre del comercio" />
        <Button type="button" className="w-full" onClick={createVendor} disabled={busy || createName.trim().length < 2}>
          {busy ? "Creando…" : "Crear y seguir"}
        </Button>
        {msg && <p className="text-sm text-red-600">{msg}</p>}
      </div>
    );
  }

  const steps = ["¿Qué sos?", "¿Dónde?", "¿Cómo te contactan?", "Revisar", "Listo"];
  const canPublish = storeName.trim() && category.trim() && whatsapp.trim() && neighborhood.trim() && address.trim() && hours.trim();

  return (
    <div className="mx-auto max-w-xl space-y-5 p-4 lg:p-6">
      <div>
        <Link href="/vendor/dashboard" className="text-xs text-muted-foreground hover:text-foreground">← Volver al panel</Link>
        <h1 className="font-display text-xl font-semibold">Completá tu ficha</h1>
        <p className="text-sm text-muted-foreground">Con lo básico aparecés en Portal 659. Podés saltar lo que quieras y volver.</p>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {steps.map((s, i) => (
          <button key={s} type="button" onClick={() => setStep(i)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${i === step ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
            {i + 1}. {s}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        {step === 0 && (
          <>
            <label className="text-xs font-medium">Nombre del comercio</label>
            <Input value={storeName} onChange={(e) => setStoreName(e.target.value)} />
            <label className="text-xs font-medium">Vertical</label>
            <select value={vertical} onChange={(e) => setVertical(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              {VERTICALS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <label className="text-xs font-medium">Rubro</label>
            <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="kiosco, fiambrería, peluquería…" />
          </>
        )}

        {step === 1 && (
          <>
            <label className="text-xs font-medium">Dirección</label>
            <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Calle y número" />
            <label className="text-xs font-medium">Barrio</label>
            <Input value={neighborhood} onChange={(e) => setNeighborhood(e.target.value)} placeholder="Sicardi, Garibaldi…" />
            <label className="text-xs font-medium">Horarios</label>
            <HoursEditor value={hours} onChange={setHours} />
          </>
        )}

        {step === 2 && (
          <>
            <label className="text-xs font-medium">WhatsApp (para contactarte)</label>
            <Input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="11 5555 1234" />
            <label className="text-xs font-medium">Teléfono (opcional)</label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
            <label className="text-xs font-medium">Descripción corta (opcional)</label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={400} className="min-h-20" />
          </>
        )}

        {step === 3 && (
          <div className="space-y-2 text-sm">
            <p className="font-medium">Revisá</p>
            <div className="rounded-md bg-muted/40 p-3 text-sm">
              <p className="font-medium">{storeName || "—"}</p>
              <p className="text-muted-foreground">{category || "—"} · {neighborhood || "—"}</p>
              <p className="text-muted-foreground">{address || "—"}</p>
              <p className="text-muted-foreground">WA: {whatsapp || "—"}</p>
              <p className="text-muted-foreground">{hours || "sin horarios"}</p>
            </div>
            {!canPublish && <p className="text-xs text-amber-700">Faltan datos mínimos (nombre, rubro, WhatsApp, barrio, dirección, horarios).</p>}
          </div>
        )}

        {step === 4 && (
          <div className="space-y-3 text-sm">
            <p className="font-medium text-emerald-700">¡Listo!</p>
            <p className="text-muted-foreground">
              {done?.published ? "Tu ficha quedó publicada automáticamente en Portal 659." : "Tu ficha está completa."}
            </p>
            <div className="rounded-md border border-border p-3">
              <p className="mb-2 text-xs font-semibold text-muted-foreground">¿Querés hacer más?</p>
              <PlanRequestButton source="vendor/ficha" />
            </div>
          </div>
        )}
      </div>

      {msg && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{msg}</p>}

      {step < 4 && (
        <div className="flex justify-between gap-2">
          <Button type="button" variant="outline" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>Atrás</Button>
          {step < 3 ? (
            <Button type="button" onClick={() => setStep((s) => s + 1)}>Siguiente</Button>
          ) : (
            <Button type="button" onClick={publish} disabled={busy || !canPublish}>
              {busy ? "Publicando…" : "Publicar mi ficha"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
