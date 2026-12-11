"use client";

/**
 * WeighModal — pesaje manos libres del Mostrador POS.
 *
 * Disparador: tecla Alt desde cualquier lado (o el botón ⚖️).
 * Flujo (patrón Square / Toast / Fudo): al abrir se activa la balanza
 * (lectura continua en vivo), el cajero digita el código del producto mientras
 * pesa, y la pantalla muestra peso, descripción e importe (kg × $/kg). Un
 * último Enter incorpora la línea por kilo a la cuenta.
 *
 * La balanza se lee con `watchScale` (reutiliza el puerto recordado y los
 * parámetros por comercio, con polling ENQ cada 300 ms). El peso estable se
 * detecta a los 900 ms sin variación > 6 g. Se exige vaciar la balanza entre
 * productos: lecturas ≤ 50 g se descartan (patrón Toast) y no habilitan Enter.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import {
  isWebSerialSupported,
  requestScalePort,
  resolveScalePort,
  watchScale,
  type ScaleWatchStatus,
  type WatchHandle,
} from "@/lib/scale-reader";
import { type WeightRules } from "@/lib/weight-rules";

/** Proyección mínima del producto que necesita el modal. */
export type WeighProduct = {
  id: string;
  name: string;
  price: number;
  promo_price: number | null;
  unit?: string | null;
  sku?: string | null;
};

const fmtKg = (kg: number) =>
  (Math.round(kg * 1000) / 1000).toLocaleString("es-AR", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
const fmtMoney = (n: number) =>
  n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Lecturas por debajo de este peso se descartan (peso sobrante). */
const MIN_KG = 0.05;

/** Ventana de estabilidad: sin variación > 6 g durante este tiempo. */
const STABLE_MS = 900;

export function WeighModal({
  open,
  vendorId,
  rules,
  resolveCode,
  priceOf,
  onAddKg,
  onAddUnit,
  onNotice,
  onClose,
}: {
  open: boolean;
  vendorId?: string | null;
  rules: WeightRules;
  /** Mismo resolver del Mostrador: SKU exacto (producto o variante). */
  resolveCode: (code: string) => WeighProduct | null;
  priceOf: (p: WeighProduct) => number;
  onAddKg: (p: WeighProduct, kg: number) => void;
  onAddUnit: (p: WeighProduct) => void;
  onNotice: (msg: string) => void;
  onClose: () => void;
}) {
  const [code, setCode] = useState("");
  /** Código que resolvió el producto actual (para re-resolver si se cambia). */
  const [savedCode, setSavedCode] = useState("");
  const [product, setProduct] = useState<WeighProduct | null>(null);
  const [kgLive, setKgLive] = useState<number | null>(null);
  const [stableKg, setStableKg] = useState<number | null>(null);
  const [manualKg, setManualKg] = useState("");
  const [scaleState, setScaleState] = useState<
    "idle" | "connecting" | "watching" | "reconnecting" | "needs-picker" | "error"
  >("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const stableRef = useRef<{ kg: number; since: number } | null>(null);
  const watchRef = useRef<WatchHandle | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const manualRef = useRef<HTMLInputElement>(null);

  const stopWatch = useCallback(() => {
    watchRef.current?.stop();
    watchRef.current = null;
    setScaleState("idle");
  }, []);

  const reset = useCallback(() => {
    stopWatch();
    setCode("");
    setSavedCode("");
    setProduct(null);
    setKgLive(null);
    setStableKg(null);
    setManualKg("");
    setMsg(null);
    stableRef.current = null;
  }, [stopWatch]);

  const close = useCallback(() => {
    reset();
    onClose();
  }, [reset, onClose]);

  // Peso estable: 900 ms sin variación > 6 g. Descarta lecturas ≤ 50 g
  // (peso sobrante del producto anterior) como hace Toast.
  const onKgReading = useCallback((kg: number | null) => {
    setKgLive(kg);
    const now = Date.now();
    if (kg == null || kg <= MIN_KG) {
      stableRef.current = null;
      setStableKg(null);
      return;
    }
    const rounded = Math.round(kg * 1000) / 1000;
    const prev = stableRef.current;
    if (!prev || Math.abs(rounded - prev.kg) > 0.006) {
      stableRef.current = { kg: rounded, since: now };
      setStableKg(null);
      return;
    }
    if (now - prev.since >= STABLE_MS) setStableKg(rounded);
  }, []);

  const startWatchOnOpen = useCallback(async () => {
    if (!isWebSerialSupported()) {
      setScaleState("error");
      setMsg("Este navegador no soporta balanza directa. Usá Chrome en PC o cargá el peso a mano.");
      return;
    }
    setScaleState("connecting");
    setMsg(null);
    try {
      // Cacheado en memoria → autorizado por Chrome (sobrevive recargas y
      // reinicios de la PC) → recién ahí el selector del navegador.
      const port = await resolveScalePort({ vendorId: vendorId ?? null });
      const handle = await watchScale(port, {
        vendorId: vendorId ?? null,
        // ENQ cada 300 ms (default 800): en balanzas polled la respuesta llega
        // tras cada pedido, así la lectura en vivo se actualiza rápido.
        pollMs: 300,
        onKg: onKgReading,
        onStatus: (s: ScaleWatchStatus) => {
          if (s === "connected") {
            setScaleState("watching");
            setMsg(null);
          } else if (s === "reacquiring") {
            setScaleState("reconnecting");
            setMsg("Buscando tu balanza guardada…");
          } else if (s === "redetecting") {
            setScaleState("reconnecting");
            setMsg("Detectando el formato de la balanza…");
          } else if (s === "needs-picker") {
            setScaleState("needs-picker");
            setMsg("No encontramos la balanza: tocá Elegir balanza o cargá el peso a mano.");
          } else {
            setScaleState("reconnecting");
          }
        },
        onError: (text) => {
          setScaleState((prev) => (prev === "needs-picker" ? prev : "error"));
          setMsg(text);
        },
      });
      watchRef.current = handle;
      setScaleState("watching");
    } catch (e: any) {
      if (e?.name === "NotFoundError") {
        setScaleState("idle");
        setMsg("No se eligió la balanza. Podés cargar el peso a mano.");
        return;
      }
      setScaleState("error");
      setMsg(e?.message || "No se pudo abrir la balanza. Cargá el peso a mano.");
    }
  }, [vendorId, onKgReading]);

  /** Reinicio inmediato de la sesión (atajo manual; el supervisor ya lo hace solo). */
  const reconnectScale = useCallback(() => {
    watchRef.current?.reconnectNow();
  }, []);

  /** Último nivel de recuperación sin salir del modal: elegir el puerto de
   *  nuevo (nuevo cable/puerto USB, adaptador cambiado). El picker del
   *  navegador necesita este click real; `requestScalePort` cachea el puerto
   *  y persiste su huella para las próximas sesiones. */
  const rechooseScalePort = useCallback(async () => {
    try {
      const p = await requestScalePort(vendorId ?? null);
      setScaleState("connecting");
      setMsg("Conectando la balanza elegida…");
      if (watchRef.current) {
        watchRef.current.setPort(p);
      } else {
        void startWatchOnOpen();
      }
    } catch (e: any) {
      if (e?.name !== "NotFoundError") {
        setMsg(e?.message || "No se pudo elegir la balanza. Cargá el peso a mano.");
      }
    }
  }, [vendorId, startWatchOnOpen]);

  // Al abrir: limpiar, enfocar el código y ACTIVAR la balanza (se pesa mientras
  // se digita el código). Dependencias a propósito: solo reacciona a `open`.
  useEffect(() => {
    if (open) {
      reset();
      void startWatchOnOpen();
      requestAnimationFrame(() => codeRef.current?.focus());
    } else {
      stopWatch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const resolve = useCallback(() => {
    const q = code.trim().toLowerCase();
    if (!q) {
      setMsg("Escribí el código del producto.");
      codeRef.current?.focus();
      return;
    }
    const p = resolveCode(q);
    if (!p) {
      setMsg(`Código «${code.trim()}» no encontrado.`);
      setProduct(null);
      codeRef.current?.focus();
      return;
    }
    if ((p.unit || "").toLowerCase() !== "kg") {
      setProduct(null);
      setSavedCode("");
      setMsg(`«${p.name}» no se vende por peso.`);
      codeRef.current?.focus();
      return;
    }
    setProduct(p);
    setSavedCode(q);
    setCode("");
    setMsg(null);
  }, [code, resolveCode, onNotice, onAddUnit, onClose]);

  const parsedManual = manualKg.trim()
    ? Number(manualKg.trim().replace(",", "."))
    : null;
  const manualInvalid = parsedManual != null && !Number.isFinite(parsedManual);
  const manualNum = manualInvalid ? null : parsedManual;
  const fromScale = manualNum == null;
  const effectiveKg = fromScale ? (kgLive ?? 0) : manualNum;
  // Mostrador: peso libre, sin regla de paso ni mínimo de kilo (esa regla solo
  // rige en la venta online del micrositio). Aquí aceptamos cualquier peso > 0.
  const manualRuleError = null;
  const scaleReady =
    stableKg != null && kgLive != null && Math.abs(stableKg - kgLive) <= 0.006;
  const canAdd =
    !!product &&
    effectiveKg > MIN_KG &&
    (fromScale ? scaleReady : true);

  const submit = useCallback(() => {
    if (!product || !canAdd) return;
    const kg = Math.round(effectiveKg * 1000) / 1000;
    onAddKg(product, kg);
    onClose();
  }, [product, canAdd, effectiveKg, onAddKg, onClose]);

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key !== "Enter") return;
    e.preventDefault();
    const q = code.trim().toLowerCase();
    // Con un producto ya resuelto: Enter agrega (salvo que se haya cambiado el
    // código, en cuyo caso vuelve a resolver).
    if (product && (!q || q === savedCode)) {
      if (canAdd) {
        submit();
        return;
      }
      setMsg(
        fromScale
          ? effectiveKg > MIN_KG
            ? "Esperá a que el peso se estabilice (1 s)."
            : "Falta el peso: poné el producto en la balanza (o cargalo a mano)."
          : manualRuleError || "Cargá un peso válido."
      );
      return;
    }
    resolve();
  };

  const unitPrice = product ? priceOf(product) : 0;
  const total = effectiveKg > 0 ? Math.round(effectiveKg * unitPrice * 100) / 100 : 0;
  const leftover = fromScale && kgLive != null && kgLive > 0 && kgLive <= MIN_KG;

  const statusText = !fromScale
    ? manualInvalid
      ? "Peso inválido"
      : "Peso cargado a mano"
    : leftover
      ? "Quite el producto de la balanza antes de pesar"
      : scaleReady
        ? "Peso estable — Enter para agregar"
        : scaleState === "needs-picker"
          ? "No encontramos la balanza — tocá Elegir balanza o cargá el peso a mano"
          : scaleState === "reconnecting"
            ? msg || "Reconectando la balanza…"
            : scaleState === "connecting"
              ? "Conectando la balanza…"
              : scaleState === "error"
                ? "Balanza con error — cargá el peso a mano"
                : "Poné el producto en la balanza (esperá 1 s)";

  const statusTone =
    (!fromScale && manualInvalid) ||
    (fromScale && (scaleState === "error" || scaleState === "needs-picker" || leftover))
      ? "danger"
      : fromScale && scaleReady
        ? "success"
        : "warning";

  return (
    <Modal
      open={open}
      onClose={close}
      title="⚖️ Pesar producto"
      size="md"
      zIndex={90}
      footer={
        <>
          <Button variant="outline" className="flex-1" onClick={close}>Cancelar</Button>
          <Button className="flex-1" disabled={!canAdd} onClick={submit}>
            Agregar a la cuenta ⏎
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Código: siempre arriba, con autofoco (acepta el lector USB). */}
        <div>
          <label className="block text-xs font-medium text-muted-foreground" htmlFor="weigh-code">
            Código del producto (PLU / SKU)
          </label>
          <input
            id="weigh-code"
            ref={codeRef}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              if (msg) setMsg(null);
            }}
            onKeyDown={onInputKeyDown}
            inputMode="numeric"
            placeholder="Ej: 1234"
            className="h-12 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums"
          />
          {!product && (
            <p className="mt-1 text-xs text-muted-foreground">
              Escribí el código y apretá Enter. También podés leerlo con la pistola.
            </p>
          )}
        </div>

        {/* Descripción + precio por kilo (aparece al resolver el código). */}
        {product && (
          <div className="rounded-xl border border-border bg-muted/40 px-4 py-3">
            <p className="text-sm font-semibold">{product.name}</p>
            <p className="text-xs text-muted-foreground">${fmtMoney(unitPrice)} el kilo</p>
          </div>
        )}

        {/* Peso en vivo + importe. */}
        <div className="rounded-xl border border-border bg-background px-4 py-4 text-center">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Peso</p>
          <p className="font-display text-4xl font-bold tabular-nums">
            {fmtKg(effectiveKg)} <span className="text-xl">kg</span>
          </p>
          {product ? (
            <>
              <p className="mt-1 text-xs text-muted-foreground">
                ${fmtMoney(unitPrice)} × {fmtKg(effectiveKg)} kg
              </p>
              <p className="mt-2 font-display text-2xl font-bold tabular-nums text-primary">
                ${fmtMoney(total)}
              </p>
            </>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">Pesá mientras digitás el código</p>
          )}
        </div>

        {/* Estado de la balanza. */}
        <div className="flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              statusTone === "success"
                ? "bg-[var(--ts-success)]"
                : statusTone === "danger"
                  ? "bg-[var(--ts-danger)]"
                  : "bg-[var(--ts-warning)]"
            }`}
          />
          <span className="text-xs text-muted-foreground">{statusText}</span>
        </div>

        {/* Recuperación de la balanza sin salir del modal: reintento inmediato
            o re-elegir el puerto (nuevo USB/adaptador). El supervisor ya
            reintenta solo; estos botones son el atajo manual. */}
        {(scaleState === "reconnecting" || scaleState === "needs-picker" || scaleState === "error") && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="h-9 flex-1 text-xs"
              onClick={reconnectScale}
              disabled={scaleState === "needs-picker"}
            >
              ↻ Reconectar ahora
            </Button>
            <Button
              variant="outline"
              className="h-9 flex-1 text-xs"
              onClick={() => void rechooseScalePort()}
            >
              ⚖️ Elegir balanza
            </Button>
          </div>
        )}

        {/* Peso a mano cuando no hay balanza. */}
        <div className="border-t border-border pt-3">
          <label className="block text-xs font-medium text-muted-foreground" htmlFor="weigh-manual">
            ¿Sin balanza? Cargá el peso a mano
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="weigh-manual"
              ref={manualRef}
              value={manualKg}
              onChange={(e) => {
                setManualKg(e.target.value);
                if (msg) setMsg(null);
              }}
              onKeyDown={onInputKeyDown}
              inputMode="decimal"
              placeholder="0,000"
              className="h-10 flex-1 rounded-xl border border-input bg-background px-3 tabular-nums"
            />
            {manualKg && (
              <Button variant="ghost" onClick={() => setManualKg("")}>Usar balanza</Button>
            )}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Si usás envase, tará la balanza antes de pesar.
          </p>
        </div>

        {msg && (
          <p className="rounded-lg bg-[var(--ts-warning)]/10 px-3 py-2 text-xs text-[var(--ts-warning)]">
            {msg}
          </p>
        )}
      </div>
    </Modal>
  );
}