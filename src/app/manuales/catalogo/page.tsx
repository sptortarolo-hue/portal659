import type { Metadata } from "next";
import { ManualShell, Section, SubTitle, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Catálogo y menú | Portal 659",
  description:
    "Manual detallado: cargar platos y productos, opciones, variantes, combos, volumen, promos, IVA por producto, listas de margen y redondeo de precios, precios por proveedor y precio automático.",
  alternates: { canonical: "/manuales/catalogo" },
};

export default function CatalogoPage() {
  return (
    <ManualShell
      title="Catálogo y menú 📦"
      intro={
        <>
          En gastronomía se llama <strong>Menú</strong> y cargás <strong>platos</strong>; en
          comercio, moda, estética y taller se llama <strong>Catálogo</strong>. Está en la barra
          lateral, grupo <span className="font-medium">Catálogo</span>. El buscador filtra mientras
          escribís (sin importar tildes ni mayúsculas) y la lista muestra una página por vez: con
          miles de productos el panel sigue fluido, y las acciones masivas se aplican sobre todo lo
          filtrado.
        </>
      }
      toc={[
        { id: "cargar", label: "1. Cargar un plato o producto" },
        { id: "opciones", label: "2. Opciones y modificadores" },
        { id: "variantes", label: "3. Variantes color y/o talle" },
        { id: "combos", label: "4. Combos" },
        { id: "volumen", label: "5. Precios por volumen" },
        { id: "promos-iva", label: "6. Promos e IVA por producto" },
        { id: "precios", label: "7. Precios desde el costo" },
        { id: "importar", label: "8. Importar, etiquetas y destacados" },
      ]}
      nextLinks={[
        { href: "/manuales/preparacion-costos", label: "Preparación y Costo" },
        { href: "/manuales/inventario", label: "Inventario" },
        { href: "/manuales/pesables", label: "Venta por peso" },
      ]}
    >
      <Section id="cargar" title="1. Cargar un plato o producto">
        <P>
          Tocá <B>+ Plato / + Producto</B> y completá la ficha: nombre, precio, categoría, foto y
          descripción. El alta guarda un <B>borrador automático</B> (24 hs por dispositivo): si se
          corta la luz, la pestaña se cierra o se actualiza la página, la ficha vuelve tal como la
          dejaste. Además, según tu rubro:
        </P>
        <List>
          <Li>
            <B>Requiere elaboración</B> (gastronomía): si está apagado, el plato no pasa por cocina
            ni imprime comanda.
          </Li>
          <Li>
            <B>Por peso</B> (comercio): el precio es por kilo; tiene PLU de balanza propio y reglas
            de múltiplo/mínimo (ver <a className="text-primary font-medium" href="/manuales/pesables">Venta por peso</a>).
          </Li>
          <Li>
            <B>SKU / código de barras</B>: para buscar por lector en el Mostrador. El del producto
            y el de cada variante son independientes.
          </Li>
          <Li>
            <B>De a N (pack)</B>: se vende solo en paquetes (el precio es el del paquete completo).
          </Li>
          <Li>
            <B>Control de stock</B>: llevás cantidades, el sistema descuenta/reserva y avisa cuando
            queda poco. En productos por peso y líneas manuales no descuenta.
          </Li>
          <Li>
            <B>Costo de compra</B>: lo actualiza cada compra; es la base de listas de margen y
            precios masivos desde el costo.
          </Li>
          <Li>
            <B>Recibe descuento manual en el Mostrador</B>: apagalo para que ese producto nunca
            entre en la base del descuento manual $/% del mostrador (el ticket lo lista como «Sin
            descuento»).
          </Li>
          <Li>
            <B>Empaque</B> (comercio): el editor ofrece «Usar empaque de la categoría» cuando esa
            categoría tiene un empaque por defecto (su costo se suma al costo del producto).
          </Li>
        </List>
        <P>
          En gastronomía también tenés el <B>asistente visual de carta</B> (botón «MENU EXPERIENCE»
          en la barra lateral): un recorrido guiado por secciones con vista previa en vivo y
          autoguardado, para armar la carta sin salir del flujo.
        </P>
        <Captura base="catalogo-editor" alt="Ficha de plato nuevo" />
      </Section>

      <Section id="opciones" title="2. Opciones para el cliente">
        <P>
          En la solapa <B>Opciones</B> creás grupos como «Tamaño», «Extras» o «Gustos»: cada opción
          puede sumar precio, ser obligatoria u opcional, y pedir un mínimo y máximo (ej. elegí 2
          gustos). Después asignás cada grupo a uno o varios platos. Si vendés helado, el{" "}
          <B>kit heladería</B> te arma los tamaños 1/4, 1/2 y 1 kg con sus gustos de un solo toque.
          Los grupos se reutilizan en productos, combos y en el Mostrador.
        </P>
        <Captura base="catalogo-opciones" alt="Grupos de opciones" />
      </Section>

      <Section id="variantes" title="3. Variantes: solo color, solo talle o color × talle">
        <P>
          Un producto puede tener variantes de <B>una sola dimensión</B>: solo color (carteras,
          accesorios), solo talle (un modelo con varios talles) o ambas combinadas. Cargás una fila
          por combinación con su precio, promo, stock, SKU y costo propios; la dimensión que no
          cargás se trata como vacía, sin filas fantasma. Sumale la <B>guía de talles</B> y{" "}
          <B>fotos por color</B> para que el cliente elija sin preguntar.
        </P>
        <Captura base="moda-variantes" alt="Variantes color por talle" />
      </Section>

      <Section id="combos" title="4. Combos">
        <P>
          En la vista <B>Combos</B> armás paquetes con el editor genérico: elegís componentes y
          cantidades, y el precio del combo se calcula solo. Si un componente tiene variantes, el
          cliente arma <B>cada unidad</B> al pedir (ej. «1× Lisa Blanca M + 1× Lisa Azul XL») y el
          stock se descuenta por variante elegida. Las listas de margen y los precios masivos desde
          el costo dejan los combos fuera a propósito (se calculan desde sus componentes).
        </P>
      </Section>

      <Section id="volumen" title="5. Precios por volumen">
        <P>
          En <B>Precios por volumen</B> armás grupos («Promo pastas x2») con tramos: a partir de N
          unidades (o N kilos), precio fijo, precio por kg/unidad con umbral acumulativo o % off.
          Definís si el volumen calcula sobre la promo, si se combina con el descuento en efectivo
          y cómo se cobran los extras. El motor es el mismo en el micrositio, el carrito, el
          Mostrador y Mesas.
        </P>
        <Captura base="catalogo-volumen" alt="Precios por volumen" />
      </Section>

      <Section id="promos-iva" title="6. Promos e IVA por producto">
        <SubTitle>Promos</SubTitle>
        <P>
          Poné <B>precio promo</B> en la ficha y el producto entra en oferta (podés marcarlo{" "}
          <B>solo promo</B> para mostrarlo solo en la sección de ofertas, o{" "}
          <B>destacarlo hoy</B> para la franja «La oferta del día» de la home: un destacado por
          comercio en productos y otro en servicios). El descuento por promo queda discriminado en
          Caja y Estadísticas como concepto propio. En <B>Promos</B> (barra lateral → Marketing)
          armás la tarjeta para compartir en WhatsApp.
        </P>
        <SubTitle>IVA sobre el precio de venta (incluido)</SubTitle>
        <P>
          Tu precio de venta <B>ya incluye el IVA y nunca cambia</B>: la casilla «IVA sobre el
          precio de venta» (21%, 10,5% reducida o 0% exento) solo decide cómo se discrimina en el
          ticket. Al vender, cada línea guarda su alícuota y el ticket imprime, tras el total, el
          neto gravado y el IVA contenido por alícuota (Régimen de Transparencia Fiscal, Ley
          27.743). La Factura C sigue informando Imp. IVA = 0, como exige la clase C. Los productos
          existentes nacen al 21%.
        </P>
        <Captura base="catalogo-promos" alt="Sección Promos" />
      </Section>

      <Section id="precios" title="7. Precios desde el costo: listas, asistente, redondeo y modo automático">
        <P>
          Todo precio calculado usa <B>una sola fórmula</B>: costo (el último de compra, más el
          empaque si aplica) con un recargo o un margen, y el redondeo que configures. El vocabulario
          es siempre el mismo: <B>recargo % sobre el costo</B> («cuesta $100, recargo 30% → $130») y
          su equivalencia en margen y food-cost, que el panel muestra junto a cada precio.
        </P>
        <List>
          <Li>
            <B>Listas de margen</B> (solapa 🏷️ Listas): reglas con nombre («Almacén», recargo +30%)
            que se asignan a productos y variantes; al recalcular ves la vista previa producto por
            producto antes de aplicar. El editor de cada producto tiene el select «Lista de
            margen».
          </Li>
          <Li>
            <B>Precios masivos</B> (Modificar precios): suba/baja por %, precio fijo, o desde el
            costo con recargo/margen. Las variantes se recalculan con su propio costo; los sin
            costo se saltean y se informan; las promos pueden mantenerse. El mismo motor vive en el{" "}
            <B>Asistente de precios</B> (/vendor/precios/asistente).
          </Li>
          <Li>
            <B>Redondeo</B> (card 🎯 Redondeo en Listas): múltiplo (a $1, $5, $10…) + dirección
            (al más cercano, para arriba o para abajo) + terminación opcional (`,99`). Puede ser
            global del comercio o propio de cada lista. Sin configurar, el precio queda exacto
            como siempre.
          </Li>
          <Li>
            <B>Modo automático</B>: selector Manual/Automático en Listas. En automático, cada cambio
            de costo, empaque o lista recalcula los precios solos (con «⚡ Calcular todos ahora»
            para forzar una pasada completa). En manual no se toca nada hasta que vos recalcules.
          </Li>
          <Li>
            <B>Precios por proveedor</B> (Inventario → 💲 Precios por proveedor): ves el mejor
            precio por producto entre tus proveedores, comparás contra tu costo actual y aplicás el
            mejor como costo (uno por uno o «⚡ Aplicar todos»). No toca precios de venta: solo
            alimenta el costo desde el que calculan las listas.
          </Li>
        </List>
        <P>
          Al cargar una compra cuyo precio cambió, el panel te avisa qué listas quedan desactualizadas
          y te ofrece recalcularlas con vista previa.
        </P>
      </Section>

      <Section id="importar" title="8. Importar, etiquetas y destacados">
        <P>
          Si venís con lista hecha, <B>importala desde Excel</B> (también acepta la planilla de FUDO
          con ingredientes y grupos) o <B>traé productos por WhatsApp</B>. Para la góndola imprimís{" "}
          <B>etiquetas</B> con precio desde el botón de etiquetas del catálogo (solapa térmica para
          la impresora de tickets o adhesiva PL-500 para impresora de etiquetas). La fila ⭐ «Oferta
          del día» destaca un producto por comercio para la home.
        </P>
      </Section>
    </ManualShell>
  );
}
