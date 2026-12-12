import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Inventario y stock | Portal 659",
  description:
    "Manual detallado: compras con buscador por sugerencias, proveedores, precios por proveedor aplicados como costo, conteos físicos, kardex, reposición por WhatsApp y vencimientos.",
  alternates: { canonical: "/manuales/inventario" },
};

export default function InventarioPage() {
  return (
    <ManualShell
      title="Inventario y stock 📒"
      intro={
        <>
          Para gastronomía, comercio, moda, estética y taller con plan Gestión: proveedores, compras,
          conteos, kardex y reposición. Está en la barra lateral, grupo{" "}
          <span className="font-medium">Catálogo → Inventario</span>.
        </>
      }
      toc={[
        { id: "compras", label: "1. Compras y proveedores" },
        { id: "precios-proveedor", label: "2. Precios por proveedor → costo" },
        { id: "conteos", label: "3. Conteos físicos" },
        { id: "kardex", label: "4. Kardex" },
        { id: "reposicion", label: "5. Reposición sugerida" },
        { id: "vencimientos", label: "6. Vencimientos" },
        { id: "costo-foodcost", label: "7. Costo de compra vs food-cost" },
      ]}
      nextLinks={[
        { href: "/manuales/catalogo", label: "Catálogo y menú" },
        { href: "/manuales/preparacion-costos", label: "Preparación y Costo" },
        { href: "/manuales/pesables", label: "Venta por peso (envasado)" },
      ]}
    >
      <Section id="compras" title="1. Compras y proveedores">
        <P>
          En la solapa <B>Compras</B> cargás cada compra a tu proveedor: fecha, comprobante y líneas
          con costo neto. Al guardar, la mercadería <B>entra a stock</B> y el costo se actualiza al
          último precio (si el costo cambió y el producto tiene lista de margen, el panel te ofrece
          recalcularla). Si borrás una compra, los costos y el stock vuelven a los valores
          anteriores. En <B>Proveedores</B> guardás sus datos y listas de precios para comparar.
        </P>
        <P>
          Para cargar líneas e insumos usás <B>buscadores con sugerencias</B>: escribís y el panel
          filtra mientras tipeás (sin tildes, primero lo que empieza con tu texto, con flechas y
          Enter). Con miles de productos no hay que recorrer listas interminables, y el proveedor y
          la lista de margen del mismo formulario se eligen igual.
        </P>
        <Captura base="comercio-inventario-compras" alt="Compras y proveedores" />
      </Section>

      <Section id="precios-proveedor" title="2. Precios por proveedor: comparar y aplicar como costo">
        <P>
          En <B>💲 Precios por proveedor</B> ves el catálogo completo (productos, variantes e
          insumos) con el <B>mejor precio y proveedor</B> de cada ítem contra tu costo actual. Podés
          editar precios inline, dar de alta un precio nuevo y aplicar el mejor como costo (uno por
          uno con «Aplicar como costo» o todos con «⚡ Aplicar todos los mejores precios»). Las
          variantes no heredan solas: hay un checkbox opcional para copiar a las que no tienen precio
          propio.
        </P>
        <List>
          <Li>
            Aplicar <B>solo actualiza el costo</B>: no recalcula listas ni toca precios de venta
            (el panel te avisa qué listas quedan para recalcular).
          </Li>
          <Li>
            «↩︎ Usar costo como precio de proveedor» copia tu costo actual a la lista del proveedor
            habitual, para tener un precio de referencia cargado.
          </Li>
        </List>
      </Section>

      <Section id="conteos" title="3. Conteos físicos">
        <P>
          En <B>Conteos</B> abrís un conteo de todo el catálogo, cargás lo que contaste en la góndola
          (<B>físico</B>) al lado de lo que dice el sistema, y al <B>cerrar</B> se aplican las
          diferencias y se activa el control de stock.
        </P>
        <Captura base="comercio-inventario-conteos" alt="Conteos de stock" />
      </Section>

      <Section id="kardex" title="4. Kardex">
        <P>
          El <B>Kardex</B> es el libro de movimientos: cada venta, compra, conteo, merma, devolución
          o envasado queda registrado con fecha y motivo. Filtrá por producto, motivo o fechas para
          auditar cualquier diferencia.
        </P>
        <Captura base="comercio-inventario-kardex" alt="Kardex de movimientos" />
      </Section>

      <Section id="reposicion" title="5. Reposición sugerida">
        <P>
          En <B>Reposición</B> ves qué comprar y cuánto: cruza tu stock y umbral con el promedio de
          ventas y te sugiere cantidades. La lista se agrupa por{" "}
          <B>proveedor habitual</B>: desde cada grupo podés abrir WhatsApp con el pedido ya armado
          (cantidades y total estimado). Los productos sin proveedor quedan en un grupo aparte para
          asignarlo desde su ficha.
        </P>
        <Captura base="comercio-inventario-reposicion" alt="Reposición sugerida" />
      </Section>

      <Section id="vencimientos" title="6. Vencimientos">
        <P>
          Cargá la fecha de vencimiento en la ficha del producto o al registrar una compra (la compra
          actualiza la fecha del producto). En <B>Inventario → Vencimientos</B> ves los vencidos y los
          próximos a vencer, con el stock y el proveedor. Configurá cuántos días antes avisar (
          <B>0 = solo vencidos</B>). El aviso también aparece en <B>Hoy</B> y como banner en
          Inventario.
        </P>
        <P>
          El vencimiento es por producto (no por lote): si cambia la fecha de la última compra, esa
          pasa a ser la fecha vigente. Para el envasado desde granel, el vencimiento del lote sale
          del insumo o de los atajos de fecha de la etiqueta (ver{" "}
          <a className="text-primary font-medium" href="/manuales/pesables">
            Venta por peso
          </a>
          ).
        </P>
      </Section>

      <Section id="costo-foodcost" title="7. Costo de compra vs food-cost">
        <P>
          No los confundas: el <B>costo de compra</B> es lo que pagaste por cada producto (lo
          actualiza cada compra y es la base de precios); el <B>food-cost</B> es lo que te cuesta
          elaborar cada plato según sus insumos, y vive en{" "}
          <a className="text-primary font-medium" href="/manuales/preparacion-costos">
            Preparación y Costo
          </a>{" "}
          (gastronomía y comercio).
        </P>
      </Section>
    </ManualShell>
  );
}
