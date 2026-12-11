/**
 * Lector universal de balanza por Web Serial (Chrome/Edge en PC).
 *
 * Cubre cualquier marca y cualquier conexión que se vea como puerto serie:
 * - Cable USB directo (CDC)
 * - Adaptador USB→serial RS232 DB9 (FTDI / CH340 / PL2303)
 * - Bluetooth serial emparejado (aparece como COM en Windows)
 *
 * Estrategia: barrido automático de baudios (el que funcionó queda recordado
 * por comercio en localStorage) + parser tolerante a los formatos ASCII más
 * comunes. Si llega data que no se entiende, se devuelve cruda para diagnóstico.
 *
 * Lectura continua (`watchScale`): supervisor auto-recuperable — si la sesión
 * muere (stream cerrado, writer que rechaza, silencio prolongado: típico en
 * PCs Windows 7 donde el USB se suspende), cierra y reabre el puerto con
 * backoff, reacquiere el puerto autorizado por Chrome (`getPorts` + huella
 * USB persistida) si el objeto cacheado ya no sirve, re-detecta parámetros si
 * abre pero nunca llega un frame, y como último nivel avisa `needs-picker`
 * para que la UI ofrezca elegir el puerto. Nada de esto requiere recargar la
 * página (ese era el "Ctrl+F5" manual).
 *
 * Client-safe: no importar desde server (usa navigator/localStorage).
 */

export const BAUDS = [9600, 115200, 4800, 19200, 2400, 1200, 38400];

const READ_MS_FIRST = 3000; // primer intento (baud recordado o 9600): más margen
const READ_MS_SCAN = 1500; // resto del barrido
const READ_MS_DIAG = 1000; // diagnóstico: más corto para barrer rápido

/** Combinación de parámetros serie a probar. Muchas balanzas (Systel incluida)
 *  con adaptadores CH340/PL2303 usan 7E1 o 7O1 en vez de 8N1. */
export type PortParams = {
  baudRate: number;
  parity: "none" | "even" | "odd";
  dataBits: 7 | 8;
  stopBits: 1 | 2;
};

// (PORT_COMBOS se arma dinámicamente por baud en readScaleFromPort / diagnoseScale)

/** Matriz de paridad/bits a barrer (independiente del baud). */
export const PARITY_COMBOS: { parity: PortParams["parity"]; dataBits: PortParams["dataBits"]; stopBits: PortParams["stopBits"] }[] = [
  { parity: "none", dataBits: 8, stopBits: 1 },
  { parity: "even", dataBits: 7, stopBits: 1 },
  { parity: "odd", dataBits: 7, stopBits: 1 },
  { parity: "even", dataBits: 8, stopBits: 1 },
  { parity: "none", dataBits: 7, stopBits: 1 },
  { parity: "none", dataBits: 8, stopBits: 2 },
];

export function paramsKey(p: PortParams): string {
  return `${p.baudRate}-${p.parity[0]}${p.dataBits}${p.stopBits}`;
}

export function paramsLabel(p: PortParams): string {
  const par = p.parity === "none" ? "N" : p.parity === "even" ? "E" : "O";
  return `${p.baudRate} ${p.dataBits}${par}${p.stopBits}`;
}

/** Peso máximo plausible de una balanza de mostrador (kg). */
const MAX_KG = 1000;

// ── Errores tipados ──────────────────────────────────────────────────────────

export class ScaleNotSupportedError extends Error {
  constructor() {
    super("Este navegador no soporta balanza directa (usá Chrome o Edge en PC)");
    this.name = "ScaleNotSupportedError";
  }
}

export class ScalePortError extends Error {
  constructor() {
    super(
      "No se pudo abrir la balanza (revisá el cable/puerto, cerrá otras pestañas que usen el mismo puerto y volvé a elegir el dispositivo)"
    );
    this.name = "ScalePortError";
  }
}

/** No llegó ningún byte en ningún baudrate. */
export class ScaleNoDataError extends Error {
  constructor() {
    super(
      "No llegó ningún dato de la balanza. Revisá: (1) que el cable/adaptador esté bien conectado y con driver instalado, (2) que la balanza esté encendida y con peso estable, (3) que el puerto elegido sea el de la balanza, (4) probá apretar la tecla Imprimir/Enviar de la balanza mientras lee."
    );
    this.name = "ScaleNoDataError";
  }
}

/** Llegaron bytes pero ninguno se pudo interpretar como peso. */
export class ScaleUnparsedError extends Error {
  raw: string;
  baud: number;
  constructor(raw: string, baud: number) {
    const hasWack = raw.includes("\x11");
    const msg = hasWack
      ? `La balanza respondió "peso inestable" (WACK). Estabilizá el peso en el plato y volvé a probar (a ${baud} baudios).`
      : `No se pudo leer el peso. La balanza envió: «${truncRaw(raw)}» (a ${baud} baudios)`;
    super(msg);
    this.name = "ScaleUnparsedError";
    this.raw = raw;
    this.baud = baud;
  }
}

export type ScaleReadResult = { kg: number; baud: number; raw: string };

function truncRaw(raw: string): string {
  const clean = raw.replace(/[^\x20-\x7E]/g, "·").trim();
  return clean.length > 120 ? "…" + clean.slice(-120) : clean;
}

// ── Puerto recordado (compartido mostrador + Config) ─────────────────────────

let cachedPort: any = null;

export function getCachedScalePort(): any {
  return cachedPort;
}

export function setCachedScalePort(port: any): void {
  cachedPort = port;
}

export function clearCachedScalePort(): void {
  cachedPort = null;
}

export function isWebSerialSupported(): boolean {
  const nav = typeof navigator !== "undefined" ? (navigator as any) : null;
  return Boolean(nav?.serial);
}

/** Pide al usuario elegir el puerto (picker del navegador). Lo cachea y
 *  persiste su huella USB para poder reacquirirlo tras recargar/reiniciar
 *  con `getPorts()` sin volver a mostrar el picker. */
export async function requestScalePort(vendorId?: string | null): Promise<any> {
  const nav = navigator as any;
  if (!nav?.serial) throw new ScaleNotSupportedError();
  const port = await nav.serial.requestPort();
  cachedPort = port;
  saveScalePortFingerprint(port, vendorId);
  return port;
}

// ── Huella del puerto autorizado (persistente, por comercio) ─────────────────

/** Identidad USB del dispositivo elegido (lo que devuelve `port.getInfo()`).
 *  Chrome guarda la autorización por origen/perfil y la entrega con
 *  `navigator.serial.getPorts()` entre sesiones; la huella nos deja encontrar
 *  ese mismo dispositivo aunque el objeto en memoria (`cachedPort`) se haya
 *  perdido al recargar o apagar la PC. */
export type ScalePortFingerprint = { usbVendorId: number | null; usbProductId: number | null };

function scalePortFpKey(vendorId?: string | null): string {
  return `portal659-scale-port:${vendorId || "default"}`;
}

export function saveScalePortFingerprint(port: any, vendorId?: string | null): void {
  try {
    const info = port?.getInfo?.();
    if (!info || (info.usbVendorId == null && info.usbProductId == null)) return;
    const fp: ScalePortFingerprint = {
      usbVendorId: info.usbVendorId ?? null,
      usbProductId: info.usbProductId ?? null,
    };
    const save = (k: string) => localStorage.setItem(k, JSON.stringify(fp));
    save(scalePortFpKey(vendorId));
    // Espejo en "default": la misma balanza sirve a otros contextos del panel
    // en esta PC (mismo criterio que los parámetros recordados).
    if (vendorId) save(scalePortFpKey(null));
  } catch {
    /* noop */
  }
}

export function loadScalePortFingerprint(vendorId?: string | null): ScalePortFingerprint | null {
  try {
    const raw =
      localStorage.getItem(scalePortFpKey(vendorId)) ||
      (vendorId ? localStorage.getItem(scalePortFpKey(null)) : null);
    if (!raw) return null;
    const fp = JSON.parse(raw);
    if (!fp || (fp.usbVendorId == null && fp.usbProductId == null)) return null;
    return {
      usbVendorId: typeof fp.usbVendorId === "number" ? fp.usbVendorId : null,
      usbProductId: typeof fp.usbProductId === "number" ? fp.usbProductId : null,
    };
  } catch {
    return null;
  }
}

function fingerprintMatches(port: any, fp: ScalePortFingerprint): boolean {
  try {
    const info = port?.getInfo?.();
    if (!info || (info.usbVendorId == null && info.usbProductId == null)) return false;
    return (info.usbVendorId ?? null) === fp.usbVendorId && (info.usbProductId ?? null) === fp.usbProductId;
  } catch {
    return false;
  }
}

/** Puerto ya autorizado por Chrome que matchea la huella recordada (o el único
 *  autorizado si hay uno solo). No muestra picker. Null si no hay ninguno. */
export async function getGrantedScalePort(vendorId?: string | null): Promise<any | null> {
  const nav = typeof navigator !== "undefined" ? (navigator as any) : null;
  if (!nav?.serial?.getPorts) return null;
  try {
    const ports = await nav.serial.getPorts();
    if (!ports?.length) return null;
    const fp = loadScalePortFingerprint(vendorId);
    if (fp) {
      const match = ports.find((p: any) => fingerprintMatches(p, fp));
      if (match) return match;
    }
    return ports.length === 1 ? ports[0] : null;
  } catch {
    return null;
  }
}

/** Busca entre los puertos autorizados el reemplazo de `currentPort` (misma
 *  identidad USB, o la recordada). Para cuando el objeto cacheado ya no abre
 *  (se reenumeró, cambió de puerto USB físico, etc.). */
export async function reacquireScalePort(currentPort: any, vendorId?: string | null): Promise<any | null> {
  const nav = typeof navigator !== "undefined" ? (navigator as any) : null;
  if (!nav?.serial?.getPorts) return null;
  try {
    const ports = await nav.serial.getPorts();
    if (!ports?.length) return null;
    try {
      const cur = currentPort?.getInfo?.();
      if (cur && (cur.usbVendorId != null || cur.usbProductId != null)) {
        const fp: ScalePortFingerprint = { usbVendorId: cur.usbVendorId ?? null, usbProductId: cur.usbProductId ?? null };
        const match = ports.find((p: any) => fingerprintMatches(p, fp));
        if (match) return match;
      }
    } catch {
      /* noop */
    }
    const fp = loadScalePortFingerprint(vendorId);
    if (fp) {
      const match = ports.find((p: any) => fingerprintMatches(p, fp));
      if (match) return match;
    }
    return ports.length === 1 ? ports[0] : null;
  } catch {
    return null;
  }
}

/** Resuelve el puerto a usar sin reinventar la escalera en cada pantalla:
 *  cacheado en memoria → autorizado recordado por Chrome → picker. */
export async function resolveScalePort(opts: { vendorId?: string | null; forcePicker?: boolean } = {}): Promise<any> {
  if (!opts.forcePicker) {
    const cached = getCachedScalePort();
    if (cached) return cached;
    const granted = await getGrantedScalePort(opts.vendorId);
    if (granted) {
      cachedPort = granted;
      return granted;
    }
  }
  return requestScalePort(opts.vendorId);
}

// ── Baudios recordados por comercio ──────────────────────────────────────────

function baudKey(vendorId?: string | null): string {
  return `portal659-scale-baud:${vendorId || "default"}`;
}

export function loadRememberedBaud(vendorId?: string | null): number | null {
  try {
    const v = Number(localStorage.getItem(baudKey(vendorId)));
    if (BAUDS.includes(v)) return v;
    // Fallback a la clave "default": la Configuración probó la balanza sin
    // pasar vendorId y guardó ahí; sin esto el modal POS buscaba solo por
    // vendor y arrancaba a 9600 aunque la balanza fuera a otra velocidad.
    if (vendorId) {
      const d = Number(localStorage.getItem(baudKey(null)));
      if (BAUDS.includes(d)) return d;
    }
    return null;
  } catch {
    return null;
  }
}

function saveRememberedBaud(vendorId: string | null | undefined, baud: number): void {
  try {
    localStorage.setItem(baudKey(vendorId), String(baud));
  } catch {
    /* noop */
  }
}

// ── Parámetros serie recordados (baud + paridad/bits) ────────────────────────
function paramsStorageKey(vendorId?: string | null): string {
  return `portal659-scale-params:${vendorId || "default"}`;
}

export function loadRememberedParams(vendorId?: string | null): PortParams | null {
  try {
    // Fallback a "default" (ver loadRememberedBaud): Configuración guardaba
    // sin vendorId y el modal POS no encontraba los parámetros probados.
    const raw =
      localStorage.getItem(paramsStorageKey(vendorId)) ||
      (vendorId ? localStorage.getItem(paramsStorageKey(null)) : null);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || typeof p.baudRate !== "number") return null;
    return p as PortParams;
  } catch {
    return null;
  }
}

function saveRememberedParams(vendorId: string | null | undefined, p: PortParams): void {
  try {
    localStorage.setItem(paramsStorageKey(vendorId), JSON.stringify(p));
  } catch {
    /* noop */
  }
}

// ── Parser de peso ───────────────────────────────────────────────────────────

/** Convierte un número con separadores mixtos ("1.235,5" / "1,235.5") a number. */
function toNumber(token: string): number | null {
  let t = token.replace(/\s/g, "");
  const lastDot = t.lastIndexOf(".");
  const lastComma = t.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    // Hay ambos: el último es el separador decimal, el otro es de miles.
    const dec = lastDot > lastComma ? "." : ",";
    t = t.split(dec === "." ? "," : ".").join("").replace(dec, ".");
  } else {
    t = t.replace(",", ".");
  }
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/**
 * Extrae el último peso válido (kg) de un stream ASCII de balanza.
 * Formatos soportados:
 *   - "ST,GS,+  1.235kg" / "US,GT, 0.542 kg" (MT y variantes)
 *   - "1.235 kg" / "1,235 kg" / "+  1.235KG"
 *   - "0.542" (decimal sin unidad → kg)
 *   - "1240 g" / "1240g" (entero en gramos)
 *   - "12340" (entero sin unidad → se interpreta en gramos: frames típicos
 *     de balanzas comerciales; con filtro de plausibilidad ≤ MAX_KG*1000)
 * Gana siempre el ÚLTIMO match del buffer (la lectura más reciente).
 * Devuelve null si no hay ningún peso interpretable > 0.
 */
export function parseScaleKg(text: string): number | null {
  // 1) Frames delimitados (protocolo polled): Systel STX...ETX, CAS STX...CR.
  //    El peso viaja ASCII entre los delimitadores; la verificación (CRC) va
  //    después y NO debe confundirse con el peso (antes un CRC dígito podía
  //    sobrescribir el peso real).
  let lastKg: number | null = null;
  const frameRes = [/\x02([^\x03]*)\x03/g, /\x02([^\x0D]*)\x0D/g];
  for (const re of frameRes) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const token = (m[1] || "").replace(/\s+/g, "");
      if (!token) continue;
      const v = toNumber(token);
      if (v == null || !Number.isFinite(v)) continue;
      // En frames polled el visor envía kg con decimales: si tiene separador
      // decimal es kg; si es entero se asume gramos (CAS/Torrey típicos).
      const kg = token.includes(".") || token.includes(",")
        ? Math.abs(v)
        : Math.abs(v) / 1000;
      if (kg > 0 && kg <= MAX_KG) lastKg = kg;
    }
  }
  if (lastKg != null) return lastKg;

  // 2) Parser genérico (modo continuo / texto libre).
  const clean = text.replace(/[^\x20-\x7E]/g, " ");
  // Número (con separadores decimales/miles opcionales) + unidad opcional
  // pegada (kg|g). Sin \s en la clase interna: los saltos de línea separan
  // lecturas consecutivas y no deben pegarse en un solo número.
  const re2 = /([+-]?\d[\d.,]{0,11}\d|[+-]?\d)\s*(kg|g)?/gi;
  let m2: RegExpExecArray | null;
  while ((m2 = re2.exec(clean)) !== null) {
    const unit = m2[2]?.toLowerCase();
    const v = toNumber(m2[1]);
    if (v == null || !Number.isFinite(v)) continue;
    let kg: number | null = null;
    if (unit === "kg") kg = Math.abs(v);
    else if (unit === "g") kg = Math.abs(v) / 1000;
    else if (m2[1].includes(".") || m2[1].includes(","))
      kg = Math.abs(v); // decimal sin unidad: kg (x.yyy kg ≡ xyyy g: mismo valor)
    else kg = Math.abs(v) / 1000; // entero sin unidad: gramos (frames típicos)
    if (kg != null && kg > 0 && kg <= MAX_KG) lastKg = kg;
    // Avanzar más allá del match para no loopear sobre cadenas vacías.
    if (m2.index === re2.lastIndex) re2.lastIndex++;
  }
  return lastKg;
}

// ── Lectura del puerto ───────────────────────────────────────────────────────

const SLEEP = Symbol("timeout");

async function readForMs(
  port: any,
  ms: number,
  onChunk: (s: string) => void,
  writer?: any
): Promise<void> {
  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  try {
    const deadline = Date.now() + ms;
    let pending: Promise<any> | null = null;
    let lastEnq = 0;
    let buf = "";
    let firstByteAt = 0;
    // Envía el byte de pedido ENQ (0x05): imprescindible para balanzas en
    // modo polled (Systel Clipse/Croma/Cuora) y harmless en modo continuo.
    const sendEnq = async () => {
      if (!writer) return;
      try {
        await writer.write(new Uint8Array([0x05]));
      } catch {
        /* noop */
      }
    };
    await sendEnq();
    lastEnq = Date.now();
    while (Date.now() < deadline) {
      // Corte temprano: con peso válido y 100 ms desde el primer byte,
      // terminamos. Se evalúa en CADA vuelta (no solo al recibir chunks):
      // en modo polled la trama llega y después viene silencio, y ese caso
      // era justamente el que antes esperaba el timeout completo.
      if (buf && firstByteAt && Date.now() - firstByteAt >= 100 && parseScaleKg(buf) != null) {
        break;
      }
      // Re-pedir cada ~900ms: cubre peso inestable (WACK) y cambios de peso.
      if (Date.now() - lastEnq > 900) {
        await sendEnq();
        lastEnq = Date.now();
      }
      if (!pending) pending = reader.read();
      const res = await Promise.race([
        pending,
        new Promise<typeof SLEEP>((res) => setTimeout(() => res(SLEEP), 100)),
      ]);
      if (res === SLEEP) continue;
      pending = null;
      const { value, done } = res as any;
      if (done || !value) break;
      const chunk = decoder.decode(value, { stream: true });
      buf += chunk;
      if (!firstByteAt) firstByteAt = Date.now();
      onChunk(chunk);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* noop */
    }
    try {
      reader.releaseLock();
    } catch {
      /* noop */
    }
  }
}

// ── Lectura continua (para disparar con la tecla Imprimir de la balanza) ─────
export async function continuousRead(
  port: any,
  params: PortParams,
  opts: { ms?: number; onChunk?: (s: string) => void; onProgress?: (msg: string) => void } = {}
): Promise<{ raw: string; bytes: number }> {
  const ms = opts.ms ?? 15000;
  let raw = "";
  opts.onProgress?.("Abriendo puerto…");
  try {
    await port.open({ baudRate: params.baudRate, parity: params.parity, dataBits: params.dataBits, stopBits: params.stopBits });
  } catch {
    try {
      await port.close();
      await port.open({ baudRate: params.baudRate, parity: params.parity, dataBits: params.dataBits, stopBits: params.stopBits });
    } catch {
      throw new ScalePortError();
    }
  }
  try {
    await port.setSignals?.({ dataTerminalReady: true, requestToSend: true });
  } catch {
    /* noop */
  }
  await new Promise((r) => setTimeout(r, 30));
  let writer: any = null;
  try {
    writer = port.writable?.getWriter?.() ?? null;
  } catch {
    writer = null;
  }
  const send = async (bytes: number[]) => {
    if (!writer) return;
    try {
      await writer.write(new Uint8Array(bytes));
    } catch {
      /* noop */
    }
  };
  opts.onProgress?.("Leyendo… apretá la tecla Imprimir/Enviar de la balanza");
  const start = Date.now();
  let lastEnq = 0;
  await send([0x05]);
  await send([0x07, 0x07]);
  lastEnq = Date.now();
  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  let pending: any = null;
  try {
    while (Date.now() - start < ms) {
      if (Date.now() - lastEnq > 1000) {
        await send([0x05]);
        await send([0x07, 0x07]);
        lastEnq = Date.now();
      }
      if (!pending) pending = reader.read();
      const res = await Promise.race([
        pending,
        new Promise((r) => setTimeout(() => r("timeout"), 100)),
      ]);
      if (res === "timeout") continue;
      pending = null;
      const { value, done } = res as any;
      if (done || !value) break;
      const chunk = decoder.decode(value, { stream: true });
      raw += chunk;
      opts.onChunk?.(chunk);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* noop */
    }
    try {
      reader.releaseLock();
    } catch {
      /* noop */
    }
    try {
      writer?.releaseLock?.();
    } catch {
      /* noop */
    }
    try {
      await port.close();
    } catch {
      /* noop */
    }
  }
  return { raw, bytes: raw.length };
}

// ── Diagnóstico crudo (para identificar protocolo de balanzas nuevas) ────────
export type DiagComboResult = {
  params: PortParams;
  raw: string;
  bytes: number;
  hex: string;
};

export type ScaleDiagResult = {
  combos: DiagComboResult[];
  totalBytes: number;
};

/** Lee el puerto con cada combinación (baud × paridad/bits), enviando todos
 *  los comandos candidatos, y devuelve el volcado crudo (hex + ascii) de lo
 *  que llegó. No intenta parsear: sirve para identificar el protocolo exacto
 *  de una balanza que no se reconoce. */
export async function diagnoseScale(
  port: any,
  opts: { onProgress?: (label: string) => void; bauds?: number[] } = {}
): Promise<ScaleDiagResult> {
  const POLL_COMMANDS = [
    [0x05],
    [0x07, 0x07],
    [0x1b],
    [0x0d],
    [0x0a],
    [0x02, 0x05, 0x03],
  ];
  const baudList = opts.bauds && opts.bauds.length ? opts.bauds : BAUDS;
  const combos: DiagComboResult[] = [];
  let totalBytes = 0;
  for (const pc of PARITY_COMBOS) {
    for (const b of baudList) {
      const params: PortParams = { baudRate: b, parity: pc.parity, dataBits: pc.dataBits, stopBits: pc.stopBits };
      opts.onProgress?.(paramsLabel(params));
      let raw = "";
      try {
        await port.open({ baudRate: b, parity: pc.parity, dataBits: pc.dataBits, stopBits: pc.stopBits });
      } catch {
        try {
          await port.close();
          await port.open({ baudRate: b, parity: pc.parity, dataBits: pc.dataBits, stopBits: pc.stopBits });
        } catch {
          continue;
        }
      }
      try {
        await port.setSignals?.({ dataTerminalReady: true, requestToSend: true });
      } catch {
        /* noop */
      }
      await new Promise((r) => setTimeout(r, 30));
      let writer: any = null;
      try {
        try {
          writer = port.writable?.getWriter?.();
        } catch {
          writer = null;
        }
        const send = async (bytes: number[]) => {
          if (!writer) return;
          try {
            await writer.write(new Uint8Array(bytes));
          } catch {
            /* noop */
          }
        };
        for (const cmd of POLL_COMMANDS) {
          await send(cmd);
          await new Promise((r) => setTimeout(r, 80));
        }
        await readForMs(port, READ_MS_DIAG, (s) => {
          raw += s;
        }, writer);
      } finally {
        try {
          writer?.releaseLock();
        } catch {
          /* noop */
        }
        try {
          await port.close();
        } catch {
          /* noop */
        }
      }
      const hex = Array.from(raw).map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join(" ");
      combos.push({ params, raw, bytes: raw.length, hex });
      totalBytes += raw.length;
    }
  }
  return { combos, totalBytes };
}

/** Estados que el supervisor comunica a la UI mientras recupera solo.
 *  `connected` = llegó un frame válido; `reconnecting` = reabriendo el puerto;
 *  `reacquiring` = buscando el puerto autorizado en Chrome; `redetecting` =
 *  probando combinaciones baud/paridad; `needs-picker` = último nivel: la UI
 *  debe ofrecer elegir el puerto (el picker exige un gesto del usuario). */
export type ScaleWatchStatus = "connected" | "reconnecting" | "reacquiring" | "redetecting" | "needs-picker";

export type WatchHandle = {
  stop: () => void;
  /** Baudios con los que arrancó la balanza. */
  baud: number | null;
  /** Reinicia la sesión de lectura ya (cierra y reabre el puerto). */
  reconnectNow: () => void;
  /** Cambia el dispositivo a escuchar (ej. el recién elegido en el picker). */
  setPort: (port: any) => void;
};

const WATCH_WRITE_FAIL_LIMIT = 3;

async function openScalePort(port: any, params: PortParams): Promise<boolean> {
  const open = () => port.open({ baudRate: params.baudRate, parity: params.parity, dataBits: params.dataBits, stopBits: params.stopBits });
  try {
    await open();
    return true;
  } catch {
    try {
      await port.close();
    } catch {
      /* noop */
    }
    try {
      await open();
      return true;
    } catch {
      return false;
    }
  }
}

/** Re-detección rápida de parámetros (la versión interna de Configuración →
 *  Detectar): prioriza los recordados, después 115200 y 9600 con toda la
 *  matriz de paridad/bits. Guarda los ganadores y los devuelve. */
async function quickDetectScaleParams(port: any, vendorId?: string | null): Promise<PortParams | null> {
  const combos: PortParams[] = [];
  const push = (p: PortParams) => {
    if (!combos.some((x) => paramsKey(x) === paramsKey(p))) combos.push(p);
  };
  const remembered = loadRememberedParams(vendorId);
  if (remembered) push(remembered);
  for (const pc of PARITY_COMBOS) push({ baudRate: 115200, ...pc });
  for (const pc of PARITY_COMBOS) push({ baudRate: 9600, ...pc });
  const POLL_COMMANDS = [[0x05], [0x07, 0x07], [0x1b]];
  for (const params of combos) {
    if (!(await openScalePort(port, params))) continue;
    try {
      await port.setSignals?.({ dataTerminalReady: true, requestToSend: true });
    } catch {
      /* noop */
    }
    await new Promise((r) => setTimeout(r, 30));
    let raw = "";
    let writer: any = null;
    try {
      try {
        writer = port.writable?.getWriter?.() ?? null;
      } catch {
        writer = null;
      }
      const send = async (bytes: number[]) => {
        if (!writer) return;
        try {
          await writer.write(new Uint8Array(bytes));
        } catch {
          /* noop */
        }
      };
      for (const cmd of POLL_COMMANDS) {
        await send(cmd);
        await new Promise((r) => setTimeout(r, 60));
      }
      await readForMs(port, 1200, (s) => {
        raw += s;
      }, writer);
    } catch {
      /* este combo falló al leer: seguir con el siguiente */
    } finally {
      try {
        writer?.releaseLock?.();
      } catch {
        /* noop */
      }
      try {
        await port.close();
      } catch {
        /* noop */
      }
    }
    if (parseScaleKg(raw) != null) {
      saveRememberedBaud(vendorId, params.baudRate);
      saveRememberedParams(vendorId, params);
      return params;
    }
  }
  return null;
}

/**
 * Lectura CONTINUA de la balanza (para mostrar el peso en vivo y para
 * auto-imprimir al estabilizar) con supervisor auto-recuperable.
 *
 * En PCs reales (Windows 7 + Chrome 109) la sesión muere de vez en cuando:
 * el USB se suspende, el stream se cierra, el writer empieza a rechazar o el
 * `read()` queda pendiente para siempre. Antes eso dejaba el modal congelado
 * hasta recargar la página (Ctrl+F5) o ir a Configuración a re-elegir el
 * puerto. Ahora el supervisor reinicia la sesión solo, con escalera:
 * reabrir → reacquirir el puerto autorizado (`getPorts`) → re-detectar
 * parámetros → avisar `needs-picker` para que la UI ofrezca el selector.
 * `onKg` recibe el último peso interpretable (kg) o `null` si el plato quedó
 * vacío. `stop()` libera el puerto y cancela reintentos en curso.
 */
export async function watchScale(
  port: any,
  opts: {
    vendorId?: string | null;
    onKg: (kg: number | null) => void;
    onError?: (message: string) => void;
    onStatus?: (status: ScaleWatchStatus) => void;
    /** Milisegundos entre re-pedidos ENQ (default 800). */
    pollMs?: number;
    /** Silencio tras haber leído frames válidos que mata la sesión (default 12s). */
    silenceMs?: number;
    /** Sin ningún frame válido desde la apertura, la sesión se da por mala (default 12s). */
    noDataMs?: number;
    /** Base del backoff entre reintentos (default 1s, tope 5s). */
    backoffBaseMs?: number;
  }
): Promise<WatchHandle> {
  const pollMs = Math.max(300, opts.pollMs ?? 800);
  const silenceMs = Math.max(3000, opts.silenceMs ?? 12000);
  const noDataMs = Math.max(3000, opts.noDataMs ?? 12000);
  const backoffBaseMs = Math.max(100, opts.backoffBaseMs ?? 1000);
  const initialParams = (): PortParams => {
    const remembered = loadRememberedParams(opts.vendorId);
    if (remembered) return remembered;
    return { baudRate: loadRememberedBaud(opts.vendorId) ?? 9600, parity: "none", dataBits: 8, stopBits: 1 };
  };
  let params = initialParams();

  let currentPort = port;
  let pendingPort: any = null;
  let stopped = false;
  let restartRequested = false;
  let wakeSleep: (() => void) | null = null;
  let activeReader: any = null;

  const emit = (s: ScaleWatchStatus) => {
    try {
      opts.onStatus?.(s);
    } catch {
      /* noop */
    }
  };
  const sleepInterruptible = async (ms: number) => {
    if (ms <= 0 || stopped || restartRequested) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        wakeSleep = null;
        resolve();
      }, ms);
      wakeSleep = () => {
        clearTimeout(t);
        wakeSleep = null;
        resolve();
      };
    });
  };
  const interruptReader = () => {
    try {
      const p = activeReader?.cancel?.();
      if (p?.catch) p.catch(() => {});
    } catch {
      /* noop */
    }
  };
  const requestRestart = (newPort?: any) => {
    if (stopped) return;
    if (newPort) pendingPort = newPort;
    restartRequested = true;
    wakeSleep?.();
    interruptReader();
  };

  saveScalePortFingerprint(currentPort, opts.vendorId);

  type SessionResult = { reason: "stopped" | "restart" | "lost" | "silent" | "no-data" | "open-failed" | "write-failed"; gotBytes: boolean; gotFrame: boolean };

  const runSession = async (activePort: any, sessionParams: PortParams, onFirstFrame: () => void): Promise<SessionResult> => {
    const opened = await openScalePort(activePort, sessionParams);
    if (!opened) return { reason: "open-failed", gotBytes: false, gotFrame: false };
    if (stopped) {
      try {
        await activePort.close();
      } catch {
        /* noop */
      }
      return { reason: "stopped", gotBytes: false, gotFrame: false };
    }
    if (restartRequested) {
      try {
        await activePort.close();
      } catch {
        /* noop */
      }
      return { reason: "restart", gotBytes: false, gotFrame: false };
    }
    try {
      await activePort.setSignals?.({ dataTerminalReady: true, requestToSend: true });
    } catch {
      /* noop */
    }
    let writer: any = null;
    try {
      writer = activePort.writable?.getWriter?.() ?? null;
    } catch {
      writer = null;
    }
    let reader: any = null;
    try {
      reader = activePort.readable.getReader();
    } catch {
      try {
        await activePort.close();
      } catch {
        /* noop */
      }
      return { reason: "lost", gotBytes: false, gotFrame: false };
    }
    activeReader = reader;
    saveScalePortFingerprint(activePort, opts.vendorId);
    const decoder = new TextDecoder();
    let buf = "";
    let gotBytes = false;
    let gotFrame = false;
    let writeFails = 0;
    const sessionStart = Date.now();
    let lastByteAt = sessionStart;
    let lastEnq = 0;
    const sendEnq = async (): Promise<boolean> => {
      if (!writer) return true;
      try {
        await writer.write(new Uint8Array([0x05]));
        writeFails = 0;
        return true;
      } catch {
        writeFails++;
        return false;
      }
    };
    await sendEnq();
    lastEnq = Date.now();
    let pending: Promise<any> | null = null;
    try {
      for (;;) {
        if (stopped) return { reason: "stopped", gotBytes, gotFrame };
        if (restartRequested) return { reason: "restart", gotBytes, gotFrame };
        const now = Date.now();
        if (now - lastEnq > pollMs) {
          const ok = await sendEnq();
          lastEnq = Date.now();
          if (!ok && writeFails >= WATCH_WRITE_FAIL_LIMIT) return { reason: "write-failed", gotBytes, gotFrame };
        }
        // Watchdogs: silencio tras haber leído = sesión muerta; nunca llegó un
        // frame válido desde la apertura = sesión mala (params/puerto dormido).
        if (gotFrame && now - lastByteAt > silenceMs) return { reason: "silent", gotBytes, gotFrame };
        if (!gotFrame && now - sessionStart > noDataMs) return { reason: "no-data", gotBytes, gotFrame };
        if (!pending) pending = reader.read();
        // ⚠️ Reusar la promesa de read(): crear una nueva en cada ciclo abandona
        // la anterior y el chunk que llega resuelve esa promesa descartada
        // (la cola de reads FIFO entrega en orden), así el peso nunca se veía.
        const res = (await Promise.race([
          pending,
          new Promise<typeof SLEEP>((res) => setTimeout(() => res(SLEEP), 150)),
        ])) as any;
        if (res === SLEEP) continue;
        pending = null;
        if (restartRequested) return { reason: "restart", gotBytes, gotFrame };
        if (stopped) return { reason: "stopped", gotBytes, gotFrame };
        const { value, done } = res as { value?: Uint8Array; done?: boolean };
        if (done) return { reason: "lost", gotBytes, gotFrame };
        if (!value) continue;
        gotBytes = true;
        lastByteAt = Date.now();
        buf += decoder.decode(value, { stream: true });
        // Conservar solo los últimos ~400 bytes para no crecer sin límite.
        if (buf.length > 400) buf = buf.slice(-400);
        const kg = parseScaleKg(buf);
        if (kg != null && !gotFrame) {
          gotFrame = true;
          try {
            onFirstFrame();
          } catch {
            /* noop */
          }
        }
        opts.onKg(kg);
      }
    } catch {
      if (stopped) return { reason: "stopped", gotBytes, gotFrame };
      if (restartRequested) return { reason: "restart", gotBytes, gotFrame };
      return { reason: "lost", gotBytes, gotFrame };
    } finally {
      if (activeReader === reader) activeReader = null;
      try {
        const c = reader.cancel();
        if (c?.then) await Promise.race([c.catch(() => {}), new Promise((r) => setTimeout(r, 1000))]);
      } catch {
        /* noop */
      }
      try {
        reader.releaseLock();
      } catch {
        /* noop */
      }
      try {
        writer?.releaseLock?.();
      } catch {
        /* noop */
      }
      try {
        await activePort.close();
      } catch {
        /* noop */
      }
    }
  };

  const supervisor = async () => {
    let failures = 0;
    let noFrameStreak = 0;
    let openFailStreak = 0;
    let pickerNotified = false;
    while (!stopped) {
      if (pendingPort) {
        currentPort = pendingPort;
        pendingPort = null;
        failures = 0;
        noFrameStreak = 0;
        openFailStreak = 0;
        pickerNotified = false;
        params = initialParams();
      }
      restartRequested = false;
      let announced = false;
      const result = await runSession(currentPort, params, () => {
        if (!announced) {
          announced = true;
          emit("connected");
        }
      });
      if (stopped) break;
      if (result.reason === "restart") continue;
      failures++;
      if (result.gotFrame) {
        noFrameStreak = 0;
        pickerNotified = false;
      } else {
        noFrameStreak++;
      }
      if (result.reason === "open-failed") openFailStreak++;
      else openFailStreak = 0;
      const backoff = Math.min(backoffBaseMs * 2 ** Math.min(failures - 1, 3), 5000);

      // Nivel 1: el puerto ya no abre (reenumerado, otra ruta USB) → buscar el
      // autorizado equivalente en Chrome antes de pedir elección manual.
      if (openFailStreak >= 2) {
        emit("reacquiring");
        const reacquired = await reacquireScalePort(currentPort, opts.vendorId).catch(() => null);
        if (stopped) break;
        if (reacquired && reacquired !== currentPort) {
          currentPort = reacquired;
          setCachedScalePort(reacquired);
          openFailStreak = 0;
          pickerNotified = false;
        } else if (!pickerNotified) {
          pickerNotified = true;
          emit("needs-picker");
          try {
            opts.onError?.("No se pudo reabrir la balanza. Revisá el cable/adaptador o tocá Elegir balanza.");
          } catch {
            /* noop */
          }
        }
        await sleepInterruptible(backoff);
        continue;
      }

      // Nivel 2: abre pero nunca llega un frame válido → re-detectar parámetros
      // acá adentro (lo que antes obligaba a ir a Configuración → Detectar).
      if (!result.gotFrame && noFrameStreak >= 2) {
        emit("redetecting");
        const found = await quickDetectScaleParams(currentPort, opts.vendorId).catch(() => null);
        if (stopped) break;
        noFrameStreak = 0;
        if (found) {
          params = found;
          pickerNotified = false;
        } else if (!pickerNotified) {
          pickerNotified = true;
          emit("needs-picker");
          try {
            opts.onError?.("La balanza no responde en ningún formato. Revisá cable/adaptador o tocá Elegir balanza.");
          } catch {
            /* noop */
          }
        }
        await sleepInterruptible(backoff);
        continue;
      }

      // Nivel 0: reabrir la misma sesión con backoff.
      emit("reconnecting");
      await sleepInterruptible(backoff);
    }
  };

  // Candado entre ventanas: una sola sesión de lectura por origen. Si la PWA y
  // una pestaña de Chrome intentan escuchar la misma balanza, la segunda no
  // pelea por el puerto: avisa y no abre nada.
  const navAny: any = typeof navigator !== "undefined" ? (navigator as any) : null;
  const onSerialDisconnect = (e: any) => {
    if (stopped) return;
    const target = e?.target;
    if (!target || target === currentPort) {
      requestRestart();
      return;
    }
    try {
      const a = target?.getInfo?.();
      const b = currentPort?.getInfo?.();
      if (a && b && (a.usbVendorId ?? null) === (b.usbVendorId ?? null) && (a.usbProductId ?? null) === (b.usbProductId ?? null)) requestRestart();
    } catch {
      /* noop */
    }
  };
  const onSerialConnect = () => {
    wakeSleep?.();
  };
  try {
    navAny?.serial?.addEventListener?.("disconnect", onSerialDisconnect);
    navAny?.serial?.addEventListener?.("connect", onSerialConnect);
  } catch {
    /* noop */
  }

  const handle: WatchHandle = {
    stop: () => {
      if (stopped) return;
      stopped = true;
      restartRequested = false;
      wakeSleep?.();
      interruptReader();
    },
    baud: params.baudRate,
    reconnectNow: () => requestRestart(),
    setPort: (p: any) => {
      if (p) requestRestart(p);
    },
  };

  void (async () => {
    try {
      const locks = navAny?.locks;
      if (locks?.request) {
        const granted = await locks.request("portal659-scale-watch", { ifAvailable: true }, async () => {
          await supervisor();
          return true;
        });
        if (granted !== true && !stopped) {
          try {
            opts.onError?.("La balanza ya se está leyendo en otra ventana (PWA/Chrome). Cerrá la otra ventana o seguí pesando en ella.");
          } catch {
            /* noop */
          }
        }
      } else {
        await supervisor();
      }
    } catch (e: any) {
      if (!stopped) {
        try {
          opts.onError?.(e?.message || "No se pudo leer la balanza");
        } catch {
          /* noop */
        }
      }
    } finally {
      try {
        navAny?.serial?.removeEventListener?.("disconnect", onSerialDisconnect);
        navAny?.serial?.removeEventListener?.("connect", onSerialConnect);
      } catch {
        /* noop */
      }
    }
  })();

  return handle;
}

export async function readScaleFromPort(
  port: any,
  opts: {
    vendorId?: string | null;
    onBaud?: (baud: number) => void;
    /** Parámetros fijos (si se pasan, no se barre la matriz). */
    params?: PortParams;
  } = {}
): Promise<ScaleReadResult> {
  // Lista de combos (baud × paridad/bits) a probar. Si hay params fijos o
  // params recordados, se priorizan; si no, se barre toda la matriz.
  const remembered = loadRememberedParams(opts.vendorId) || (loadRememberedBaud(opts.vendorId) ? { baudRate: loadRememberedBaud(opts.vendorId)!, parity: "none" as const, dataBits: 8 as const, stopBits: 1 as const } : null);
  const fixed = opts.params || remembered;
  // Armar la lista de combos a probar.
  const combos: PortParams[] = [];
  if (fixed) combos.push(fixed);
  for (const pc of PARITY_COMBOS) {
    for (const b of BAUDS) {
      const c: PortParams = { baudRate: b, parity: pc.parity, dataBits: pc.dataBits, stopBits: pc.stopBits };
      if (!combos.some((x) => x.baudRate === c.baudRate && x.parity === c.parity && x.dataBits === c.dataBits && x.stopBits === c.stopBits)) {
        combos.push(c);
      }
    }
  }
  // Dedup por paramsKey manteniendo orden.
  const seen = new Set<string>();
  const ordered = combos.filter((c) => {
    const k = paramsKey(c);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  let sawBytes = false;
  let bestRaw = "";
  let bestParams: PortParams | null = null;

  const POLL_COMMANDS = [[0x05], [0x07, 0x07], [0x1b]];

  for (const params of ordered) {
    const baud = params.baudRate;
    try {
      await port.open({ baudRate: baud, parity: params.parity, dataBits: params.dataBits, stopBits: params.stopBits });
    } catch {
      try {
        await port.close();
        await port.open({ baudRate: baud, parity: params.parity, dataBits: params.dataBits, stopBits: params.stopBits });
      } catch {
        continue;
      }
    }
    try {
      await port.setSignals?.({ dataTerminalReady: true, requestToSend: true });
    } catch {
      /* noop */
    }
    await new Promise((r) => setTimeout(r, 30));
    let raw = "";
    let writer: any = null;
    try {
      try {
        writer = port.writable?.getWriter?.();
      } catch {
        writer = null;
      }
      const send = async (bytes: number[]) => {
        if (!writer) return;
        try {
          await writer.write(new Uint8Array(bytes));
        } catch {
          /* noop */
        }
      };
      for (const cmd of POLL_COMMANDS) {
        await send(cmd);
        await new Promise((r) => setTimeout(r, 60));
      }
      await readForMs(
        port,
        ordered[0] === params ? READ_MS_FIRST : READ_MS_SCAN,
        (s) => {
          raw += s;
        },
        writer
      );
    } finally {
      try {
        writer?.releaseLock();
      } catch {
        /* noop */
      }
      try {
        await port.close();
      } catch {
        /* noop */
      }
    }
    if (raw) {
      sawBytes = true;
      if (raw.length > bestRaw.length) {
        bestRaw = raw;
        bestParams = params;
      }
    }
    const kg = parseScaleKg(raw);
    if (kg != null) {
      saveRememberedBaud(opts.vendorId, baud);
      saveRememberedParams(opts.vendorId, params);
      return { kg, baud, raw: raw.slice(-200) };
    }
    opts.onBaud?.(baud);
  }
  if (sawBytes) throw new ScaleUnparsedError(bestRaw, bestParams?.baudRate ?? 0);
  throw new ScaleNoDataError();
}
