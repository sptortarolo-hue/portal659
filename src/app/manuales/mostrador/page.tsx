import type { Metadata } from "next";
import { ManualShell, Section, SubTitle, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Mostrador y POS | Portal 659",
  description:
    "Manual del mostrador: vistas Clásica y POS de escritorio, venta directa/retiro/delivery, cobrar al retirar, modal de cobro y atajos F2/F8, pago combinado, vuelto, fiado, QR de Mercado Pago, balanza y lector manos libres, stock y modo sin internet.",
  alternates: { canonical: "/manuales/mostrador" },
};

export default function MostradorPage() {
  return (
    <ManualShell
      title="Mostrador y POS 🛒"
      intro={
        <>
          La pantalla para cobrar en el local. Vive en la barra lateral, grupo{" "}
          <span className="font-medium">Ventas → Mostrador</span>, y necesita el plan{" "}
          <span className="font-medium">Gestión integral</span> (o el Básico en moda, para pedidos;
          el Mostrador completo es de Gestión). Funciona igual en gastronomía, comercio, moda,
          estética y taller.
        </>
      }
      toc={[
        { id: "vistas", label: "1. Dos vistas: Clásica y POS" },
        { id: "modalidades", label: "2. Directa, retiro y delivery" },
        { id: "cobrar-retirar", label: "3. Cobrar al retirar" },
        { id: "cobro", label: "4. El modal de cobro (F2/F8)" },
        { id: "combinado-vuelto", label: "5. Pago combinado y vuelto" },
        { id: "atajos", label: "6. Teclado: F2, F3, F4, F5, F8" },
        { id: "buscar-escanear", label: "7. Buscar, escanear y pesar" },
        { id: "descuentos", label: "8. Descuentos, fiado y giftcards" },
        { id: "offline", label: "9. Sin internet: vender y sincronizar" },
      ]}
      nextLinks={[
        { href: "/manuales/caja-finanzas", label: "Caja y finanzas" },
        { href: "/manuales/pesables", label: "Venta por peso" },
        { href: "/manuales/comercio", label: "Comercio de barrio" },
      ]}
    >
      <Section id="vistas" title="1. Dos vistas: Clásica y POS">
        <P>
          El Mostrador tiene dos aspectos, elegido con el interruptor de vista del encabezado (se
          recuerda por navegador):
        </P>
        <List>
          <Li>
            <B>Clásica</B> (la de siempre): grilla de tarjetas paginada («Ver N más»), buscador
            arriba, ticket a un costado y cobro en el pie. Es la única vista en celular.
          </Li>
          <Li>
            <B>POS</B> (solo pantallas de 768 px o más, como una PC de caja): pantalla densa tipo
            prototipo, grilla con teclado en pantalla, búsqueda por nombre inline con la fila
            resaltada, paneles de descuento y monto manual siempre visibles y{" "}
            <B>modal de cobro</B> propio. En pantallas chicas vuelve solo a Clásica.
          </Li>
        </List>
        <Captura base="mostrador-grid" alt="Mostrador en vista clásica" />
        <Captura base="mostrador-pos" alt="Mostrador en vista POS de escritorio" />
      </Section>

      <Section id="modalidades" title="2. Tres modalidades: Directa, Retiro y Delivery">
        <List>
          <Li>
            <B>Venta directa</B> (la que arranca por defecto en POS): nace cerrada y cobrada, sin
            pedido. Ideal para el mostrador rápido: botón único <B>Cobrar</B> que imprime el ticket
            no fiscal, con check «Con fiscal» apagado por defecto si tu Facturación está lista.
          </Li>
          <Li>
            <B>Retiro</B>: crea un pedido con flujo (Nuevo → Preparando/Empaquetando → Listo), con
            número de talón para llamar al cliente.
          </Li>
          <Li>
            <B>Delivery</B>: pedido con teléfono, dirección, zona y tarifa de envío (tarifa única,
            gratis desde un monto o por zonas del comercio).
          </Li>
        </List>
        <P>
          Lo que requiere elaboración manda comanda a cocina; lo demás sale directo al cobrar (en
          mesas, las consumiciones sin cocina quedan en la cuenta). El stock se descuenta en la
          misma operación y se repone si la venta se anula.
        </P>
      </Section>

      <Section id="cobrar-retirar" title="3. Cobrar al retirar (pedidos sin cobrar)">
        <P>
          Para el mostrador con espera (la rotisería que arma el pedido y cobra al entregar la
          bolsa): prendé <B>Cobrar al retirar</B> en modalidad Retiro. La venta se arma{" "}
          <B>sin medio de pago</B>, queda pendiente de cobro con su talón y el{" "}
          <B>nombre del cliente obligatorio</B> para ubicarla al retirar. Al llegar el cliente,
          cargás el pedido pendiente con «ajustar al retirar» (podés agregar o quitar ítems),
          elegís el medio y cobrás. Como todavía no hay medio al armarla, no corre el descuento en
          efectivo de la carga: se aplica al cobrar.
        </P>
      </Section>

      <Section id="cobro" title="4. El modal de cobro">
        <P>
          En POS, el botón de cobro abre un <B>modal</B>: elegís el medio (Efectivo,{" "}
          <B>QR Mercado Pago</B>, Transferencia, Tarjeta, <B>🪙 Combinado</B> o Fiado), el monto
          entra con el <B>total grande a 44 px</B> siempre visible, y el comprobante se elige adentro
          (sin garante fiscal, el test de impresión sale como ticket común). El QR de Mercado Pago
          es <B>interoperable (EMVCo)</B> como camino primario — se escanea con cualquier app — con
          la preferencia de pago como respaldo; la acreditación se confirma sola por sondeo.
        </P>
        <Captura base="mostrador-cobro" alt="Modal de cobro del POS" />
        <SubTitle>Comprobante fiscal</SubTitle>
        <P>
          El check <B>Con fiscal</B> (solo si tu Facturación está lista) emite una <B>Factura C</B>{" "}
          por la venta con los datos del receptor. En venta directa el receptor siempre puede
          cargarse; queda junto al pago, sin desplegar paneles.
        </P>
      </Section>

      <Section id="combinado-vuelto" title="5. Pago combinado y vuelto («¿Con cuánto paga?»)">
        <P>
          Una venta puede cobrarse con <B>varios medios a la vez</B>: elegí 🪙 Combinado, cargá una
          fila por medio con su monto y el modal muestra en vivo <B>«Falta $X»</B> hasta llegar a
          cero («Pagado ✓»). Los atajos <B>💵 Efectivo</B> y <B>🏦 Transferencia</B> cargan el saldo
          que falta; el resto va con «＋ Sumar medio». El cobrado queda discriminado por medio en
          Caja, Estadísticas y el ticket (una línea por medio + TOTAL PAGADO).
        </P>
        <P>
          Para efectivo simple, el campo <B>«¿Con cuánto paga?»</B> ofrece chips de un toque
          (Exacto $total y billetes redondos) y muestra el <B>vuelto en vivo</B>; si no alcanza,
          avisa cuánto falta y no deja enviar. Vacío = monto exacto, como siempre.
        </P>
      </Section>

      <Section id="atajos" title="6. Teclado de caja: F2, F3, F4, F5, F8">
        <List>
          <Li>
            <B>F2</B>: cobrar. En POS abre el modal de cobro; en Clásica cobra con ticket.
          </Li>
          <Li>
            <B>F8</B>: cobrar con Factura C. En POS desaparece como atajo: el comprobante se elige
            dentro del modal de cobro.
          </Li>
          <Li>
            <B>F3</B>: panel de descuento. <B>F4</B>: monto manual (cursor en el $).{" "}
            <B>F5</B>: consultar precio.
          </Li>
          <Li>
            <B>Enter</B> en el buscador agrega el producto; en el monto manual agrega la línea y
            vuelve el foco al buscador; el segundo Enter pegado cobra. <B>Alt</B> abre la balanza.
          </Li>
        </List>
        <P>
          Los atajos solo actúan con el Mostrador visible y ningún modal ajeno abierto; adentro de
          un modal, F2/F8 confirman ese modal.
        </P>
      </Section>

      <Section id="buscar-escanear" title="7. Buscar, escanear y pesar">
        <P>
          Buscá por <B>nombre</B> (insensible a tildes) con flechas y Enter, por <B>SKU</B>, o con el{" "}
          <B>lector de códigos «manos libres»</B>: la ráfaga del lector USB/Bluetooth agrega el
          producto aunque el foco esté en otro campo, y volver a leer el mismo código suma cantidad.
          Las variantes, opciones y combos abren su selector (no se adivina la elección).
        </P>
        <P>
          Para productos <B>por peso</B>: kilos a mano o desde la <B>balanza</B> (Web Serial en
          Chrome/Edge de PC; se abre con <B>Alt</B>). El lector se auto-recupera solo si se cae la
          conexión (sin recargar la página ni ir a Configuración): reintenta, re-detecta y, si hace
          falta, pide re-elegir la balanza adentro del modal. Si tu balanza imprime etiquetas con
          código, el lector las lee directo (una línea por etiqueta, con su peso). Todo esto en
          detalle está en{" "}
          <a className="text-primary font-medium" href="/manuales/pesables">
            Venta por peso
          </a>
          .
        </P>
      </Section>

      <Section id="descuentos" title="8. Descuentos, fiado y giftcards">
        <P>
          El pie de la venta muestra <B>subtotal, descuentos y total en vivo</B> según el medio
          elegido (el descuento en efectivo se calcula igual en pantalla y en el servidor). El
          descuento manual $/% se aplica sobre la base elegible: los productos marcados «no recibe
          descuento manual» quedan afuera y el panel lo avisa. La línea <B>＋ Monto</B> carga ventas
          sin producto (sin stock). El <B>fiado</B> abre el selector de cliente (alta al vuelo por
          teléfono) y queda en la cuenta corriente del cliente. Las <B>tarjetas de regalo</B> se
          venden y se canjean desde el mismo cobro.
        </P>
      </Section>

      <Section id="offline" title="9. Sin internet: vender igual">
        <P>
          Si se corta la conexión, el panel <B>arranca offline</B> con la última foto guardada
          (catálogo, mesas y caja de este dispositivo) y las ventas se <B>encolan</B> con interfaz
          optimista: ves la venta como hecha, con su número provisorio. Al volver la red se
          sincronizan en orden, una sola vez por venta (sin duplicar). Si dos equipos venden lo
          mismo offline, el visor de conflictos te muestra el choque para resolverlo. La impresión
          de contingencia sale por el agente local o la app en el mismo equipo (ver el manual
          básico, sección Impresora).
        </P>
      </Section>
    </ManualShell>
  );
}
