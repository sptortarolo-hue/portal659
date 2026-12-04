import type { Metadata } from "next";
import Link from "next/link";
import { LegalList, LegalPage, LegalSection } from "@/components/legal/legal-page";
import { AUTHORITIES, LEGAL, PROCESSORS } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Política de Privacidad | Portal 659",
  description:
    "Cómo Portal 659 recopila, usa y protege tus datos personales, tus derechos y cómo ejercerlos (Ley 25.326).",
  alternates: { canonical: "/privacidad" },
};

export default function PrivacidadPage() {
  return (
    <LegalPage
      title="Política de Privacidad"
      draft
      intro={
        <>
          <p>
            Te contamos de forma clara qué datos tratamos, para qué, quién más los ve y qué podés hacer con
            ellos. Cuando en esta política decimos "{LEGAL.site}" hablamos del sitio operado por{" "}
            <strong>{LEGAL.owner}</strong>, CUIT {LEGAL.cuit}, con domicilio en {LEGAL.address} — el{" "}
            <strong>responsable del tratamiento</strong> de los datos de tu cuenta—. Los datos de tus pedidos
            y entregas los trata además <strong>cada comercio</strong> donde compraste (ver punto 6).
          </p>
        </>
      }
    >
      <LegalSection title="1. Datos que recopilamos">
        <LegalList
          items={[
            <>
              <strong>Datos de cuenta:</strong> correo electrónico, nombre y apellido, teléfono, WhatsApp y
              barrio.
            </>,
            <>
              <strong>Datos de pedidos y consultas:</strong> información de contacto y entrega necesaria para
              gestionar la compra o la consulta al comercio.
            </>,
            <>
              <strong>Contenido que generás:</strong> reseñas, favoritos y comentarios.
            </>,
            <>
              <strong>Datos de comerciantes:</strong> para quienes crean un comercio, los datos del negocio
              (razón social o nombre, rubro, contacto, productos) necesarios para operar el micrositio y el
              panel.
            </>,
            <>
              <strong>Datos técnicos:</strong> la{" "}
              <Link href="/cookies" className="text-primary hover:underline">
                lista de cookies y almacenamiento local
              </Link>{" "}
              está detallada cookie por cookie.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="2. Carácter de los datos que pedimos (obligatorio u opcional)">
        <p>
          Los datos marcados como obligatorios (email, nombre y WhatsApp al registrarte; datos de entrega al
          comprar) son los <strong>mínimos para prestarte el servicio</strong>: sin ellos no podemos crear tu
          cuenta ni gestionar el pedido. El resto son opcionales y no pasa nada si no los completás.
        </p>
      </LegalSection>

      <LegalSection title="3. Para qué usamos tus datos">
        <LegalList
          items={[
            "Crear y mantener tu cuenta, y permitirte iniciar sesión.",
            "Procesar y entregar tus pedidos y consultas a los comercios.",
            "Enviarte avisos sobre el estado de tus pedidos, sobre tu plan o novedades del barrio.",
            "Atender reclamos y ejercer los derechos que te reconoce la ley.",
            "Medir el uso del sitio de forma agregada (analítica propia, solo si la aceptaste).",
          ]}
        />
      </LegalSection>

      <LegalSection title="4. Con quién compartimos tus datos">
        <p>
          No vendemos ni alquilamos tus datos personales. Los compartimos únicamente cuando es necesario:
        </p>
        <LegalList
          items={[
            <>
              <strong>Con el comercio</strong> donde compraste o consultaste: los datos mínimos para preparar y
              entregar el pedido o responderte (nombre, WhatsApp, dirección y detalle del pedido).
            </>,
            <>
              <strong>Con proveedores de servicio</strong> que trabajan para nosotros por nuestras
              instrucciones: {PROCESSORS.map((p) => p.name).join(", ")}.
            </>,
            <>
              <strong>Con la autoridad</strong> cuando una norma o un reclamo formal nos lo exija.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="5. Transferencias internacionales">
        <p>
          Algunos proveedores (Resend, Google, la infraestructura en la nube) operan fuera del país. La ley
          permite transferir datos a países con un nivel adecuado de protección y, en su defecto, mediante
          cláusulas contractuales modelo. Si querés saber más sobre este punto, escribinos.
        </p>
      </LegalSection>

      <LegalSection title="6. Cada comercio también es responsable">
        <p>
          Cuando le comprás a un comercio del sitio, ese comercio <strong>también es responsable</strong> del
          tratamiento de los datos que le entregás para preparar y entregar tu pedido (domicilio, teléfono,
          preferencias). El portal facilitó el contacto, pero el uso que el comercio haga de esos datos es
          asunto suyo. Si tenés un problema con eso, escribinos y le transmitimos el reclamo; también podés
          acudir a la autoridad de aplicación.
        </p>
      </LegalSection>

      <LegalSection title="7. Pagos">
        <p>
          Los pagos online se procesan a través de Mercado Pago (o Stripe, si el comercio la tiene conectada).{" "}
          {LEGAL.site} <strong>no almacena ni tiene acceso</strong> a los datos de tu tarjeta: esos datos los
          gestiona la plataforma de pago bajo su propia política.
        </p>
      </LegalSection>

      <LegalSection title="8. Notificaciones push y correos">
        <p>
          Si lo autorizás, registramos una suscripción de notificaciones push en tu dispositivo para informarte
          sobre el estado de tus pedidos y novedades. Podés revocarla cuando quieras desde la configuración de
          tu navegador o dispositivo. Los correos transaccionales (confirmación de pedido, avisos de tu plan)
          son parte del servicio y no son publicidad.
        </p>
      </LegalSection>

      <LegalSection title="9. Seguridad y conservación">
        <p>
          Aplicamos medidas de seguridad razonables: contraseñas guardadas con algoritmos de hash seguros,
          cifrado del tráfico en tránsito (HTTPS), cifrado de los datos sensibles en reposo (por ejemplo las
          credenciales de facturación) y respaldos periódicos. Conservamos tus datos mientras tu cuenta esté
          activa y, después, solo lo que exijan las obligaciones legales y de defensa del consumidor (los
          comprobantes de venta, por ejemplo, se conservan según la normativa impositiva y comercial vigente).
        </p>
      </LegalSection>

      <LegalSection title="10. Tus derechos">
        <p>
          Podés pedir en cualquier momento y sin costo el <strong>acceso</strong> a tus datos, su{" "}
          <strong>rectificación</strong>, <strong>actualización</strong>, <strong>supresión</strong> (incluida
          la baja de tu cuenta) y la <strong>oposición</strong> a ciertos tratamientos. Muchas cosas las podés
          hacer vos mismo desde{" "}
          <Link href="/perfil" className="text-primary hover:underline">
            Mi perfil
          </Link>
          ; para el resto, escribinos a{" "}
          <a href={`mailto:${LEGAL.contact.email}`} className="text-primary hover:underline">
            {LEGAL.contact.email}
          </a>
          .
        </p>
        <p className="mt-2">
          La Ley N° 25.326 establece que el acceso es gratuito si lo pedís a intervalos no inferiores a{" "}
          seis meses. Para borrar tu cuenta y saber qué se conserva, mirá{" "}
          <Link href="/eliminar-cuenta" className="text-primary hover:underline">
            Eliminar cuenta
          </Link>
          .
        </p>
      </LegalSection>

      <LegalSection title="11. Órgano de control">
        <p>
          La autoridad de aplicación de la Ley N° 25.326 es la{" "}
          <a href={AUTHORITIES.data.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
            Agencia de Acceso a la Información Pública (AAIP)
          </a>
          . Tenés facultad para dirigirle denuncias y reclamos si considerás que hubo un incumplimiento.
        </p>
      </LegalSection>

      <LegalSection title="12. Menores de edad">
        <p>
          El sitio está dirigido a personas mayores de 18 años. No recopilamos a sabiendas datos de menores;
          si te das cuenta de que un menor cargó datos, escribinos y los eliminamos.
        </p>
      </LegalSection>

      <LegalSection title="13. Cambios en esta política">
        <p>
          Si cambiamos esta política de forma importante, te avisamos por los canales habituales (aviso en el
          sitio o correo). La fecha de la última actualización está al principio de esta página.
        </p>
      </LegalSection>

      <LegalSection title="14. Contacto">
        <p>
          {LEGAL.owner} · CUIT {LEGAL.cuit} · {LEGAL.address}
          <br />
          Email{" "}
          <a href={`mailto:${LEGAL.contact.email}`} className="text-primary hover:underline">
            {LEGAL.contact.email}
          </a>{" "}
          · WhatsApp {LEGAL.contact.whatsappDisplay} · {LEGAL.url}
        </p>
      </LegalSection>
    </LegalPage>
  );
}