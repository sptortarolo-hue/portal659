import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Repartidor y entregas | Portal 659",
  description:
    "Manual detallado: alta del repartidor por el comercio, asignaciÃ³n dirigida desde el panel, descarga del APK, permisos, uso (tomar, entregar, punto vivo automÃ¡tico) y seguimiento en vivo.",
  alternates: { canonical: "/manuales/reparto" },
};

export default function RepartoPage() {
  return (
    <ManualShell
      title="Repartidor y entregas ðŸ›µ"
      intro={
        <>
          El circuito completo: el comercio da de alta a su repartidor, Ã©l instala la app, el panel
          puede asignarle pedidos puntuales o Ã©l los toma del pool, y comparte su ubicaciÃ³n en vivo.
          Primero lo bÃ¡sico en el{" "}
          <a className="text-primary font-medium" href="/manuales/basico">
            manual bÃ¡sico
          </a>
          .
        </>
      }
      toc={[
        { id: "alta", label: "1. El comercio da de alta al repartidor" },
        { id: "vincular", label: "2. Vincularse y entrar" },
        { id: "app", label: "3. La app Android" },
        { id: "permisos", label: "4. Permisos: ubicaciÃ³n y baterÃ­a" },
        { id: "trabajar", label: "5. Trabajar: asignados y disponibles" },
        { id: "punto-vivo", label: "6. El punto vivo va solo" },
        { id: "comercio-ve", label: "7. QuÃ© ve el comercio" },
      ]}
      nextLinks={[
        { href: "/manuales/gastronomia", label: "GastronomÃ­a" },
        { href: "/manuales/comercio", label: "Comercio de barrio" },
      ]}
    >
      <Section id="alta" title="1. El comercio da de alta al repartidor">
        <P>
          En <B>ConfiguraciÃ³n â†’ Equipo y usuarios</B> (secciÃ³n Repartidores) agregÃ¡s a cada
          repartidor con nombre y telÃ©fono. El sistema genera un <B>cÃ³digo Ãºnico</B> que le pasÃ¡s por
          WhatsApp con el link de vinculaciÃ³n. Si cambia el celu o se va, regenerÃ¡s el cÃ³digo o lo
          revocÃ¡s. El nombre visible del repartidor (el que ve el comercio) se edita ahÃ­ mismo.
        </P>
        <Captura base="reparto-equipo" alt="Repartidores del comercio" />
      </Section>

      <Section id="vincular" title="2. Vincularse y entrar">
        <P>
          El repartidor abre el link, ve de quÃ© comercio viene, elige su contraseÃ±a y entra. Si ya
          tiene cuenta, entra directo con telÃ©fono y contraseÃ±a. Puede trabajar para <B>varios
          comercios</B> con el mismo telÃ©fono, alternando entre sus locales.
        </P>
        <Captura base="reparto-vincular" alt="Vincular repartidor" />
      </Section>

      <Section id="app" title="3. La app Android (Portal Reparto)">
        <P>
          Desde su tablero, el repartidor descarga <B>Portal Reparto</B> (APK para Android,
          permitiendo instalar de origen desconocido). La app sigue compartiendo ubicaciÃ³n con la
          pantalla apagada; en iPhone se usa la versiÃ³n web/PWA y se comparte por WhatsApp.
        </P>
      </Section>

      <Section id="permisos" title="4. Permisos: ubicaciÃ³n y baterÃ­a">
        <List>
          <Li>
            <B>UbicaciÃ³n Â«Permitir siempreÂ»</B>: sin esto el punto vivo no sale con la pantalla
            apagada.
          </Li>
          <Li>
            <B>BaterÃ­a sin restricciones</B>: si no, el celu mata la app y se pierde la seÃ±al (la app
            lo pide sola la primera vez).
          </Li>
          <Li>
            <B>Notificaciones</B>: para avisos de pedidos y la pill de Â«en vivoÂ».
          </Li>
        </List>
        <P>Sin permiso, la app muestra la guÃ­a con Reintentar en vez de fallar en silencio.</P>
      </Section>

      <Section id="trabajar" title="5. Trabajar: pedidos asignados y disponibles">
        <P>
          Hay dos caminos: el <B>dueÃ±o asigna</B> un pedido puntual a un repartidor desde el detalle
          del pedido (secciÃ³n Repartidor: selector, soltar y mapa en vivo), o el repartidor entra al{" "}
          <B>pool</B> y toma los pedidos listos sin dueÃ±o.
        </P>
        <List>
          <Li>
            <B>Disponibles</B>: los pedidos en camino sin asignar. <B>Tomar pedido</B> es atÃ³mico:
            si otro lo tomÃ³ primero, avisa.
          </Li>
          <Li>
            <B>Mis entregas</B>: los tuyos (asignados o tomados), con WhatsApp del cliente y Mapa
            para llegar.
          </Li>
          <Li>
            Al entregar, <B>Entregado</B>; si no podÃ©s, lo <B>liberÃ¡s</B> y vuelve al pool.
          </Li>
        </List>
        <Captura base="reparto-tablero" alt="Tablero del repartidor" />
      </Section>

      <Section id="punto-vivo" title="6. El punto vivo va solo">
        <P>
          No hay botÃ³n para compartir: cuando el local despacha el pedido (<B>En camino</B>), la
          ubicaciÃ³n se comparte sola cada ~15 segundos (con la app instalada, incluso con la pantalla
          apagada) y <B>se apaga sola</B> al entregar o liberar. Si te quedÃ¡s sin seÃ±al, el comercio
          recibe un aviso para reactivarla.
        </P>
      </Section>

      <Section id="comercio-ve" title="7. QuÃ© ve el comercio">
        <P>
          Desde el detalle del pedido el comercio <B>asigna o suelta</B> repartidor (o espera a que lo
          tomen del pool) y ve el <B>mapa en vivo</B> con la antigÃ¼edad del punto mientras estÃ¡ En
          camino. En el Kanban, cada pedido muestra su pill ðŸ›µ con el nombre del repartidor. Al
          asignar o soltar, el repartidor recibe push y notificaciÃ³n.
        </P>
        <Captura base="reparto-pedido" alt="Seguimiento del reparto" />
      </Section>
    </ManualShell>
  );
}
