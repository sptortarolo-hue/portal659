import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Servicios y oficios | Portal 659",
  description:
    "Manual de servicios y oficios: presupuestos con precio y partidas, turnos con seña por Mercado Pago, urgencia con recargo, trabajos manuales, conversión a turno, cobro del servicio, recordatorios y clientes con historial.",
  alternates: { canonical: "/manuales/servicio" },
};

export default function ServicioPage() {
  return (
    <ManualShell
      title="Servicios y oficios 🔧"
      intro={
        <>
          Para plomeros, electricistas, gasistas, cerrajeros y todo oficio que presupuesta y visita a
          domicilio. Sin carrito: tu micrositio muestra tus servicios, tu zona y el botón de
          contacto, y recibís <strong>presupuestos</strong> y <strong>turnos</strong>. Antes leé el{" "}
          <a className="text-primary font-medium" href="/manuales/basico">
            manual básico
          </a>
          .
        </>
      }
      toc={[
        { id: "panel", label: "1. Tu panel" },
        { id: "presupuestos", label: "2. Presupuestos con precio" },
        { id: "manuales-convertir", label: "3. Trabajos manuales y convertir a turno" },
        { id: "turnos", label: "4. Turnos, agenda y seña" },
        { id: "urgencia", label: "5. Urgencia 24 hs con recargo" },
        { id: "cobro", label: "6. Cobrar el servicio" },
        { id: "clientes", label: "7. Clientes con historial" },
        { id: "planes", label: "8. Planes de servicios" },
      ]}
      nextLinks={[
        { href: "/manuales/estetica", label: "Peluquería y estética" },
        { href: "/manuales/taller", label: "Talleres y reparaciones" },
        { href: "/manuales/basico", label: "Uso básico" },
      ]}
    >
      <Section id="panel" title="1. Tu panel">
        <P>
          El panel de servicios se organiza alrededor del día: <B>Hoy</B> (turnos y presupuestos
          pendientes), <B>Presupuestos</B>, <B>Turnos</B> (tu agenda), <B>Caja</B>,{" "}
          <B>Clientes</B> y <B>Estadísticas</B>. Los presupuestos y turnos que cargás vos a mano no
          cuentan al tope mensual de solicitudes: solo cuentan las que llegan del portal.
        </P>
        <Captura base="servicio-dashboard" alt="Panel de servicios" />
      </Section>

      <Section id="presupuestos" title="2. Presupuestos: cotizar con precio y seña">
        <P>
          Respondés cada consulta desde <B>Presupuestos</B> con el precio cerrado (el plan Oficios
          habilita cotizar con monto; el gratuito solo permite responder con texto). El documento
          se llama <B>PRESUPUESTO</B> y sale por los tres canales: pantalla A4 imprimible, PDF y
          mensaje de WhatsApp ya armado para el cliente. Podés adjuntar hasta 3 fotos del trabajo.
        </P>
        <P>
          Si aceptás seña, generás el link de <B>Mercado Pago</B> desde el presupuesto (con tu cuenta
          conectada): al pagarse, la seña queda acreditada sola y el presupuesto pasa a aceptado. El
          porcentaje de seña por defecto se configura en tus datos.
        </P>
        <Captura base="servicio-presupuestos" alt="Bandeja de presupuestos" />
      </Section>

      <Section id="manuales-convertir" title="3. Trabajos manuales: partidas, precio cerrado y convertir">
        <P>
          El botón de <B>nuevo presupuesto manual</B> arma el documento con <B>partidas</B> (materiales
          y mano de obra, con memoria de precios de tus trabajos anteriores) o con{" "}
          <B>precio cerrado</B>. Nace ya respondido y no cuenta al tope de solicitudes.
        </P>
        <P>
          Al aceptar un presupuesto (tuyo o del portal), <B>convertilo a turno</B> con un toque: se
          crea el turno de trabajo linkeado, con el cliente y el precio, y la aceptación cuenta una
          sola vez. Los trabajos manuales también se cargan como turnos directos (nace confirmado,
          con aviso si se solapa con otro).
        </P>
      </Section>

      <Section id="turnos" title="4. Turnos, agenda y recordatorios">
        <P>
          La agenda de turnos se ve en tres vistas: <B>Mes</B> (calendario), <B>Día</B> (línea de
          horas) y <B>Lista</B> (agrupada por fecha; es la vista inicial de oficios). El sistema
          bloquea los solapes en las reservas online y te avisa en las manuales. Cada turno manual
          puede cargarse con duración y precio, y la tarjeta muestra el botón de{" "}
          <B>WhatsApp</B> y el link público <code>/turno/…</code> para que el cliente confirme,
          reprograme o cancele sin cuenta.
        </P>
        <P>
          Los recordatorios salen automáticos: <B>24 hs y 2 hs antes</B> el cliente recibe el aviso
          con su link de turno (push y WhatsApp, según tengas activado el canal diurno). Si un
          cliente no viene, marcás el turno <B>ausente</B>: podés configurar si la seña se retiene.
        </P>
        <Captura base="servicio-turnos" alt="Agenda de turnos" />
      </Section>

      <Section id="urgencia" title="5. Urgencia 24 hs con recargo">
        <P>
          En <B>Configuración → Urgencia 24hs</B> activás el modo emergencia: el cliente ve el aviso
          «urgencia» en tu micrositio y el recargo % que configures se aplica al precio mostrado. La
          urgencia es solo para oficios (en estética y taller no se ofrece).
        </P>
      </Section>

      <Section id="cobro" title="6. Cobrar el servicio">
        <P>
          En la tarjeta del turno confirmado aparece <B>💰 Cobrar servicio</B>: elegís el medio
          (efectivo, transferencia, tarjeta, mixto, WhatsApp o fiado), cargás el monto (con el saldo
          tras descontar la seña pagada) y, si tu Facturación está lista, emitís la{" "}
          <B>Factura C</B> en el mismo acto. El efectivo entra a la Caja del turno para el arqueo; el
          cierre suma los cobros de turnos y las señas acreditadas por medio de pago.
        </P>
        <Captura base="servicio-cobro" alt="Cobro de un servicio" />
      </Section>

      <Section id="clientes" title="7. Clientes con historial">
        <P>
          El tab <B>Clientes</B> guarda a cada cliente cuando acepta un presupuesto o confirma un
          turno (también podés darlo de alta a mano). La ficha muestra el historial completo —
          presupuestos y turnos por teléfono—, con teléfono/WhatsApp y ficha de datos. Los trabajos
          manuales también suman al historial.
        </P>
        <Captura base="servicio-clientes" alt="Clientes de servicios" />
      </Section>

      <Section id="planes" title="8. Planes de servicios">
        <List>
          <Li>
            <B>Gratuito</B>: contacto + presupuestos/turnos con tope combinado de 5 solicitudes por
            mes (las manuales no cuentan).
          </Li>
          <Li>
            <B>Oficios</B>: solicitudes ilimitadas, cotizar con precio, seña por Mercado Pago,
            urgencia con recargo, reseñas con respuesta, destacado en la home y analítica de 30 días.
            Precio vigente en <a className="text-primary font-medium" href="/planes">/planes</a>.
          </Li>
        </List>
        <P>
          Tu micrositio titula con tu rubro (ej. «Electricista en Sicardi») y muestra tus servicios,
          tu zona de trabajo y los botones de presupuesto y turno. Nunca pagás comisión por trabajo:
          es tarifa plana mensual.
        </P>
      </Section>
    </ManualShell>
  );
}
