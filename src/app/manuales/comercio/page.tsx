import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Comercio de barrio | Portal 659",
  description:
    "Manual detallado de comercio de barrio: catálogo y vidriera, envasado de granel a paquetes, pedidos con empaque, mostrador POS con balanza, caja multi-caja, reparto por franjas y tarjetas de regalo.",
  alternates: { canonical: "/manuales/comercio" },
};

export default function ComercioPage() {
  return (
    <ManualShell
      title="Comercio de barrio 🏪"
      intro={
        <>
          Detallado para almacenes, verdulerías, carnicerías, kioscos, librerías, ferreterías y todo
          lo que se vende cerca. Antes leé el{" "}
          <a className="text-primary font-medium" href="/manuales/basico">
            manual básico
          </a>
          .
        </>
      }
      toc={[
        { id: "panel", label: "1. Tu panel" },
        { id: "catalogo", label: "2. Catálogo y vidriera" },
        { id: "envasado", label: "3. Envasado: del granel al paquete" },
        { id: "pedidos", label: "4. Pedidos: empaque y entrega" },
        { id: "mostrador", label: "5. Mostrador POS con balanza" },
        { id: "caja", label: "6. Caja y turnos" },
        { id: "config", label: "7. Configuración propia" },
        { id: "vidriera", label: "8. Tu vidriera online y giftcards" },
      ]}
      nextLinks={[
        { href: "/manuales/gastronomia", label: "Gastronomía" },
        { href: "/manuales/reparto", label: "Repartidor y entregas" },
        { href: "/manuales/pesables", label: "Venta por peso" },
      ]}
    >
      <Section id="panel" title="1. Tu panel">
        <P>
          Tu panel muestra el resumen del día y las secciones por grupos: <B>Ventas</B> (Pedidos,
          Mostrador, Caja), <B>Catálogo</B> (Catálogo, Alta rápida, Inventario, Asistente de
          precios), <B>Marketing</B> (Promos, Tarjetas, Reseñas), <B>Clientes</B>,{" "}
          <B>Finanzas</B> (Gastos, Bancos, Facturación) y <B>Estadísticas</B>. A diferencia de
          gastronomía, acá no hay Comanda ni Mesas: lo tuyo es empaque y entrega, no cocina.
        </P>
        <Captura base="comercio-alta-dashboard" alt="Panel del comercio" />
      </Section>

      <Section id="catalogo" title="2. Catálogo y vidriera">
        <P>
          En <B>Catálogo</B> cargás tus productos con foto, precio y stock. Podés importarlos desde
          Excel, traerlos por WhatsApp e imprimir <B>etiquetas</B> con precio para la góndola
          (térmicas o adhesivas). El buscador filtra mientras escribís y la lista pagina: con miles
          de productos el panel no se frena.
        </P>
        <P>
          Si querés que tu micrositio se vea como <B>vidriera</B> (grilla de fotos estilo moda en vez
          de lista), activala en tu configuración. La vista de grilla se usa solo cuando el catálogo
          es simple (sin paquetes, sin venta por kilo ni variantes con modificadores); si tu
          catálogo mezcla esos casos, el micrositio sigue en lista automáticamente. El detalle de
          carga, opciones, volumen, promos, IVA y precios desde el costo está en{" "}
          <a className="text-primary font-medium" href="/manuales/catalogo">
            Catálogo y menú
          </a>
          , y el stock en{" "}
          <a className="text-primary font-medium" href="/manuales/inventario">
            Inventario
          </a>
          .
        </P>
        <Captura base="comercio-catalogo" alt="Catálogo del comercio" />
      </Section>

      <Section id="envasado" title="3. Envasado: del granel al paquete">
        <P>
          Si comprás a granel (ej. nueces por 20 kg) y vendés paquetes: cargá el granel como{" "}
          <B>insumo con stock</B> (unidad base kg) y el producto terminado como{" "}
          <B>producto envasado</B> (su stock cuenta paquetes). En <B>Preparación y Costo → 🫙
          Envasado</B> elegís el producto, pesás cada bolsa (balanza en vivo o kilos a mano), se
          imprime la etiqueta con el peso real y el total, y al <B>guardar el lote</B> se descuentan
          los insumos (con la merma), se suman los paquetes y se recalcula el costo.
        </P>
        <P>
          Online, el cliente lleva «el paquete» a precio fijo; en el Mostrador, cada etiqueta
          escaneada entra como una línea con su peso. El detalle completo está en{" "}
          <a className="text-primary font-medium" href="/manuales/pesables">
            Venta por peso
          </a>
          .
        </P>
      </Section>

      <Section id="pedidos" title="4. Pedidos: empaque y entrega">
        <P>
          El pedido online sigue este recorrido:{" "}
          <B>Nuevo → Empaquetando → Listo → Enviado → Entregado</B>. En Empaquetando podés tildar
          producto por producto para no olvidarte nada (con el interruptor «Exigir tildado para
          Listo» el pase se bloquea si falta alguno) y avisarle al cliente por WhatsApp en cada paso.
          El atajo <B>«Entregar ya»</B> salta directo a Entregado cuando el paso intermedio ya no
          hace falta.
        </P>
        <Captura base="comercio-recepcion-pedidos" alt="Pedidos del comercio" />
      </Section>

      <Section id="mostrador" title="5. Mostrador POS con balanza">
        <P>
          Buscá por nombre o <B>código de barras</B>. Los productos marcados{" "}
          <B>«Por peso»</B> te piden los kilos (a mano o directo desde la <B>balanza</B> conectada,
          que se abre con <B>Alt</B> y se auto-recupera si la conexión se cae) y para lo suelto tenés
          la línea de <B>monto manual</B>. También podés guardar el teléfono del cliente para sumarlo
          a tu agenda.
        </P>
        <P>
          La balanza funciona con <B>cualquier marca</B> (USB directo, adaptador USB-serial DB9 o
          Bluetooth): el portal detecta los baudios automáticamente y entiende los formatos de texto
          más comunes (kg, gramos y frames continuos). La guía de conexión y el botón{" "}
          <B>Probar balanza</B> están en <B>Configuración → Balanza</B>. Si tu balanza no envía sola,
          apretá su tecla Imprimir/Enviar mientras el portal lee.
        </P>
        <P>
          Con <B>lector de código de barras</B> no hace falta hacer clic: leé el código y el producto
          se agrega solo, y volver a leer el mismo código <B>suma cantidades</B>. Funciona incluso si
          la lectura cae mientras estás en otro campo (kilos, cliente, notas). Los productos con
          variantes o modificadores abren su selector para elegir; un código que no existe sólo
          muestra un aviso. En pantallas de escritorio el Mostrador ofrece la vista{" "}
          <B>POS</B> con modal de cobro y atajos de teclado: todo el detalle está en{" "}
          <a className="text-primary font-medium" href="/manuales/mostrador">
            Mostrador y POS
          </a>
          .
        </P>
        <Captura base="comercio-mostrador-grid" alt="Mostrador del comercio" />
      </Section>

      <Section id="caja" title="6. Caja y turnos">
        <P>
          En <B>Caja</B> abrís el turno con el fondo inicial, registrás ingresos y retiros, hacés el{" "}
          <B>arqueo</B> y cerrás el día (cierre Z). Podés llevar <B>varias cajas</B> (cada una con su
          turno y su cierre, atajo desde la pill del encabezado) y, si querés, exigir caja abierta
          para poder cobrar desde el Mostrador. El detalle completo —multi-caja, traspasos,
          reembolsos, ajuste post-cierre y el libro bancario— está en{" "}
          <a className="text-primary font-medium" href="/manuales/caja-finanzas">
            Caja y finanzas
          </a>
          .
        </P>
        <Captura base="comercio-caja" alt="Caja del comercio" />
      </Section>

      <Section id="config" title="7. Configuración propia">
        <P>
          Además de lo básico (perfil, ubicación, pagos), definí tus{" "}
          <B>horarios de reparto</B> y el tiempo de preparación del pedido: el cliente elige turno de
          entrega entre los próximos horarios. Si un día no repartís, <B>pausá el reparto</B> desde
          el interruptor del encabezado (con mensaje y duración): los pedidos siguen entrando con el
          próximo turno disponible. Podés forzar «abierto» o cargar <B>días especiales</B> (extender
          el horario un día puntual). Si repartís sin horarios fijos, activá <B>«Se coordina»</B> y el
          checkout muestra «coordinamos por WhatsApp» en vez de turnos.
        </P>
        <Captura base="comercio-alta-config-perfil" alt="Perfil del comercio" />
        <Captura base="comercio-alta-config-ubicacion" alt="Ubicación y horarios" />
        <Captura base="comercio-alta-config-pagos" alt="Pagos y entrega" />
      </Section>

      <Section id="vidriera" title="8. Tu vidriera online, tarjetas de regalo e impresión">
        <P>
          Tu micrositio muestra el catálogo con buscador y carrito (en lista o en vidriera según tu
          configuración). Compartí el link o el QR y los vecinos te compran directo, sin comisiones.
        </P>
        <P>
          Las <B>tarjetas de regalo</B> se venden en el micrositio y en el Mostrador, y se emiten{" "}
          <B>automáticamente al cobrar</B> cada unidad vendida (con su código, saldo y ficha pública
          para compartir). Se gestionan en el tab <B>Tarjetas</B>.
        </P>
        <P>
          Imprimí tickets de venta y etiquetas desde <B>Configuración → Impresora</B> (o con la
          impresora de etiquetas adhesivas de <B>Configuración → Balanza</B>), y activá las alertas
          en tu celu para no perderte ningún pedido.
        </P>
        <Captura base="comercio-alta-micrositio" alt="Micrositio del comercio" />
        <Captura base="comercio-impresora-config" alt="Impresora del comercio" />
        <Captura base="comercio-alertas-config" alt="Alertas del comercio" />
      </Section>
    </ManualShell>
  );
}
