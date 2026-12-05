# Cumplimiento legal — Portal 659 (Argentina)

Runbook de todo lo que hay hecho y lo que queda pendiente para que el sitio cumpla la
normativa argentina. Verificación: `node scripts/check-legal.mjs`.

## 1. Normativa que aplica

| Norma | Qué nos exige | Dónde está resuelto |
|---|---|---|
| **Ley 25.326** (Datos Personales) + Decreto 1558/2001 | Aviso previo de recolección (art. 6), destinatarios, transferencias, derechos, seguridad, órgano de control | `/privacidad`, `src/lib/legal.ts` |
| **Ley 24.240 / 26.361** (Defensa del Consumidor) | Información al consumidor, canal y horario de atención, jurisdicción, responsabilidad del vendedor | `/terminos`, `/defensa-al-consumidor`, footer |
| **CCyC arts. 1105-1116** | Contratación a distancia, derecho de arrepentimiento y sus excepciones | `/arrepentimiento` |
| **Disposición 954/2025** (Subsecretaría de Defensa del Consumidor) | Link "BOTÓN DE ARREPENTIMIENTO" visible en el primer acceso sin registro previo; "BOTÓN DE BAJA DE SERVICIO"; respuesta con código dentro de las 24 h; atención al consumidor ≥ 8 h/día hábil (Lun-Vie) | Footer (banda legal), `/arrepentimiento`, `/baja-servicio`, `/defensa-al-consumidor` |

> La Disposición 954/2025 derogó las Resoluciones 316/2018 y 424/2020 y unificó el régimen.
> Vigente desde el 04/11/2025 (plazo de adecuación de 60 días corridos).

## 2. Qué se implementó

### Páginas
- `/terminos` — condiciones de uso. Punto clave: **el portal es intermediario, no es el vendedor**
  (quien vende, prepara, entrega y factura es cada comercio; comisión 0%).
- `/privacidad` — aviso de privacidad conforme al art. 6 de la Ley 25.326: identificación del
  responsable con CUIT y domicilio, carácter obligatorio/opcional de cada dato, finalidades,
  destinatarios, **transferencias internacionales**, derechos (acceso gratuito a intervalos no
  inferiores a seis meses), seguridad/ conservación, órgano de control (AAIP), menores, cambios.
- `/cookies` — inventario **real**, cookie por cookie, más el almacenamiento local del navegador.
- `/arrepentimiento` — derecho, plazo (10 días corridos desde la recepción/inicio del servicio),
  excepciones (art. 1.116 CCyC) y formulario **sin registro previo** que devuelve código de gestión.
- `/baja-servicio` — baja de la suscripción al plan y otros servicios contratados a distancia.
- `/defensa-al-consumidor` — canales + horario + área responsable, formulario de reclamo con
  constancia de recepción y autoridades de aplicación (Ventanilla Única Federal / OMIC / AAIP).
- `/eliminar-cuenta` — se le sacó la fecha dinámica (`new Date()`): ahora usa `LEGAL.lastUpdate`.

### Código
- `src/lib/legal.ts` — **única fuente de verdad** de los datos legales (titular, CUIT, domicilio,
  condición IVA, canales, horarios, fecha fija, inventario de cookies, proveedores, textos del
  arrepentimiento). Cambiar un dato acá alcanza para todo el sitio.
- `src/lib/cookie-consent.ts` + `src/components/legal/cookie-consent.tsx` — banner **opt-in**:
  "Aceptar todas" / "Solo necesarias" / "Configurar". La elección se guarda 6 meses en la cookie
  `portal659-cookie-consent`. Se puede reabrir desde `/cookies`.
- `src/components/analytics/analytics-beacon.tsx` — los beacons de analítica propia (identificador
  de dispositivo `portal659-did`, vistas de página, búsquedas) **solo se envían si el visitante
  aceptó** la categoría analítica.
- **El banner no tapa el chrome inferior fijo** (era el bug original: tapaba la barra del menú en
  `/menu/[slug]`). El banner es `fixed bottom-0 z-50`, así que se levanta por encima de lo que haya
  en cada ruta y breakpoint, con los altos **medidos del maquetado real** en `COOKIE_BANNER_LAYOUT`
  (`src/lib/cookie-consent.ts`):

  | Chrome inferior | Alto | Dónde se ve |
  |---|---|---|
  | `.mx-bottom-nav` (barra del menú) | **69px** | `/menu/[slug]`, en todos los cortes (base ≈66 / premium ≈69 / azahar ≈67) |
  | `BottomNav` pública (`h-14` + borde) | **57px** | móvil (`sm:hidden`) en público general |
  | Nav del panel (`py-2.5` + ícono + label) | **57px** | `/vendor/dashboard`, móvil/tablet (`lg:hidden`) |
  | `CartFooter` (`py-3` + fila) | **61px** | móvil sobre el nav; **desktop a `bottom-0`** (por eso también se levanta en `sm:`) |

  En móvil con carrito se apila nav + carrito (≈123px). **La Pantalla TV (`/pantalla`) y `/admin` no
  muestran el aviso** (no hay visitante al que avisar: la tele es del local y en `/admin` no se mide
  nada). Si cambia el alto de una barra, se cambia `COOKIE_BANNER_LAYOUT` y el banner se acompaña —
  `check-legal.mjs` verifica que el banner siga usando `usePathname`, el apilado por breakpoint y el
  safe-area no duplicado.
  de dispositivo `portal659-did`, vistas de página, búsquededas) **solo se envían si el visitante
  aceptó** la categoría analítica.
- `src/app/api/legal/{arrepentimiento,baja-servicio,reclamo}/route.ts` — POST públicos con
  rate-limit (5 pedidos / 10 min por IP, en memoria + Upstash si está configurado), generan código
  (`AR-2026-00001`, `BAJA-…`, `REC-…`) y mandan el mail a la casilla interna.
- `src/lib/legal-requests.ts` — validación, generación de código, armado del mail y logging.
- `src/app/layout.tsx` — footer público en 4 filas cortas: (1) marca + navegación secundaria,
  (2) los dos "botones" de la Disp. 954/2025 **como pills siempre visibles**,
  (3) contacto del portal + alta de la app y (4) un `<details>` **cerrado por defecto**
  ("Información legal y datos del responsable") con el resto de los enlaces legales, los datos del
  responsable y el canal/horario de atención. El bloque plegado no cambia el cumplimiento (la
  información sigue publicada a un clic y sin JS) y baja el ruido del pie; el check verifica que los
  enlaces y los datos sigan presentes en el layout. Clases nuevas en `src/app/styles/public-v2.css`
  (`.pv2-link`, `.pv2-legal-pill`, `.pv2-footer-more`): viven **sin capa**, así que ganan a los
  utilitarios de Tailwind y no se las puede pisar con `text-*`/`bg-*` desde el JSX.
- `src/app/registro/page.tsx` y `src/app/register/page.tsx` — checkbox obligatorio de aceptación
  de Términos + Privacidad (bloquea el submit; Google muestra el mismo aviso como texto).
- `src/app/checkout/page.tsx` — aviso de que los datos de entrega van **al comercio** (responsable
  de esos datos) y link al Botón de Arrepentimiento en las pantallas de éxito.
- `src/app/comercios/page.tsx` — su footer privado ahora tiene los mismos enlaces legales.
- `scripts/check-legal.mjs` — 79 checks estáticos (páginas, footer, aviso art. 6, inventario de
  cookies, APIs, banner, gate de analítica, checkboxes de registro, checkout, fechas dinámicas).

## 3. Decisiones de diseño

- **Sin migración**: las solicitudes del consumidor no se persisten en la base. El código se
  muestra en pantalla, se manda por mail y queda en los logs del servidor (`docker logs`, prefijo
  `[legal:…]`). Es la pista de auditoría. Si en el futuro se quiere correlativo garantizado y cola
  de revisión en el panel, haría falta una tabla (`consumer_rights_requests`) + migración — hoy
  deliberadamente no se hace.
- **Responsabilidad partida**: Portal 659 es responsable de los datos de cuenta; **cada comercio es
  responsable** de los datos de entrega de sus pedidos. Está dicho en la privacidad, en los términos
  y en el checkout.
- **Fechas legales fijas**: `LEGAL.lastUpdate`. Nada de `new Date()` en textos legales.
- **Textos en borrador**: todas las páginas nuevas muestran el aviso "Borrador en revisión" hasta
  que un abogado los apruebe (se apaga con `draft={false}` o quitando la prop).

## 4. Pendiente operativo (no es código)

1. **Revisión por abogado** de los textos de `/terminos`, `/privacidad`, `/cookies`,
   `/arrepentimiento`, `/baja-servicio`, `/defensa-al-consumidor`. Cuando estén aprobados, sacar el
   aviso de borrador y actualizar `LEGAL.lastUpdate`.
2. **Inscripción de las bases de datos en el RNBD** (Registro Nacional de Bases de Datos, a cargo
   de la AAIP) si corresponde para el titular. Ver https://www.argentina.gob.ar/aaip
3. **Confirmar los datos publicados**: razón social/nombre del titular (hoy "Santiago Tortarolo"),
   CUIT 20292301929, domicilio real, condición frente a IVA (Monotributo) y el horario real de
   atención (hoy Lun-Vie 9-18). Si el horario no se puede sostener, la Disposición 954/2025 se
   incumple: hay que atenderlo o bajarlo.
4. **Guardar el comprobante de aceptación**: al registrarse se exige el checkbox pero no se persiste
   la fecha de aceptación (para eso haría falta una columna `terms_accepted_at` + migración).
5. Revisar si hace falta publicar el "libro de quejas" o el formulario físico de reclamos en alguna
   jurisdicción donde opere el portal.
