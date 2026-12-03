/** MENU EXPERIENCE root. `.mx-root` scoped tokens. */
import type { ReactNode, CSSProperties } from "react";
import { mxRootProps } from "./mx-theme-engine";
import type { MxTheme, MxTemplate, MxCardStyle, MxDensity } from "@/lib/menu-experience";

export function MxRoot({
  theme, template, cardStyle, density, children, style, className,
}: {
  theme: MxTheme; template: MxTemplate; cardStyle: MxCardStyle; density: MxDensity; children: ReactNode; style?: CSSProperties; className?: string;
}) {
  const props = mxRootProps(theme, template, cardStyle, density);
  return <div {...props} className={`${props.className}${className ? ` ${className}` : ""}`} style={{ ...props.style, ...style }}>{children}</div>;
}
