import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "PeluquerÃ­a y estÃ©tica | Portal 659",
  description:
    "Manual de peluquerÃ­a y estÃ©tica: servicios con editor Ãºnico, precio fijo o desde, agenda por profesional (Mes/DÃ­a/Lista/Planificar), seÃ±a por Mercado Pago al reservar, packs de sesiones, giftcards, fichas dinÃ¡micas, comisiones, bloqueos, no-show y cobro de turnos.",
  alternates: { canonical: "/manuales/estetica" },
};

export default function EsteticaPage() {
  return (
    <ManualShell
      title="PeluquerÃ­a y estÃ©tica ðŸ’‡"
      intro={
        <>
          Para peluquerÃ­as, barberÃ­as, uÃ±as, pestaÃ±as, cejas y masajes. Tu panel combina la{" "}
          <strong>turnera</strong> (servicios, profesionales, agenda) con la venta de productos (plan
          GestiÃ³n). Antes leÃ© el{" "}
          <a className="text-primary font-medium" href="/manuales/basico">
            manual bÃ¡sico
          </a>
          .
        </>
      }
      toc={[
        { id: "panel", label: "1. Tu panel" },
        { id: "servicios", label: "2. Servicios: editor Ãºnico, precio y seÃ±a" },
        { id: "agenda", label: "3. Agenda: Mes, DÃ­a, Lista y Planificar" },
        { id: "seÃ±a", label: "4. SeÃ±a al reservar (Mercado Pago)" },
        { id: "packs-gift", label: "5. Packs de sesiones y giftcards" },
        { id: "fichas", label: "6. Fichas dinÃ¡micas de clientas" },
        { id: "cobro", label: "7. Cobrar el servicio y comisiones" },
        { id: "politicas", label: "8. CancelaciÃ³n, bloqueos y no-show" },
        { id: "crecimiento", label: "9. CumpleaÃ±os, fidelizaciÃ³n y lista de espera" },
      ]}
      nextLinks={[
        { href: "/manuales/servicio", label: "Servicios y oficios" },
        { href: "/manuales/taller", label: "Talleres y reparaciones" },
        { href: "/manuales/caja-finanzas", label: "Caja y finanzas" },
      ]}
    >
      <Section id="panel" title="1. Tu panel">
        <P>
          La operaciÃ³n diaria es: <B>Hoy</B> (turnos por confirmar, prÃ³ximos turnos, seÃ±as por
          acreditar), <B>Turnos</B> (agenda), <B>Consultas</B> (las solicitudes de presupuesto de tu
          rubro se llaman asÃ­), <B>Pedidos</B> y <B>Mostrador</B> (venta de productos),{" "}
          <B>Caja</B>, <B>Clientes</B> y <B>EstadÃ­sticas</B>. En <B>ConfiguraciÃ³n</B> viven la
          turnera (servicios, profesionales, sedes, agenda), las fichas, los packs y la polÃ­tica de
          cancelaciÃ³n.
        </P>
        <Captura base="estetica-dashboard" alt="Panel de estÃ©tica" />
      </Section>

      <Section id="servicios" title="2. Servicios: un solo editor, precio fijo o Â«desdeÂ»">
        <P>
          El tab <B>Servicios</B> (grupo CatÃ¡logo) usa <B>un Ãºnico modal</B> para alta y ediciÃ³n con
          todos los campos: nombre, descripciÃ³n, rubro (para la carta), sede, duraciÃ³n, buffer
          (tiempo de limpieza entre turnos), precio, comisiÃ³n %, foto, activo y Â«oferta del dÃ­aÂ».
          Alta y ediciÃ³n no pueden desincronizarse: es el mismo formulario.
        </P>
        <List>
          <Li>
            <B>Precio fijo</B> o <B>Â«Desde $XÂ»</B> (con hasta opcional para banda Â«Desde $X â€“ $YÂ»):
            mutuamente excluyentes. Con Â«desdeÂ», el precio final se define al cobrar el turno.
          </Li>
          <Li>
            <B>â­ Oferta del dÃ­a</B>: un servicio destacado por comercio, con badge Â«HoyÂ» en la carta
            y en el carrusel de la home.
          </Li>
          <Li>
            <B>SeÃ±a $ y Â«Exigir seÃ±aÂ»</B>: solo se configuran si tenÃ©s Mercado Pago o Stripe
            conectado (sin cuenta de cobro, se muestran deshabilitados con aviso).
          </Li>
          <Li>
            <B>ComisiÃ³n %</B> por servicio y por profesional, para el reporte de comisiones (no mueve
            plata: es solo el cÃ¡lculo).
          </Li>
        </List>
        <Captura base="estetica-servicios" alt="Editor de servicios" />
      </Section>

      <Section id="agenda" title="3. Agenda: Mes, DÃ­a, Lista y Planificar">
        <P>
          El tab <B>Turnos</B> tiene cuatro vistas (la Ãºltima pantalla se recuerda por comercio):
        </P>
        <List>
          <Li>
            <B>ðŸ—“ï¸ Mes</B> (tu vista inicial): calendario con conteo y puntos por estado por dÃ­a
            (pendiente Ã¡mbar, confirmado verde, ausente naranja, cancelado gris). Tocar un dÃ­a con
            turnos baja al DÃ­a; tocar uno vacÃ­o abre el alta precargada.
          </Li>
          <Li>
            <B>ðŸ“… DÃ­a</B>: riel de horas con una columna por profesional (los turnos sin profesional
            van en Â«Sin asignarÂ»), lÃ­nea roja de Â«ahoraÂ» y bloques ðŸ§ª/âœ… segÃºn prueba/seÃ±a. El
            selector de profesional compartido filtra Mes y DÃ­a.
          </Li>
          <Li>
            <B>â˜° Lista</B>: agrupada por fecha (la inicial en oficios).
          </Li>
          <Li>
            <B>âœï¸ Planificar</B>: grilla semanal de bloques de 30 min para dibujar la ventana de cada
            profesional (copiar a la semana, copiar horario del local, excepciones por fecha).
          </Li>
        </List>
        <P>
          La agenda de cada profesional puede seguir el horario del local (<B>modo horas</B>) o una
          planificaciÃ³n <B>por profesional</B> (modo grilla, franjas por dÃ­a de semana + excepciones
          por fecha). El cliente reserva desde el selector de semana del micrositio: solo ve huecos
          donde el servicio (con duraciÃ³n y buffer) entra completo; los dÃ­as cerrados/bloqueados
          aparecen deshabilitados. Si hay una Ãºnica sede o profesional, se preselecciona solo.
        </P>
        <Captura base="estetica-agenda" alt="Agenda en vista de mes" />
      </Section>

      <Section id="seÃ±a" title="4. SeÃ±a al reservar (Mercado Pago): sin plazo configurable">
        <P>
          Si el servicio exige seÃ±a, el turno online <B>nace pendiente</B> y la preferencia de{" "}
          <B>Mercado Pago se genera al reservar</B> (el cliente va directo al pago). El turno con
          seÃ±a impaga <B>no ocupa horario</B> (Â«si no paga, no reservaÂ»): el hueco queda libre para
          otro. Al acreditarse, el turno pasa a ocupar su lugar (si otro lo tomÃ³ en el medio, el
          panel te avisa). El cron libera los impagos a las <B>24 hs fijas</B>.
        </P>
        <P>
          En los <B>turnos manuales</B> (en el local o por link de WhatsApp) el modal de alta muestra
          la seÃ±a del servicio con checkbox Â«CobrarÂ»: al generarla ves el <B>QR + link</B> para
          cobrar en el acto (mismo circuito que el micrositio) y el modal confirma solo al pagarse.
        </P>
        <Captura base="estetica-turno-manual" alt="Alta manual de turno con seÃ±a" />
      </Section>

      <Section id="packs-gift" title="5. Packs de sesiones y tarjetas de regalo">
        <P>
          Los <B>packs</B> venden sesiones por adelantado: se venden a mano en el panel (quedan
          registrados como ingreso manual con su medio de pago) o <B>online</B> desde tu micrositio
          (se acredita al pagar). Al reservar, el cliente puede Â«Usar 1 sesiÃ³nÂ» de su pack. Las{" "}
          <B>giftcards</B> (cÃ³digo tipo EST-XXXXXX con saldo) se venden y canjean a mano y online
          (compra por Mercado Pago con emisiÃ³n automÃ¡tica del cÃ³digo), con ficha pÃºblica y tarjeta
          compartible por WhatsApp.
        </P>
        <Captura base="estetica-packs" alt="Packs y giftcards" />
      </Section>

      <Section id="fichas" title="6. Fichas dinÃ¡micas de cada clienta">
        <P>
          En <B>ConfiguraciÃ³n â†’ Fichas</B> armÃ¡s <B>modelos</B> (Masajes, Lifting, Nota de colorâ€¦)
          con campos de todo tipo: texto, fecha, escala, checklist con detalle, selecciÃ³n, foto,
          firma digital y consentimientos, con campos condicionales (Â«mostrar siâ€¦Â») y{" "}
          <B>alertas ðŸš¨</B> para contraindicaciones. Cada modelo puede exigirse antes de ciertos
          servicios y queda asociado a la sesiÃ³n de la clienta.
        </P>
        <List>
          <Li>
            La clienta completa su ficha desde el link del recordatorio T-24 o desde su turno
            (<code>/ficha/â€¦</code> y <code>/turno/â€¦</code>, sin cuenta).
          </Li>
          <Li>
            El historial vive en la ficha del cliente (timeline por sesiÃ³n) con reporte de alertas
            del local.
          </Li>
          <Li>
            Se imprime en A4 y las respuestas quedan guardadas con la firma.
          </Li>
        </List>
        <Captura base="estetica-ficha" alt="Ficha de clienta" />
      </Section>

      <Section id="cobro" title="7. Cobrar el servicio, precio final y comisiones">
        <P>
          En la tarjeta del turno confirmado, <B>ðŸ’° Cobrar servicio</B> abre el cobro: medio de
          pago, monto (saldo tras descontar la seÃ±a), vuelto en efectivo y, si tu FacturaciÃ³n estÃ¡
          lista, <B>Factura C</B> en el mismo acto. Con precio Â«desdeÂ», el modal pide el{" "}
          <B>precio final</B> y todo (comisiones, analÃ­tica y factura) sigue lo realmente cobrado.
        </P>
        <P>
          El reporte por profesional (ConfiguraciÃ³n â†’ Turnera) suma servicios, comisiones calculadas
          y seÃ±as, con exportaciÃ³n <B>XLSX/CSV</B>. Los turnos de prueba ðŸ§ª no suman comisiones ni
          consumen packs.
        </P>
        <Captura base="estetica-cobro" alt="Cobro de un turno" />
      </Section>

      <Section id="politicas" title="8. CancelaciÃ³n, bloqueos de agenda y no-show">
        <List>
          <Li>
            <B>DevoluciÃ³n de la seÃ±a</B> (ConfiguraciÃ³n â†’ Turnera): elegÃ­s Â«Se devuelveÂ» (con texto
            de polÃ­tica y anticipaciÃ³n en horas) o Â«No se devuelveÂ» (el bloque de polÃ­tica se oculta
            y el micrositio avisa simple). El aviso al cancelar en el link pÃºblico dispara cuando la
            seÃ±a estÃ¡ en riesgo segÃºn tu configuraciÃ³n y la hora.
          </Li>
          <Li>
            <B>Bloqueos</B>: dÃ­a completo o por profesional (feriados, vacaciones). Cierran los
            huecos del cliente y el alta manual avisa sin bloquear.
          </Li>
          <Li>
            <B>No-show con consecuencia</B>: Â«Si el cliente no vieneÂ» â†’ ninguna o retener la seÃ±a
            (Â«forfeitedÂ» queda marcado). El ausente no suma comisiÃ³n.
          </Li>
        </List>
      </Section>

      <Section id="crecimiento" title="9. CumpleaÃ±os, fidelizaciÃ³n, lista de espera y reseÃ±as">
        <List>
          <Li>
            <B>ðŸŽ‚ CumpleaÃ±os</B>: la ficha del cliente con fecha de nacimiento aparece en el bloque
            de cumpleaÃ±os del tab Clientes, con WhatsApp listo para saludar.
          </Li>
          <Li>
            <B>FidelizaciÃ³n</B>: Â«cada N visitas, X% offÂ» configurable, con progreso visible en
            Clientes; y <B>win-back</B> automÃ¡tico a los 45 dÃ­as sin venir (cron diario, por WhatsApp
            diurno si estÃ¡ activado).
          </Li>
          <Li>
            <B>Lista de espera</B>: si no hay huecos, la clienta puede anotarse; el local recibe el
            aviso para ofrecerle el primer hueco que se libere.
          </Li>
          <Li>
            <B>Rebooking</B>: Â«ðŸ” RepetirÂ» en un turno pasado precarga el turno manual siguiente.
          </Li>
          <Li>
            <B>ReseÃ±as post-visita</B>: a las 24 hs de un turno completado el cliente puede dejar su
            reseÃ±a (y el link de Google si lo cargaste en tu perfil).
          </Li>
        </List>
        <P>
          Los <B>turnos de prueba</B> (modo prueba) ocupan hueco con badge ðŸ§ª y se purgan desde la
          tarjeta; no disparan recordatorios, CRM ni cobros.
        </P>
      </Section>
    </ManualShell>
  );
}
