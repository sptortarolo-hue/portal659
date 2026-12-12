import type { Metadata } from "next";
import { ManualShell, Section, P, B, List, Li, Captura } from "../shell";

export const metadata: Metadata = {
  title: "Pantalla TV | Portal 659",
  description:
    "Manual de la pantalla TV: carta animada para televisores del local, diseños clásico y dividido, QR de pedidos online, instalación como app en Android TV con link corto y mando a distancia desde el celular.",
  alternates: { canonical: "/manuales/pantalla-tv" },
};

export default function PantallaTvPage() {
  return (
    <ManualShell
      title="Pantalla TV 📺"
      intro={
        <>
          Tu carta en el televisor del local: productos destacados, promos y el QR para pedir,
          rotando en pantalla completa. Está en la barra lateral, grupo{" "}
          <span className="font-medium">Herramientas → Pantalla TV</span> (plan{" "}
          <span className="font-medium">Gestión integral</span>, hasta 2 pantallas por comercio).
        </>
      }
      toc={[
        { id: "crear", label: "1. Crear una pantalla" },
        { id: "disenos", label: "2. Diseños: clásico y dividido" },
        { id: "qr", label: "3. QR de pedidos online" },
        { id: "instalar", label: "4. Instalarla en el televisor" },
        { id: "mando", label: "5. Mando a distancia" },
      ]}
      nextLinks={[
        { href: "/manuales/gastronomia", label: "Gastronomía" },
        { href: "/manuales/comercio", label: "Comercio de barrio" },
        { href: "/manuales/basico", label: "Uso básico" },
      ]}
    >
      <Section id="crear" title="1. Crear una pantalla">
        <P>
          En <B>Pantalla TV → Nueva</B> elegís nombre (ej. «Tele del salón»), diseño, qué rota
          (destacados del día, promos, más vendidos), velocidades y, si querés, un fondo de marca.
          Cada pantalla tiene su <B>link de carta</B> y su impresión de pósteres: subís imágenes y
          el editor detecta si son verticales u horizontales (sin recortarlas: se muestran enteras con
          desenfoque de fondo en los huecos).
        </P>
        <Captura base="tv-editor" alt="Editor de pantalla TV" />
      </Section>

      <Section id="disenos" title="2. Diseños: clásico y dividido">
        <List>
          <Li>
            <B>Clásico</B>: banner superior rotando destacados (y el QR si está activo) con la carta
            debajo.
          </Li>
          <Li>
            <B>Dividido (split)</B>: columna 9:16 a la izquierda con el destacado rotando (precio +
            descripción y pósteres verticales) y los pósteres horizontales a pantalla completa por
            turnos. En este diseño la grilla derecha es fija de 2 columnas.
          </Li>
        </List>
        <P>
          Cada póster declara su <B>destino</B>: «Columna» o «Pantalla completa» (en el editor, solo
          en split). Los pósteres viejos sin destino se ubican por su orientación (vertical → columna,
          horizontal → pantalla completa).
        </P>
      </Section>

      <Section id="qr" title="3. QR de pedidos online: las tres llaves">
        <P>
          El QR «Pedí desde tu mesa» aparece solo si se cumplen <B>tres condiciones a la vez</B>:
        </P>
        <List>
          <Li>El interruptor general <B>tv_qr_online</B> del portal está encendido (es un freno de emergencia, no un veto por pantalla).</Li>
          <Li>El switch <B>QR activado</B> de tu pantalla está prendido.</Li>
          <Li>Tu local <B>vende online</B> (rubro con carrito y venta online aceptada).</Li>
        </List>
        <P>
          El QR se muestra <B>como destacado</B>: en el diseño clásico rota en el banner superior y en
          el dividido en la columna izquierda. Los modos del editor son «Siempre» (destacado + pantalla
          de local cerrado), «Solo abierto» y «Solo cerrado». Si el portal apaga el interruptor
          general, el editor te avisa (y si sos admin, te da el atajo a la configuración del portal).
        </P>
      </Section>

      <Section id="instalar" title="4. Instalarla en el televisor (sin app de tienda)">
        <P>
          No hay app para bajar de la tienda: la pantalla se instala como <B>PWA</B> en el Chrome del
          Android TV:
        </P>
        <List>
          <Li>Abrí el <B>link de la carta</B> en el televisor (o tipeá el <B>link corto</B>: botón <code>/t/XXXX</code>, 4 letras sin vocales, pensado para el control remoto).</Li>
          <Li>Menú ⋮ del Chrome → <B>«Instalar app»</B>: queda un ícono que abre la carta sola, a pantalla completa.</Li>
          <Li>El reproductor pide <B>mantener la pantalla despierta</B> mientras está abierta.</Li>
        </List>
        <P>
          El <B>link corto</B> no cambia al rotar el token de la pantalla: pegalo una vez en el tele y
          no hay que volver a tipearlo. Fully Kiosk Browser es la última opción (solo si Chrome no
          instala); la guía completa con capturas está dentro del editor de pantalla (card «Cómo usar
          la Pantalla TV»).
        </P>
        <Captura base="tv-carta" alt="Carta en pantalla TV" />
      </Section>

      <Section id="mando" title="5. Mando a distancia desde el celular">
        <P>
          El QR del panel ahora apunta a la <B>central de mando</B> (<code>/tv/…</code>), no a la
          carta: desde tu celular elegís qué pantalla mostrar en <B>todas las teles del comercio</B>{" "}
          (el cambio se aplica en ≤5 segundos) o pausás una. El mismo botón de mando vive en el panel,
          junto a cada pantalla. El link de la carta solo sirve para abrirla en el televisor.
        </P>
      </Section>
    </ManualShell>
  );
}
