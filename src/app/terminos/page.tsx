import type { Metadata } from "next";
import Link from "next/link";
import { LegalList, LegalPage, LegalSection } from "@/components/legal/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Términos y Condiciones | Portal 659",
  description:
    "Condiciones de uso de Portal 659: quién puede usar el sitio, qué hace y qué no hace el portal, responsabilidad de cada comercio y jurisdicción.",
  alternates: { canonical: "/terminos" },
};

export default function TerminosPage() {
  return (
    <LegalPage
      title="Términos y Condiciones de uso"
      draft
      intro={
        <>
          <p>
            Estos son los términos con los que funciona {LEGAL.site} — {LEGAL.tagline} —, operado por{" "}
            <strong>{LEGAL.owner}</strong> (CUIT {LEGAL.cuit}, {LEGAL.taxCondition}), con domicilio en{" "}
            {LEGAL.address}. Al usar el sitio aceptás estas condiciones. Si no estás de acuerdo, no uses el
            sitio para comprar o publicar.
          </p>
        </>
      }
    >
      <LegalSection title="1. Quiénes pueden usar el sitio">
        <p>
          Podés usar el sitio si sos mayor de 18 años. Los menores de 18 pueden navegar y ver los comercios,
          pero para crear una cuenta, comprar o publicar un comercio tienen que hacerlo con una persona mayor
          que se responsabilice.
        </p>
      </LegalSection>

      <LegalSection title="2. Qué es Portal 659 (y qué no es)">
        <p>
          {LEGAL.site} es una <strong>vidriera y un canal de contacto</strong> entre vecinos y comercios del
          barrio. Publicamos la información que cada comercio carga (productos, precios, horarios, fotos) y
          facilitamos el contacto por WhatsApp.
        </p>
        <p className="mt-2">
          <strong>El portal no es el vendedor de lo que venden los comercios</strong> (salvo que él mismo lo
          diga expresamente en un caso puntual). Quien vende, prepara, envía y factura es cada comercio. El
          portal no es dueño de los productos, no los tiene en su poder y no participa del precio. La comisión
          por venta es <strong>0%</strong>: lo que se paga es la suscripción mensual del plan, si el comercio
          contrata uno.
        </p>
      </LegalSection>

      <LegalSection title="3. Tu cuenta">
        <LegalList
          items={[
            <>
              Los datos que das al registrarte tienen que ser reales. La cuenta es personal: no la compartas.
            </>,
            <>
              Vos sos responsable de lo que se haga con tu sesión. Si te roban la contraseña, avisanos para
              cortarla.
            </>,
            <>
              Podemos suspender una cuenta si se usa para molestar, estafar, publicar contenido ilegal o
              violar estos términos.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="4. Pedidos y contacto con los comercios">
        <LegalList
          items={[
            <>
              El <strong>precio, el stock, la preparación y la entrega</strong> los define cada comercio.
              Revisá el detalle antes de confirmar: lo que muestra la ficha es lo que el comercio cargó.
            </>,
            <>
              Los pedidos que se coordinan por WhatsApp o por teléfono <strong>no pasan por el portal</strong>:
              los resuelve directamente el comercio con vos.
            </>,
            <>
              Los pagos online (Mercado Pago, Stripe) y las señas los procesa la plataforma de pago con sus
              propias condiciones. El portal no guarda los datos de tu tarjeta.
            </>,
            <>
              Si algo sale mal con un pedido, el primer paso es hablar con el comercio. Si no te responde,
              usá los canales de{" "}
              <Link href="/defensa-al-consumidor" className="text-primary hover:underline">
                Defensa al Consumidor
              </Link>
              .
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="5. Contenido que publicás (reseñas, fotos, datos)">
        <p>
          Al subir una reseña, foto o comentario declarás que es tuyo y que no infringe derechos de terceros.
          Nos autorizás a mostrarlo en el sitio mientras tu cuenta esté activa. Podemos ocultar contenido que
          sea ofensivo, discriminatorio, falso o que viole la ley, sin aviso previo.
        </p>
      </LegalSection>

      <LegalSection title="6. Comercios que publican en el portal">
        <p>
          Quien publica un comercio declara ser su titular o estar autorizado, y acepta que:
        </p>
        <LegalList
          items={[
            "los precios, promociones y stock publicados son reales y están vigentes;",
            "cumple la normativa de defensa del consumidor (información, publicidad, facturación, atención de reclamos);",
            "cumple la normativa alimentaria y de etiquetado que corresponda a sus productos;",
            <>
              es <strong>responsable del tratamiento de los datos personales</strong> de sus clientes (los que
              le llegan por un pedido o una consulta), conforme a la{" "}
              <Link href="/privacidad" className="text-primary hover:underline">
                Política de Privacidad
              </Link>
              ;
            </>,
            "los planes y su facturación se rigen por lo contratado en /planes y en el panel del comercio.",
          ]}
        />
      </LegalSection>

      <LegalSection title="7. Disponibilidad y cambios">
        <p>
          El sitio se ofrece "tal como está". Podemos hacer mantenimiento, cambiar funciones o
          discontinuar partes del servicio. Cuando un cambio afecte de forma importante a comercios o usuarios
          (por ejemplo, precios de planes), lo avisamos con antelación por los canales habituales.
        </p>
      </LegalSection>

      <LegalSection title="8. Responsabilidad">
        <p>
          El portal actúa de buena fe y cuida la información, pero <strong>no garantiza</strong> la exactitud
          de lo que publica cada comercio ni el resultado de una compra: eso depende del comercio. En ningún
          caso el portal responde por daños indirectos (ganancias que dejaste de obtener, por ejemplo)
          derivados del uso del sitio. Nada de esto limita los derechos que por ley te corresponden como
          consumidor.
        </p>
      </LegalSection>

      <LegalSection title="9. Ley aplicable y jurisdicción">
        <p>
          Estos términos se rigen por las leyes de la República Argentina. Para cualquier controversia son
          competentes los tribunales del domicilio del consumidor, a su elección, conforme al artículo 36 de la
          Ley N° 24.240.
        </p>
      </LegalSection>

      <LegalSection title="10. Contacto">
        <p>
          {LEGAL.owner} · CUIT {LEGAL.cuit} · {LEGAL.address}
          <br />
          Email:{" "}
          <a href={`mailto:${LEGAL.contact.email}`} className="text-primary hover:underline">
            {LEGAL.contact.email}
          </a>{" "}
          · WhatsApp {LEGAL.contact.whatsappDisplay}
        </p>
      </LegalSection>
    </LegalPage>
  );
}