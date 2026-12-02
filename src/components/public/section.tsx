import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { SectionHeading } from "@/components/home/section-heading";

/**
 * Contenedor de sección del sitio público (solo presentación).
 * Unifica ritmo vertical, scroll-margin de anclas y el cabecera de sección,
 * para que las páginas públicas repitan exactamente el mismo patrón.
 *
 * `band` pinta la sección sobre superficie blanca (corta la extensión del
 * fondo lavanda). No toca datos ni lógica: los hijos se renderizan tal cual.
 */
export function Section({
  id,
  icon,
  eyebrow,
  title,
  description,
  count,
  live,
  rightSlot,
  band = false,
  busy = false,
  children,
}: {
  id?: string;
  icon?: LucideIcon;
  eyebrow?: string;
  title: string;
  description?: string;
  count?: number;
  live?: boolean;
  rightSlot?: ReactNode;
  /** Pinta la sección sobre superficie blanca. */
  band?: boolean;
  /** Muestra la sección como cargando (aria-busy). */
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <section id={id} className={band ? "pv2-band" : undefined} aria-busy={busy || undefined}>
      <div className="pv2-section-inner">
        <SectionHeading
          icon={icon}
          eyebrow={eyebrow}
          title={title}
          description={description}
          count={count}
          live={live}
          rightSlot={rightSlot}
        />
        {children}
      </div>
    </section>
  );
}
