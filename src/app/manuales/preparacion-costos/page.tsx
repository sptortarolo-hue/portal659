import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Preparación y Costo | Portal 659",
  description:
    "Manual detallado: insumos con merma y stock, preparación por plato, food-cost con semáforo, precio sugerido con redondeo, elaborados, presentaciones, envasado de granel a paquetes y ficha PDF.",
  alternates: { canonical: "/manuales/preparacion-costos" },
};

export default function PreparacionCostosPage() {
  return (
    <ManualShell
      title="Preparación y Costo 🧪"
      intro={
        <>
          Solo <strong>Gestión integral (gastronomía y comercio de barrio)</strong>: conocé el costo
          real de cada producto y su food-cost. Está en la barra lateral, grupo{" "}
          <span className="font-medium">Catálogo → Preparación y Costo</span>.
        </>
      }
      toc={[
        { id: "que-es", label: "1. Qué es y cómo se usa" },
        { id: "insumos", label: "2. Cargar insumos" },
        { id: "platos", label: "3. Armar la preparación del plato" },
        { id: "semaforo", label: "4. Semáforo food-cost y precio sugerido" },
        { id: "compras", label: "5. Mantener con Compras" },
        { id: "envasado", label: "6. Envasado: granel → paquetes" },
        { id: "avanzado", label: "7. Avanzado" },
      ]}
      nextLinks={[
        { href: "/manuales/gastronomia", label: "Gastronomía" },
        { href: "/manuales/catalogo", label: "Catálogo y menú" },
        { href: "/manuales/inventario", label: "Inventario" },
      ]}
    >
      <Section id="que-es" title="1. Qué es y cómo se usa">
        <P>
          Cada plato tiene su <B>preparación</B>: la lista de insumos con cantidades netas (lo que
          queda en el plato). El sistema calcula solo el <B>costo</B>, el{" "}
          <B>food-cost %</B> y te avisa con un <B>semáforo</B> 🟢🟡🔴. El orden recomendado es:
          primero <B>insumos</B>, después la <B>preparación de cada plato</B>, y por último revisar
          el <B>semáforo</B>.
        </P>
        <Captura base="costos-preparacion" alt="Tab Preparación y Costo" />
      </Section>

      <Section id="insumos" title="2. Cargar insumos">
        <P>
          En la solapa <B>Insumos</B> tocá <B>+ Insumo</B> y cargá: nombre,{" "}
          <B>unidad base</B> (g, ml o u), <B>costo sin IVA</B> (con la ayuda $ ÷ cantidad del envase)
          y <B>% de merma</B> (el tipo de insumo la sugiere: carne 20%, verduras 12%, etc.). Si lo
          elaborás vos (ej. una salsa), tildá <B>Es elaborado 🧪</B>.
        </P>
        <P>
          Los insumos también pueden <B>llevar stock</B>: activá el control y el saldo se mueve con
          las compras (entran), el envasado (sale el granel) y los ajustes. El insumo con stock y
          vencimiento cargado aparece en el inventario de Vencimientos.
        </P>
        <Captura base="preparacion-insumos" alt="Biblioteca de insumos" />
      </Section>

      <Section id="platos" title="3. Armar la preparación del plato">
        <P>
          En <B>Platos</B> elegí el plato y agregá una línea por insumo con su{" "}
          <B>cantidad neta</B> (la unidad se pone sola; el buscador filtra mientras escribís).
          Definí las <B>porciones que rinde</B> y mirá el <B>costo en vivo</B>: total, por porción,
          food-cost y <B>precio sugerido</B>. Si vendés bajo costo, te avisa en rojo. Guardá con{" "}
          <B>Crear preparación</B>.
        </P>
        <Captura base="preparacion-editor" alt="Editor de preparación" />
      </Section>

      <Section id="semaforo" title="4. Semáforo food-cost y precio sugerido">
        <P>
          🟢 Saludable, 🟡 Ajustar, 🔴 Revisar, según el % sobre el precio de venta. Si un plato
          queda en amarillo o rojo, subí el precio, bajá la merma o cambiá un insumo. Los umbrales
          se editan en <B>🚦 Semáforo → Editar</B> (por defecto 30% y 35%).
        </P>
        <P>
          El <B>precio sugerido</B> del editor se calcula con la regla de ganancia del comercio y el{" "}
          <B>redondeo configurado</B> (ver{" "}
          <a className="text-primary font-medium" href="/manuales/catalogo">
            Catálogo y menú §7
          </a>
          ). Con <B>«Aplicar al producto»</B> ese precio pasa a la ficha del producto; el costo del
          escandallo no sobrescribe el costo de compra.
        </P>
        <Captura base="preparacion-semaforo" alt="Semáforo editable" />
      </Section>

      <Section id="compras" title="5. Mantener con Compras">
        <P>
          Cada compra que cargás actualiza los costos al último precio y recalcula todos los platos
          solos (y, en modo automático de precios, también los precios de venta). Si borrás una
          compra, los costos vuelven a los anteriores. El detalle de proveedores e historial está en{" "}
          <a className="text-primary font-medium" href="/manuales/inventario">
            Inventario
          </a>
          .
        </P>
      </Section>

      <Section id="envasado" title="6. Envasado: del granel al paquete (comercio)">
        <P>
          La solapa <B>🫙 Envasado</B> convierte el granel en paquetes vendibles: elegís el producto
          envasado (marcado «cuenta paquetes»), pesás cada bolsa con la balanza en vivo o a mano, se
          imprime su etiqueta (PLU + peso + $/kg + TOTAL real) y al <B>guardar el lote</B> se
          descuenta el insumo por el pesaje real (con merma), se suman los paquetes y se recalcula
          el costo promedio. El detalle de etiquetas y venta por etiqueta está en{" "}
          <a className="text-primary font-medium" href="/manuales/pesables">
            Venta por peso
          </a>
          .
        </P>
      </Section>

      <Section id="avanzado" title="7. Avanzado">
        <List>
          <Li>
            <B>Elaborados con sub-preparación:</B> un insumo 🧪 lleva su propia preparación con rinde
            (ej. 2000 ml de salsa); su costo se prorratea en los platos que lo usan. Sin
            sub-preparación, se usa su costo manual.
          </Li>
          <Li>
            <B>Otras presentaciones:</B> si la misma elaboración se vende entera y por porción,
            vinculá el otro producto con sus porciones y el costo se deriva solo.
          </Li>
          <Li>
            <B>Empaque por producto/categoría:</B> el costo de la bolsa/sticker puede sumarse al
            costo del producto desde el default de la categoría (ver Catálogo §1).
          </Li>
          <Li>
            <B>Ficha PDF:</B> descargá la ficha técnica del plato (ingredientes, brutos/netos, costos
            y food-cost) para tu cocina.
          </Li>
        </List>
      </Section>
    </ManualShell>
  );
}
