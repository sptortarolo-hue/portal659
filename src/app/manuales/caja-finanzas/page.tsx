import type { Metadata } from "next";
import { ManualShell, Section, SubTitle, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Caja y finanzas | Portal 659",
  description:
    "Manual de caja y finanzas: turnos y multi-caja, arqueo y cierre Z, vista X, ajuste post-cierre, traspasos y reembolsos, descuentos por concepto, vendido vs cobrado, gastos, libro bancario, conciliación y liquidaciones MP/Stripe.",
  alternates: { canonical: "/manuales/caja-finanzas" },
};

export default function CajaFinanzasPage() {
  return (
    <ManualShell
      title="Caja y finanzas 💰"
      intro={
        <>
          El dinero del local, en tres pisos: la <B>Caja</B> (el cajón físico, con turnos y cierre
          Z), <B>Gastos</B> (el libro de egresos) y <B>Bancos</B> (el libro bancario por cuenta para
          conciliar contra el extracto). Están en la barra lateral: <B>Caja</B> en Ventas y{" "}
          <B>Gastos/Bancos</B> en el grupo Finanzas. Requieren el plan Gestión integral.
        </>
      }
      toc={[
        { id: "turno", label: "1. Turno de caja y multi-caja" },
        { id: "arqueo", label: "2. Arqueo, vista X y cierre Z" },
        { id: "ajuste", label: "3. Ajuste post-cierre" },
        { id: "reembolsos", label: "4. Reembolsos y traspasos" },
        { id: "totales", label: "5. Vendido vs cobrado y descuentos" },
        { id: "gastos", label: "6. Gastos" },
        { id: "bancos", label: "7. Bancos y conciliación" },
        { id: "inicio", label: "8. Saldo de inicio de actividades" },
      ]}
      nextLinks={[
        { href: "/manuales/mostrador", label: "Mostrador y POS" },
        { href: "/manuales/catalogo", label: "Catálogo y menú" },
      ]}
    >
      <Section id="turno" title="1. Turno de caja y multi-caja">
        <P>
          La <B>pill de caja</B> del encabezado muestra el disponible en vivo (o «Abrir» si no hay
          turno). Abrís el turno con el <B>fondo inicial</B> (se prellena con lo último contado) y
          el período del resumen se ancla a esa apertura. Los <B>ingresos y retiros</B> se registran
          con motivo obligatorio (el retiro no puede superar el efectivo disponible); en retiros
          elegís la <B>categoría</B> y el movimiento alimenta el libro de Gastos.
        </P>
        <P>
          Podés tener hasta <B>5 cajas</B> (ABM en el tab Caja; la caja activa se recuerda por
          dispositivo): cada caja tiene su turno, su arqueo y su cierre, y el consolidado suma
          todas. Si querés, el switch <B>«Exigir caja abierta»</B> bloquea el cobro en Mostrador y
          Mesas cuando no hay turno (la carga de consumiciones sigue permitida).
        </P>
        <Captura base="caja" alt="Caja: turno, arqueo y cierre" />
      </Section>

      <Section id="arqueo" title="2. Arqueo, vista X y cierre Z">
        <P>
          El cierre muestra el <B>esperado</B> (fondo + ventas en efectivo + ingresos − retiros;
          los otros medios son informativos) y te pide el <B>conteo físico</B> declarado por medio
          (el efectivo es obligatorio): la diferencia sobra/falta se calcula sola. El pre-cierre va
          en dos pasos —<B>Revisar</B> y <B>Confirmar</B>— y cancelar a mitad de camino no cierra
          nada.
        </P>
        <P>
          La <B>Vista parcial (X)</B> imprime el corte del turno sin cerrar («NO ES CIERRE»). Al
          cerrar, el <b>Z</b> congela el período y podés imprimirlo (ticket térmico o A4) con firma
          del responsable. El historial guarda los últimos cierres con su turno, movimientos,
          descuentos por concepto y el consolidado por rango (ZZ/XLSX/CSV).
        </P>
        <P>
          Para el <B>pase de turno</B>, el cierre puede indicar a quién se le entrega la caja
          (un usuario del local o un nombre libre): la apertura siguiente avisa cuánto contó el
          anterior para verificarlo.
        </P>
      </Section>

      <Section id="ajuste" title="3. Si algo quedó mal: ajuste post-cierre">
        <P>
          El Z <B>nunca se reescribe</B>. Desde el historial, <B>🔧 Ajuste post-cierre</B> abre tres
          caminos:
        </P>
        <List>
          <Li>
            <B>➕ Faltaba una venta</B>: te lleva al Mostrador con una banda ámbar; cobrás la venta
            directa y queda estampada en el período del cierre (con su fila de ajuste por medio).
          </Li>
          <Li>
            <B>➖ Venta de más</B>: elegís la venta cobrada del período y se anula (stock repuesto,
            giftcards anuladas, fila negativa en el ajuste). Con tarjeta/transferencia/MP la plata
            no se devuelve sola: el ajuste solo corrige los números.
          </Li>
          <Li>
            <B>🔧 Solo ajustar números</B>: medio equivocado o redondeo; subí o bajá el neto (y el
            esperado si es efectivo) con vista previa en vivo.
          </Li>
        </List>
        <P>
          Las ventas cargadas por ajuste quedan marcadas y no se cuentan dos veces en los cierres
          siguientes; el consolidado sí las suma con su chip «cargó/anuló Venta N°X».
        </P>
      </Section>

      <Section id="reembolsos" title="4. Reembolsos y traspasos entre cajas">
        <P>
          Desde el detalle de un pedido cobrable podés <B>devolver plata</B> (reembolso): monto por
          medio (con tope en lo cobrado por ese medio), motivo, caja de salida y reposición de
          stock opcional. Queda en un libro de reembolsos que resta en el cobrado del día correcto.
          Los reembolsos por Mercado Pago/Stripe se asientan como devolución externa (el sistema no
          devuelve guita por API).
        </P>
        <P>
          El <B>traspaso</B> mueve efectivo entre dos cajas abiertas como par atómico salida/entrada:
          neutro en el consolidado y visible en ambos arqueos.
        </P>
      </Section>

      <Section id="totales" title="5. Vendido vs cobrado (una sola definición) y descuentos por concepto">
        <P>
          Todos los totales salen de la <B>misma fuente</B>: <B>vendido</B> es lo vendido en el
          período (fecha de venta, sin cancelados ni pruebas); <B>cobrado</B> es lo efectivamente
          cobrado en el período (fecha de cobro: pedidos, turnos, señas, ingresos manuales). La
          Caja muestra ambos y el <B>puente</B> (lo vendido aún no cobrado) para que el número
          siempre cierre.
        </P>
        <P>
          Los descuentos se discriminan por concepto —<B>efectivo, volumen, giftcard, manual y
          promo</B>— y la Caja muestra el bloque «Descuentos otorgados del período» con el precio de
          lista (sin descuentos) para auditar cuánto regalaste en cada concepto.
        </P>
      </Section>

      <Section id="gastos" title="6. Gastos">
        <P>
          El libro de gastos reúne tres orígenes: <B>cargas manuales</B>, <B>retiros de caja</B>{" "}
          categorizados y <B>compras a proveedores</B> (se registran solas al cargar la compra; al
          borrar la compra se borra el gasto). Cada gasto lleva fecha, categoría (Alquiler,
          Servicios, Proveedores, Sueldos…), monto, medio y proveedor/nota. El cierre de caja resta
          los egresos del período del efectivo esperado. Exportá a <B>XLSX/CSV</B> o imprimí el
          reporte A4.
        </P>
        <Captura base="gastos" alt="Libro de gastos" />
      </Section>

      <Section id="bancos" title="7. Bancos: libro por cuenta y conciliación contra el extracto">
        <P>
          El tab <B>Bancos</B> (Finanzas) es el libro de <B>cada cuenta bancaria</B> con saldo
          corrido: créditos por transferencias cobradas (pedidos, turnos, ingresos manuales) y
          débitos por gastos, reembolsos y movimientos manuales de cuenta, todo atribuido a la
          cuenta elegida. La sección <B>Sin asignar</B> junta los movimientos sin cuenta para
          asignarlos en lote; los pickers de cuenta aparecen al cargar gastos manuales, reembolsos
          e ingresos manuales por transferencia.
        </P>
        <List>
          <Li>
            <B>Importar extracto</B> (CSV o XLSX del banco): Portal 659 detecta las columnas
            (Fecha/Descripción y Débito-Crédito o Importe), deduplica por hash (reimportar no
            duplica) y valida que saldo inicial + créditos − débitos = saldo final.
          </Li>
          <Li>
            <B>Conciliar</B>: el matching propone cruces (exactos al centavo; cercanos dentro del
            2% y ±5 días por nombre en la descripción) y <B>nunca concilia solo</B>: confirmás vos.
            El cierre de la conciliación exige que no queden pendientes de ningún lado.
          </Li>
          <Li>
            <B>Liquidaciones MP/Stripe</B>: importá las liberaciones de Mercado Pago o los payouts
            de Stripe; su neto se empareja contra el crédito del extracto (la venta online nunca
            entra al libro de la cuenta: entra la liquidación).
          </Li>
          <Li>
            <B>Informe y A4</B>: Resumen + Movimientos + Sin asignar + Conciliación en XLSX/CSV, y
            el libro imprimible en A4 para tu contador.
          </Li>
        </List>
        <Captura base="bancos" alt="Libro bancario y conciliación" />
      </Section>

      <Section id="inicio" title="8. Saldo de inicio de actividades">
        <P>
          Cuando empezás, la tarjeta de <B>Hoy</B> te ofrece cargar la foto del día que arrancaste a
          operar —<B>efectivo</B> y <b>banco por cuenta</b>, discriminado— una sola vez. No es un
          movimiento de caja (no suma al arqueo ni al Z): es tu punto de partida histórico. Después
          se ve de solo lectura en Caja y solo el dueño o un encargado puede corregirlo.
        </P>
      </Section>
    </ManualShell>
  );
}
