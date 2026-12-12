import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Gastronomía | Portal 659",
  description:
    "Manual detallado de gastronomía: pedidos online y delivery, comanda de cocina, mesas y precuenta, mostrador, menú, preparación y costo, reparto, pantalla TV e impresión.",
  alternates: { canonical: "/manuales/gastronomia" },
};

export default function GastronomiaPage() {
  return (
    <ManualShell
      title="Gastronomía 🍽️"
      intro={
        <>
          Detallado para rotiserías, pizzerías, empanadas y comida casera. Antes leé el{" "}
          <a className="text-primary font-medium" href="/manuales/basico">
            manual básico
          </a>
          .
        </>
      }
      toc={[
        { id: "pedidos", label: "1. Pedidos online y delivery" },
        { id: "comanda", label: "2. Comanda de cocina (KDS)" },
        { id: "mostrador", label: "3. Mostrador" },
        { id: "mesas", label: "4. Mesas y precuenta" },
        { id: "menu", label: "5. Menú, Preparación y Costo e Inventario" },
        { id: "reparto", label: "6. Tiempos, reparto y repartidor" },
        { id: "impresion", label: "7. Impresión, tickets e IVA" },
        { id: "tv", label: "8. Pantalla TV de tu carta" },
      ]}
      nextLinks={[
        { href: "/manuales/comercio", label: "Comercio de barrio" },
        { href: "/manuales/pesables", label: "Venta por peso" },
        { href: "/manuales/reparto", label: "Repartidor y entregas" },
      ]}
    >
      <Section id="pedidos" title="1. Pedidos online y delivery">
        <P>
          Los pedidos que entran por tu micrositio aparecen en <B>Pedidos</B> con su estado. El
          recorrido normal es:{" "}
          <B>Nuevo → Preparando → Listo → Enviado → Entregado</B>. Tocá cada pedido para ver el
          detalle (cliente, dirección, pago) y avanzarlo. En cada paso el cliente recibe el aviso
          por WhatsApp y el push con el link de seguimiento.
        </P>
        <P>
          Para pedidos apurados está el atajo <B>«Entregar ya»</B> (en la tarjeta del Kanban y en el
          detalle, nunca en la Comanda): salta los pasos intermedios directo a Entregado. Solo
          aparece cuando realmente salta algo, y si salta más de un paso pide confirmación. La
          cocina con «exigir tildado» también frena el salto si quedan platos sin tildar.
        </P>
        <Captura base="recepcion-pedidos" alt="Panel de pedidos" />
      </Section>

      <Section id="comanda" title="2. Comanda de cocina (KDS)">
        <P>
          La pestaña <B>Comanda</B> es la pantalla de tu cocina: muestra solo lo que hay que
          elaborar. Cada producto tiene el interruptor{" "}
          <B>«Requiere elaboración»</B>: las bebidas y lo que sale directo no pasan por cocina, no
          imprimen comanda ni cuentan en el badge. Tildá los platos a medida que salen (
          <B>«Exigir tildado para Listo»</B> bloquea el pase si falta alguno) y usá el modo de
          pantalla completa en el celu o la tablet de la cocina.
        </P>
        <Captura base="recepcion-comanda" alt="Comanda de cocina" />
      </Section>

      <Section id="mostrador" title="3. Mostrador">
        <P>
          Para la venta en el local: buscás el producto (o por código de barras), lo agregás y
          elegís <B>venta directa</B> (cobra y listo), <B>retiro</B> o <B>delivery</B>. Lo que
          requiere cocina manda comanda automáticamente; lo demás sale directo al cobrar. El detalle
          completo de la pantalla nueva (vistas Clásica/POS, modal de cobro, pago combinado, atajos)
          está en{" "}
          <a className="text-primary font-medium" href="/manuales/mostrador">
            Mostrador y POS
          </a>
          .
        </P>
        <Captura base="mostrador-grid" alt="Mostrador" />
      </Section>

      <Section id="mesas" title="4. Mesas y precuenta">
        <P>
          Armá el plano de tu salón y abrí cada mesa para ir cargando consumiciones (con el mismo
          buscador y lector del Mostrador; las etiquetas de balanza se leen solo en el Mostrador, en
          Mesas se pesa con el botón o a mano). La pantalla de la mesa tiene dos momentos: catálogo
          (buscador y categorías) y detalle (consumiciones, carrito, pago).
        </P>
        <List>
          <Li>
            <B>Precuenta</B>: imprimí la cuenta abierta (ítems + total) con la leyenda «no es
            comprobante de pago» para llevarla a la mesa.
          </Li>
          <Li>
            <B>Cobro y cierre</B>: cobrá la cuenta (simple o combinada, con vuelto), liberá la mesa
            y, si tildaste <B>Con fiscal</B>, sale <B>una sola Factura C por el total de la mesa</B>{" "}
            con los ítems agregados.
          </Li>
          <Li>
            <B>Cobros parciales</B>: «uno paga su parte» queda registrado sin cerrar la mesa y suma
            a la Caja de su día.
          </Li>
        </List>
        <Captura base="mesas-grid" alt="Plano de mesas" />
      </Section>

      <Section id="menu" title="5. Menú, Preparación y Costo e Inventario">
        <P>
          La carta se carga en <B>Catálogo → Menú</B> (platos, opciones, precios por volumen y promos:
          mirá{" "}
          <a className="text-primary font-medium" href="/manuales/catalogo">
            Catálogo y menú
          </a>
          , incluido el asistente visual de carta). En <B>Preparación y Costo</B> cargás insumos con
          su merma y armás la preparación de cada plato para conocer su costo real y food-cost, con
          semáforo configurable (detalle en{" "}
          <a className="text-primary font-medium" href="/manuales/preparacion-costos">
            el manual
          </a>
          ). El stock, las compras y la reposición viven en{" "}
          <a className="text-primary font-medium" href="/manuales/inventario">
            Inventario
          </a>
          .
        </P>
        <Captura base="costos-preparacion" alt="Preparación y Costo" />
      </Section>

      <Section id="reparto" title="6. Tiempos, reparto y repartidor">
        <P>
          En <B>Configuración</B> definí tu <B>tiempo de preparación</B> (lo que ve el cliente al
          pedir), tus <B>repartidores</B> y si aceptás retiro, domicilio o ambos (con zonas y tarifa
          de envío por zona si trabajás así). Cómo dar de alta a tu repartidor, la app y el punto
          vivo están en{" "}
          <a className="text-primary font-medium" href="/manuales/reparto">
            Repartidor y entregas
          </a>
          . Con el interruptor del encabezado pausás la venta online (Abierto/Cerrado) sin tocar los
          horarios.
        </P>
      </Section>

      <Section id="impresion" title="7. Impresión, tickets e IVA discriminado">
        <P>
          Con la <B>impresión automática</B> activada, cada pedido aceptado imprime su comanda solo;
          si algo falla, desde el pedido podés reimprimir o usar el ticket por pantalla. El
          encabezado de los documentos lleva tu logo redondo + nombre y las líneas que actives
          (dirección, teléfono/WhatsApp, redes).
        </P>
        <P>
          El ticket de venta imprime el bloque <B>IVA incluido en el total</B> (neto gravado, IVA
          21%, IVA 10,5%, exento e IVA contenido) según la alícuota de cada producto, con la leyenda
          de Transparencia Fiscal. Es informativo: tu Factura C sigue siendo clase C.
        </P>
        <Captura base="impresora-config" alt="Configuración de impresora" />
      </Section>

      <Section id="tv" title="8. Pantalla TV de tu carta">
        <P>
          Con el plan Gestión podés mostrar tu carta en un televisor del local (tab{" "}
          <B>Pantalla TV</B>): rotan tus productos destacados, promos y —si lo activás— el{" "}
          <B>QR de pedidos online</B>. La carta se instala como app en el Chrome del Android TV y se
          abre con un link corto de 4 letras; desde el celular podés cambiar de pantalla a distancia
          (mando). El paso a paso está en{" "}
          <a className="text-primary font-medium" href="/manuales/pantalla-tv">
            Pantalla TV
          </a>
          .
        </P>
      </Section>
    </ManualShell>
  );
}
