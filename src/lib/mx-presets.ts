/**
 * Four distinct, readable Menu Experience templates.
 * Client-safe; no commercial or catalog behavior is changed here.
 */
import type { MxCardStyle, MxDensity, MxTemplate } from "@/lib/menu-experience";

export type MxPreset = {
  template: MxTemplate;
  cardStyle: MxCardStyle;
  density: MxDensity;
  suggested?: {
    hero?: { title?: string; subtitle?: string; cta?: string; overlay?: number; align?: "left" | "center" };
    theme?: { mode?: "light" | "dark" | "brand"; radius?: string };
    orderingMethods?: { pickup?: boolean; delivery?: boolean; mesa?: boolean; mostrador?: boolean };
  };
};

export const MX_PRESETS: Record<MxTemplate, MxPreset> = {
  "immersive-hybrid": {
    template: "immersive-hybrid",
    cardStyle: "overlay",
    density: "comfortable",
    suggested: { hero: { cta: "Ver el menú", overlay: 0.45 } },
  },
  editorial: {
    template: "editorial",
    cardStyle: "stacked",
    density: "comfortable",
    suggested: { hero: { align: "left" }, theme: { radius: "8px" } },
  },
  minimal: {
    template: "minimal",
    cardStyle: "minimal",
    density: "comfortable",
    suggested: { theme: { mode: "light", radius: "8px" } },
  },
  "fast-kitchen": {
    template: "fast-kitchen",
    cardStyle: "split",
    density: "compact",
  },
};

export function mxPresetFor(template: MxTemplate): MxPreset {
  return MX_PRESETS[template] ?? MX_PRESETS["immersive-hybrid"];
}
