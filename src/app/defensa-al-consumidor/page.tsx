import type { Metadata } from "next";
import Link from "next/link";
import { LegalList, LegalPage, LegalSection } from "@/components/legal/legal-page";
import { RequestForm } from "@/components/legal/request-form";
import { AUTHORITIES, LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Defensa al Consumidor | Portal 659",
  description:
    "Canales de atención al consumidor de Portal 659, horarios, formulario de reclamos con constancia de recepción y autoridades de aplicación.",
  alternates: { canonical: "/defensa-al-consumidor" },
};

export default function DefensaAlConsumidorPage() {
  return (
    <LegalPage
      title="Defensa al Consumidor"
      draft
      intro={
        <>
          <p>
            Acá están los canales para reclamar, los horarios en que atendemos y la información que la Ley de
            Defensa del Consumidor nos obliga a publicar. Si algo falló con tu compra o con un comercio del
            sitio, empezá por acá.
          </p>
        </>
      }
    >
      <LegalSection title="1. Canales de atención al consumidor">
        <LegalList
          items={[
            <>
              <strong>Email:</strong>{" "}
              <a href={`mailto:${LEGAL.contact.email}`} className="text-primary hover:underline">
                {LEGAL.contact.email}
              </a>
            </>,
            <>
              <strong>WhatsApp:</strong> {LEGAL.contact.whatsappDisplay}
            </>,
            <>
              <strong>Área responsable:</strong> {LEGAL.consumer.area}
            </>,
          ]}
        />
        <p className="mt-2">
          <strong>Horario de atención:</strong> {LEGAL.consumer.hours}. {LEGAL.consumer.weekend}. La atención es
          como mínimo por el mismo horario en el que operan los comercios del sitio, y no inferior a 8 horas
          diarias de lunes a viernes.
        </p>
      </LegalSection>

      <LegalSection title="2. Cómo reclamar (paso a paso)">
        <LegalList
          items={[
            <>
              <strong>Hablá primero con el comercio</strong> donde compraste: la mayoría de los problemas se
              resuelven ahí y más rápido. El WhatsApp está en la ficha de cada comercio.
            </>,
            <>
              <strong>Si no te responde o no te conforma</strong>, completá el formulario de abajo. Te damos una{" "}
              <strong>constancia de recepción con código</strong> y te respondemos dentro de las 24 horas
              hábiles.
            </>,
            <>
              <strong>Si seguimos sin resolverlo</strong>, podés acudir a la autoridad de aplicación (ver punto
              4). Acompañamos el reclamo con los registros que tengamos.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="3. Formulario de reclamo">
        <RequestForm
          kind="reclamo"
          referenceLabel="N° de pedido o referencia (si tenés)"
          reasonLabel="Contanos qué pasó"
          reasonPlaceholder="Ej: pagué y nunca recibí el pedido del comercio X."
          showStoreField
          submitLabel="Enviar reclamo"
          note="Constancia de recepción: al enviar te mostramos el código de gestión. Lo usamos para identificar tu reclamo en cualquier contacto posterior."
        />
      </LegalSection>

      <LegalSection title="4. Autoridades de aplicación">
        <p>
          También podés denunciar ante las autoridades, sin necesidad de reclamarnos primero:
        </p>
        <LegalList
          items={[
            <>
              <strong>Nacional:</strong>{" "}
              <a href={AUTHORITIES.federal.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                {AUTHORITIES.federal.label}
              </a>{" "}
              (Secretaría de Comercio Interior).
            </>,
            <>
              <strong>Provincial / municipal:</strong> {AUTHORITIES.local}.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="5. Datos del responsable del sitio">
        <p>
          {LEGAL.owner} · CUIT {LEGAL.cuit} · {LEGAL.taxCondition} · {LEGAL.address}
          <br />
          Email {LEGAL.contact.email} · WhatsApp {LEGAL.contact.whatsappDisplay} · {LEGAL.site} ({LEGAL.url})
        </p>
      </LegalSection>

      <LegalSection title="6. Reclamos sobre tus datos personales">
        <p>
          Si tu reclamo es por el uso de tus datos personales, corresponde reclamar ante la{" "}
          <a href={AUTHORITIES.data.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
            {AUTHORITIES.data.label}
          </a>{" "}
          (autoridad de aplicación de la Ley N° 25.326). En la{" "}
          <Link href="/privacidad" className="text-primary hover:underline">
            Política de Privacidad
          </Link>{" "}
          están tus derechos y cómo ejercerlos.
        </p>
      </LegalSection>
    </LegalPage>
  );
}