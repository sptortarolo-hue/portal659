import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/brand/logo";
import { LEGAL } from "@/lib/legal";

/**
 * Shell común de las páginas legales (/terminos, /cookies, /arrepentimiento,
 * /baja-servicio, /defensa-al-consumidor, /privacidad).
 *
 * Mismo esqueleto que ya tenía /privacidad (Logo + título + secciones) para
 * que no se note el parchado: las legalidades conviven con el resto del sitio.
 * La fecha de "última actualización" sale de LEGAL (fija, no dinámica).
 */
export function LegalPage({
  title,
  intro,
  children,
  /** Aviso de borrador: hasta que un abogado revise los textos. */
  draft,
}: {
  title: string;
  intro?: ReactNode;
  children: ReactNode;
  draft?: boolean;
}) {
  return (
    <main className="container mx-auto px-4 py-12 max-w-3xl">
      <div className="flex items-center gap-3 mb-6">
        <Logo markClassName="h-9 w-9 text-primary" />
        <h1 className="font-display text-2xl font-semibold">{title}</h1>
      </div>
      <p className="text-muted-foreground mb-8">
        Última actualización: {LEGAL.lastUpdate}
      </p>

      {draft && (
        <div className="mb-8 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <strong>Borrador en revisión.</strong> Estos textos se están revisando con un profesional. Si algo
          no coincide con lo que viviste, escribinos a{" "}
          <a href={`mailto:${LEGAL.contact.email}`} className="underline">
            {LEGAL.contact.email}
          </a>{" "}
          y lo corregimos.
        </div>
      )}

      {intro && <div className="mb-8 text-sm leading-relaxed text-foreground">{intro}</div>}

      <section className="space-y-6 text-sm leading-relaxed text-foreground">{children}</section>

      <nav className="mt-12 border-t border-border pt-6 text-xs text-muted-foreground">
        <p className="mb-2 font-medium text-foreground">Otros temas legales</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Link href="/terminos" className="hover:text-foreground transition-colors">Términos y condiciones</Link>
          <span className="text-border">·</span>
          <Link href="/privacidad" className="hover:text-foreground transition-colors">Privacidad</Link>
          <span className="text-border">·</span>
          <Link href="/cookies" className="hover:text-foreground transition-colors">Cookies</Link>
          <span className="text-border">·</span>
          <Link href="/arrepentimiento" className="hover:text-foreground transition-colors">Botón de arrepentimiento</Link>
          <span className="text-border">·</span>
          <Link href="/baja-servicio" className="hover:text-foreground transition-colors">Botón de baja de servicio</Link>
          <span className="text-border">·</span>
          <Link href="/defensa-al-consumidor" className="hover:text-foreground transition-colors">Defensa al consumidor</Link>
          <span className="text-border">·</span>
          <Link href="/eliminar-cuenta" className="hover:text-foreground transition-colors">Eliminar cuenta</Link>
        </div>
      </nav>
    </main>
  );
}

/** Sección con título, reutilizable en todas las páginas legales. */
export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="font-display text-lg font-semibold mb-2">{title}</h2>
      {children}
    </div>
  );
}

/** Lista con viñetas, mismo estilo en todas las páginas legales. */
export function LegalList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc pl-5 mt-2 space-y-1">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}