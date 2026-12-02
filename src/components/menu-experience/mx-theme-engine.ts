/**
 * MENU EXPERIENCE — theme engine. SCOPED a `.mx-root`. NUNCA `:root`.
 * Sólo variables CSS seguras; sin inyectar HTML/CSS arbitrario.
 */
import type { CSSProperties } from "react";
import type { MxTheme, MxTemplate, MxCardStyle } from "@/lib/menu-experience";

export function mxRootStyle(theme: MxTheme, template: MxTemplate, cardStyle: MxCardStyle): CSSProperties {
  const vars: Record<string, string> = {
    "--mx-primary": theme.primary,
    "--mx-accent": theme.accent,
    "--mx-background": theme.background,
    "--mx-surface": theme.surface,
    "--mx-text": theme.text,
    "--mx-muted": theme.muted,
    "--mx-radius": theme.radius,
    "--mx-shadow": theme.shadow,
    "--mx-font-display": theme.fontDisplay ? `'${theme.fontDisplay}', var(--font-display), Georgia, serif` : "var(--font-display), Georgia, serif",
    "--mx-font-body": theme.fontBody ? `'${theme.fontBody}', var(--font-sans), system-ui, sans-serif` : "var(--font-sans), system-ui, sans-serif",
  };
  return { ...(vars as CSSProperties), ["--mx-template" as never]: template, ["--mx-card-style" as never]: cardStyle };
}

export function mxRootProps(theme: MxTheme, template: MxTemplate, cardStyle: MxCardStyle, density: string) {
  return {
    className: `mx-root mx-template-${template} mx-card-${cardStyle} mx-density-${density} mx-mode-${theme.mode}`,
    style: mxRootStyle(theme, template, cardStyle),
    "data-template": template,
    "data-card-style": cardStyle,
    "data-density": density,
    "data-mx-mode": theme.mode,
  };
}
