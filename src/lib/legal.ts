/**
 * Datos legales del responsable del sitio — ÚNICA fuente de verdad.
 *
 * Lo consumen las páginas legales (/terminos, /cookies, /arrepentimiento,
 * /baja-servicio, /defensa-al-consumidor, /privacidad), el footer público y
 * los mails de las solicitudes del consumidor. Si hay que cambiar un dato,
 * se cambia acá y alcanza (no hay que tocar 6 páginas).
 *
 * Marco: Ley 25.326 (datos personales) + Decreto 1558/2001 + AAIP;
 *        Ley 24.240 / 26.361 (defensa del consumidor) + CCyC arts. 1105-1116;
 *        Disposición 954/2025 (Botón de Arrepentimiento / Baja de Servicio).
 *
 * OJO con las fechas: se escriben FIJAS. Nada de `new Date()` en los legales
 * (la "última actualización" no puede cambiar sola cada vez que se renderiza).
 */

export type CookieInventory = {
  name: string;
  purpose: string;
  duration: string;
  category: "necesaria" | "analitica" | "preferencia";
};

export const LEGAL = {
  site: "Portal 659",
  tagline: "El centro comercial de tu barrio",
  url: "https://www.portal659.com.ar",
  /** Titular del dominio y responsable del tratamiento de los datos de cuenta. */
  owner: "Santiago Tortarolo",
  cuit: "20292301929",
  taxCondition: "Monotributo",
  address: "Calle 670 N° 1211, La Plata, Buenos Aires",
  /** Domicilio del consumidor: nunca se lo puede privar (Ley 24.240 art. 36). */
  jurisdiction:
    "tribunales competentes según el domicilio del consumidor, a su elección (Ley 24.240, art. 36)",
  contact: {
    /** Canal público de atención al consumidor (footer + legales). */
    email: "info@portal659.com.ar",
    /** Casilla interna donde aterrizan las solicitudes de los formularios. */
    inboxEmail: "soporte@portal659.com.ar",
    whatsappDisplay: "22 1201 0898",
    whatsappNumber: "5492212010898",
  },
  consumer: {
    area: "Equipo de Atención al Consumidor de Portal 659",
    /** Disposición 954/2025: si la atención es solo mail/WA, mínimo 8 h/día hábil. */
    hours: "Lunes a viernes, de 9 a 18 h (hora de Argentina)",
    weekend: "Sábados: solo por WhatsApp",
  },
  /** Fecha única de actualización de los textos legales. */
  lastUpdate: "3 de diciembre de 2026",
} as const;

/** Autoridades a las que puede recurrir el consumidor / el titular de datos. */
export const AUTHORITIES = {
  federal: {
    label: "Ventanilla Única Federal de Defensa del Consumidor",
    url: "https://www.argentina.gob.ar/ventanillaunicafederal",
  },
  local: "la Oficina Municipal de Información al Consumidor (OMIC) de tu municipio y la autoridad provincial de aplicación",
  data: {
    label: "Agencia de Acceso a la Información Pública (AAIP)",
    url: "https://www.argentina.gob.ar/aaip",
  },
} as const;

/** Plazo y marco del derecho de arrepentimiento (Disposición 954/2025). */
export const ARREPENTIMIENTO = {
  days: 10,
  law: "artículo 34 de la Ley N° 24.240 y artículo 1.110 del Código Civil y Comercial de la Nación",
  from: "la recepción del producto o el inicio de la prestación del servicio",
  rule: "se devuelve todo lo abonado por el mismo medio de pago, sin costos a cargo del consumidor",
};

/**
 * Excepciones al arrepentimiento (art. 1.116 CCyC y art. 2° del Decreto
 * 1.798/94). Se muestran SIEMPRE: el consumidor tiene que saberlo antes.
 */
export const ARREPENTIMIENTO_EXCEPTIONS = [
  "Productos confeccionados a medida o claramente personalizados, y los que por su naturaleza no puedan devolverse o se deterioren con rapidez.",
  "Suministro de grabaciones de audio o video, discos, programas informáticos y archivos digitales que el consumidor ya descargó o decodificó.",
  "Suministro de prensa diaria, publicaciones periódicas y revistas.",
  "Productos o servicios ya efectivamente utilizados o consumidos.",
  "Compras destinadas a la reventa o a integrar un proceso productivo o de comercialización.",
  "Productos perecederos.",
];

/**
 * Inventario REAL de cookies (auditado contra el código, no contra un plugin).
 * El check script compara esta lista con lo que se ve en /cookies.
 */
export const COOKIE_INVENTORY: CookieInventory[] = [
  {
    name: "sb-access-token",
    purpose: "Mantiene tu sesión iniciada (token de acceso, 7 días).",
    duration: "7 días",
    category: "necesaria",
  },
  {
    name: "sb-refresh-token",
    purpose: "Renueva la sesión sin que vuelvas a escribir la contraseña (30 días).",
    duration: "30 días",
    category: "necesaria",
  },
  {
    name: "portal659-zone",
    purpose: "Recuerda el barrio que elegiste (Sicardi y Garibaldi, Arana, Correas).",
    duration: "Persistente",
    category: "preferencia",
  },
  {
    name: "portal659-did",
    purpose:
      "Identificador anónimo del dispositivo para las estadísticas propias del sitio (cuántas visitas, búsquedas y aperturas de tienda hay).",
    duration: "1 año",
    category: "analitica",
  },
  {
    name: "portal659-panel-ui",
    purpose: "Recuerda el diseño del panel que elegiste (clásico o nuevo).",
    duration: "1 año",
    category: "preferencia",
  },
  {
    name: "portal659-preview-dashboard",
    purpose: "Sesión de la vista de prueba compartible del panel del comercio.",
    duration: "Sesión del modo prueba",
    category: "necesaria",
  },
  {
    name: "portal659-google-state",
    purpose: "Protege el acceso con Google contra falsificación de solicitudes.",
    duration: "10 minutos",
    category: "necesaria",
  },
  {
    name: "portal659-vendor-id",
    purpose: "Recuerda cuál de tus comercios estás administrando.",
    duration: "60 días",
    category: "necesaria",
  },
  {
    name: "portal659-admin-as",
    purpose: "Sesión de soporte del portal cuando un administrador atiende un comercio.",
    duration: "2 horas",
    category: "necesaria",
  },
  {
    name: "portal659-cookie-consent",
    purpose: "Guarda tu elección de cookies para no volver a preguntarte.",
    duration: "6 meses",
    category: "necesaria",
  },
];

/** Almacenamiento local del navegador (localStorage), equivalente a cookies. */
export const LOCAL_STORAGE_INVENTORY = [
  { key: "portal659_cart", purpose: "Tu carrito de compra entre páginas y visitas." },
  { key: "portal659-theme-v2", purpose: "Tema claro u oscuro elegido." },
  { key: "portal659_onboarded", purpose: "Que ya viste la bienvenida." },
  { key: "portal659_feedback_sent", purpose: "Que ya enviaste la mini encuesta." },
  { key: "portal659-draft:*", purpose: "Borradores del panel (ventas, mesas, formularios) por 24 h." },
  { key: "portal659-mostrador-view", purpose: "Vista elegida del Mostrador." },
  { key: "portal659-labels-tab / agenda", purpose: "Última pestaña usada en etiquetas y agenda." },
  { key: "portal659-scale:*", purpose: "Configuración de la balanza (puerto, velocidad)." },
  { key: "cola de impresión offline", purpose: "Tickets pendientes de imprimir sin internet." },
];

/** Proveedores que tratan datos por nosotros (encargados / corresponsables). */
export const PROCESSORS = [
  { name: "Cloudflare", role: "Red de distribución y protección del sitio (CDN, TLS).", country: "Global" },
  { name: "Mercado Pago", role: "Cobro online de los pedidos y señas.", country: "Argentina / regional" },
  { name: "Stripe (si el comercio la conecta)", role: "Cobro online alternativo.", country: "Global" },
  { name: "Resend", role: "Envío de los correos transaccionales.", country: "Estados Unidos" },
  { name: "Google (acceso con Google y notificaciones push)", role: "Inicio de sesión y notificaciones push del navegador.", country: "Estados Unidos" },
  { name: "Cloudflare R2", role: "Respaldo cifrado de la base y los archivos.", country: "Global" },
];

/** Prefijos de código de las solicitudes del consumidor. */
export const REQUEST_CODES = {
  arrepentimiento: "AR",
  baja: "BAJA",
  reclamo: "REC",
} as const;

export function nextRequestCode(kind: keyof typeof REQUEST_CODES, seq: number): string {
  const year = new Date().getFullYear();
  return `${REQUEST_CODES[kind]}-${year}-${String(seq).padStart(5, "0")}`;
}