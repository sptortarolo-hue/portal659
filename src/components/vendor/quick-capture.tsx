"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Check, Package, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { PhotoPicker } from "@/components/ui/photo-picker";
import { clearDraft, loadDraft, saveDraft } from "@/lib/draft";
import { cameraAvailable, cameraError } from "@/lib/camera-error";
import { isValidGtin, parseScaleLabel, readScaleLabelConfig } from "@/lib/scale-barcode";
import type { ProductLabelFields } from "@/lib/product-label-extract";
import type { Product as DBProduct } from "@/types/database";

type Props = {
  vendorId: string;
  offers: DBProduct[];
  categories: { id: string; name: string; position?: number }[];
  /** Config de etiquetas de balanza del comercio (jsonb o texto). */
  scaleLabelConfig?: unknown;
  canEditCost?: boolean;
  onChanged: () => void;
};

type Draft = {
  name: string;
  price: string;
  sku: string;
  scalePlu: string;
  category: string;
  description: string;
  imageUrl: string;
  remotePhoto: string;
  unit: "unidad" | "kg";
  stock: string;
  cost: string;
  packSize: string;
  /** id del producto existente que se está editando (null = producto nuevo) */
  editingId: string | null;
};

const EMPTY: Draft = {
  name: "", price: "", sku: "", scalePlu: "", category: "", description: "",
  imageUrl: "", remotePhoto: "", unit: "unidad", stock: "", cost: "", packSize: "",
  editingId: null,
};

type LookupHit = {
  code: string;
  name: string;
  brand: string | null;
  image_url: string | null;
  source: string;
};

/** Alta rápida de productos desde el celular: código, foto de etiqueta y foto del producto. */
export function QuickCapture({
  vendorId, offers, categories, scaleLabelConfig, canEditCost = false, onChanged,
}: Props) {
  const [mode, setMode] = useState<"new" | "photos">("new");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  // El borrador se restaura DESPUÉS de hidratar (SSR y cliente arrancan igual).
  const [draftReady, setDraftReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [lookup, setLookup] = useState<LookupHit | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [label, setLabel] = useState<ProductLabelFields | null>(null);
  const [labelBusy, setLabelBusy] = useState(false);
  const [existing, setExisting] = useState<DBProduct | null>(null);

  // Escáner de cámara (una sesión, se cierra al detectar el primer código).
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stopRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);

  // Modo "completar fotos".
  const [photoFor, setPhotoFor] = useState<string | null>(null);
  const [donePhotos, setDonePhotos] = useState<string[]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);

  const missing = useMemo(
    () => offers.filter((o) => !o.image_url && !String(o.sku || "").startsWith("GC-")),
    [offers]
  );
  const activeProduct = useMemo(
    () => missing.find((o) => o.id === photoFor) || null,
    [missing, photoFor]
  );

  useEffect(() => {
    const saved = loadDraft<Partial<Draft>>(vendorId, "quick-capture");
    if (saved) {
      setDraft({ ...EMPTY, ...saved });
      // Si se estaba editando un producto existente, reconstruir la tarjeta.
      if (saved.editingId) {
        const hit = offers.find((o) => o.id === saved.editingId);
        if (hit) setExisting(hit);
      }
    }
    setDraftReady(true);
  }, [vendorId, offers]);

  useEffect(() => {
    if (draftReady) saveDraft(vendorId, "quick-capture", draft);
  }, [vendorId, draft, draftReady]);

  useEffect(() => {
    if (draft.category || categories.length === 0) return;
    setDraft((d) => ({ ...d, category: categories[0].name }));
  }, [categories, draft.category]);

  useEffect(() => () => {
    stopRef.current = true;
    streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function checkExisting(code: string) {
    const hit = offers.find((o) => String(o.sku || "") === code);
    setExisting(hit || null);
  }

  async function runLookup(code: string) {
    const clean = code.replace(/\D+/g, "");
    if (clean.length < 8) return;
    setLookupBusy(true);
    setLookup(null);
    try {
      const res = await fetch(`/api/vendor/barcode-lookup?code=${encodeURIComponent(clean)}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.name) {
        setLookup({
          code: clean,
          name: String(data.name),
          brand: data.brand ? String(data.brand) : null,
          image_url: data.image_url ? String(data.image_url) : null,
          source: String(data.source || "off"),
        });
      }
    } catch {
      // Sin conexión: se carga a mano, sin romper el flujo.
    } finally {
      setLookupBusy(false);
    }
  }

  function applyLookupData() {
    if (!lookup) return;
    set("name", lookup.name);
    setLookup(null);
  }

  function applyLookupPhoto() {
    if (!lookup?.image_url) return;
    set("remotePhoto", lookup.image_url);
    set("imageUrl", "");
    setLookup(null);
  }

  /** Carga los campos principales de un producto existente en el draft para editarlo. */
  function editExistingProduct(product: DBProduct) {
    setDraft({
      ...EMPTY,
      name: product.name || "",
      price: String(product.price ?? ""),
      category: product.category || "",
      description: product.description || "",
      unit: product.unit === "kg" ? "kg" : "unidad",
      stock: product.stock != null ? String(product.stock) : "",
      cost: product.cost_last != null ? String(product.cost_last) : "",
      packSize: product.pack_size != null ? String(product.pack_size) : "",
      scalePlu: product.scale_plu || "",
      sku: product.sku || "",
      imageUrl: product.image_url || "",
      remotePhoto: "",
      editingId: product.id,
    });
    setNotice(`Editando "${product.name}". Guardá los cambios.`);
  }

  function handleCode(raw: string) {
    const code = raw.replace(/\D+/g, "");
    if (!code) return;
    setError("");
    const cfg = readScaleLabelConfig(scaleLabelConfig);
    const scale = cfg.enabled ? parseScaleLabel(code, scaleLabelConfig) : null;
    if (scale) {
      set("scalePlu", scale.plu);
      set("unit", "kg");
      set("sku", "");
      setLookup(null);
      setExisting(offers.find((o) => String(o.scale_plu || "") === scale.plu) || null);
      setNotice(
        `Etiqueta de balanza: PLU ${scale.plu}${scale.kg ? ` · ${scale.kg} kg` : ""}. Cargá el precio por kilo.`
      );
      return;
    }
    set("sku", code.slice(0, 64));
    set("scalePlu", "");
    checkExisting(code);
    if (isValidGtin(code)) void runLookup(code);
    else setNotice("Código cargado. Si es un EAN de paquete, revisá los datos.");
  }

  async function stopScan() {
    stopRef.current = true;
    setScanning(false);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) (videoRef.current as any).srcObject = null;
  }

  /** Mensaje accionable según por qué falló getUserMedia (helper compartido
   *  con el Mostrador y el editor de SKU): cada causa tiene una salida distinta. */
  async function startScan() {
    const Detector = (window as any).BarcodeDetector;
    if (!Detector) {
      setError("Este navegador no escanea códigos con la cámara. Escribí el SKU o fotografiá la etiqueta.");
      return;
    }
    if (!cameraAvailable()) {
      setError("Este navegador no da acceso a la cámara (o el sitio no es HTTPS). Usá 📷 Foto etiqueta o escribí el SKU.");
      return;
    }
    setError("");
    setNotice("");
    stopRef.current = false;
    setScanning(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" }, audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) { await stopScan(); return; }
      (video as any).srcObject = stream;
      await video.play().catch(() => {});
      const detector = new Detector({
        formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"],
      });
      while (!stopRef.current) {
        let codes: any[] = [];
        try {
          codes = await detector.detect(video);
        } catch {
          break;
        }
        const raw = String(codes?.[0]?.rawValue || "").trim();
        if (raw) {
          await stopScan();
          handleCode(raw);
          return;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch (err) {
      console.warn("[quick-capture] cámara no abrió", (err as { name?: string })?.name, err);
      if (!stopRef.current) setError(cameraError(err));
      await stopScan();
    }
  }

  async function uploadPhoto(file: File): Promise<string> {
    const form = new FormData();
    form.append("file", file);
    form.append("folder", "offers");
    const res = await fetch("/api/vendor/upload", { method: "POST", body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.url) throw new Error(data?.error || "No se pudo subir la foto");
    return String(data.url);
  }

  async function handleProductPhoto(file: File | null) {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const url = await uploadPhoto(file);
      set("imageUrl", url);
      set("remotePhoto", "");
      setNotice("Foto lista. Revisá nombre y precio antes de guardar.");
      // La misma foto sirve para leer la etiqueta (OCR). Si falla, el alta sigue.
      setLabelBusy(true);
      try {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/vendor/products/label-extract", { method: "POST", body: form });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setNotice(data?.error || "Foto guardada. Cargá los datos a mano.");
        } else if (data?.label) {
          const f = data.label as ProductLabelFields;
          setLabel(f);
          // Construir el nombre completo: Marca + Producto + Presentación
          const parts = [f.brand, f.product_name, f.presentation].filter(Boolean);
          const fullName = parts.join(" ").trim();
          setDraft((d) => ({
            ...d,
            name: d.name.trim() || fullName || "",
            price: d.price.trim() || (f.price != null ? String(f.price) : ""),
            sku: d.sku.trim() || f.code || "",
            description: d.description.trim() || f.description || f.size || "",
          }));
          if (f.code && isValidGtin(f.code)) void runLookup(f.code);
          checkExisting(f.code || "");
          setNotice("Datos leídos de la etiqueta: revisalos antes de guardar.");
        }
      } catch {
        setNotice("Foto guardada. El OCR no respondió: cargá los datos a mano.");
      } finally {
        setLabelBusy(false);
      }
    } catch (e: any) {
      setError(e?.message || "No se pudo subir la foto");
    } finally {
      setBusy(false);
    }
  }

  async function saveNew() {
    if (!draft.name.trim()) {
      setError("Poné el nombre del producto antes de guardar.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const price = draft.price.trim() === "" ? 0 : Number(draft.price.replace(",", "."));
      if (!Number.isFinite(price) || price < 0) {
        setError("El precio no es válido (usá números, ej: 1500,50).");
        return;
      }
      const payload: Record<string, unknown> = {
        name: draft.name.trim(),
        price,
        category: draft.category || categories[0]?.name || "otros",
        description: draft.description.trim(),
        sku: draft.sku.trim() || undefined,
        scale_plu: draft.scalePlu.trim() || undefined,
        image_url: draft.imageUrl.trim() || draft.remotePhoto.trim() || undefined,
        unit: draft.unit,
      };
      if (draft.cost.trim() && canEditCost) payload.cost_last = Number(draft.cost.replace(",", "."));
      if (draft.stock.trim()) {
        payload.stock = Number(draft.stock.replace(",", "."));
        payload.stock_control = true;
      }
      if (draft.packSize.trim()) payload.pack_size = Number(draft.packSize);

      if (draft.editingId) {
        // Editar producto existente.
        const res = await fetch(`/api/vendor/offers/${encodeURIComponent(draft.editingId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data?.error || "No se pudo guardar el producto");
          return;
        }
        setSaved((s) => [draft.name.trim(), ...s].slice(0, 8));
        setDraft({ ...EMPTY, category: draft.category });
        clearDraft(vendorId, "quick-capture");
        setLookup(null);
        setLabel(null);
        setExisting(null);
        setNotice(`"${draft.name.trim()}" editado ✓`);
        onChanged();
      } else {
        // Crear producto nuevo.
        const res = await fetch("/api/vendor/offers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data?.error || "No se pudo guardar el producto");
          return;
        }
        setSaved((s) => [draft.name.trim(), ...s].slice(0, 8));
        setDraft({ ...EMPTY, category: draft.category });
        clearDraft(vendorId, "quick-capture");
        setLookup(null);
        setLabel(null);
        setExisting(null);
        setNotice(`"${draft.name.trim()}" guardado ✓ · Seguí con el próximo.`);
        onChanged();
      }
    } catch {
      setError("Sin conexión: no se guardó. Revisalo y probá de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  async function attachPhoto(product: DBProduct, file: File | null) {
    if (!file) return;
    setPhotoBusy(true);
    setError("");
    try {
      const url = await uploadPhoto(file);
      const res = await fetch(`/api/vendor/offers/${encodeURIComponent(product.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_url: url }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "No se pudo guardar la foto");
      setDonePhotos((d) => [...d, product.id]);
      setPhotoFor(null);
      setNotice(`Foto agregada a ${product.name} ✓`);
      onChanged();
    } catch (e: any) {
      setError(e?.message || "No se pudo guardar la foto");
    } finally {
      setPhotoBusy(false);
    }
  }

  return (
    <div className="space-y-4 max-w-3xl">
      <div>
        <h2 className="text-lg font-semibold">📸 Alta rápida</h2>
        <p className="text-sm text-muted-foreground">
          Cargá productos desde el celular: escaneá el código, fotografiá la etiqueta y revisá antes de guardar.
        </p>
      </div>

      <div className="flex gap-2 border-b border-border">
        <button
          type="button"
          onClick={() => setMode("new")}
          className={`px-3 py-2 text-sm font-medium border-b-2 ${mode === "new" ? "border-primary text-primary" : "border-transparent text-muted-foreground"}`}
        >
          Nuevo producto
        </button>
        <button
          type="button"
          onClick={() => setMode("photos")}
          className={`px-3 py-2 text-sm font-medium border-b-2 ${mode === "photos" ? "border-primary text-primary" : "border-transparent text-muted-foreground"}`}
        >
          Completar fotos ({missing.length})
        </button>
      </div>

      {notice && <p className="rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-sm">{notice}</p>}
      {error && <p className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

      {mode === "new" ? (
        <>
          <Card className="p-4 space-y-3">
            <p className="text-sm font-semibold">1. Capturá el producto</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Button type="button" variant="outline" onClick={startScan} className="min-h-11">
                <ScanLine className="h-4 w-4 mr-2" /> Escanear código
              </Button>
              <Button type="button" variant="outline" onClick={() => document.getElementById("qc-sku")?.focus()} className="min-h-11">
                ⌨️ Escribir SKU
              </Button>
              <Button type="button" variant="outline" onClick={() => document.getElementById("qc-photo-camera")?.click()} disabled={busy} className="min-h-11">
                📷 Foto etiqueta
              </Button>
              <input
                id="qc-photo-camera"
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0] || null; e.target.value = ""; if (f) void handleProductPhoto(f); }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              iPhone: si el escáner no abre, escribí el SKU o sacá la foto de la etiqueta.
            </p>
            <div>
              <p className="text-sm font-medium">Foto del producto (opcional)</p>
              <PhotoPicker
                onFile={handleProductPhoto}
                disabled={busy}
                className="mt-1"
                cameraLabel="📷 Sacar foto"
                galleryLabel="🖼️ Elegir foto"
              />
              <p className="text-xs text-muted-foreground mt-1">
                También lee el código y el precio si están impresos en la etiqueta. Nada se guarda sin que lo revises.
              </p>
              {labelBusy && <p className="text-xs text-muted-foreground mt-1">Leyendo la etiqueta…</p>}
              {draft.imageUrl && (
                <p className="text-xs text-primary mt-1">Foto lista ✓</p>
              )}
            </div>
          </Card>

          {(lookup || label) && (
            <Card className="p-4 space-y-2 border-primary/40">
              <p className="text-sm font-semibold">Datos encontrados (revisalos)</p>
              {lookup && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">
                    <strong>{lookup.name}</strong>{lookup.brand ? ` · ${lookup.brand}` : ""}
                    <span className="block text-[11px] text-muted-foreground">
                      Código {lookup.code} · fuente {lookup.source === "cache" ? "caché" : "Open Food Facts (ODbL)"}
                    </span>
                  </span>
                  <Button type="button" size="sm" variant="outline" onClick={applyLookupData}>Usar nombre</Button>
                  {lookup.image_url && (
                    <Button type="button" size="sm" variant="outline" onClick={applyLookupPhoto}>Usar foto</Button>
                  )}
                </div>
              )}
              {label && (
                <p className="text-xs text-muted-foreground">
                  Etiqueta: {[label.brand, label.product_name, label.presentation].filter(Boolean).join(" ").trim() || "sin nombre"}
                  {label.code ? ` · código ${label.code}` : ""}
                  {label.size ? ` · ${label.size}` : ""}
                  {label.price != null ? ` · precio impreso $${label.price}` : ""}
                  {label.confidence > 0 ? ` · confianza ${Math.round(label.confidence * 100)}%` : ""}
                </p>
              )}
            </Card>
          )}

          {existing && (
            <Card className="p-4 space-y-2 border-primary/40 bg-primary/5">
              <p className="text-sm font-medium">
                ⚠️ Ya tenés un producto con este código:{" "}
                <strong>{existing.name}</strong>
              </p>
              <div className="flex flex-wrap items-start gap-3">
                {existing.image_url ? (
                  <img src={existing.image_url} alt="" className="w-20 h-20 rounded-lg object-cover flex-shrink-0" />
                ) : (
                  <div className="w-20 h-20 rounded-lg bg-muted flex items-center justify-center flex-shrink-0">
                    <Package className="h-8 w-8 text-muted-foreground" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{existing.name}</p>
                  {existing.sku && <p className="text-[11px] text-muted-foreground">SKU: {existing.sku}</p>}
                  <p className="text-sm text-foreground">
                    {existing.price != null ? `$${Number(existing.price).toLocaleString("es-AR")}` : "Sin precio"}
                    {existing.category ? ` · ${existing.category}` : ""}
                    {existing.unit === "kg" ? ` · kg` : ""}
                    {existing.stock != null ? ` · Stock: ${existing.stock}` : ""}
                  </p>
                  {existing.description && (
                    <p className="text-[11px] text-muted-foreground line-clamp-2">{existing.description}</p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 mt-3">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => editExistingProduct(existing)}
                >
                  ✏️ Editar este producto
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setMode("photos");
                    setPhotoFor(existing.id);
                    setExisting(null);
                  }}
                >
                  📷 Completar foto
                </Button>
              </div>
            </Card>
          )}

          <Card className="p-4 space-y-3">
            <p className="text-sm font-semibold">2. Revisá y guardá</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="qc-name">Nombre *</Label>
                <Input id="qc-name" value={draft.name} onChange={(e) => set("name", e.target.value)} placeholder="Ej: Nueces peladas 500 g" />
              </div>
              <div>
                <Label htmlFor="qc-price">Precio ($)</Label>
                <Input id="qc-price" inputMode="decimal" value={draft.price} onChange={(e) => set("price", e.target.value)} placeholder="Vacío = pausado" />
              </div>
              <div>
                <Label htmlFor="qc-sku">SKU / código de barras</Label>
                <Input id="qc-sku" value={draft.sku} onChange={(e) => set("sku", e.target.value)} placeholder="Ej: 7791234567890" />
              </div>
              <div>
                <Label htmlFor="qc-cat">Categoría</Label>
                <select
                  id="qc-cat"
                  value={draft.category}
                  onChange={(e) => set("category", e.target.value)}
                  className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="">Sin categoría</option>
                  {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="qc-unit">Unidad</Label>
                <select
                  id="qc-unit"
                  value={draft.unit}
                  onChange={(e) => set("unit", e.target.value as Draft["unit"])}
                  className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="unidad">Unidad</option>
                  <option value="kg">Por kilo</option>
                </select>
              </div>
              {draft.unit === "kg" && (
                <div>
                  <Label htmlFor="qc-plu">PLU de balanza</Label>
                  <Input id="qc-plu" value={draft.scalePlu} onChange={(e) => set("scalePlu", e.target.value)} placeholder="Ej: 123" />
                </div>
              )}
              <div>
                <Label htmlFor="qc-stock">Stock (opcional)</Label>
                <Input id="qc-stock" inputMode="decimal" value={draft.stock} onChange={(e) => set("stock", e.target.value)} placeholder="Vacío = sin control" />
              </div>
              <div>
                <Label htmlFor="qc-pack">Pack (opcional)</Label>
                <Input id="qc-pack" inputMode="numeric" value={draft.packSize} onChange={(e) => set("packSize", e.target.value)} placeholder="Ej: 6" />
              </div>
              {canEditCost && (
                <div>
                  <Label htmlFor="qc-cost">Costo ($)</Label>
                  <Input id="qc-cost" inputMode="decimal" value={draft.cost} onChange={(e) => set("cost", e.target.value)} placeholder="Vacío = sin costo" />
                </div>
              )}
            </div>
            <div>
              <Label htmlFor="qc-desc">Descripción</Label>
              <Textarea id="qc-desc" value={draft.description} onChange={(e) => set("description", e.target.value)} rows={2} />
            </div>
            <Button type="button" onClick={saveNew} disabled={busy} className="w-full min-h-11">
              {busy ? "Guardando…" : draft.editingId ? "Guardar cambios" : "Guardar y seguir con el próximo"}
            </Button>
          </Card>

          {saved.length > 0 && (
            <Card className="p-4">
              <p className="text-sm font-semibold mb-2">Guardados en esta sesión ({saved.length})</p>
              <div className="flex flex-wrap gap-2">
                {saved.map((n, i) => (
                  <span key={`${n}-${i}`} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs">
                    <Check className="h-3 w-3" /> {n}
                  </span>
                ))}
              </div>
            </Card>
          )}
        </>
      ) : (
        <>
          <Card className="p-4 space-y-3">
            <p className="text-sm font-semibold">
              Productos sin foto ({missing.length})
            </p>
            <p className="text-xs text-muted-foreground">
              Elegí un producto, sacale foto y seguimos con el próximo. Las fotos se suben a tu tienda al instante.
            </p>
            {activeProduct && (
              <div className="rounded-xl border border-primary/40 bg-primary/5 p-3 space-y-2">
                <p className="text-sm font-medium">Foto para: {activeProduct.name}</p>
                <PhotoPicker
                  onFile={(f) => attachPhoto(activeProduct, f)}
                  disabled={photoBusy}
                  cameraLabel="📷 Sacar foto"
                  galleryLabel="🖼️ Elegir foto"
                />
                {photoBusy && <p className="text-xs text-muted-foreground">Guardando foto…</p>}
                <Button type="button" size="sm" variant="ghost" onClick={() => setPhotoFor(null)}>Cancelar</Button>
              </div>
            )}
            {missing.length === 0 ? (
              <p className="text-sm text-muted-foreground">¡Todos tus productos tienen foto! 🎉</p>
            ) : (
              <div className="space-y-2 max-h-[50vh] overflow-y-auto">
                {missing.map((o) => {
                  const done = donePhotos.includes(o.id);
                  return (
                    <div key={o.id} className="flex items-center gap-2 rounded-xl border border-border p-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{o.name}</p>
                        <p className="truncate text-[11px] text-muted-foreground">{o.sku || "sin SKU"}</p>
                      </div>
                      {done ? (
                        <span className="inline-flex items-center gap-1 text-xs text-primary"><Check className="h-4 w-4" /> Listo</span>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => { setPhotoFor(o.id); setError(""); }}
                        >
                          <Camera className="h-4 w-4 mr-1" /> Foto
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </>
      )}

      {scanning && (
        <div className="fixed inset-0 z-[80] bg-black/85 flex flex-col items-center justify-center gap-4 p-4" onClick={stopScan}>
          <p className="text-white text-sm font-medium">Apuntá al código de barras</p>
          <video ref={videoRef} playsInline muted className="w-full max-w-sm rounded-xl bg-black aspect-[3/4] object-cover" />
          <Button type="button" variant="outline" onClick={stopScan}>Cancelar</Button>
        </div>
      )}
    </div>
  );
}
