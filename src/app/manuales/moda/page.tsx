import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Ropa y accesorios | Portal 659",
  description:
    "Manual de moda e indumentaria: variantes de una dimensión y combinadas, guía de talles, fotos por color, combos armables por talle/color, apartado con seña, cancelación con motivo, vencimiento de transferencias, empaque tildado y reparto por franjas.",
  alternates: { canonical: "/manuales/moda" },
};

export default function ModaPage() {
  return (
    <ManualShell
      title="Ropa y accesorios 👗"
      intro={
        <>
          Para indumentaria, calzado y accesorios. Tu panel es el de <strong>venta minorista</strong>:
          pedidos con empaque, mostrador, catálogo por talles y colores, y las finanzas del plan
          Gestión. Antes leé el{" "}
          <a className="text-primary font-medium" href="/manuales/basico">
            manual básico
          </a>{" "}
          y{" "}
          <a className="text-primary font-medium" href="/manuales/catalogo">
            Catálogo y menú
          </a>
          .
        </>
      }
      toc={[
        { id: "panel", label: "1. Tu panel" },
        { id: "variantes", label: "2. Variantes: una dimensión o combinadas" },
        { id: "combos", label: "3. Combos armables por talle/color" },
        { id: "pedidos", label: "4. Pedidos: empaque tildado y entrega ya" },
        { id: "apartado", label: "5. Apartado con seña" },
        { id: "pagos", label: "6. Transferencias con vencimiento y cancelación con motivo" },
        { id: "reparto", label: "7. Reparto por franjas" },
        { id: "planes", label: "8. Planes de moda" },
      ]}
      nextLinks={[
        { href: "/manuales/catalogo", label: "Catálogo y menú" },
        { href: "/manuales/mostrador", label: "Mostrador y POS" },
        { href: "/manuales/caja-finanzas", label: "Caja y finanzas" },
      ]}
    >
      <Section id="panel" title="1. Tu panel">
        <P>
          Trabajás con <B>Pedidos</B> (flujo de empaque), <B>Mostrador</B>, <B>Catálogo</B> (vista de
          productos con sus solapas: Productos · Categorías · Opciones · Precios por volumen ·
          Combos), <B>Tarjetas</B> de regalo, <B>Clientes</B>, <B>Caja/Gastos/Bancos/Facturación</B>{" "}
          y <B>Estadísticas</B>. No hay Comanda ni Mesas: lo tuyo es empaque y entrega.
        </P>
        <Captura base="moda-dashboard" alt="Panel de moda" />
      </Section>

      <Section id="variantes" title="2. Variantes: solo color, solo talle o color × talle">
        <P>
          Cada producto puede tener variantes de <B>una sola dimensión</B>: solo color (una cartera en
          tres colores), solo talle (un modelo con varios talles) o ambas combinadas. En la ficha
          cargás una fila por combinación con precio, promo, stock y SKU propios; la dimensión que no
          uses queda vacía, sin filas incompletas. El selector del micrositio resuelve solo la
          dimensión única al abrir la ficha.
        </P>
        <List>
          <Li>
            <B>Guía de talles</B> por producto, visible junto al selector (se oculta sola cuando
            ninguna variante tiene talle).
          </Li>
          <Li>
            <B>Fotos por color</B>: cada color puede mostrar su foto en la ficha.
          </Li>
          <Li>
            El stock se descuenta <B>por variante</B> al crear el pedido y se repone al cancelar.
          </Li>
        </List>
        <Captura base="moda-variantes" alt="Variantes color por talle" />
      </Section>

      <Section id="combos" title="3. Combos armables por talle y color">
        <P>
          En la vista <B>Combos</B> armás paquetes eligiendo componentes y cantidades (con el editor
          genérico de ofertas). Si un componente tiene variantes, el comprador <B>arma cada unidad al
          pedir</B> —«1× Lisa Blanca M + 1× Lisa Azul XL»— eligiendo color y talle por pieza, con
          stock filtrado en vivo. La selección viaja en el pedido, se valida en el servidor y el
          stock descuenta por variante. En el Mostrador rige la misma regla: el mismo combo con otro
          armado es una línea separada.
        </P>
      </Section>

      <Section id="pedidos" title="4. Pedidos: empaque tildado y «Entregar ya»">
        <P>
          El flujo es corto y directo:{" "}
          <B>Nuevo → Empaquetando → Listo → Enviado → Entregado</B>. En Empaquetando podés{" "}
          <B>tildar producto por producto</B> (con progreso «Empaque n/m» y badge 📦 en el Kanban);
          si activás <B>«Exigir tildado para Listo»</B>, el sistema bloquea el pase con algún ítem sin
          tildar. El atajo <B>«Entregar ya»</B> lleva el pedido directo a Entregado cuando el paso
          intermedio ya no hace falta.
        </P>
        <Captura base="moda-pedidos" alt="Pedidos de moda en empaque" />
      </Section>

      <Section id="apartado" title="5. Apartado con seña">
        <P>
          Para reservar una prenda sin pagarla completa: el cliente elige <B>Apartado</B> al pedir y
          paga una <B>seña</B> (saldo al retirar). El pago de la seña se genera con tu cuenta de{" "}
          <B>Mercado Pago</B> conectada y se acredita solo. El apartado tiene{" "}
          <B>vencimiento</B>: si no se completa en el plazo, el sistema libera la reserva y repone el
          stock. El saldo restante se ve en el detalle del pedido para cobrarlo al entregar.
        </P>
      </Section>

      <Section id="pagos" title="6. Transferencias con vencimiento y cancelación con motivo">
        <P>
          <B>Transferencia con vencimiento</B> (pill en Configuración: 2/6/12/24/48 hs): el pedido
          nace con su plazo sellado. Una hora antes vence, el panel te avisa; vencido, el pedido se{" "}
          <B>auto-cancela</B> con el motivo «El pago por transferencia se venció…», se repone el stock
          y se avisa al cliente. Marcarlo como cobrado congela el plazo.
        </P>
        <P>
          <B>Rechazar o cancelar pide motivo obligatorio</B> (presets «No hay stock», «A pedido del
          cliente», «Se agotó el producto», «Cerramos por hoy» + texto libre). El cliente lo recibe
          con la notificación y queda registrado quién canceló (el comercio o el sistema).
        </P>
      </Section>

      <Section id="reparto" title="7. Reparto por franjas">
        <P>
          El cliente sabe cuándo le llega: elegís tus <B>horarios de reparto</B> y un tiempo de
          preparación; en el checkout ve los próximos turnos y elige. <B>Fuera de horario el pedido
          entra igual</B> con el próximo turno (nunca un callejón sin salida). Desde el interruptor
          🛵 del encabezado podés <B>pausar el reparto</B> (duración + mensaje para el cliente),
          forzar abierto o cargar un horario especial para un día puntual. Si repartís sin grilla,
          activá <B>«Se coordina»</B> y el checkout ofrece coordinar por WhatsApp.
        </P>
        <Captura base="moda-reparto" alt="Franjas de reparto" />
      </Section>

      <Section id="planes" title="8. Planes de moda">
        <List>
          <Li>
            <B>Gratuito</B>: 5 pedidos online por mes (con carrito), sin Mostrador completo ni
            analítica.
          </Li>
          <Li>
            <B>Básico</B>: pedidos ilimitados + analítica de 7 días y gestión de reseñas.
          </Li>
          <Li>
            <B>Gestión integral</B>: suma Mostrador, Caja, Gastos, Bancos, Clientes, impresión de
            tickets, Facturación y analítica completa.
          </Li>
        </List>
        <P>
          Las variantes, la guía de talles, las fotos por color, los combos, los packs y los precios
          por volumen son el producto mismo: no están gateados por plan. Precios vigentes en{" "}
          <a className="text-primary font-medium" href="/planes">
            /planes
          </a>
          .
        </P>
      </Section>
    </ManualShell>
  );
}
