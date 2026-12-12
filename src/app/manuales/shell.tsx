import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/brand/logo";
import { Captura } from "./captura";

export { Captura };

export type ManualTocItem = { id: string; label: string };
export type ManualNextLink = { href: string; label: string };

/**
 * Shell común de las páginas de manuales: encabezado con logo y vuelta al
 * índice, título, intro, índice de secciones (anclas) y pie con enlaces.
 * Server component: sin estado, solo estructura.
 */
export function ManualShell({
  title,
  intro,
  toc,
  nextLinks,
  children,
}: {
  title: string;
  intro: ReactNode;
  toc?: ManualTocItem[];
  nextLinks?: ManualNextLink[];
  children: ReactNode;
}) {
  return (
    <main className="container mx-auto px-4 py-12 max-w-3xl">
      <div className="flex items-center gap-3 mb-2">
        <Logo markClassName="h-9 w-9 text-primary" />
        <h1 className="font-display text-2xl font-semibold">{title}</h1>
      </div>
      <p className="mb-2">
        <Link href="/manuales" className="text-primary text-sm font-medium">
          ← Todos los manuales
        </Link>
      </p>
      <p className="text-muted-foreground mb-6 text-sm">{intro}</p>

      {toc && toc.length > 1 ? (
        <nav
          aria-label="Contenido de este manual"
          className="mb-8 rounded-2xl border border-border bg-muted/30 px-4 py-3"
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
            En este manual
          </p>
          <ul className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
            {toc.map((t) => (
              <li key={t.id}>
                <a href={`#${t.id}`} className="text-primary hover:underline">
                  {t.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      <section className="space-y-10 text-sm leading-relaxed text-foreground">
        {children}
      </section>

      {nextLinks && nextLinks.length > 0 ? (
        <div className="border-t border-border pt-6 mt-10">
          <p className="text-muted-foreground text-sm">
            Seguí con:{" "}
            {nextLinks.map((l, i) => (
              <span key={l.href}>
                {i > 0 ? " · " : ""}
                <Link href={l.href} className="text-primary font-medium">
                  {l.label}
                </Link>
              </span>
            ))}
            .
          </p>
        </div>
      ) : null}
    </main>
  );
}

export function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div id={id} className="scroll-mt-24">
      <h2 className="font-display text-lg font-semibold mb-3">{title}</h2>
      {children}
    </div>
  );
}

export function SubTitle({ children }: { children: ReactNode }) {
  return <h3 className="font-medium mb-2 mt-4">{children}</h3>;
}

export function P({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={`mb-3 ${className ?? ""}`}>{children}</p>;
}

export function B({ children }: { children: ReactNode }) {
  return <span className="font-medium">{children}</span>;
}

export function List({ children }: { children: ReactNode }) {
  return <ul className="list-disc list-inside space-y-1 text-muted-foreground mb-3">{children}</ul>;
}

export function Li({ children }: { children: ReactNode }) {
  return <li>{children}</li>;
}
