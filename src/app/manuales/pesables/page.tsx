import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Venta por peso | Portal 659",
  description:
    "Manual completo de la venta por peso: configurar mÃºltiplo y peso mÃ­nimo, modo confirmar (pesar antes de cobrar), envÃ­o del pedido pesado por WhatsApp, etiquetas de balanza con lector, etiquetas adhesivas PL-500 y cobro en efectivo, transferencia o Mercado Pago.",
  alternates: { canonical: "/manuales/pesables" },
};

export default function PesablesPage() {
  return (
    <ManualShell
      title="Venta por peso ðŸ¥©âš–ï¸"
      intro={
        <>
          Todo lo que necesitÃ¡s para vender al peso: carnicerÃ­as, verdulerÃ­as, pollajerÃ­as,
          fiambrerÃ­as, granjas y todo lo que se pesa antes de vender. Antes leÃ© el{" "}
          <a className="text-primary font-medium" href="/manuales/basico">
            manual bÃ¡sico
          </a>{" "}
          y el de{" "}
          <a className="text-primary font-medium" href="/manuales/comercio">
            Comercio de barrio
          </a>
          .
        </>
      }
      toc={[
        { id: "que-es", label: "1. QuÃ© es la venta por peso" },
        { id: "cargar", label: "2. Cargar un producto por peso" },
        { id: "config", label: "3. La configuraciÃ³n âš–ï¸ Venta por kilo" },
        { id: "cliente", label: "4. QuÃ© ve tu cliente al elegir el peso" },
        { id: "estimado", label: "5. Modo Estimado" },
        { id: "confirmar", label: "6. Modo Confirmar: pesar y reciÃ©n cobrar" },
        { id: "etiquetas-lector", label: "7. Etiquetas de balanza con lector" },
        { id: "etiquetas-adhesivas", label: "8. Etiquetas adhesivas (PL-500)" },
        { id: "faq", label: "9. Preguntas frecuentes" },
      ]}
      nextLinks={[
        { href: "/manuales/comercio", label: "Comercio de barrio" },
        { href: "/manuales/mostrador", label: "Mostrador y POS" },
        { href: "/manuales/basico", label: "Uso bÃ¡sico" },
      ]}
    >
      <Section id="que-es" title="1. QuÃ© es la venta por peso">
        <P>
          Un producto <B>por peso</B> se vende por kilo: cargÃ¡s el precio de un kilo y el cliente
          elige cuÃ¡ntos kilos quiere. No lleva stock (no se descuenta al vender) porque el peso real
          se define al pesar.
        </P>
        <P>
          El desafÃ­o de vender al peso online es siempre el mismo: <em>el cliente declara un peso
          estimado, pero el real se sabe reciÃ©n en la balanza</em>. Portal 659 te deja resolverlo
          como vos quieras: cobrar el estimado (como siempre) o pesar y confirmar el total real
          antes de cobrar. Vos elegÃ­s.
        </P>
      </Section>

      <Section id="cargar" title="2. Cargar un producto por peso">
        <P>
          En <B>CatÃ¡logo</B> cargÃ¡s el producto como siempre (nombre, foto, categorÃ­a) y en{" "}
          <B>Unidad de venta</B> elegÃ­s <B>â€œPor peso (precio por kilo)â€</B>. Desde ese momento el
          precio que cargues es <strong>el precio de un kilo</strong>: si ponÃ©s $5.000, medio kilo
          sale $2.500.
        </P>
        <P>
          El mismo producto lo podÃ©s vender por el micrositio (el cliente elige los kilos) y por el{" "}
          <B>Mostrador</B> (vos los pesÃ¡s con la balanza; en escritorio, con la vista POS y su modal
          de cobro). Datos, variantes, opciones y fotos se cargan igual que cualquier otro producto.
        </P>
      </Section>

      <Section id="config" title="3. La configuraciÃ³n âš–ï¸ Venta por kilo">
        <P>
          En <B>ConfiguraciÃ³n</B> de tu comercio encontrÃ¡s la secciÃ³n{" "}
          <B>âš–ï¸ Venta por kilo</B> con tres controles. Cuando la configurÃ¡s, estÃ¡s definiendo cÃ³mo te
          venden a vos:
        </P>
        <P>
          <B>Modo de cobro</B> Â· <B>Estimado</B> (se cobra lo que el cliente declarÃ³ al pedir, como
          cualquier comercio) o <B>Confirmar peso</B> (el pedido entra al panel, lo pesÃ¡s al
          PREPARARLO y confirmÃ¡s el total real; al confirmar le llega automÃ¡tico a tu cliente por
          WhatsApp con el total y los datos para pagar. La secciÃ³n 6 explica el segundo caso paso a
          paso.
        </P>
        <P>
          <B>MÃºltiplo de venta</B> Â· <B>Libre</B> (cualquier peso), <B>de a medio kilo</B> o{" "}
          <B>de a cuarto de kilo</B>. Es el â€œsaltoâ€ con el que el cliente puede mover el peso en tu
          micrositio: si elegÃ­s medio kilo, no te van a pedir 300 gramos.
        </P>
        <P>
          <B>Peso mÃ­nimo</B> (en gramos) Â· el corte mÃ¡s chico que vendÃ©s: 100 g en la fiambrerÃ­a, 250
          g en la verdulerÃ­a. Si el cliente escribe menos, el micrositio se lo avisa y no lo deja
          seguir.
        </P>
        <Captura base="pesables-config" alt="ConfiguraciÃ³n de venta por kilo" />
      </Section>

      <Section id="cliente" title="4. QuÃ© ve tu cliente al elegir el peso">
        <P>
          En tu micrositio, el producto por kilo muestra el precio por kilo y tres formas de elegir el
          peso, todas compatibles: <B>escribirlo a mano</B> (acepta coma, â€œ0,5â€), los{" "}
          <B>atajos</B> de â€œÂ½ kg Â· 1 kg Â· 1Â½ kg Â· 2 kgâ€, y los botones <B>âˆ’ / +</B> que caminan el
          peso con el paso que configuraste (el mÃºltiplo, o de a 100 g si estÃ¡ en libre), sin bajar
          del peso mÃ­nimo ni pasar de 99 kg.
        </P>
        <P>
          Mientras elige, ve el total en vivo y un recordatorio de tus reglas (â€œ de a medio kilo Â·
          mÃ­nimo 100 gâ€); si escribe un peso que no se puede vender, se lo decimos con un mensaje
          claro antes de que siga. En el carrito puede corregir el peso con los mismos âˆ’ / +.
        </P>
        <P>
          Con modo <B>Confirmar</B>, el checkout tiene un solo botÃ³n de confirmar y le avisa que el
          total es estimado hasta que vos peses: no se sorprende despuÃ©s. Si tu comercio tiene
          Mercado Pago conectada, Ã©l puede elegir pagar con MP (le llega el link para pagar cuando
          confirmÃ¡s el peso); si no, transfiere o paga al recibir.
        </P>
        <Captura base="pesables-micrositio" alt="Producto por peso en el micrositio" />
      </Section>

      <Section id="estimado" title="5. Modo Estimado: cobrar como siempre">
        <P>
          Si elegÃ­s <B>Estimado</B>, no cambia nada de lo que ya conocÃ©s: el cliente paga por el peso
          que declarÃ³ (Mercado Pago, transferencia o efectivo) y el pedido sigue su curso normal. Es
          el modo ideal si tu producto es estÃ¡ndar o si preferÃ­s simplificar la operatoria.
        </P>
      </Section>

      <Section id="confirmar" title="6. Modo Confirmar: pesar y reciÃ©n cobrar">
        <P>Es el modo que usan las apps de supermercado y las carnicerÃ­as online. El circuito completo es asÃ­:</P>
        <P>
          <strong>1 Â· Entra el pedido.</strong> Con productos por kilo, nace con el badge{" "}
          <B>âš–ï¸ Pendiente de peso</B> en tu panel. TodavÃ­a no se cobra: el total que ves es el
          estimado del cliente. Si pidiÃ³ con Mercado Pago o transferencia, el pedido queda{" "}
          <B>pendiente de pago</B>; si pidiÃ³ efectivo, queda para cobrar al entregar. Mientras no
          confirmes el peso, el aviso de pago del pedido no ofrece acciones: reciÃ©n existe un total
          que cobrar cuando pesÃ¡s.
        </P>
        <P>
          <strong>2 Â· AceptÃ¡s y preparÃ¡s.</strong> El pedido pasa a <B>Preparando</B> como siempre:
          reciÃ©n ahÃ­ se pesa.
        </P>
        <P>
          <strong>3 Â· PesÃ¡s en PreparaciÃ³n.</strong> En el pedido aparece{" "}
          <B>âš–ï¸ Confirmar peso</B>: cargÃ¡s los kilos reales de cada producto a mano o con el botÃ³n{" "}
          <B>Balanza</B> (si tenÃ©s la balanza conectada a la PC) y ves el total real en vivo. Apretar
          confirmar lo sella.
        </P>
        <P>
          <strong>4 Â· El cliente se entera solo.</strong> Al confirmar el peso se le manda automÃ¡tico
          un WhatsApp: â€œtu pedido estÃ¡ preparado y pesadoâ€, el detalle con los kilos reales, el total
          y <strong>los datos para pagar segÃºn cÃ³mo eligiÃ³ pagar</strong>: transferencia â†’ tu
          alias/CBU/titular Â· Mercado Pago â†’ el link para pagar Â· efectivo â†’ â€œpaga al recibirâ€ Â· a
          coordinar â†’ el link de MP si tenÃ©s MP conectada, y si no, tu alias/CBU. Si no cargaste
          ninguno, coordinan el pago por el chat. TambiÃ©n le llega la notificaciÃ³n con el link de
          seguimiento. Si el bot de WhatsApp estÃ¡ desconectado, te avisa y podÃ©s reenviarlo con el
          botÃ³n <B>ðŸ“² Reenviar pedido pesado</B> del pedido.
        </P>
        <P>
          <strong>5 Â· CobrÃ¡s.</strong> SegÃºn cÃ³mo eligiÃ³ pagar tu cliente:
        </P>
        <P>
          <B>Efectivo</B> Â· paga al recibir o al retirar. El pedido muestra{" "}
          <B>â€œCobrar $X al entregarâ€</B> para que no se te pase. <B>Transferencia</B> Â· el mensaje de
          WhatsApp lleva tu alias, CBU y el monto exacto; el cliente te manda el comprobante por el
          mismo chat y lo marcÃ¡s como pagado. <B>Mercado Pago</B> Â· tu cliente paga desde su link de
          seguimiento (o le generÃ¡s el link de pago desde el pedido).
        </P>
        <P>
          <strong>6 Â· DespachÃ¡s.</strong> Con el pago confirmado, el pedido avanza a{" "}
          <B>Listo â†’ Enviado â†’ Entregado</B> como siempre. Sin el peso confirmado no podÃ©s marcar
          Listo (sin el total real no hay nada que cobrar), y mientras el pago estÃ© pendiente en
          transferencia o Mercado Pago el pedido <strong>no avanza</strong>: el sistema te lo
          recuerda para que no entregues sin cobrar.
        </P>
        <Captura base="pesables-pedido" alt="Pedido pendiente de peso" />
      </Section>

      <Section id="etiquetas-lector" title="7. Etiquetas de balanza con lector y balanza auto-recuperable (Mostrador)">
        <P>
          Si tu balanza imprime etiquetas con cÃ³digo de barras, el lector del Mostrador las puede
          leer: el producto entra solo al ticket con el peso ya cargado, sin tipear kilos ni buscar el
          producto. Es el mismo circuito que usan los supermercados.
        </P>
        <P>
          <strong>1 Â· CargÃ¡ el PLU.</strong> En <B>CatÃ¡logo â†’ producto â€œPor pesoâ€ â†’ PLU de balanza</B>{" "}
          ponÃ© el cÃ³digo con el que la balanza imprime ese producto (ej. <code>123</code>). Si lo
          dejÃ¡s vacÃ­o se usa el cÃ³digo de barras (SKU) del producto.
        </P>
        <P>
          <strong>2 Â· ConfigurÃ¡ el formato.</strong> En{" "}
          <B>ConfiguraciÃ³n â†’ Balanza â†’ ðŸ·ï¸ Etiquetas con lector</B> prendÃ© el switch y completÃ¡ cÃ³mo
          imprime tu balanza: prefijo, dÃ­gitos del PLU, dÃ­gitos del valor, si el valor es{" "}
          <em>peso en gramos</em>, <em>peso en kilos</em> o <em>importe</em>, los decimales y quÃ©
          hacer con el dÃ­gito verificador. El resumen te dice cuÃ¡ntos dÃ­gitos tiene que tener el
          cÃ³digo (las etiquetas de balanza suelen tener 13).
        </P>
        <P>
          <strong>3 Â· ProbÃ¡ y detectÃ¡.</strong> EscaneÃ¡ una etiqueta en{" "}
          <B>Probar etiqueta</B> y vas a ver el PLU, el peso y el producto con el total. Si no sabÃ©s
          el formato, tocÃ¡ <B>ðŸ” Detectar formato</B> con una etiqueta de un producto que ya tenga
          PLU: el portal prueba solo las combinaciones y te propone la que coincide.
        </P>
        <P>
          <strong>4 Â· EscaneÃ¡ en el Mostrador.</strong> PasÃ¡ la etiqueta por el lector y listo: cada
          etiqueta es <B>una lÃ­nea propia</B> (con el badge ðŸ·ï¸), aunque sea el mismo producto. Si la
          etiqueta trae <em>importe</em> en vez de peso, el portal calcula los kilos con el precio por
          kilo del producto.
        </P>
        <P>
          <B>PLU desconocido</B> Â· si la etiqueta no corresponde a ningÃºn producto, se abre el alta
          rÃ¡pida ya precargada con el PLU, la venta <B>Por peso</B> y el peso leÃ­do: completÃ¡s nombre
          y precio, guardÃ¡s, y la lÃ­nea entra con esos kilos.
        </P>
        <P className="text-muted-foreground">
          El peso de la etiqueta manda: no se le aplican el mÃºltiplo de venta ni el peso mÃ­nimo (esos
          son para lo que carga el cliente en el micrositio). El formato y el PLU se configuran una
          sola vez.
        </P>
        <P>
          <B>La balanza se abre con Alt y se recupera sola.</B> En el Mostrador, la tecla{" "}
          <B>Alt</B> abre el modal de pesaje. Si la conexiÃ³n se corta (suspensiÃ³n USB, reinicio de
          Chrome, PC que se duerme), el lector <B>se reinicia solo</B>: reintenta, re-detecta los
          parÃ¡metros y, si hace falta, dentro del mismo modal aparecen{" "}
          <B>â†» Reconectar / âš–ï¸ Elegir balanza</B> sin salir a ConfiguraciÃ³n ni recargar con
          Ctrl+F5. En <B>ConfiguraciÃ³n â†’ Balanza</B> tenÃ©s la checklist de energÃ­a/USB para PCs
          viejas (Windows 7): suspensiÃ³n selectiva apagada, primer puerto autorizado, etc.
        </P>
      </Section>

      <Section id="etiquetas-adhesivas" title="8. Etiquetas adhesivas para tus productos (impresora de etiquetas)">
        <P>
          Para pegar en los productos por unidad y en los pesables usÃ¡s una{" "}
          <B>impresora de etiquetas</B> (distinta de la de tickets): las etiquetas salen como las del
          supermercado, con el PLU y el cÃ³digo de barras que lee tu lector. Se configura en{" "}
          <B>ConfiguraciÃ³n â†’ Balanza â†’ ðŸ·ï¸ Impresora de etiquetas</B>.
        </P>
        <P>
          <strong>1 Â· InstalÃ¡ el agente.</strong> El agente de impresiÃ³n Â«Portal PrintÂ» tiene que
          estar abierto en la PC a la que va conectada la impresora de etiquetas (USB), y la cola de
          Windows de la impresora tiene que aparecer en <B>Buscar colas</B>. Elegila en{" "}
          <B>Cola USB</B>. Si tu PC es <B>Windows 7</B>, existe una variante liviana del agente para
          ese sistema (mismo instalador, secciÃ³n Impresora).
        </P>
        <P>
          <strong>2 Â· CalibrÃ¡ el lenguaje.</strong> Las impresoras de etiquetas entienden distintos
          lenguajes: <B>TSPL</B> (la mayorÃ­a), <B>ZPL</B> (Zebra) y <B>ESC/POS</B>. ElegÃ­ la{" "}
          <B>medida del rollo</B> (50Ã—30 es la mÃ¡s comÃºn; 58Ã—40 si querÃ©s que entre todo), la{" "}
          <B>plantilla</B> (Envasado para pesables, GÃ³ndola para precio de repisa) y tocÃ¡{" "}
          <B>Probar TSPL</B>, <B>Probar ZPL</B> o <B>Probar ESC/POS</B>: cuando la etiqueta de
          calibraciÃ³n sale bien, el lenguaje queda fijado solo.
        </P>
        <P>
          <strong>3 Â· EmitÃ­ las etiquetas.</strong> PedÃ­ ir a{" "}
          <B>CatÃ¡logo â†’ Productos â†’ ðŸ·ï¸ Etiquetas</B> y elegÃ­ la solapa{" "}
          <B>ðŸ“¦ Adhesiva (PL-500)</B> (la otra solapa es â€œGÃ³ndola (tÃ©rmica)â€, para la impresora de
          tickets): buscÃ¡ el producto por nombre, SKU o PLU, y si es <B>Por peso</B> la balanza pesa
          en vivo. La etiqueta muestra los valores al instante y con el botÃ³n{" "}
          <B>ðŸ–¨ï¸ Imprimir</B> sale. El flujo queda abierto para el siguiente producto: pesÃ¡s, imprimÃ­s,
          y asÃ­ hasta terminar.
        </P>
        <P>
          Si tu balanza no estÃ¡ por USB, cargÃ¡s los kilos a mano con el campo o los atajos (250 g / 500
          g / 1 kg / 1,5 kg). TambiÃ©n podÃ©s elegir <B>auto-imprimir</B>: cuando el peso queda quieto
          1,5 segundos, la etiqueta se imprime sola.
        </P>
        <P>
          <B>Â¿QuÃ© lleva la etiqueta?</B> Â·
        </P>
        <List>
          <Li>
            <B>Envasado</B>: nombre, PLU, peso, precio por kilo, <B>TOTAL</B>, fecha de envasado (la de
            hoy; la podÃ©s cambiar), vencimiento si el producto lo tiene en su ficha o elegÃ­s uno de
            los atajos (+7 / +15 / +30 dÃ­as), y el cÃ³digo de barras con el peso embebido (el mismo
            formato que lee el Mostrador).
          </Li>
          <Li>
            <B>GÃ³ndola</B>: nombre, marca, <B>precio grande</B>, precio por unidad de medida (por kilo
            o litro, como exige la exhibiciÃ³n de precios) y el cÃ³digo de barras interno. No lleva
            fechas.
          </Li>
        </List>
        <P className="text-muted-foreground">
          La impresiÃ³n manual es por defecto; la automÃ¡tica es un interruptor por sesiÃ³n. El
          Mostrador vuelve a calcular el precio con el vigente el dÃ­a de la venta, igual que una
          balanza Etiquetadora: la etiqueta impresa es un comprobante del momento del envasado, no una
          cotizaciÃ³n fija.
        </P>
      </Section>

      <Section id="faq" title="9. Preguntas frecuentes">
        <P>
          <B>Â¿Me equivoquÃ© de peso?</B> Â· PodÃ©s corregirlo todas las veces que quieras{" "}
          <em>antes</em> de confirmar. DespuÃ©s de confirmar, el total quedÃ³ firmado para el cliente;
          si hay que cambiarlo, escribile por WhatsApp.
        </P>
        <P>
          <B>Â¿Y si el cliente no acepta el total real?</B> Â· Ã‰l ve el total real en el WhatsApp y en el
          seguimiento, y paga si estÃ¡ de acuerdo. Si no lo estÃ¡, cancelen el pedido por WhatsApp como
          cualquier otro.
        </P>
        <P>
          <B>Â¿Sirve para delivery y para retiro?</B> Â· SÃ­, es igual para las dos formas de entrega: lo
          que define el cobro es el mÃ©todo de pago, no la entrega.
        </P>
        <P>
          <B>Â¿Y el stock?</B> Â· Los productos por peso no descuentan stock: son los que no se pueden
          estoquear por unidad. LlevÃ¡ el control como lo hacÃ©s hoy.
        </P>
        <P>
          <B>Â¿Puedo probarlo sin clientes reales?</B> Â· SÃ­: con el <B>modo prueba</B> de tu micrositio
          hacÃ©s pedidos de prueba que nunca se cobran ni cuentan en tus mÃ©tricas.
        </P>
        <P>
          <B>Â¿El lector de etiquetas sirve en Mesas?</B> Â· No por ahora: la lectura de etiquetas de
          balanza estÃ¡ sÃ³lo en el Mostrador (en Mesas se pesa con el botÃ³n Pesar o a mano).
        </P>
        <P>
          <B>Â¿Y si escaneo dos etiquetas del mismo producto?</B> Â· Entran como dos lÃ­neas separadas,
          igual que en el supermercado (el ticket muestra cada etiqueta). Los precios por volumen igual
          suman todos los kilos del mismo producto.
        </P>
        <P>
          <B>Â¿QuÃ© pasa si no me coincide el formato?</B> Â· El probador te dice cuÃ¡ntos dÃ­gitos espera y
          avisa si el cÃ³digo no cumple el prefijo o el dÃ­gito verificador. ProbÃ¡ con â€œDetectar
          formatoâ€ o ajustÃ¡ los campos hasta que la etiqueta se lea bien.
        </P>
        <P>
          <B>Â¿La balanza dejÃ³ de andar y antes habÃ­a que recargar con Ctrl+F5?</B> Â· Ya no: la tecla{" "}
          <B>Alt</B> abre el pesaje y el lector se auto-recupera solo (reintenta y re-detecta). Si aun
          asÃ­ no conecta, el modal ofrece <B>â†» Reconectar / âš–ï¸ Elegir balanza</B>; y en{" "}
          <B>ConfiguraciÃ³n â†’ Balanza</B> estÃ¡ la checklist de energÃ­a/USB para Windows 7.
        </P>
      </Section>
    </ManualShell>
  );
}
