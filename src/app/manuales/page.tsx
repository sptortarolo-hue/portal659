import Link from "next/link";
import { Logo } from "@/components/brand/logo";

export const metadata = {
  title: "Manuales | Portal 659",
  description:
    "Guías paso a paso para usar Portal 659: lo básico para todos los rubros, vender todos los días (pedidos, mostrador POS, caja y finanzas), catálogo e inventario, finanzas y Bancos, y el manual específico de cada rubro.",
  alternates: { canonical: "/manuales" },
};

function Card({
  href,
  emoji,
  title,
  desc,
}: {
  href: string;
  emoji: string;
  title: string;
  desc: string;
}) {
  return (
    <Link
      href={href}
      className="block p-5 rounded-2xl border border-border bg-card transition-all hover:border-primary/40 hover:shadow-sm"
    >
      <div className="flex items-start gap-4">
        <span className="text-3xl" aria-hidden>
          {emoji}
        </span>
        <div>
          <h3 className="font-semibold text-base mb-1">{title}</h3>
          <p className="text-sm text-muted-foreground">{desc}</p>
          <span className="text-primary text-sm font-medium mt-2 inline-block">Ver manual →</span>
        </div>
      </div>
    </Link>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-10">
      <h2 className="font-display text-lg font-semibold mb-3">{title}</h2>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export default function ManualesPage() {
  return (
    <main className="container mx-auto px-4 py-12 max-w-4xl">
      <div className="flex items-center gap-3 mb-6">
        <Logo markClassName="h-9 w-9 text-primary" />
        <h1 className="font-display text-2xl font-semibold">Manuales del comercio</h1>
      </div>
      <p className="text-muted-foreground mb-8">
        Empezá por el <strong>manual básico</strong>, que sirve para todos los rubros. Después seguí
        por tarea (vender, cobrar, controlar stock) o consultá el manual de tu rubro. Cada manual
        trae capturas del celular y del escritorio.
      </p>

      <Group title="Empezar">
        <Card
          href="/manuales/basico"
          emoji="📘"
          title="Uso básico (todos los rubros)"
          desc="Cuenta e ingreso con Google, el panel por grupos, varias tiendas en una cuenta, configuración, micrositio y QR, planes y renovación, modo prueba, impresora y alertas."
        />
        <Card
          href="/manuales/pantalla-tv"
          emoji="📺"
          title="Pantalla TV"
          desc="Tu carta animada en el televisor del local: diseños clásico y dividido, QR de pedidos online, instalación como app en Android TV con link corto y mando desde el celular."
        />
      </Group>

      <Group title="Vender todos los días">
        <Card
          href="/manuales/mostrador"
          emoji="🛒"
          title="Mostrador y POS"
          desc="Vistas Clásica y POS de escritorio, venta directa/retiro/delivery, cobrar al retirar, modal de cobro F2/F8, pago combinado, vuelto, fiado, QR de Mercado Pago, balanza y lector, atajos y modo sin internet."
        />
        <Card
          href="/manuales/caja-finanzas"
          emoji="💰"
          title="Caja y finanzas"
          desc="Turnos y multi-caja, arqueo y cierre Z, vista X, ajuste post-cierre, reembolsos y traspasos, descuentos por concepto, vendido vs cobrado, Gastos y el libro Bancos con conciliación y liquidaciones MP/Stripe."
        />
        <Card
          href="/manuales/reparto"
          emoji="🛵"
          title="Repartidor y entregas"
          desc="Alta del repartidor, asignación dirigida desde el panel, app Android, permisos, tomar y entregar con punto vivo automático."
        />
      </Group>

      <Group title="Catálogo, stock y costos">
        <Card
          href="/manuales/catalogo"
          emoji="📦"
          title="Catálogo y menú"
          desc="Platos y productos, opciones, variantes de una dimensión, combos, volumen, promos, IVA por producto, listas de margen, redondeo de precios, precios por proveedor y modo automático."
        />
        <Card
          href="/manuales/inventario"
          emoji="📒"
          title="Inventario y stock"
          desc="Compras con buscador por sugerencias, proveedores, precios por proveedor aplicados como costo, conteos físicos, kardex, reposición por WhatsApp y vencimientos."
        />
        <Card
          href="/manuales/preparacion-costos"
          emoji="🧪"
          title="Preparación y Costo"
          desc="Insumos con merma y stock, costo por plato, food-cost con semáforo, precio sugerido con redondeo, envasado de granel a paquetes y ficha PDF."
        />
        <Card
          href="/manuales/pesables"
          emoji="🥩"
          title="Venta por peso"
          desc="Carnicerías y verdulerías: múltiplo y peso mínimo, modo confirmar (pesar antes de cobrar) con WhatsApp automático, etiquetas de balanza con lector y etiquetas adhesivas PL-500."
        />
      </Group>

      <Group title="Por rubro">
        <Card
          href="/manuales/gastronomia"
          emoji="🍽️"
          title="Gastronomía"
          desc="Pedidos online y delivery, comanda de cocina, mesas y precuenta con Factura C, mostrador, menú y reparto."
        />
        <Card
          href="/manuales/comercio"
          emoji="🏪"
          title="Comercio de barrio"
          desc="Catálogo y vidriera, envasado de granel a paquetes, pedidos con empaque, mostrador POS con balanza, caja multi-caja y reparto por franjas."
        />
        <Card
          href="/manuales/moda"
          emoji="👗"
          title="Ropa y accesorios"
          desc="Variantes de una dimensión y combinadas, guía de talles, fotos por color, combos armables, apartado con seña, transferencias con vencimiento y reparto por franjas."
        />
        <Card
          href="/manuales/estetica"
          emoji="💇"
          title="Peluquería y estética"
          desc="Servicios con editor único y precio «desde», agenda Mes/Día/Lista/Planificar por profesional, seña por Mercado Pago, packs, giftcards, fichas dinámicas y comisiones."
        />
        <Card
          href="/manuales/taller"
          emoji="🛠️"
          title="Talleres y reparaciones"
          desc="Tablero de órdenes con drag & drop, recepción sin horario, presupuestos con partidas aprobados por WhatsApp, repuestos con stock, ficha de equipo con foto y firma, y recordatorio de service."
        />
        <Card
          href="/manuales/servicio"
          emoji="🔧"
          title="Servicios y oficios"
          desc="Presupuestos con precio y partidas, turnos con seña por Mercado Pago, urgencia 24 hs con recargo, trabajos manuales, conversión a turno, cobro del servicio y clientes con historial."
        />
      </Group>
    </main>
  );
}
