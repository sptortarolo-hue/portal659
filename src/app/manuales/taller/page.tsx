import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Talleres y reparaciones | Portal 659",
  description:
    "Manual de talleres y reparaciones: tablero de órdenes con drag & drop, recepción de equipos, presupuestos con partidas o precio cerrado con aprobación por WhatsApp, repuestos con stock, firma y foto, recordatorio de service y cobro.",
  alternates: { canonical: "/manuales/taller" },
};

export default function TallerPage() {
  return (
    <ManualShell
      title="Talleres y reparaciones 🛠️"
      intro={
        <>
          Para bicicleterías, servicio técnico (celular, PC, electrodomésticos), gomerías, motos,
          autos, reparación de calzado y cerrajería. Combinás <strong>órdenes de servicio</strong> para lo que
          entra a reparar, <strong>turnos</strong> para lo que se agenda con hora, y venta de
          productos/repuestos. Antes leé el{" "}
          <a className="text-primary font-medium" href="/manuales/basico">
            manual básico
          </a>
          .
        </>
      }
      toc={[
        { id: "tablero", label: "1. El tablero Taller (job board)" },
        { id: "recepcion", label: "2. Recepción: la orden de servicio" },
        { id: "presupuesto", label: "3. Cotizar y enviar por WhatsApp" },
        { id: "reparacion", label: "4. Reparación: repuestos, avance y prórroga" },
        { id: "equipo", label: "5. Ficha de equipo, foto y firma" },
        { id: "cobro", label: "6. Cobro, entrega y recordatorio de service" },
        { id: "sin-fichas", label: "7. Qué no aplica en taller" },
      ]}
      nextLinks={[
        { href: "/manuales/servicio", label: "Servicios y oficios" },
        { href: "/manuales/estetica", label: "Peluquería y estética" },
        { href: "/manuales/caja-finanzas", label: "Caja y finanzas" },
      ]}
    >
      <Section id="tablero" title="1. El tablero Taller: columnas por estado">
        <P>
          El tab <B>🛠️ Taller</B> es tu pizarra de trabajo: columnas por estado —{" "}
          <B>Recibida → Diagnosticada → Presupuestada → Aprobada → En reparación → Esperando repuesto
          → Lista</B>— con contador por columna. Arriba, estadísticas clickeables (En taller,
          Vencidas, Listas, Por cobrar, Recibidas hoy) que filtran el tablero, un filtro «Mi día» por
          técnico y la línea de actividad reciente.
        </P>
        <P>
          En escritorio movés las tarjetas con <B>arrastrar y soltar</B> (con rollback si el guardado
          falla); en el celular usás los botones de avance de cada tarjeta. Todos los estados son{" "}
          <B>salteables</B>: si el trabajo va directo a reparación, saltás columnas sin burocracia.
          Al pasar a <B>Lista</B> (o a otros hitos), el cliente recibe push + WhatsApp automático.
        </P>
        <Captura base="taller-tablero" alt="Tablero de taller" />
      </Section>

      <Section id="recepcion" title="2. Recepción: la orden de servicio (sin horario)">
        <P>
          Con <B>«+ Nueva orden»</B> recibís el equipo: cliente y teléfono, equipo/bici (con tipo:
          bici, moto, automotor, celular, PC, electrodoméstico u otro), falla declarada, fecha de
          entrega estimada (sin hora) y seña opcional. La orden nace con su{" "}
          <B>número corrido del comercio</B> (ej. #1042) y <B>no ocupa horario</B>: no entra en la
          agenda de turnos por hora.
        </P>
        <List>
          <Li>En la vista <B>Día</B> de la agenda aparece en la banda «Recepciones del día».</Li>
          <Li>En <B>Mes</B> lleva chip 🛠️ y el toggle «Ver entregas» la ubica en su fecha de entrega.</Li>
          <Li>
            Se imprime el <B>comprobante</B> del cliente (equipo, falla, fechas, seña) y la{" "}
            <B>etiqueta</B> para el equipo (N° grande, 58 mm).
          </Li>
        </List>
        <Captura base="taller-orden" alt="Detalle de una orden de servicio" />
      </Section>

      <Section id="presupuesto" title="3. Cotizar y enviar el presupuesto por WhatsApp">
        <P>
          Desde la tarjeta, <B>💰 Cotizar</B> abre el presupuesto manual ya precargado con cliente,
          equipo y falla. Armás el total con <B>partidas</B> (materiales + mano de obra, con memoria
          de precios) o con <B>precio cerrado</B>. Al crear el presupuesto, la orden pasa a{" "}
          <B>Presupuestada</B> y la tarjeta muestra su total y estado.
        </P>
        <P>
          Con <B>📲 Enviar presupuesto</B> sale el WhatsApp al cliente con el detalle y el link de{" "}
          <B>aprobación</B> (pública, sin cuenta, desde su seguimiento). Al aprobar, la orden avanza{" "}
          <B>sola a Aprobada</B> y podés reparar.
        </P>
        <P>
          <B>La excepción</B>: si al recibir el equipo ya cargaste un <B>precio estimado</B>, la orden
          nace Aprobada y la aprobación del cliente se salta. Solo hace falta aprobación nueva si el
          costo <B>cambia durante la reparación</B>: ahí creás el presupuesto con las partidas nuevas
          y lo enviás por WhatsApp.
        </P>
        <Captura base="taller-presupuesto" alt="Presupuesto de taller con partidas" />
      </Section>

      <Section id="reparacion" title="4. Reparación: repuestos, avance y prórroga">
        <List>
          <Li>
            <B>Repuestos reales</B>: cargás cada repuesto de la orden con descuento de stock y asiento
            en kardex (su costo suma al trabajo). Nada de texto libre: queda trazable.
          </Li>
          <Li>
            <B>Feed de actividad</B>: cada cambio (diagnóstico, presupuesto, aprobación, repuesto,
            prórroga, listo) queda en la línea de tiempo de la orden.
          </Li>
          <Li>
            <B>Esperando repuesto</B>: estado intermedio para que el tablero refleje el cuello de
            botella real.
          </Li>
          <Li>
            <B>📅 Prorrogar entrega</B>: corrés la fecha con un toque y el aviso al cliente sale por
            WhatsApp ya armado.
          </Li>
          <Li>
            <B>Diagnóstico y checklist de ingreso</B> opcionales en la ficha de la orden, para
            registrar el estado al recibir.
          </Li>
        </List>
      </Section>

      <Section id="equipo" title="5. Ficha de equipo: foto de recepción y firma">
        <P>
          Cada equipo tiene su ficha (marca, modelo, N° de cuadro/serie/Rodado/Patente según el tipo,
          color y notas), reutilizada por serie teléfono+identificador. La ficha del cliente muestra{" "}
          <B>🛠️ Equipos</B> con conteo de trabajos y último service. Podés <B>fotografiar el equipo al
          recibirlo</B> (foto de recepción visible en la orden) y pedir la <B>firma digital</B> del
          cliente al cobrar (se guarda en la orden).
        </P>
        <P>
          El alta online desde tu micrositio también crea la ficha (bloque opcional «Tu equipo» en la
          reserva), úsala por serie en cada visita.
        </P>
        <Captura base="taller-equipo" alt="Ficha de equipo" />
      </Section>

      <Section id="cobro" title="6. Cobro, entrega y recordatorio de service vencido">
        <P>
          Al terminar, <B>💰 Cobrar</B> cobra el trabajo (saldo tras la seña, con el mismo modal de
          turnos: medio de pago, vuelto y Factura C si tu Facturación está lista). La orden pasa a{" "}
          <B>completada</B>, el cliente recibe el aviso de «Listo para retirar» y el trabajo cuenta en
          el historial del cliente <B>al entregar</B>.
        </P>
        <P>
          El <B>recordatorio de service</B> sale solo: un cron diario busca equipos cuyo último
          trabajo fue hace más de 180 días (sin orden abierta) y manda el aviso por WhatsApp/push, con
          anti-spam de 90 días por equipo. El botón 🔔 de la ficha del cliente arma el mismo mensaje a
          mano.
        </P>
        <Captura base="taller-cobro" alt="Cobro de una orden" />
      </Section>

      <Section id="sin-fichas" title="7. Qué no aplica en taller (a propósito)">
        <List>
          <Li>
            <B>Sin fichas dinámicas de estética</B> (alergias, consentimientos): la ficha del taller es
            la del <B>equipo</B>, no la de la piel.
          </Li>
          <Li>
            <B>Sin «productos usados» en texto libre</B>: los insumos son repuestos reales de la orden
            con stock. (El campo de texto libre es solo de estética/servicios.)
          </Li>
          <Li>
            <B>Sin urgencia 24 hs</B> (es de oficios) y <B>sin asignación por mecánico con bloqueo de
            solape</B>: la orden no ocupa horario; la agenda con hora es para turnos.
          </Li>
        </List>
        <P>
          Sí aplica todo lo demás: turnera con agenda Mes/Día/Lista/Planificar, packs, giftcards,
          presupuestos con partidas, seña por Mercado Pago, Caja, Clientes, Mostrador y planes
          (Gratuito con 5 solicitudes + 5 pedidos, plan pago «Taller» y Gestión integral).
        </P>
      </Section>
    </ManualShell>
  );
}
