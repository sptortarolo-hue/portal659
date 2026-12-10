"use client";

import { useEffect, useMemo, useState } from "react";
import { Copy, Download, Loader2, Plus, QrCode, RefreshCw, Trash2 } from "lucide-react";
import { Badge, Button, Card, Input } from "@/components/panel-ui";

type Table = {
  id: string;
  name: string;
  capacity?: number | null;
  status?: string | null;
};

type Props = {
  slug: string | null;
  /** Nombre visible del comercio (para la impresión); si falta, se usa el slug. */
  storeName?: string | null;
  canMesas: boolean;
  onReadyChange?: (readyCount: number) => void;
  onTablesChange?: (count: number) => void;
};

type QrResult = {
  url: string;
  dataUrl: string;
  tableToken?: string | null;
};

function qrStorageKey(slug: string): string {
  return `portal659_mx_qrs_${slug}`;
}

export function MxTableQrManager({ slug, storeName, canMesas, onReadyChange, onTablesChange }: Props) {
  const [tables, setTables] = useState<Table[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [count, setCount] = useState(4);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [qrs, setQrs] = useState<Record<string, QrResult>>({});

  async function load() {
    if (!canMesas) {
      setLoading(false);
      setTables([]);
      setError("Las mesas QR forman parte del plan Gestión integral.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/vendor/tables", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudieron cargar las mesas.");
        setTables([]);
        return;
      }
      setTables((data.tables || []) as Table[]);
    } catch {
      setError("No se pudieron cargar las mesas.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // Carga inicial de mesas; la promesa actualiza estado al resolver.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canMesas]);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(""), 3500);
    return () => clearTimeout(t);
  }, [msg]);

  // QRs generados: persisten en este navegador por comercio+mesa. Sin esto,
  // cambiar de paso o recargar los "perdía" y parecía que nunca se generaron.
  useEffect(() => {
    if (!slug) return;
    try {
      const raw = window.localStorage.getItem(qrStorageKey(slug));
      if (raw) setQrs(JSON.parse(raw) as Record<string, QrResult>);
    } catch { /* sin storage: queda en memoria */ }
  }, [slug]);

  useEffect(() => {
    if (!slug) return;
    try { window.localStorage.setItem(qrStorageKey(slug), JSON.stringify(qrs)); } catch { /* privado/cuota */ }
  }, [qrs, slug]);

  async function createTable() {
    if (!canMesas) return;
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const finalName = name.trim();
      const res = await fetch("/api/vendor/tables", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(finalName ? { name: finalName } : { name: `Mesa ${tables.length + 1}` }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo crear la mesa.");
        return;
      }
      setName("");
      setMsg("Mesa creada.");
      await load();
    } catch {
      setError("No se pudo crear la mesa.");
    } finally {
      setBusy(false);
    }
  }

  async function createBulk() {
    if (!canMesas) return;
    const total = Math.max(1, Math.min(40, Number(count) || 0));
    // El contador debe avanzar mientras se crean: `tables` recién se refresca
    // al final, así que usar `tables.length + i` dentro del loop duplica nombres.
    let nextIndex = tables.length + 1;
    let created = 0;
    setBusy(true);
    setError("");
    setMsg("");
    try {
      for (let i = 1; i <= total; i++) {
        const res = await fetch("/api/vendor/tables", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: `Mesa ${nextIndex}` }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setError(data.error || `No se pudo crear la mesa ${i}.`);
          break;
        }
        nextIndex += 1;
        created += 1;
      }
      setMsg(created ? `${created} mesas creadas.` : "No se crearon mesas.");
      await load();
    } catch {
      setError("No se pudieron crear las mesas.");
    } finally {
      setBusy(false);
    }
  }

  async function generate(table: Table, opts?: { silentBusy?: boolean }) {
    if (!slug) {
      setError("El comercio todavía no tiene slug público.");
      return;
    }
    if (!opts?.silentBusy) setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/vendor/menu-experience/qr?table=${encodeURIComponent(table.id)}&tableToken=1`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.dataUrl) {
        setError(data.error || `No se pudo generar el QR de ${table.name}.`);
        return;
      }
      setQrs((prev) => ({ ...prev, [table.id]: { url: data.url as string, dataUrl: data.dataUrl as string, tableToken: data.tableToken ?? null } }));
      if (!opts?.silentBusy) setMsg(`QR listo para ${table.name}.`);
    } catch {
      setError(`No se pudo generar el QR de ${table.name}.`);
    } finally {
      if (!opts?.silentBusy) setBusy(false);
    }
  }

  async function generateAll() {
    if (!tables.length) return;
    setBusy(true);
    setError("");
    try {
      for (const t of tables) {
        await generate(t, { silentBusy: true });
      }
      setMsg("QRs listos para imprimir.");
    } finally {
      setBusy(false);
    }
  }

  function download(table: Table) {
    const qr = qrs[table.id];
    if (!qr) return;
    const a = document.createElement("a");
    a.href = qr.dataUrl;
    a.download = `qr-mesa-${slug || "comercio"}-${table.name.replace(/\s+/g, "-").toLowerCase()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setMsg("Link copiado.");
    } catch {
      setError("No se pudo copiar el link.");
    }
  }

  async function remove(table: Table) {
    if (!canMesas) return;
    if (!confirm(`¿Eliminar ${table.name}?`)) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/vendor/tables/${table.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo eliminar la mesa.");
        return;
      }
      setQrs((prev) => {
        const next = { ...prev };
        delete next[table.id];
        return next;
      });
      setMsg("Mesa eliminada.");
      await load();
    } catch {
      setError("No se pudo eliminar la mesa.");
    } finally {
      setBusy(false);
    }
  }

  const readyCount = useMemo(() => tables.filter((t) => qrs[t.id]).length, [tables, qrs]);

  useEffect(() => {
    onReadyChange?.(readyCount);
  }, [readyCount, onReadyChange]);

  useEffect(() => {
    onTablesChange?.(tables.length);
  }, [tables.length, onTablesChange]);

  return (
    <div className="grid gap-4">
      <Card variant="default" padding="md">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="ts-caption text-muted-foreground">Mesas del salón</p>
            <p className="ts-title text-2xl">
              {tables.length} mesas · {readyCount} QRs listos
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={generateAll} disabled={!tables.length || busy}>
              <QrCode className="h-4 w-4" />
              Generar todos los QR
            </Button>
            <Button size="sm" variant="secondary" onClick={load} disabled={busy}>
              <RefreshCw className="h-4 w-4" />
              Actualizar
            </Button>
          </div>
        </div>
      </Card>

      {error ? (
        <Card variant="flat" padding="md">
          <p className="ts-body text-red-700">{error}</p>
        </Card>
      ) : null}
      {msg ? (
        <Card variant="flat" padding="sm">
          <p className="ts-body">{msg}</p>
        </Card>
      ) : null}

      {!canMesas ? (
        <Card variant="flat" padding="md">
          <p className="ts-body text-amber-700">
            Para habilitar pedido por mesa QR necesitás el plan Gestión integral.
          </p>
        </Card>
      ) : (
        <Card variant="default" padding="md">
          <div className="grid gap-3 md:grid-cols-[1fr_140px_auto]">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nombre de la mesa (ej: Mesa 1)"
            />
            <Input
              type="number"
              min={1}
              max={40}
              value={count}
              onChange={(e) => setCount(Number(e.target.value) || 0)}
              placeholder="Cantidad"
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={createTable} disabled={busy}>
                <Plus className="h-4 w-4" />
                Crear mesa
              </Button>
              <Button variant="secondary" onClick={createBulk} disabled={busy || count < 1}>
                Crear {Math.max(1, Math.min(40, count || 1))} mesas
              </Button>
            </div>
          </div>
          <p className="ts-caption mt-2">
            Podés crearlas de a una o en lote. Después generás el QR con token seguro para cada mesa.
          </p>
        </Card>
      )}

      {loading ? (
        <Card variant="flat" padding="lg">
          <p className="ts-body flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Cargando mesas…
          </p>
        </Card>
      ) : null}

      {tables.map((t) => {
        const qr = qrs[t.id];
        return (
          <Card key={t.id} variant="interactive" padding="none">
            <div className="grid gap-4 p-4 md:grid-cols-[220px_1fr]">
              <div className="grid aspect-square place-items-center rounded-md border border-border bg-white p-2">
                {qr ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qr.dataUrl} alt={`QR de ${t.name}`} className="h-full w-full" />
                ) : (
                  <div className="grid place-items-center gap-2 text-center text-muted-foreground">
                    <QrCode className="h-8 w-8" />
                    <span className="ts-caption">Sin generar</span>
                  </div>
                )}
              </div>

              <div className="grid content-start gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="ts-title text-lg">{t.name}</p>
                  <Badge tone={t.status === "ocupada" ? "warning" : "info"}>{t.status || "libre"}</Badge>
                  {qr ? <Badge tone="success">QR seguro</Badge> : null}
                </div>

                {qr ? (
                  <div className="grid gap-1">
                    <p className="ts-caption text-muted-foreground">Link del QR</p>
                    <code className="block overflow-x-auto rounded-md bg-muted px-3 py-2 text-xs">{qr.url}</code>
                  </div>
                ) : (
                  <p className="ts-body text-muted-foreground">
                    Este QR lleva a tu carta y precarga la mesa, para que el cliente pida sin mesero.
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => generate(t)} disabled={busy || !slug}>
                    <QrCode className="h-4 w-4" />
                    {qr ? "Regenerar QR" : "Generar QR"}
                  </Button>
                  {qr ? (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => copy(qr.url)}>
                        <Copy className="h-4 w-4" />
                        Copiar link
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => download(t)}>
                        <Download className="h-4 w-4" />
                        Descargar PNG
                      </Button>
                      <a href={qr.url} target="_blank" rel="noopener noreferrer">
                        <Button size="sm" variant="ghost" type="button">
                          Probar carta
                        </Button>
                      </a>
                    </>
                  ) : null}
                  <Button size="sm" variant="destructive" onClick={() => remove(t)} disabled={busy || t.status === "ocupada"}>
                    <Trash2 className="h-4 w-4" />
                    Eliminar
                  </Button>
                </div>
              </div>
            </div>
          </Card>
        );
      })}

      {readyCount ? (
        <div className="hidden print:block">
          <div className="grid grid-cols-2 gap-8 p-8">
            {tables.filter((t) => qrs[t.id]).map((t) => (
              <div key={`print-${t.id}`} className="grid place-items-center gap-4 rounded-lg border p-6 text-center">
                <p className="text-lg font-bold">{storeName || slug || "Comercio"}</p>
                <p className="text-sm">Escaneá y pedí desde tu mesa</p>
                <p className="text-2xl font-black">{t.name}</p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrs[t.id].dataUrl} alt={`QR imprimible de ${t.name}`} className="h-48 w-48" />
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}