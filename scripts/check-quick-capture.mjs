/**
 * Verificación estática de la "Alta rápida" (carga express desde el celular).
 * Corre con: node scripts/check-quick-capture.mjs
 *
 * Invariantes: el flujo vive en el menú Catálogo, reutiliza los endpoints
 * existentes de productos/fotos, no publica sin revisión y no inventa precios.
 */
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const files = {
  component: read("src/components/vendor/quick-capture.tsx"),
  sidebar: read("src/components/vendor/vendor-sidebar.tsx"),
  dashboard: read("src/app/vendor/dashboard/page.tsx"),
  route: read("src/app/api/vendor/products/label-extract/route.ts"),
  label: read("src/lib/product-label-extract.ts"),
  vision: read("src/lib/invoice-extract.ts"),
  camera: read("src/lib/camera-error.ts"),
  mostrador: read("src/components/vendor/mostrador.tsx"),
  skuForm: read("src/components/dashboard/shared.tsx"),
};

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`, extra ?? "");
  }
};
const has = (key, text) => files[key].includes(text);

// --- El ítem NEW del menú izquierdo, dentro de Catálogo ---
check("sidebar: tab quick en el tipo", has("sidebar", '"quick"'));
check("sidebar: grupo Catálogo (servicios/híbridos)", has("sidebar", 'label="Alta rápida"'));
check("sidebar: ícono de cámara", has("sidebar", "icon={Camera}"));
check("sidebar: acceso del riel", has("sidebar", 'tab: "quick", label: "Alta"'));
check("dashboard: tab válido", has("dashboard", '"menu", "quick"'));
check("dashboard: título", has("dashboard", 'tab === "quick" ? "Alta rápida"'));
check("dashboard: render rama servicios", has("dashboard", '<TabErrorBoundary tab="quick">'));
check("dashboard: acceso en el sheet Más", has("dashboard", "setTab(\"quick\")"));

// --- Flujo de captura ---
check("componente: dos modos", has("component", '"new" | "photos"'));
check("componente: escáner de cámara real", has("component", "BarcodeDetector"));
check("componente: cámara trasera", has("component", 'facingMode: "environment"'));
check("componente: selector de foto con capture", has("component", "<PhotoPicker") && has("component", "handleProductPhoto"));
check("componente: atajo cámara directo a la etiqueta", has("component", 'id="qc-photo-camera"') && has("component", 'capture="environment"'));
check("componente: la foto es opcional", has("component", "Foto del producto (opcional)"));
check("componente: sube por /api/vendor/upload", has("component", '"/api/vendor/upload"'));
check("componente: guarda por POST offers", has("component", 'fetch("/api/vendor/offers"'));
check("componente: completa foto por PATCH offers", has("component", '`/api/vendor/offers/${encodeURIComponent(product.id)}`'));
check("componente: lookup de código existente", has("component", "/api/vendor/barcode-lookup?code="));
check("componente: OCR de etiqueta", has("component", '"/api/vendor/products/label-extract"'));
check("componente: anti-duplicados por SKU", has("component", "Ya tenés un producto con este código"));
check("componente: tarjeta producto existente con datos", has("component", "SKU:") && has("component", "Editar este producto") && has("component", "Completar foto"));
check("componente: función editar producto existente", has("component", "editExistingProduct") && has("component", "editingId"));
check("componente: guarda por PATCH al existente", has("component", "`/api/vendor/offers/${encodeURIComponent(draft.editingId)}`"));
check("componente: botón guardar cambios al editar", has("component", 'draft.editingId ? "Guardar cambios"'));
// --- Cámara: cada causa tiene una salida, no un "revisá el permiso" genérico ---
check("cámara: helper compartido", has("camera", "export function cameraError(") && has("camera", "export function cameraAvailable("));
check("cámara: permiso denegado", has("camera", '"NotAllowedError"') && has("camera", "candado"));
check("cámara: cámara en uso", has("camera", '"NotReadableError"'));
check("cámara: sin cámara", has("camera", '"NotFoundError"'));
check("cámara: navegador no expone mediaDevices / sitio no HTTPS", has("camera", "navigator.mediaDevices") && has("component", "no es HTTPS"));
check("cámara: nunca deja sin salida (foto/manual)", has("camera", "fallback"));
check("alta rápida usa el helper", has("component", 'cameraError(err') && has("component", "cameraAvailable()"));
check("mostrador usa el helper", has("mostrador", "cameraError(err") && has("mostrador", "cameraAvailable()"));
check("editor de SKU usa el helper", has("skuForm", "cameraError(err") && has("skuForm", "cameraAvailable()"));
check("componente: etiquetas de balanza", has("component", "parseScaleLabel(code, scaleLabelConfig)"));
check("componente: borrador 24h", has("component", 'loadDraft<Partial<Draft>>(vendorId, "quick-capture")'));
check("componente: confirma la foto subida", has("component", "Foto lista ✓"));

// --- Reglas de negocio ---
check("componente: precio vacío = borrador", has("component", 'draft.price.trim() === "" ? 0'));
check("componente: valida precio numérico", has("component", "El precio no es válido"));
check("componente: costo solo con permiso", has("component", "canEditCost"));
check("label: no inventa precio", has("label", "NO calcules ni sugieras un precio de venta"));
check("label: no inventa dígitos", has("label", "No inventes dígitos"));
check("label: usa los proveedores ya configurados", has("label", 'readImageJson(buffer, mimeType, PROMPT, "lab")'));
// --- OCR con marca + producto + presentación ---
check("label: campo brand en el tipo", has("label", "brand: string | null;"));
check("label: campo product_name en el tipo", has("label", "product_name: string | null;"));
check("label: campo presentation en el tipo", has("label", "presentation: string | null;"));
check("label: campo description completo", has("label", "description: string | null;"));
check("label: prompt pide marca por separado", has("label", "- brand: marca impresa en la etiqueta"));
check("label: prompt pide producto sin marca", has("label", "- product_name: nombre del producto SIN la marca"));
check("label: prompt pide presentación", has("label", "- presentation: presentación / contenido neto"));
check("label: prompt pide descripción completa", has("label", "- description: descripción completa de la etiqueta"));
check("componente: construye nombre completo", has("component", 'parts.join(" ").trim()'));
check("componente: muestra nombre en etiqueta", has("component", '[label.brand, label.product_name, label.presentation].filter(Boolean).join(" ").trim()'));
check("visión: helper genérico exportado", has("vision", "export async function readImageJson("));
check("visión: facturas siguen con su prompt", has("vision", "callGemini(provider, buffer, mimeType)"));

// --- Endpoint ---
check("route: autoriza por vendor (incluye preview)", has("route", "getVendorByRequest(request)"));
check("route: límite de 5 MB", has("route", "5 * 1024 * 1024"));
check("route: falla suave sin proveedor de IA", has("route", "El OCR no está configurado"));

console.log(failures === 0 ? "\n✓ check-quick-capture: todo OK" : `\n✗ ${failures} falla(s)`);
process.exit(failures === 0 ? 0 : 1);
