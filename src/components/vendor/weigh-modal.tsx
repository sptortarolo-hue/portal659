"use client";

/**
 * WeighModal — pesaje manos libres del Mostrador POS.
 *
 * Disparador: barra espaciadora sin campo enfocado (o el botón ⚖️).
 * Flujo (patrón Square / Toast / Fudo): código → producto → balanza en vivo →
 * peso estable → Enter agrega la línea por kilo a la cuenta.
 *
 * La balanza se lee con `watchScale` (lectura continua, reutiliza el puerto
 * recordado y los parámetros por comercio). El peso estable se detecta igual
 * que en el emisor de etiquetas: 1,5 s sin variación > 6 g. Se exige vaciar la
 * balanza entre productos (kg > 0,05) para no cobrar peso sobrante.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import {
  getCachedScalePort,
  isWebSerialSupported,
  requestScalePort,
  watchScale,
  type WatchHandle,
} from "@/lib/scale-reader";
import { isValidWeight, weightError, type WeightRules } from "@/lib/weight-rules";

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
  const [product, setProduct] = useState<WeighProduct | null>(null);
  const [kgLive, setKgLive] = useState<number | null>(null);
  const [stableKg, setStableKg] = useState<number | null>(null);
  const [manualKg, setManualKg] = useState("");
  const [scaleState, setScaleState] = useState<"idle" | "connecting" | "watching" | "error">("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const stableRef = useRef<{ kg: number; since: number } | null>(null);
  const watchRef = useRef<WatchHandle | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const stopWatch = useCallback(() => {
    watchRef.current?.stop();
    watchRef.current = null;
    setScaleState("idle");
  }, []);

  const reset = useCallback(() => {
    stopWatch();
    setCode("");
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

  useEffect(() => {
    if (open) {
      reset();
      requestAnimationFrame(() => codeRef.current?.focus());
    } else {
      stopWatch();
    }
  }, [open, reset, stopWatch]);

  // Peso estable: 1,5 s sin variación > 6 g. Descarta lecturas < 50 g
  // (peso sobrante del producto anterior) como hace Toast.
  const onKgReading = useCallback((kg: number | null) => {
    setKgLive(kg);
    const now = Date.now();
    if (kg == null || kg <= 0.05) {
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
    if (now - prev.since >= 1500) setStableKg(rounded);
  }, []);

  const startWatch = useCallback(async () => {
    if (!isWebSerialSupported()) {
      setScaleState("error");
      setMsg("Este navegador no soporta balanza directa. Usá Chrome en PC o cargá el peso a mano.");
      return;
    }
    setScaleState("connecting");
    setMsg(null);
    try {
      let port = getCachedScalePort();
      if (!port) port = await requestScalePort();
      const handle = await watchScale(port, {
        vendorId: vendorId ?? null,
        onKg: onKgReading,
        onError: (text) => {
          setScaleState("error");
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
      onNotice(`«${p.name}» no es por peso: se agregó como unidad.`);
      onAddUnit(p);
      onClose();
      return;
    }
    reset();
    setProduct(p);
    setCode("");
    void startWatch();
  }, [code, resolveCode, onNotice, onAddUnit, onClose, reset, startWatch]);

  const parsedManual = manualKg.trim()
    ? Number(manualKg.trim().replace(",", "."))
    : null;
  const manualInvalid = parsedManual != null && !Number.isFinite(parsedManual);
  const manualNum = manualInvalid ? null : parsedManual;
  const fromScale = manualNum == null;
  const effectiveKg = fromScale ? (kgLive ?? 0) : manualNum;
  const manualRuleError =
    manualNum != null ? weightError(manualNum, rules, product?.name) : null;
  const scaleReady =
    stableKg != null && kgLive != null && Math.abs(stableKg - kgLive) <= 0.006;
  const canAdd =
    !!product &&
    effectiveKg > 0.05 &&
    (fromScale ? scaleReady : isValidWeight(effectiveKg, rules));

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
    if (!product) resolve();
    else submit();
  };

  const unitPrice = product ? priceOf(product) : 0;
  const total = effectiveKg > 0 ? Math.round(effectiveKg * unitPrice * 100) / 100 : 0;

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
        {!product ? (
          <>
            <label className="block text-xs font-medium text-muted-foreground" htmlFor="weigh-code">
              Código del producto (PLU / SKU)
            </label>
            <input
              id="weigh-code"
              ref={codeRef}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={onInputKeyDown}
              inputMode="numeric"
              placeholder="Ej: 1234"
              className="h-12 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums"
            />
            <p className="text-xs text-muted-foreground">
              Escribí el código y apretá Enter. También podés leerlo con la pistola.
            </p>
          </>
        ) : (
          <>
            <div className="rounded-xl border border-border bg-muted/40 px-4 py-3">
              <p className="text-sm font-semibold">{product.name}</p>
              <p className="text-xs text-muted-foreground">
                ${fmtMoney(unitPrice)} el kilo
              </p>
            </div>

            <div className="rounded-xl border border-border bg-background px-4 py-4 text-center">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Peso</p>
              <p className="font-display text-4xl font-bold tabular-nums">{fmtKg(effectiveKg)} <span className="text-xl">kg</span></p>
              <p className="mt-1 text-xs text-muted-foreground">
                ${fmtMoney(unitPrice)} × {fmtKg(effectiveKg)} kg
              </p>
              <p className="mt-2 font-display text-2xl font-bold tabular-nums text-primary">
                ${fmtMoney(total)}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  fromScale && scaleReady
                    ? "bg-[var(--ts-success)]"
                    : scaleState === "error" || manualRuleError || manualInvalid
                      ? "bg-[var(--ts-danger)]"
                      : "bg-[var(--ts-warning)]"
                }`}
              />
              <span className="text-xs text-muted-foreground">
                {fromScale
                  ? scaleReady
                    ? "Peso estable — listo para agregar"
                    : scaleState === "connecting"
                      ? "Conectando la balanza…"
                      : scaleState === "error"
                        ? "Balanza con error — cargá el peso a mano"
                        : "Poné el producto en la balanza (esperá 1,5 s)"
                  : manualInvalid
                    ? "Peso inválido"
                    : manualRuleError || "Peso cargado a mano"}
              </span>
            </div>

            <div className="border-t border-border pt-3">
              <label className="block text-xs font-medium text-muted-foreground" htmlFor="weigh-manual">
                ¿Sin balanza? Cargá el peso a mano
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  id="weigh-manual"
                  value={manualKg}
                  onChange={(e) => setManualKg(e.target.value)}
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
          </>
        )}

        {msg && (
          <p className="rounded-lg bg-[var(--ts-warning)]/10 px-3 py-2 text-xs text-[var(--ts-warning)]">
            {msg}
          </p>
        )}
      </div>
    </Modal>
  );
}
