# Portal Print Agent (PC — Windows)

Programa que recibe los tickets del portal y los manda a la impresora térmica ESC/POS
por la red local (TCP 9100) **o por USB con el tercer modo "USB por cable"**
(cola de Windows, spooler RAW — mismo ticket que por red). Es el equivalente en PC
de la app Android "Portal Print": ambos se conectan al mismo relay con el mismo token.

Es una app de escritorio (Electron) con **ventana de configuración** y **bandeja del sistema**.

## Para el comercio (uso directo, sin instalar nada)

1. Descargá `portal-print-agent.zip` desde el dashboard:
   sección **Impresora → 💻 Descargar para PC (Windows)**.
2. **Extraé** el .zip en una carpeta (clic derecho → "Extraer todo").
3. Abrí `Portal Print Agent.exe` (doble clic).
4. En la ventana pegá el **token** (del dashboard), elegí **Red (TCP)** con la
   **IP de la impresora** o **USB por cable** con la **cola USB** (botón ↻ para listar),
   y tocá **Guardar**.
5. Tocá **Probar impresora** para verificar.

### Auto-fallback USB (v2.2.0, fix interop v2.2.1)

Si el driver de la impresora rechaza los bytes RAW (pasa con varios drivers POS),
el agente lo arregla solo: prueba otras colas del **mismo puerto USB** y, si ninguna
sirve, crea la cola genérica **`Portal659 (USBxxx)`** (driver inbox "Generic / Text Only"
sobre el puerto que ya tiene la impresora — el puerto se lee de la cola original, así
que no depende de elegir bien en el asistente). La cola que funciona queda fijada en
la config del agente y los próximos tickets van directo. Solo si falta permiso para
crear la cola avisa con la guía manual.

> v2.2.1 corrige un bug de interop (`StartDocPrinter` bindeaba a la versión ANSI con
> struct Unicode → `ERR:startdoc` en TODAS las colas, incluso las genéricas). Además
> los errores ahora incluyen el código Win32 real (permisos, datatype, etc.).
6. Activá **"Arrancar al encender la PC"** si querés que empiece solo al iniciar Windows.

- Al cerrar la ventana, el agente **sigue imprimiendo** desde la bandeja del sistema (ícono
  junto al reloj). Para salir del todo: menú de la bandeja → **Salir**.
- Si cambia la IP o el token, abrí la ventana desde la bandeja, editá y **Guardar**.

> **AVG/Avast lo marca (IDP.HEUR.26)**: es un falso positivo heurístico (apps nuevas sin
> firma digital). Restaurá el archivo desde cuarentena, agregá una excepción por archivo
> (AVG: Configuración → General → Excepciones → `Portal Print Agent.exe`) y, si querés,
> [reportalo como falso positivo a AVG](https://www.avg.com/en-ww/report-false-positive).
> La distribución en `.zip` (carpeta, sin wrapper portable) reduce estos avisos.

## Windows 7 (legacy)

**La versión actual requiere Windows 10 o superior.** El `.exe` se compila con
Electron 33 (Chromium 130), que dejó de soportar Windows 7/8/8.1: en Win7 el
sistema lo rechaza **antes de abrirlo** con *"no es una aplicación Win32 válida"*
(la cabecera PE del binario pide sistema operativo 10.0; Win7 es 6.1). No es un
archivo corrupto: ningún `.exe` de Electron ≥23 puede correr en Win7.

Para esos equipos hay una **variante legacy** con Electron 22.3.27 (Chromium 108,
la última compatible con Win7/8/8.1), compilada desde el **mismo código**, sin
tocar el build principal:

```
npm run build:win7:zip
# → dist-win7/portal-print-agent-win7-x64.zip   (Windows 7 de 64 bits)
# → dist-win7/portal-print-agent-win7-ia32.zip  (Windows 7 de 32 bits)
```

- Requiere **Windows 7 con Service Pack 1** (SP1). Cómo saber la arquitectura:
  Panel de control → Sistema → "Tipo de sistema".
- Verificado por cabecera PE: el legacy pide OS 5.2 (x64) / 5.1 (ia32), muy por
  debajo del 6.1 de Win7, y arranca la ventana/bandeja igual que el actual.
  **No se pudo probar en una PC con Windows 7 real.**
- **Caveats en Win7**: (a) Electron 22 está fuera de soporte desde 2023 (sin
  parches de Chromium/Node) — es solo para la PC de impresión, no para navegar;
  (b) el listado de colas USB usa `Get-Printer`/`Get-CimInstance` (PowerShell
  3.0+); un Win7 "pelado" trae PowerShell 2.0, así que el **modo Red (TCP) anda
  completo** pero listar/elegir colas USB puede fallar (la impresión RAW en sí
  usa APIs viejas). Si la PC tiene otra opción, preferir la app Android en un
  celular o un equipo con Windows 10+.

## Para desarrolladores

- Código fuente:
  - `agent.mjs` — variante headless (sin GUI, legacy; la usa el test E2E).
  - `src/main.js` — proceso principal Electron (ventana, bandeja, IPC, autostart).
  - `src/relay.js` — lógica WebSocket → impresora TCP.
  - `src/renderer/*` — HTML/CSS/JS de la ventana.
- Requiere `npm install` (devDeps: electron + electron-builder; dep: ws).
- Correr en dev: `npm run start:electron`.
- Test unitario de validación/estado: `npm test`.
- La ventana muestra la versión instalada (`v2.2.1`), el servidor intentado, el último error y el reintento pendiente.
- Icono: `scripts/make-ico.mjs` genera `assets/icon.ico` desde `assets/icon-512.png`.
- Test E2E (relay real + agente headless + capturador TCP): `node test/e2e.mjs`.

### Build de distribución (carpeta .zip)

```
npm run build:win        # electron-builder --win dir → dist/win-unpacked (sin wrapper portable)
npm run package:zip      # recorta locales a es/en y arma dist/portal-print-agent.zip
npm run build:win:zip    # los dos juntos
```

`npm run build:exe` (portable) queda solo para pruebas internas; **no** es la vía de distribución
porque el wrapper portable dispara más falsos positivos de antivirus.

**Legacy Windows 7** (`npm run build:win7:zip`, config `electron-builder.win7.yml`):
mismo código con `electronVersion: 22.3.27` vía `--config` (el `package.json`
sigue en Electron 33; el override por CLI `-c.…` no funciona en electron-builder
25, por eso el archivo de config dedicado). Salida a `dist-win7/` con dos carpetas
(`win-unpacked` = x64, `win-ia32-unpacked`) y dos zip
(`portal-print-agent-win7-x64.zip` / `-ia32.zip`). Ver § "Windows 7 (legacy)".

## Publicar el zip en el VPS

El `.zip` **no se versiona** (`.gitignore`). Tras el build, subirlo al volumen de uploads:

```
scp -P 8277 dist/portal-print-agent.zip <VPS_USER>@<VPS_HOST>:/tmp/
ssh -p 8277 <VPS_USER>@<VPS_HOST> "docker cp /tmp/portal-print-agent.zip portal659:/app/uploads/downloads/"
```

Si ya hay clientes con la versión anterior cacheada, bumpear el `?v=` del link en
`printer-config-section.tsx` (hoy `?v=7`).

Los zip legacy de Win7 se suben igual (mismo destino, mismo `docker cp`):
`dist-win7/portal-print-agent-win7-x64.zip` y
`dist-win7/portal-print-agent-win7-ia32.zip` → `/app/uploads/downloads/`.
Subilos **antes** de pushear el cambio del panel que enlaza a ellos
(`printer-config-section.tsx`), o el link va a dar 404 hasta que estén arriba.

**Sin estar en la PC local**: desde la máquina de desarrollo no hay SSH válido
al VPS (las claves locales son rechazadas — ver `docs/monitoreo-portal659.md`),
así que la publicación remota va por GitHub Actions usando el secreto
`VPS_SSH_KEY` del deploy: workflow **`Publicar agente Win7`**
(`.github/workflows/publish-print-agent-win7.yml`, manual) → compila los zip
en un runner Windows, los deja como artefacto de la corrida y un job Ubuntu
los copia al VPS verificando MD5. Se dispara desde el navegador/celular
(Actions → Run workflow); el workflow tiene que estar ya en `master`.