/**
 * MENU EXPERIENCE presets. Inspirado en mejores apps; sin copiar código.
 * `mx-presets` + `mx.template` + `mx.card` + `mx.density`. Client-safe.
 */
import type { MxCardStyle, MxDensity, MxTemplate } from "@/lib/menu-experience";

export type MxPreset = {
  template: MxTemplate;
  cardStyle: MxCardStyle;
  density: MxDensity;
  /** Pequeños cambios sugeridos; el comercio puede ajustar. */
  suggested?: {
    hero?: { title?: string; subtitle?: string; cta?: string; overlay?: number; align?: "left" | "center" };
    theme?: { mode?: "light" | "dark" | "brand"; radius?: string };
    orderingMethods?: { pickup?: boolean; delivery?: boolean; mesa?: boolean; mostrador?: boolean };
  };
};

export const MX_PRESETS: Record<MxTemplate, MxPreset> = {
  "immersive-hybrid": { template: "immersive-hybrid", cardStyle: "overlay", density: "comfortable", suggested: { hero: { cta: "Ver el menú", overlay: 0.45 } } },
  cinematic: { template: "cinematic", cardStyle: "overlay", density: "comfortable", suggested: { hero: { overlay: 0.5 }, theme: { mode: "dark" } } },
  editorial: { template: "editorial", cardStyle: "stacked", density: "comfortable", suggested: { hero: { align: "left" }, theme: { radius: "8px" } } },
  minimal: { template: "minimal", cardStyle: "minimal", density: "comfortable", suggested: { theme: { mode: "light", radius: "8px" } } },
  bold: { template: "bold", cardStyle: "overlay", density: "compact", suggested: { theme: { radius: "20px" } } },
  // Nuevas (estilo mercado, no código copiado)
  "tasting-menu": { template: "tasting-menu", cardStyle: "stacked", density: "comfortable", suggested: { hero: { cta: "Reservar / pedir" }, theme: { mode: "light" } } },
  "fast-kitchen": { template: "fast-kitchen", cardStyle: "split", density: "compact", suggested: { orderingMethods: { pickup: true, delivery: true, mesa: true } } },
  "mesa-qr": { template: "mesa-qr", cardStyle: "minimal", density: "comfortable", suggested: { hero: { cta: "Pedir en mesa" }, orderingMethods: { pickup: true, delivery: false, mesa: true, mostrador: true } } },
  "night-lounge": { template: "night-lounge", cardStyle: "overlay", density: "comfortable", suggested: { hero: { overlay: 0.55 }, theme: { mode: "dark" } } },
  "color-pop": { template: "color-pop", cardStyle: "overlay", density: "comfortable", suggested: { theme: { mode: "brand", radius: "20px" } } },
  "clean-grid": { template: "clean-grid", cardStyle: "minimal", density: "comfortable", suggested: { theme: { mode: "light", radius: "12px" } } },
};

export function mxPresetFor(template: MxTemplate): MxPreset {
  return MX_PRESETS[template] ?? MX_PRESETS["immersive-hybrid"];
}
