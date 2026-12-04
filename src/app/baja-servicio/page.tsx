import type { Metadata } from "next";
import Link from "next/link";
import { LegalList, LegalPage, LegalSection } from "@/components/legal/legal-page";
import { RequestForm } from "@/components/legal/request-form";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Botón de Baja de Servicio | Portal 659",
  description:
    "Pedí la baja de tu suscripción al plan de Portal 659 o de otro servicio contratado a distancia. Sin registro previo, con código de gestión.",
  alternates: { canonical: "/baja-servicio" },
};

export default function BajaServicioPage() {
  return (
    <LegalPage
      title="Botón de Baja de Servicio"
      draft
      intro={
        <>
          <p>
            Desde acá podés pedir la <strong>baja de un servicio que contrataste a distancia</strong>: el plan
            mensual de tu comercio o cualquier otro servicio del portal. La respuesta llega dentro de las 24
            horas hábiles por el mismo medio, con un código de gestión.
          </p>
        </>
      }
    >
      <LegalSection title="Cómo funciona">
        <LegalList
          items={[
            "Completás el formulario con tu email o WhatsApp y el servicio que querés dar de baja.",
            "Te damos un código de gestión en el momento.",
            "Te respondemos dentro de las 24 horas hábiles confirmando la baja y qué pasa con tus datos.",
          ]}
        />
      </LegalSection>

      <LegalSection title="Qué pasa cuando te das de baja">
        <LegalList
          items={[
            "El servicio deja de facturarse a partir del período en curso: no se cobra ningún mes futuro.",
            "Se emite el comprobante por el último período abonado, si lo pedís.",
            "Tus datos se conservan solo lo que exijan las obligaciones legales y se borran según la Política de Privacidad.",
            <>
              Si tenés un comercio, podés pedir que se conserven tus productos y la configuración por si querés
              volver, o que se borren. Decinos cuál preferís en el mensaje.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="Antes de irte">
        <p>
          Si el problema es el precio o una función que te falta, escribinos por{" "}
          <a
            href={`https://wa.me/${LEGAL.contact.whatsappNumber}?text=${encodeURIComponent("Hola! Tengo una consulta sobre mi plan de Portal 659")}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline"
          >
            WhatsApp
          </a>{" "}
          o a{" "}
          <a href={`mailto:${LEGAL.contact.email}`} className="text-primary hover:underline">
            {LEGAL.contact.email}
          </a>
          : solemos poder ajustar el plan antes de que tengas que irte del todo.
        </p>
      </LegalSection>

      <LegalSection title="Formulario de baja">
        <RequestForm
          kind="baja"
          referenceLabel="Servicio a dar de baja (plan, pantalla TV, etc.)"
          reasonLabel="Motivo de la baja (nos ayuda a mejorar)"
          reasonPlaceholder="Ej: bajo el plan Gestión integral a fin de mes."
          showStoreField
          submitLabel="Enviar solicitud de baja"
          note="La baja no es automática: la confirma nuestro equipo por el mismo medio dentro de las 24 h hábiles. Marco legal: Disposición N° 954/2025."
        />
      </LegalSection>

      <LegalSection title="¿Es una compra que querés devolver?">
        <p>
          Si lo que querés es revocar una compra puntual (un pedido), el trámite es el{" "}
          <Link href="/arrepentimiento" className="text-primary hover:underline">
            Botón de Arrepentimiento
          </Link>
          .
        </p>
      </LegalSection>
    </LegalPage>
  );
}