import type { Metadata } from "next";
import Link from "next/link";
import { LegalList, LegalPage, LegalSection } from "@/components/legal/legal-page";
import { COOKIE_INVENTORY, LEGAL, LOCAL_STORAGE_INVENTORY, PROCESSORS } from "@/lib/legal";
import { CookieConsentButton } from "@/components/legal/cookie-consent-button";

export const metadata: Metadata = {
  title: "Política de Cookies | Portal 659",
  description:
    "Qué cookies usa Portal 659, para qué sirve cada una, cuánto duran y cómo cambiarlas o borrarlas.",
  alternates: { canonical: "/cookies" },
};

const CATEGORY_LABEL: Record<string, string> = {
  necesaria: "Necesaria",
  analitica: "Analítica (opcional)",
  preferencia: "Preferencia",
};

export default function CookiesPage() {
  return (
    <LegalPage
      title="Política de Cookies"
      draft
      intro={
        <>
          <p>
            Las cookies son archivos chiquitos que el navegador guarda cuando visitás un sitio y que después
            vuelve a enviar. Acá te contamos <strong>cuáles usamos y para qué</strong>, sin letra chica: la
            lista de abajo es la real, cookie por cookie.
          </p>
        </>
      }
    >
      <LegalSection title="1. Resumen: no usamos cookies de terceros para rastrearte">
        <p>
          {LEGAL.site} <strong>no tiene</strong> cookies de publicidad ni de redes sociales (no hay pixel de
          Facebook ni de Google Ads). Las cookies del sitio son propias y se usan para que funcione la sesión,
          recuerde tus preferencias y —solo si vos lo aceptás— para medir de forma anónima cuánta gente
          visita el sitio.
        </p>
        <p className="mt-2">
          Cuando usás una función que depende de un tercero (entrar con Google, pagar con Mercado Pago o
          Stripe, recibir notificaciones push), <strong>ese</strong> servicio puede guardar sus propias cookies
          o datos según sus políticas. No las controlamos.
        </p>
      </LegalSection>

      <LegalSection title="2. Cookies que usa este sitio">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className="py-2 pr-3 font-semibold">Cookie</th>
                <th className="py-2 pr-3 font-semibold">Para qué sirve</th>
                <th className="py-2 pr-3 font-semibold">Duración</th>
                <th className="py-2 font-semibold">Tipo</th>
              </tr>
            </thead>
            <tbody>
              {COOKIE_INVENTORY.map((c) => (
                <tr key={c.name} className="border-b border-border/60 align-top">
                  <td className="py-2 pr-3 font-mono whitespace-nowrap">{c.name}</td>
                  <td className="py-2 pr-3">{c.purpose}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">{c.duration}</td>
                  <td className="py-2">{CATEGORY_LABEL[c.category] ?? c.category}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3">
          Las cookies de tipo <strong>Analítica</strong> son las únicas opcionales: si elegís "Solo
          necesarias", el sitio funciona igual, solo dejamos de medir visitas.
        </p>
      </LegalSection>

      <LegalSection title="3. Almacenamiento local (no son cookies, pero guardan datos)">
        <p>
          Además de cookies, el navegador guarda información en el <em>almacenamiento local</em> del sitio. No
          se envía al servidor en cada visita (solo cuando el sitio lo pide) y sirve para que no pierdas tu
          carrito o la configuración del panel:
        </p>
        <LegalList items={LOCAL_STORAGE_INVENTORY.map((s) => `${s.key}: ${s.purpose}`)} />
      </LegalSection>

      <LegalSection title="4. Quién más trata datos por nosotros">
        <p>
         Para prestarte el servicio trabajamos con estos proveedores. Cada uno trata datos según sus propias políticas y nuestras instrucciones:
        </p>
        <LegalList
          items={PROCESSORS.map((p) => (
            <>
              <strong>{p.name}</strong> — {p.role}
            </>
          ))}
        />
        <p className="mt-2">
          Algunos de estos proveedores están fuera del país. La transferencia internacional de datos está
          prevista en la{" "}
          <Link href="/privacidad" className="text-primary hover:underline">
            Política de Privacidad
          </Link>
          .
        </p>
      </LegalSection>

      <LegalSection title="5. Cómo cambiar tu elección">
        <p>
          Cuando entraste al sitio te preguntamos si aceptabas las cookies de analítica. Podés cambiar de
          opinión cuando quieras:
        </p>
        <ul className="list-disc pl-5 mt-2 space-y-1">
          <li>
            <CookieConsentButton /> (te aparece el cartel para elegir de nuevo).
          </li>
          <li>
            O borrando las cookies y los datos del sitio desde la configuración de tu navegador
            ("Borrar datos de navegación" → cookies y datos de www.portal659.com.ar).
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="6. Contacto">
        <p>
          Si tenés dudas sobre estas cookies, escribinos a{" "}
          <a href={`mailto:${LEGAL.contact.email}`} className="text-primary hover:underline">
            {LEGAL.contact.email}
          </a>{" "}
          o por WhatsApp al {LEGAL.contact.whatsappDisplay} ({LEGAL.consumer.hours}).
        </p>
      </LegalSection>
    </LegalPage>
  );
}