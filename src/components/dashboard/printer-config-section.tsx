"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { dispatchOfflinePrint, probeLocalListeners, pushLocalPrinterIp, pushLocalUsbName, listLocalUsbPrinters, scanLocalPrinters, describePrintError, type LocalListener, type LocalScanResult, type UsbScanResult } from "@/lib/local-print";
import type { Vendor } from "@/types/database";

type Props = {
  vendor: Vendor | null;
  saveVendor: (data: Record<string, unknown>) => Promise<void>;
  setMsg: (m: string) => void;
  /** Texto del toggle de impresión automática (cambia según vertical). */
  autoPrintDesc?: string;
};

/**
 * Sección "Impresora térmica" compartida por los dashboards con impresión
 * (gastronomía y comercio). Escucha "portal:open-printer-config" para abrirse
 * desde el PrinterStatus del header del panel.
 */
export function PrinterConfigSection({
  vendor,
  saveVendor,
  setMsg,
  autoPrintDesc = "Imprime comanda automáticamente al aceptar un pedido",
}: Props) {
  const [printerIp, setPrinterIp] = useState(vendor?.printer_ip || "");
  const [printerPort, setPrinterPort] = useState(String(vendor?.printer_port || 9100));
  const [printMode, setPrintMode] = useState<"server" | "app" | "usb">(
    vendor?.print_mode === "app" ? "app" : vendor?.print_mode === "usb" ? "usb" : "server"
  );
  const [agentOnline, setAgentOnline] = useState(false);
  const [bridgeConfigured, setBridgeConfigured] = useState(false);
  const [printToken, setPrintToken] = useState<string | null>(vendor?.print_token || null);
  const [lastPrint, setLastPrint] = useState<{
    at: string | null;
    ok: boolean | null;
    error: string | null;
  }>({ at: null, ok: null, error: null });
  const [printQueue, setPrintQueue] = useState<{ id: string; type: string; enqueuedAt: number }[]>(
    []
  );
  const [queueLoading, setQueueLoading] = useState(false);

  const [printerSectionOpen, setPrinterSectionOpen] = useState(false);

  // Impresión sin internet (contingencia, track Impresión F4): detecta
  // listeners locales en ESTE equipo (agente PC :8792 / app Android :8793).
  // Funciona sin internet (localhost). Requiere app/agente actualizados.
  const [localListeners, setLocalListeners] = useState<LocalListener[] | null>(null);
  const [localProbing, setLocalProbing] = useState(false);
  const [localTesting, setLocalTesting] = useState(false);
  // Buscar impresoras desde la web (usa el scan del listener local).
  const [scanning, setScanning] = useState(false);
  const [scanResults, setScanResults] = useState<LocalScanResult[] | null>(null);
  // Cola USB de este equipo (tercer modo: por-equipo, vive en el agente).
  const [usbQueues, setUsbQueues] = useState<UsbScanResult[] | null>(null);
  const [usbLoading, setUsbLoading] = useState(false);
  const [usbApplying, setUsbApplying] = useState<string | null>(null);

  const listUsbQueues = async () => {
    if (!vendor?.id) {
      setMsg("Sin comercio cargado");
      return;
    }
    setUsbLoading(true);
    try {
      const r = await listLocalUsbPrinters(vendor.id);
      setUsbQueues(r.listeners);
      const total = r.listeners.reduce((s, l) => s + l.printers.length, 0);
      if (r.listeners.length === 0) {
        setMsg(`❌ ${r.error || "Sin agente actualizado en este equipo"}`);
      } else if (total === 0) {
        setMsg("❌ Sin colas USB: enchufá la impresora a esta PC e instalala en Windows");
      } else {
        setMsg(`🔌 ${total} cola${total === 1 ? "" : "s"} USB: tocá la tuya para usarla en este equipo`);
      }
    } finally {
      setUsbLoading(false);
    }
    setTimeout(() => setMsg(""), 5000);
  };

  const applyUsbQueue = async (name: string, listenerPort: number) => {
    if (!vendor?.id) return;
    setUsbApplying(`${listenerPort}-${name}`);
    try {
      const r = await pushLocalUsbName(vendor.id, listenerPort, name);
      setMsg(
        r.ok
          ? `✅ USB fijada en "${name}" (solo en este equipo)`
          : `❌ ${describePrintError(r.error)}`
      );
    } finally {
      setUsbApplying(null);
    }
    setTimeout(() => setMsg(""), 5000);
  };

  const probeLocal = async () => {
    setLocalProbing(true);
    try {
      setLocalListeners(await probeLocalListeners());
    } finally {
      setLocalProbing(false);
    }
  };

  const testLocalPrint = async () => {
    if (!vendor?.id) {
      setMsg("Sin comercio cargado");
      return;
    }
    setLocalTesting(true);
    try {
      const r = await dispatchOfflinePrint(vendor.id, {
        kind: "TICKET",
        items: [{ qty: 1, name: "Prueba de impresión local" }],
        total: 0,
        createdAt: Date.now(),
      });
      setMsg(
        r.printed
          ? r.autoFixed && r.printerIpUsed
            ? `✅ Prueba local impresa (${r.via}; la impresora había cambiado de IP, ya se usa ${r.printerIpUsed})`
            : `✅ Prueba local impresa (${r.via}): ticket provisorio sin validez fiscal`
          : `❌ No se pudo imprimir local: ${describePrintError(r.error || "sin listener")}`
      );
    } finally {
      setLocalTesting(false);
    }
    setTimeout(() => setMsg(""), 4000);
  };

  const scanNetwork = async () => {
    if (!vendor?.id) {
      setMsg("Sin comercio cargado");
      return;
    }
    setScanning(true);
    setScanResults(null);
    try {
      const r = await scanLocalPrinters(vendor.id, Number(printerPort) || 9100);
      setScanResults(r.listeners);
      const total = r.listeners.reduce((s, l) => s + l.hosts.length, 0);
      if (r.listeners.length === 0) {
        setMsg(`❌ ${r.error || "Sin listener local: abrí el agente o la app en este equipo"}`);
      } else if (total === 0) {
        setMsg("❌ No se encontró ninguna impresora: verificá Wi-Fi, IP y que esté prendida");
      } else {
        setMsg(`🔍 ${total} candidata${total === 1 ? "" : "s"}: tocá la IP para usarla`);
      }
    } finally {
      setScanning(false);
    }
    setTimeout(() => setMsg(""), 5000);
  };

  const applyScannedIp = async (host: string, listenerPort: number) => {
    if (!vendor?.id) return;
    setPrinterIp(host);
    try {
      await saveVendor({ printer_ip: host });
    } catch {
      /* el guardado online puede fallar sin red: igual se fija local */
    }
    const r = await pushLocalPrinterIp(vendor.id, listenerPort, host);
    setMsg(
      r.ok
        ? `✅ Impresora fijada en ${host} (vendor + equipo local)`
        : `⚠️ IP guardada en el comercio, pero no llegó al equipo local: ${describePrintError(r.error)} (cargala a mano en la app/agente)`
    );
    setTimeout(() => setMsg(""), 5000);
  };

  useEffect(() => {
    const handler = () => setPrinterSectionOpen(true);
    window.addEventListener("portal:open-printer-config", handler);
    return () => window.removeEventListener("portal:open-printer-config", handler);
  }, []);

  useEffect(() => {
    setPrinterIp(vendor?.printer_ip || "");
    setPrinterPort(String(vendor?.printer_port || 9100));
    setPrintMode(vendor?.print_mode === "app" ? "app" : vendor?.print_mode === "usb" ? "usb" : "server");
    setPrintToken(vendor?.print_token || null);
  }, [vendor]);

  useEffect(() => {
    if (printMode !== "app" && printMode !== "usb") return;
    let mounted = true;
    const poll = async () => {
      try {
        const res = await fetch("/api/vendor/print/status");
        const data = await res.json();
        if (!mounted || !data.vendor) return;
        setAgentOnline(!!data.agent?.online);
        setBridgeConfigured(!!data.bridgeConfigured);
        setPrintToken(data.vendor.print_token || null);
        setLastPrint({
          at: data.vendor.last_print_at || null,
          ok: data.vendor.last_print_ok ?? null,
          error: data.vendor.last_print_error || null,
        });
      } catch {
        /* relay sin configurar o error transitorio */
      }
    };
    poll();
    const interval = setInterval(poll, 6000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [printMode]);

  const changePrintMode = async (mode: "server" | "app" | "usb") => {
    setPrintMode(mode);
    await saveVendor({ print_mode: mode });
    if (mode === "app" || mode === "usb") {
      const res = await fetch("/api/vendor/print/status");
      const data = await res.json().catch(() => null);
      setPrintToken(data?.vendor?.print_token || printToken);
    }
  };

  const regenerateToken = async () => {
    const res = await fetch("/api/vendor/print/token", { method: "POST" });
    const data = await res.json().catch(() => ({ error: "Error de red" }));
    if (data.token) {
      setPrintToken(data.token);
      setMsg("✅ Token regenerado — pegá el nuevo token en la app o el agente");
    } else {
      setMsg(`❌ ${data.error || "No se pudo regenerar el token"}`);
    }
  };

  const testPrinter = async () => {
    const res = await fetch("/api/print", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ test: true }),
    });
    const data = await res.json().catch(() => ({ error: "Respuesta inválida del servidor" }));
    if (data.offline) {
      setMsg(
        printMode === "usb"
          ? "❌ El agente PC no está conectado (abrilo en la PC con la impresora)"
          : "❌ La app Portal Print no está conectada (abrí la app en tu celu)"
      );
    } else if (data.ok) {
      if (data.usbUsed) {
        setMsg(`✅ Impresión de prueba enviada (cola "${data.usbUsed}")`);
      } else if (data.ipFixed) {
        setPrinterIp(data.ipFixed.to);
        setMsg(`✅ Impresión de prueba enviada (la impresora había cambiado de IP: ${data.ipFixed.from} → ${data.ipFixed.to}, ya quedó actualizada)`);
      } else {
        setMsg("✅ Impresión de prueba enviada");
      }
    } else {
      setMsg(`❌ ${describePrintError(data.error || data.reason || "Error al imprimir", { ip: printerIp || null, port: Number(printerPort) || 9100 })}`);
    }
  };

  const loadPrintQueue = async () => {
    setQueueLoading(true);
    try {
      const res = await fetch("/api/vendor/print/queue");
      const data = await res.json().catch(() => null);
      setPrintQueue(data?.jobs || []);
    } catch {
      setPrintQueue([]);
    } finally {
      setQueueLoading(false);
    }
  };

  const cancelPrintJob = async (jobId: string) => {
    const res = await fetch(`/api/vendor/print/queue?id=${encodeURIComponent(jobId)}`, {
      method: "DELETE",
    });
    const data = await res.json().catch(() => ({}));
    if (data.ok) setMsg("🗑️ Trabajo cancelado de la cola");
    else setMsg(`❌ ${data.error || "No se pudo cancelar el trabajo"}`);
    setTimeout(() => setMsg(""), 2500);
    loadPrintQueue();
  };

  const clearPrintQueue = async () => {
    const res = await fetch("/api/vendor/print/queue", { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (data.ok) setMsg(`🧹 Cola vaciada (${data.removed ?? "0"} trabajos descartados)`);
    else setMsg(`❌ ${data.error || "No se pudo vaciar la cola"}`);
    setTimeout(() => setMsg(""), 2500);
    loadPrintQueue();
  };

  return (
    <CollapsibleSection id="printer-config" icon="🖨️" title="Impresora térmica" open={printerSectionOpen} onToggle={setPrinterSectionOpen}>
      <div className="space-y-3">
        <div>
          <Label>Cómo imprime</Label>
          <div className="grid grid-cols-3 gap-2 mt-1">
            <button
              type="button"
              onClick={() => changePrintMode("app")}
              className={`rounded-lg border-2 px-2 py-2 text-sm font-medium text-left transition-colors ${
                printMode === "app"
                  ? "border-primary bg-primary/5 text-primary"
                  : "border-border bg-card text-muted-foreground hover:border-primary/30"
              }`}
            >
              📱 App en tu celu
              <p className="text-[10px] font-normal mt-1 opacity-80">
                Por Wi-Fi, sin cables
              </p>
            </button>
            <button
              type="button"
              onClick={() => changePrintMode("usb")}
              className={`rounded-lg border-2 px-2 py-2 text-sm font-medium text-left transition-colors ${
                printMode === "usb"
                  ? "border-primary bg-primary/5 text-primary"
                  : "border-border bg-card text-muted-foreground hover:border-primary/30"
              }`}
            >
              🔌 USB por cable
              <p className="text-[10px] font-normal mt-1 opacity-80">
                Enchufada a la PC
              </p>
            </button>
            <button
              type="button"
              onClick={() => changePrintMode("server")}
              className={`rounded-lg border-2 px-2 py-2 text-sm font-medium text-left transition-colors ${
                printMode === "server"
                  ? "border-primary bg-primary/5 text-primary"
                  : "border-border bg-card text-muted-foreground hover:border-primary/30"
              }`}
            >
              🖥️ Servidor (TCP)
              <p className="text-[10px] font-normal mt-1 opacity-80">
                El VPS imprime directo
              </p>
            </button>
          </div>
          <p className="text-[10px] text-muted-foreground/60 mt-1">
            {printMode === "app"
              ? "La app Portal Print (en tu celular, mismo Wi-Fi que la impresora) recibe el ticket y lo imprime. No hace falta abrir puertos ni IP pública."
              : printMode === "usb"
                ? "La impresora va enchufada por USB a la PC del local y el agente la imprime (mismo ticket que por red). Esa PC tiene que estar prendida."
                : "El servidor envía el ticket por TCP directo. Requiere alcanzar la impresora desde el VPS (VPN o puerto reenviado)."}
          </p>
        </div>

        {(printMode === "app" || printMode === "usb") && (
          <>
            <div className="flex items-start justify-between rounded-lg border p-3">
              <div className="flex items-center gap-2">
                <span className={agentOnline ? "text-green-500" : "text-red-500"}>
                  {agentOnline ? "🟢" : "🔴"}
                </span>
                <div>
                  <p className="text-sm font-medium">
                    {agentOnline
                      ? printMode === "usb" ? "Agente conectado" : "App conectada"
                      : printMode === "usb" ? "Agente no conectado" : "App no conectada"}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {agentOnline
                      ? "Impresión automática activa: los pedidos confirmados salen solos"
                      : printMode === "usb"
                        ? "Instalá y conectá el agente de abajo (en la PC con la impresora)"
                        : "Instalá y conectá la app abajo"}
                  </p>
                </div>
              </div>
            </div>

            {printMode === "app" && (
            <details className="rounded-lg border px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium">
                📱 Configurar la app Portal Print
              </summary>

              <a
                href="/downloads/portal-print.apk?v=4"
                download="portal-print.apk"
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-primary text-primary-foreground px-4 py-2.5 text-sm font-semibold hover:bg-primary/90 active:scale-[0.98] transition-all"
              >
                📥 Descargar la app (Android)
              </a>
              <p className="text-[10px] text-muted-foreground/70 mt-1.5">
                Habilitá {`"Instalar apps desconocidas"`} cuando lo pida el navegador.
              </p>

              <ol className="mt-2 space-y-1 list-decimal pl-4 text-muted-foreground">
                <li>
                  Conectá el celular al <strong>mismo Wi-Fi</strong> que la impresora.
                </li>
                <li>
                  Descargá e instalá la app tocando el botón de arriba.
                </li>
                <li>
                  En la app pegá el <strong>token</strong> de abajo, guardá y conectá.
                </li>
                <li>
                  Dejá la app <strong>abierta</strong> en el mostrador (enchufada) y tocá
                  "Imprimir prueba".
                </li>
              </ol>
            </details>
            )}

            <details className="rounded-lg border px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium">
                💻 Descargar para PC (Windows)
              </summary>

              <a
                href="https://drive.google.com/file/d/1IDhmOZDj5YuWXXZlgkMuFx0aYokTw2_A/view?usp=sharing"
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 text-white px-4 py-2.5 text-sm font-semibold hover:bg-blue-700 active:scale-[0.98] transition-all"
              >
                ⬇️ Descargar drivers de impresora
              </a>
              <p className="text-[10px] text-muted-foreground/70 mt-1.5">
                <strong>1.</strong> Descargá e instalá los drivers para conectar la impresora a la PC.
                <strong>2.</strong> Después descargá el agente para conectarlo con el programa.
              </p>

              <a
                href="/uploads/downloads/portal-print-agent.zip?v=7"
                download="portal-print-agent.zip"
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-fresh text-fresh-foreground px-4 py-2.5 text-sm font-semibold hover:bg-fresh/80 active:scale-[0.98] transition-all"
              >
                📥 Descargar el agente (Windows, .zip)
              </a>

              <p className="text-[10px] text-muted-foreground/70 mt-1.5">
                No instala nada ni requiere permisos de administrador: descargás el .zip,
                extraés la carpeta y abrís <code>Portal Print Agent.exe</code>.
              </p>

              <p className="mt-2 rounded-lg bg-amber-50 border border-amber-200 p-2 text-[11px] text-amber-800">
                🖥️ La versión de arriba requiere <strong>Windows 10 o superior</strong>. Si tu PC
                tiene <strong>Windows 7</strong> y al abrirlo dice{" "}
                <em>“no es una aplicación Win32 válida”</em>, bajá la versión legacy para tu
                sistema (Panel de control → Sistema te dice si es de 32 o 64 bits; necesita
                Windows 7 con Service Pack 1):{" "}
                <a
                  href="/uploads/downloads/portal-print-agent-win7-x64.zip?v=1"
                  download="portal-print-agent-win7-x64.zip"
                  className="underline font-semibold"
                >
                  Windows 7 · 64 bits
                </a>{" "}
                ·{" "}
                <a
                  href="/uploads/downloads/portal-print-agent-win7-ia32.zip?v=1"
                  download="portal-print-agent-win7-ia32.zip"
                  className="underline font-semibold"
                >
                  Windows 7 · 32 bits
                </a>
              </p>

              <ol className="mt-2 space-y-1 list-decimal pl-4 text-muted-foreground">
                {printMode === "usb" ? (
                  <>
                    <li>Enchufá la impresora por <strong>USB a esta PC</strong> e instalala en Windows (aparece como cola de impresión).</li>
                    <li>Descargá el <strong>.zip</strong> y <strong>extraelo</strong> en una carpeta.</li>
                    <li>Abrí <strong>Portal Print Agent.exe</strong> (doble clic).</li>
                    <li>Pegá el <strong>token</strong> de abajo, elegí <strong>USB por cable</strong> y la <strong>cola USB</strong>, y tocá <strong>Guardar</strong>.</li>
                    <li>Usá <strong>Probar impresora</strong> para verificar y activá <strong>«Arrancar al encender la PC»</strong>.</li>
                  </>
                ) : (
                  <>
                    <li>La impresora debe estar en la <strong>misma red</strong> que la PC.</li>
                    <li>Descargá el <strong>.zip</strong> y <strong>extraelo</strong> en una carpeta.</li>
                    <li>Abrí <strong>Portal Print Agent.exe</strong> (doble clic).</li>
                    <li>Pegá el <strong>token</strong> de abajo, la <strong>IP de la impresora</strong> y tocá <strong>Guardar</strong>.</li>
                    <li>Usá <strong>Probar impresora</strong> para verificar y activá <strong>«Arrancar al encender la PC»</strong>.</li>
                  </>
                )}
              </ol>

              <p className="mt-2 rounded-lg bg-muted p-2 text-[11px] text-muted-foreground">
                Al cerrar la ventana, el agente sigue imprimiendo en segundo plano desde la
                bandeja del sistema (ícono junto al reloj).
              </p>
              <p className="mt-2 rounded-lg bg-amber-50 border border-amber-200 p-2 text-[11px] text-amber-800">
                ¿Tu antivirus (AVG/Avast) lo marca? Es un <strong>falso positivo heurístico</strong>.
                Restaurá el archivo, agregá una excepción y avisanos. Guía en
                <a href="/manuales/basico" className="underline"> el manual básico (sección impresora)</a>.
              </p>
            </details>

            {printToken && (
              <div className="rounded-lg border p-3 space-y-2">
                <div className="flex items-center justify-between">
                    <Label>{printMode === "usb" ? "Token del agente" : "Token de la app"}</Label>
                  <button
                    type="button"
                    className="text-xs text-primary font-medium"
                    onClick={() => {
                      navigator.clipboard?.writeText(printToken).catch(() => undefined);
                      setMsg("✅ Token copiado");
                    }}
                  >
                    Copiar
                  </button>
                </div>
                <p className="font-mono text-xs break-all bg-muted rounded px-2 py-1.5">
                  {printToken}
                </p>
                <button
                  type="button"
                  className="text-xs text-destructive"
                  onClick={regenerateToken}
                >
                  Regenerar token
                </button>
              </div>
            )}

            {printMode === "usb" && (
              <div className="rounded-lg border p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Cola USB de este equipo</Label>
                  <button
                    type="button"
                    className="text-xs text-primary font-medium"
                    onClick={listUsbQueues}
                    disabled={usbLoading}
                  >
                    {usbLoading ? "Buscando…" : "Actualizar lista"}
                  </button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Se guarda <strong>solo en esta PC</strong> (en el agente), no en el comercio:
                  cada equipo elige su cola. Requiere el agente v2.2+. Si el driver rechaza el
                  ticket, el agente crea y usa solo una cola genérica (Portal659 (USBxxx)).
                </p>
                {usbQueues !== null && usbQueues.length === 0 && (
                  <p className="text-[11px] text-amber-600">
                    Sin colas USB acá: enchufá la impresora a esta PC o{" "}
                    <button type="button" className="underline" onClick={probeLocal}>
                      detectá el agente
                    </button>
                    .
                  </p>
                )}
                {usbQueues !== null && usbQueues.length > 0 && (
                  <div className="space-y-1.5">
                    {usbQueues.map((l) => (
                      <div key={l.port}>
                        <p className="text-[10px] font-semibold text-muted-foreground">
                          Vía {l.service}:
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {l.printers.map((p) => (
                            <button
                              key={`${l.port}-${p.name}`}
                              type="button"
                              onClick={() => applyUsbQueue(p.name, l.port)}
                              disabled={usbApplying === `${l.port}-${p.name}`}
                              className="rounded-lg border border-primary/40 bg-primary/5 px-2.5 py-1 font-mono text-xs font-semibold text-primary hover:bg-primary/10 active:scale-[0.98] disabled:opacity-50"
                            >
                              {usbApplying === `${l.port}-${p.name}` ? "Guardando…" : p.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {!bridgeConfigured && (
              <p className="text-[10px] text-amber-500">
                ⚠️ El relay de impresión aún no está configurado en el servidor
                (PRINT_BRIDGE_URL). Avisá al administrador.
              </p>
            )}

            {lastPrint.at && (
              <p className="text-[10px] text-muted-foreground/70">
                Última impresión: {new Date(lastPrint.at).toLocaleString("es-AR")} ·{" "}
                {lastPrint.ok === true
                  ? "✅ OK"
                  : lastPrint.ok === false
                    ? `❌ ${describePrintError(lastPrint.error || "error")}`
                    : ""}
              </p>
            )}
          </>
        )}

        <div className="flex items-center justify-between">
          <div>
            <Label>Impresión automática</Label>
            <p className="text-xs text-muted-foreground mt-0.5">
              {autoPrintDesc}
            </p>
          </div>
          <Switch
            checked={vendor?.auto_print || false}
            onCheckedChange={(v) => saveVendor({ auto_print: v })}
          />
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-3">
          <div>
            <Label className="text-sm font-semibold">Configuración de ticket</Label>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Qué sale en el encabezado de todos los documentos impresos. El nombre del
              local y el pie de página siempre se imprimen.
            </p>
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label>Logo del comercio</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                Redondo, junto al nombre (cargalo en Datos del local)
              </p>
            </div>
            <Switch
              checked={vendor?.print_logo ?? true}
              onCheckedChange={(v) => saveVendor({ print_logo: v })}
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label>Dirección</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                La dirección que cargaste en Datos del local
              </p>
            </div>
            <Switch
              checked={vendor?.print_address ?? true}
              onCheckedChange={(v) => saveVendor({ print_address: v })}
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label>Teléfono / WhatsApp</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                Los números de contacto del local
              </p>
            </div>
            <Switch
              checked={vendor?.print_phone ?? true}
              onCheckedChange={(v) => saveVendor({ print_phone: v })}
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label>Redes sociales</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                Instagram y Facebook del local
              </p>
            </div>
            <Switch
              checked={vendor?.print_social ?? true}
              onCheckedChange={(v) => saveVendor({ print_social: v })}
            />
          </div>
        </div>
        {printMode !== "usb" && (
        <div>
          <Label>IP de la impresora</Label>
          <Input
            value={printerIp}
            onChange={(e) => setPrinterIp(e.target.value)}
            onBlur={() => saveVendor({ printer_ip: printerIp || null })}
            placeholder="192.168.1.100"
            className="mt-1"
          />
          <p className="text-[10px] text-muted-foreground/50 mt-0.5">
            Impresora conectada a la red local (TCP)
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" type="button" onClick={scanNetwork} disabled={scanning}>
              {scanning ? "Buscando…" : "🔍 Buscar impresoras en la red"}
            </Button>
            {scanResults !== null && scanResults.length > 0 && (
              <span className="text-[11px] text-muted-foreground">
                {scanResults.reduce((s, l) => s + l.hosts.length, 0) === 0
                  ? "Sin impresoras en esta red."
                  : "Tocá la IP para usarla:"}
              </span>
            )}
          </div>
          {scanResults !== null && scanResults.length > 0 && (
            <div className="mt-1.5 space-y-1.5">
              {scanResults.map((l) => (
                l.hosts.length > 0 && (
                  <div key={l.port} className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-semibold text-muted-foreground">
                      Vía {l.service}:
                    </span>
                    {l.hosts.map((h) => (
                      <button
                        key={`${l.port}-${h}`}
                        type="button"
                        onClick={() => applyScannedIp(h, l.port)}
                        className="rounded-lg border border-primary/40 bg-primary/5 px-2.5 py-1 font-mono text-xs font-semibold text-primary hover:bg-primary/10 active:scale-[0.98]"
                      >
                        {h}
                      </button>
                    ))}
                  </div>
                )
              ))}
            </div>
          )}
        </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          {printMode !== "usb" && (
          <div>
            <Label>Puerto</Label>
            <Input
              type="number"
              value={printerPort}
              onChange={(e) => setPrinterPort(e.target.value)}
              onBlur={() => saveVendor({ printer_port: Number(printerPort) || 9100 })}
              className="mt-1"
            />
          </div>
          )}
          <div>
            <Label>Tamaño papel</Label>
            <div className="flex gap-2 mt-1">
              {["58mm", "80mm"].map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => saveVendor({ paper_size: size })}
                  className={`flex-1 rounded-lg border-2 px-3 py-2 text-sm font-medium transition-colors ${
                    (vendor?.paper_size || "80mm") === size
                      ? "border-primary bg-primary/5 text-primary"
                      : "border-border bg-card text-muted-foreground hover:border-primary/30"
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>
        </div>
        <Button variant="outline" size="sm" type="button" onClick={testPrinter}>
          🖨️ Imprimir prueba
        </Button>

        <details className="rounded-lg border px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium">
            📡 Impresión sin internet (contingencia)
          </summary>
          <p className="mt-2 text-muted-foreground">
            Quedan <strong>dos caminos activos</strong> a la vez: <strong>con internet</strong> imprime
            por el servidor (ticket completo); <strong>sin internet</strong> sale directo desde{" "}
            <strong>este mismo equipo</strong> por el agente PC o la app Android (ticket provisorio:
            solo-texto, sin logo ni factura). Requiere agente/app actualizados y corriendo acá.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" type="button" onClick={probeLocal} disabled={localProbing}>
              {localProbing ? "Detectando…" : "Detectar impresión local"}
            </Button>
            <Button variant="outline" size="sm" type="button" onClick={testLocalPrint} disabled={localTesting}>
              {localTesting ? "Imprimiendo…" : "🧪 Probar impresión local"}
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            ¿Cambió la IP de la impresora? Usá <strong>🔍 Buscar impresoras en la red</strong> junto al
            campo IP de arriba (funciona con y sin internet en este equipo).
          </p>
          {localListeners !== null && (
            <p className="mt-2 text-muted-foreground">
              {localListeners.length === 0 ? (
                <>🔴 Sin listener local en este equipo (abrí el agente o la app acá).</>
              ) : (
                <>🟢 Este equipo puede imprimir sin internet vía {localListeners.map((l) => `${l.service} (:${l.port})`).join(", ")}</>
              )}
            </p>
          )}
          <p className="mt-1 text-[10px] text-muted-foreground/70">
            Esto vale para este equipo: en otro equipo (u otro celu) hay que repetir
            Detectar + Buscar ahí. iOS y equipos cruzados encolan para imprimir al reconectar.
          </p>
        </details>

        {printMode === "app" && (
          <div className="rounded-lg border p-3 space-y-2">
            <div className="flex items-center justify-between">
              <Label>Cola de impresión</Label>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="text-xs text-primary font-medium"
                  onClick={loadPrintQueue}
                >
                  {queueLoading ? "Cargando..." : "Actualizar"}
                </button>
                {printQueue.length > 0 && (
                  <button type="button" className="text-xs text-destructive font-medium" onClick={clearPrintQueue}>
                    Vaciar cola
                  </button>
                )}
              </div>
            </div>
            {printQueue.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">No hay trabajos esperando a la app.</p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {printQueue.map((job) => (
                  <div key={job.id} className="flex items-center justify-between rounded-lg bg-muted/60 px-2 py-1.5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium">
                        {job.type === "comanda" ? "🍳 Comanda" : job.type === "retiro" ? "🎫 Retiro" : job.type === "precuenta" ? "🧾 Precuenta" : job.type === "ticket" ? "🧾 Ticket" : job.type === "test" ? "🧪 Prueba" : job.type}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        {new Date(job.enqueuedAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="text-xs text-destructive font-medium flex-shrink-0"
                      onClick={() => cancelPrintJob(job.id)}
                    >
                      Cancelar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </CollapsibleSection>
  );
}
