import type { Metadata } from "next";
import Link from "next/link";
import { LegalList, LegalPage, LegalSection } from "@/components/legal/legal-page";
import { RequestForm } from "@/components/legal/request-form";
import { ARREPENTIMIENTO, ARREPENTIMIENTO_EXCEPTIONS, LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Botón de Arrepentimiento | Portal 659",
  description:
    "Ejercé el derecho de arrepentimiento de tu compra online: 10 días corridos desde que recibís el producto, sin registro previo y con código de gestión.",
  alternates: { canonical: "/arrepentimiento" },
};

export default function ArrepentimientoPage() {
  return (
    <LegalPage
      title="Botón de Arrepentimiento"
      draft
      intro={
        <>
          <p>
            Si compraste por este sitio y te arrepentís, podés revocar la compra dentro de los{" "}
            <strong>{ARREPENTIMIENTO.days} días corridos</strong> desde {ARREPENTIMIENTO.from}. No hace falta que
            des explicaciones largas ni que tengas una cuenta: con que nos escribas alcanza.
          </p>
        </>
      }
    >
      <LegalSection title="Cómo funciona">
        <LegalList
          items={[
            <>
              Completás el formulario de abajo con tu email o WhatsApp y el motivo.
            </>,
            <>
              Te damos un <strong>código de gestión</strong> en el momento: es tu comprobante.
            </>,
            <>
              Te respondemos dentro de las <strong>24 horas hábiles</strong> por el mismo medio por el que nos
              escribiste, con los pasos a seguir.
            </>,
            <>
              Si corresponde, {ARREPENTIMIENTO.rule}.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="Cuándo NO aplica">
        <p>El derecho de arrepentimiento no se puede ejercer en estos casos (art. 1.116 del Código Civil y Comercial):</p>
        <LegalList items={ARREPENTIMIENTO_EXCEPTIONS} />
      </LegalSection>

      <LegalSection title="Quién te devuelve el dinero">
        <p>
          El <strong>vendedor es el comercio</strong> donde compraste: la devolución la hace él. El portal pone
          a tu disposición este canal, te acompaña y le transmite tu pedido al comercio. Si el comercio no
          responde, escribinos por los canales de{" "}
          <Link href="/defensa-al-consumidor" className="text-primary hover:underline">
            Defensa al Consumidor
          </Link>{" "}
          y lo gestionamos nosotros.
        </p>
      </LegalSection>

      <LegalSection title="Formulario de arrepentimiento">
        <RequestForm
          kind="arrepentimiento"
          referenceLabel="N° de pedido o nombre del comercio (si lo tenés)"
          reasonLabel="Contanos por qué te arrepentís"
          reasonPlaceholder="Ej: me equivoqué de talle y prefiero devolverlo."
          showStoreField
          submitLabel="Enviar solicitud de arrepentimiento"
          note="Marco legal: artículo 34 de la Ley N° 24.240 y artículo 1.110 del Código Civil y Comercial de la Nación, conforme a la Disposición N° 954/2025."
        />
      </LegalSection>

      <LegalSection title="¿Te arrepentís de la suscripción al plan?">
        <p>
          Si es la baja de un servicio contratado (por ejemplo el plan mensual del comercio), el trámite es el{" "}
          <Link href="/baja-servicio" className="text-primary hover:underline">
            Botón de Baja de Servicio
          </Link>
          .
        </p>
      </LegalSection>

      <LegalSection title="Contacto directo">
        <p>
          También podés escribirnos a{" "}
          <a href={`mailto:${LEGAL.contact.email}`} className="text-primary hover:underline">
            {LEGAL.contact.email}
          </a>{" "}
          o por WhatsApp al {LEGAL.contact.whatsappDisplay} ({LEGAL.consumer.hours}).
        </p>
      </LegalSection>
    </LegalPage>
  );
}