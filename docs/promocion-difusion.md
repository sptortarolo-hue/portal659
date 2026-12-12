# Canal de difusión de la Promoción del barrio (WhatsApp + Instagram)

Runbook operativo de `/admin/promocion` → **📣 Difusión**: publicar las
listas (Destacados / Más vendidos / Recomendado del barrio) en **grupos de
WhatsApp del barrio** y en **Instagram**, sin salir del panel.

- Migración: `supabase/self-host/migrate-promo-difusion.sql`
- Verificación: `node scripts/check-promo-difusion.mjs`
- Código: `src/lib/promo-difusion.ts` (constantes client-safe),
  `src/lib/instagram.ts` (Graph API), `src/lib/promo-difusion-server.ts`
  (cola + envíos), `src/app/api/admin/promocion/difusion/route.ts` (panel),
  `src/app/api/cron/promo-difusion/route.ts` (cron cada 5 min),
  `src/components/admin/promo-difusion-panel.tsx` (UI).

---

## 1. Aplicar la migración (una sola vez, en el VPS)

```bash
docker exec -i portal659-db psql -U portal659 -d portal659 \
  < supabase/self-host/migrate-promo-difusion.sql
```

Sin ella, la card de Difusión muestra el aviso con este comando y el resto
del panel funciona igual (todo el código detecta las tablas con
`to_regclass`). La migración crea:

- `promo_wa_groups` — grupos de WhatsApp destino (JID + nombre + zona).
- `promo_difusion` — la cola (una fila por destino, con los textos como
  snapshot editable antes de encolar).
- `promo_ig_account` — la cuenta única de Instagram del portal, con el
  token **cifrado**.
- `portal_settings['promo_difusion']` — config global con defaults
  conservadores: canal prendido, **automático apagado**, tope de WhatsApp
  8/día, 15 min entre envíos, Instagram 3/día.

---

## 2. WhatsApp: de dónde sale y qué se necesita

**Emisor: el número central del portal** (el mismo vendor `is_portal=true`
 que se vincula desde `/admin/portal-wa` con el APK "Wa Link"). No es el
 número de ningún comercio: si WhatsApp banea, no se cae la atención de
 pedidos de nadie.

Requisitos, en orden:

1. Que exista el vendor central: `/admin/portal-wa` → **"Crear número
   central"** si aparece el botón.
2. Que el número central esté **vinculado** (APK Wa Link abierto, sesión
   iniciada, `WA_BOT_SECRET` presente en el `.env` del VPS lo escribe el
   deploy).
3. Que la card de Difusión muestre "Vinculado · <teléfono>". Si dice "no
   está vinculado", el panel no va a encolar a WhatsApp (queda claro ahí).

### Cargar un grupo destino

El JID de un grupo termina en `@g.us` y **no es visible en la app** de
WhatsApp. Dos formas de conseguirlo con el número central:

- **WhatsApp Web** (web.whatsapp.com, sesión del número central) → abrir
  el grupo → en DevTools del navegador (F12) buscá el id del chat; o
- cualquier lector de grupos del número (herramientas de linked-device).

Cómo se ve: `5491100000000-1234567890@g.us`.

En la card **"Grupos de WhatsApp destino"**: nombre, JID, zona →
**Guardar grupo** → botón **"Probar"** (manda un mensaje de prueba al
grupo). Si el mensaje llega, el JID está bien y el número central está
dentro. Si no llega, el JID está mal o el número no es miembro: no se
puede publicar en un grupo del que no forma parte.

> La API oficial de Meta **no puede** publicar en grupos existentes (su
> Groups API solo crea grupos propios de ≤8 personas). La única vía real
> es el cliente linked-device que ya tenemos (whatsmeow) — ver "Riesgos".

### Difundir

- **Por tarjeta**: botón 📣 al lado de los de compartir → elegís grupos
  (o todos los activos), editás el texto si querés, y **Encolar**.
- **Por lista**: botón 📣 en el encabezado de cada lista.
- **Automático** (opcional): switch *"Difundir solo los nuevos
  Destacados"*. Al fijar un producto en una lista, se encola solo — **una
  publicación por producto y día** (dedupe), jamás sin control de topes.

---

## 3. Instagram: cuenta, token y refresco

Requisitos (todos operativos, no código):

1. **Cuenta de Instagram Professional** (Business o Creador) del portal.
2. **Fan Page de Facebook** vinculada a esa cuenta (Configuración de
   Instagram → "Conectar una página de Facebook").
3. **App de Meta** (developers.facebook.com) con el producto *Instagram
   Graph API* y el permiso `instagram_content_publish`. Mientras la app
   esté en modo desarrollo alcanza: agregá la cuenta como **cuenta de
   prueba** con rol en la app. Si después querés publicar sin que la
   cuenta sea de prueba, la app necesita revisión de Meta.
4. **Token de página de larga duración** (~60 días): Graph API Explorer
   con los scopes `instagram_content_publish`, `pages_manage_posts`,
   `pages_read_engagement`, `business_management` → "Generate Access
   Token" → canjear el de corta duración por el largo con
   `GET /oauth/access_token?grant_type=fb_exchange_token`.

En la card **"Cuenta de Instagram"**: ID de la cuenta (el numérico, ej.
`17841400000000000` — sale de `/{page-id}?fields=instagram_business_account`
o del perfil), usuario, token y **fecha de vencimiento**. Se guarda
**cifrado** (AES-256-GCM con `MP_TOKEN_KEY`, la misma llave que MP OAuth).

### Refresco del token

El token dura ~60 días. Opciones:

- **Manual**: cada ~50 días, generar uno nuevo y pegarlo (la card tiene
  "Reemplazar token"). El campo *"Vence el"* es el recordatorio humano.
- **System User token** (recomendado si publicás seguido): token de
  usuario de sistema de larga duración; no vence mientras la app conserve
  los permisos.

Al publicar, si la cuenta se quedó sin cupo (límite real: **50 posts cada
24 h móviles**, se lee de `content_publishing_limit`), la fila espera 3 h
y se reintenta sola. Si el token vence, la API responde error 190 y la
fila queda en error con el motivo: hay que refrescar el token.

---

## 4. Reglas anti-publicación (por qué nada es instantáneo)

La cola NO dispara en el momento: el cron cada 5 minutos despacha
respetando:

| Regla | Valor | Dónde se cambia |
| --- | --- | --- |
| Horario | 9 a 21 h (AR) | fijo (`isDaytimeAR`) |
| Tope WhatsApp | 8 publicaciones/día | card Reglas de publicación |
| Espera entre envíos | 15 minutos | ídem |
| Backoff de error | 15 min × intento (máx 4 h), muere a los 6 | fijo |
| Tope Instagram | ~50 posts/24 h (lo dice la API) | card Reglas |

**Kill switch**, de más fino a más bruto:

1. Pausar un grupo (botón *Pausar* por grupo).
2. Canal global apagado (checkbox *"Canal prendido"*).
3. Sacar la difusión automática (switch *"Difundir solo los nuevos
   Destacados"*).
4. `docker compose stop wabot` — apaga todo el canal de WhatsApp.

---

## 5. Riesgos (leer antes de prender la automática)

- **Ban de WhatsApp**: whatsmeow es un cliente **no oficial**. Publicar en
  grupos es la conducta que más rápido detecta WhatsApp. Las mitigaciones
  ya están (número central dedicado, tope diario, gap, horario, aprobación
  humana por publicación), pero no eliminan el riesgo. Si el número
  central además atiende avisos de logística, lo ideal es **un celular
  aparte solo para difusión**.
- **Instagram**: la API es oficial. Los límites reales son la cuota
  (~50/24 h) y el vencimiento del token (60 días). Publicar por API no
  penaliza la cuenta.
- Lo que se publica es **snapshot**: si un producto cambia de precio
  después de encolar, la publicación en cola conserva el texto original.

---

## 6. Verificación

```bash
node scripts/check-promo-difusion.mjs   # 40 invariantes (lib, migración, server, panel)
npx tsc --noEmit                       # tipos
npm run build                           # build completo
```

Qué miran los checks: que los CHECK de la migración coincidan con la lib,
que el JID se valide igual en API y UI, que la config clampea (basura no
prende la automática), que el caption respete los topes de Instagram, que
el server tenga horario/tope/gap/backoff, que el emisor sea el vendor
central, que el cron valide `CRON_SECRET` y avise al admin **una vez por
día**, y que la UI advierta del riesgo de ban.