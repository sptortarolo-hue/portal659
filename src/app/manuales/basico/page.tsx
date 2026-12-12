import type { Metadata } from "next";
import { ManualShell, Section, SubTitle, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Uso básico | Portal 659",
  description:
    "Manual básico transversal a todos los rubros: cuenta (con ingreso por Google), panel por grupos, múltiples tiendas, configuración, micrositio y QR, planes, pedidos y cobros.",
  alternates: { canonical: "/manuales/basico" },
};

export default function BasicoPage() {
  return (
    <ManualShell
      title="Uso básico 📘"
      intro={
        <>
          Sirve para <strong>todos los rubros</strong> (gastronomía, comercio, servicios, moda,
          estética, talleres y salud). Los detalles propios de tu rubro están en su manual
          específico.
        </>
      }
      toc={[
        { id: "que-es", label: "1. Qué es Portal 659" },
        { id: "cuenta", label: "2. Cuenta e ingreso" },
        { id: "panel", label: "3. Tu panel, por grupos" },
        { id: "varias-tiendas", label: "4. Varias tiendas en una cuenta" },
        { id: "config", label: "5. Configuración" },
        { id: "micrositio", label: "6. Micrositio, QR y cartel" },
        { id: "planes", label: "7. Planes y renovación" },
        { id: "ventas", label: "8. Recibir ventas y cobrar" },
        { id: "prueba", label: "9. Modo prueba (preview)" },
        { id: "impresora-alertas", label: "10. Impresora y alertas" },
      ]}
      nextLinks={[
        { href: "/manuales/catalogo", label: "Catálogo y menú" },
        { href: "/manuales/mostrador", label: "Mostrador y POS" },
        { href: "/manuales/gastronomia", label: "Gastronomía" },
        { href: "/manuales/comercio", label: "Comercio de barrio" },
      ]}
    >
      <Section id="que-es" title="1. Qué es Portal 659">
        <P>
          Portal 659 es <B>el centro comercial de tu barrio</B> en internet: cada comercio tiene
          su <B>micrositio</B> con catálogo o carta, contacto directo por <B>WhatsApp</B> y{" "}
          <B>0% comisión</B>. Los clientes te encuentran por barrio, por rubro o por nombre, y te
          compran sin intermediarios.
        </P>
        <Captura base="alta-home" alt="Home de Portal 659" />
      </Section>

      <Section id="cuenta" title="2. Creá tu cuenta e ingresá">
        <P>
          Registrate gratis con tu email desde la página de registro (declarando que aceptás los
          Términos y la Privacidad) o ingresá con tu email y contraseña. Si tu cuenta usa{" "}
          <B>Google</B>, podés entrar con el botón <B>Continuar con Google</B> de la pantalla de
          ingreso (pestaña «Mi cuenta») y del registro: el correo verificado de Google se vincula
          solo con tu cuenta si el email coincide. El dueño de un comercio entra así directo a su
          panel; el administrador conserva su segundo factor.
        </P>
        <P>
          <B>El equipo del local</B> (empleados y encargados) sigue entrando con usuario y
          contraseña desde «Soy del equipo», con un correo interno del sistema: su sesión queda
          limitada a su comercio y su panel (no puede suscribir ni entrar a las páginas públicas
          más allá de su perfil y los manuales). Los repartidores tienen su propio ingreso.
        </P>
        <Captura base="alta-register" alt="Página de registro" />
        <Captura base="alta-login" alt="Página de ingreso" />
      </Section>

      <Section id="panel" title="3. Tu panel, por grupos">
        <P>
          Al ingresar ves <B>Hoy</B>: el resumen del día (ventas, pedidos activos, zonas que
          necesitan atención) y las acciones rápidas según tu rubro. La barra lateral organiza
          todo en grupos:
        </P>
        <List>
          <Li>
            <B>Ventas</B> (siempre visible): Pedidos, Comanda, Mostrador o Turnos, Mesas, Caja y,
            en talleres, el tab <B>Taller</B>.
          </Li>
          <Li>
            <B>Catálogo</B>: Menú/Catálogo, Alta rápida, Servicios, Inventario y el Asistente de
            precios.
          </Li>
          <Li>
            <B>Marketing</B>: Promos, Tarjetas de regalo y Reseñas. <B>Herramientas</B>: Bot de
            WhatsApp, Galería y Pantalla TV.
          </Li>
          <Li>
            <B>Clientes</B> y <B>Finanzas</B> (Gastos, Bancos, Facturación) y{" "}
            <B>Estadísticas</B> (Estadísticas, Histórico, Reseñas).
          </Li>
        </List>
        <P>
          En el celular usás la barra inferior (Hoy y los accesos principales de tu rubro) y el
          botón <B>Más</B>, que abre el resto de las secciones. Cada grupo se despliega y se pliega
          y el panel recuerda tu última pantalla. Si una venta quedó sin sincronizar por falta de
          red, el badge de sincronización te muestra cuántas acciones esperan al volver la
          conexión.
        </P>
        <P>
          Abajo de la barra lateral está el interruptor <B>Clásico / Nuevo</B>: el panel clásico es
          el de siempre y el <B>nuevo diseño</B> (botones y tarjetas con radio generoso y un verde
          lima de acento) es optativo por navegador. No cambia ninguna función: solo cambia el
          aspecto. Probalo desde el pie de la barra lateral.
        </P>
        <Captura base="alta-dashboard" alt="Panel del comercio" />
      </Section>

      <Section id="varias-tiendas" title="4. Varias tiendas en una misma cuenta">
        <P>
          Una misma cuenta puede ser dueña de <B>varios comercios</B>. En el encabezado de tu panel
          ves el selector de tienda: elegís cuál administrar y todo el panel (catálogo, pedidos,
          caja, micrositio) pasa a ser de esa tienda. Cada tienda es independiente: rubro propio,
          plan propio, caja propia y QR propio.
        </P>
        <P>
          Desde el mismo selector podés <B>sumar un comercio nuevo</B> (mini asistente con nombre y
          rubro): queda activo al instante con el plan gratuito. El personal del local y los
          repartidores no ven el selector: su ingreso ya está atado a un único comercio.
        </P>
      </Section>

      <Section id="config" title="5. Configurá tu comercio">
        <P>
          Entrá a <B>Configuración</B> (barra lateral, abajo de todo). Las secciones se agrupan en{" "}
          <B>Tu negocio</B> (Perfil, Ubicación y horarios, Contacto y redes, Menú/Catálogo),{" "}
          <B>Cobros y venta online</B> (Pagos y entrega, Carta y QR), <B>Tu tienda</B> (Tiempo de
          preparación, Equipo y usuarios, Impresora, Balanza, Alertas, Facturación) y, según el
          rubro, <B>Turnera</B> (Servicios, profesionales, fichas, packs) o <B>Servicios</B>{" "}
          (qué ofrecés, urgencia 24 hs). No todos los rubros ven todas: cada uno ve solo lo que
          usa.
        </P>
        <SubTitle>5.1 Perfil: nombre, rubro, fotos y descripción</SubTitle>
        <Captura base="alta-config-perfil" alt="Perfil del comercio" />
        <SubTitle>5.2 Ubicación y horarios</SubTitle>
        <P>
          Dirección, punto en el mapa y horarios por día (hasta dos franjas por día, con «copiar a
          toda la semana»). Lo que cargues acá define cuándo figurás como{" "}
          <B>abierto</B>. Con el interruptor del encabezado del panel podés forzar{" "}
          <B>Abierto/Cerrado</B> sin tocar los horarios (por ejemplo, un feriado); con el portal
          cerrado, la venta online se pausa.
        </P>
        <Captura base="alta-config-ubicacion" alt="Ubicación y horarios" />
        <SubTitle>5.3 Pagos y entrega</SubTitle>
        <P>
          Medios de pago que aceptás, datos para transferencias, descuento en efectivo,{" "}
          <B>cuenta de Mercado Pago conectada</B> (cada comercio cobra con la suya; sin conectarla
          el checkout oculta el botón de pago online) y si trabajás con retiro, domicilio o
          ambos.
        </P>
        <Captura base="alta-config-pagos" alt="Pagos y entrega" />
        <P>Recordá usar <B>Guardar cambios</B> al terminar cada pantalla.</P>
      </Section>

      <Section id="micrositio" title="6. Tu micrositio, tu QR y el cartel imprimible">
        <P>
          Tu vidriera vive en{" "}
          <B>portal659.com.ar/tienda/tu-nombre</B>. Compartila por WhatsApp o imprimí el cartel con
          QR desde el botón <B>Compartir</B> de tu panel (<B>Cartel con QR</B>): elegís si el QR
          lleva a tu <B>carta</B> o a tu <B>tienda</B>, la plantilla (colorida, con foto o minimal
          para impresora blanco y negro) y el tamaño (A4, A5, sticker 10×15 u hoja con 4
          stickers). El cartel lleva logo, nombre, rubro y barrio, los 3 pasos para escanear y tu
          pie de contacto. La tarjeta que ve WhatsApp al compartir tu link se genera sola con tu
          foto y tu logo.
        </P>
        <Captura base="alta-micrositio" alt="Micrositio del comercio" />
      </Section>

      <Section id="planes" title="7. Planes: qué incluye cada uno y cómo se renueva">
        <List>
          <Li>
            <B>Gratuito (vidriera)</B>: solo la ficha de tu comercio (nombre, rubro, dirección,
            horarios, WhatsApp y foto del local) con contacto directo. Sin venta online ni
            catálogo público: lo que cargues en el panel se conserva y se publica al contratar.
          </Li>
          <Li>
            <B>Básico</B> (en estética se llama Turnera y en taller, Taller): pedidos online
            ilimitados, reseñas y analítica de 7 días. En moda incluye 5 pedidos gratis por mes
            incluso en el gratuito.
          </Li>
          <Li>
            <B>Gestión integral</B>: todo lo anterior más Mostrador, Caja (con multi-caja), Gastos,
            Bancos, Clientes, impresión, Facturación, Pantalla TV y analítica completa.
          </Li>
          <Li>
            <B>Oficios</B> (solo servicios): presupuestos con precio, seña por Mercado Pago,
            urgencia con recargo y analítica de 30 días.
          </Li>
        </List>
        <P>
          La renovación se paga por <B>transferencia bancaria</B> desde <B>Plan</B> en tu panel: el
          sistema te muestra los datos del portal (alias, CBU, titular y QR), subís el comprobante
          y la administración lo acredita. Al aprobarse recibís el <B>Recibo X</B> (documento no
          válido como factura) por mail y queda guardado en tu panel de suscripción. Antes de
          vencer te avisamos (7 y 2 días antes) por mail y notificación; si el plan vence con un
          reclamo en revisión, entrás en un período de gracia y el servicio no se corta.
        </P>
      </Section>

      <Section id="ventas" title="8. Recibir ventas y cobrar">
        <P>
          Según tu rubro, en <B>Pedidos</B> ves pedidos online, presupuestos o consultas; con el{" "}
          <B>Mostrador</B> cobrás en el local; y con <B>Caja</B> arqueás y cerrás el día. El detalle
          de cada flujo está en los manuales de{" "}
          <a className="text-primary font-medium" href="/manuales/gastronomia">
            Gastronomía
          </a>
          ,{" "}
          <a className="text-primary font-medium" href="/manuales/comercio">
            Comercio de barrio
          </a>
          ,{" "}
          <a className="text-primary font-medium" href="/manuales/mostrador">
            Mostrador y POS
          </a>{" "}
          y{" "}
          <a className="text-primary font-medium" href="/manuales/caja-finanzas">
            Caja y finanzas
          </a>
          .
        </P>
        <Captura base="recepcion-pedidos" alt="Panel de pedidos" />
      </Section>

      <Section id="prueba" title="9. Modo prueba: practicar sin clientes reales">
        <P>
          Desde tu panel podés generar un <B>link de prueba</B> de tu micrositio para ensayar todo
          el circuito (pedidos, turnos, consultas) con tus datos de prueba: nada se cobra, nada
          suma a tus métricas ni a tus topes de plan, y el panel muestra los registros con el
          distintivo 🧪. Cuando terminás de cargar y querés publicar, pedís la aprobación desde el
          mismo panel.
        </P>
      </Section>

      <Section id="impresora-alertas" title="10. Impresora y alertas">
        <SubTitle>Impresora de tickets</SubTitle>
        <P>
          En <B>Configuración → Impresora</B> conectás tu impresora térmica: por red (TCP), por la{" "}
          <B>app Portal Print</B> en el celular o por <B>USB en la PC</B> con el agente Portal
          Print (incluida una variante liviana para Windows 7). Tickets, comandas, precuentas y
          etiquetas comparten esa configuración, con los interruptores de qué líneas imprimir
          (logo, dirección, teléfono, redes).
        </P>
        <Captura base="impresora-config" alt="Configuración de impresora" />
        <SubTitle>Alertas de pedidos</SubTitle>
        <P>
          En <B>Configuración → Alertas</B> activás las notificaciones de este dispositivo para
          enterarte al instante de cada pedido nuevo, aunque tengas el panel cerrado.
        </P>
        <Captura base="alertas-config" alt="Configuración de alertas" />
      </Section>
    </ManualShell>
  );
}
