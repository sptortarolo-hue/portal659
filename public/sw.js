// v18: DOC_CACHE sin versionar ("portal659-doc"): sobrevive a los deploys
// (antes cada bump la purgaba y la primera vuelta sin red caía al offline
// muerto). En activate se migra el contenido de portal659-doc-v17.
// Si el HTML quedara muy viejo, error.tsx ofrece Recargar (online).
// Motivo: recargar el panel sin red debe bootear (F6 bootstrap desde
// snapshot); sin documento cacheado el reload cae a offline.html y el
// modo offline exige pestaña ya abierta. Seguro contra HTML viejo:
// - Online SIEMPRE gana la red (el fallback solo se sirve si fetch tira).
// - Tras un deploy hay red por definición → HTML fresco.
// - Si el HTML cacheado referencia chunks ausentes, la app muestra su
//   ErrorBoundary (no pantalla muerta). Nunca se precachea ni se sirve
//   teniendo red (lección v12/v13). Purga v14. Otros paths: sin cambios.
//
// v20 — el panel arrancaba offline SOLO con la URL pelita (dic-2026):
// 1. El match del documento y de las APIs era EXACTO: el SW guardaba
//    /vendor/dashboard y la PWA recargaba /vendor/dashboard?tab=pos (o
//    abría el push /vendor/dashboard?tab=turnos) → MISS → offline.html.
//    Ahora el fallback busca con ignoreSearch y normaliza la barra final
//    (verificado en Chromium: pelito = HIT, ?tab=pos = MISS antes / HIT
//    con ignoreSearch).
// 2. Con Wi-Fi "conectado sin internet" el reintento de 1,5s no tenía
//    timeout: el fetch colgaba hasta el abort del browser (pantalla en
//    blanco de hasta 60s). Ahora todo fetch tiene AbortController.
// 3. /vendor (sin subpath) no matcheaba nada: cae al documento del
//    dashboard, que es el que de verdad se guarda.
// CACHE_NAME NO se toca a propósito: un bump purgaría el caché de assets
// en cada dispositivo; el hash del archivo ya alcanza para actualizar.
const CACHE_NAME = "portal659-v19";
const API_CACHE = "portal659-api-v18";
// Documentos del panel: nombre fijo para no purgarlos en cada deploy.
const DOC_CACHE = "portal659-doc";
const CURRENT_CACHES = new Set([CACHE_NAME, API_CACHE, DOC_CACHE]);
const OFFLINE_URL = "/offline.html";

// GETs vendor cacheables (prefijos de pathname, mismo origen).
// v20: se suman las que pide el panel al arrancar (loadData del dashboard) —
// sin ellas el panel booteaba offline pero con secciones vacías (turnos,
// variantes, galería, planes).
const CACHEABLE_API_PREFIXES = [
  "/api/vendor/me",
  "/api/vendor/offers",
  "/api/vendor/categories",
  "/api/vendor/modifiers",
  "/api/vendor/tables",
  "/api/vendor/orders",
  "/api/vendor/bookings",
  "/api/vendor/variants",
  "/api/vendor/gallery",
  "/api/vendor/product-images",
  "/api/vendor/quotes",
  // Caja: el GET alimenta el snapshot offline de la pestaña Caja/pill.
  // OJO: para estas rutas el fallback es EXACTO en la query (ver abajo):
  // el resumen es por caja (?cashBoxId=) y el match tolerante serviría
  // los números de otra caja.
  "/api/vendor/cash-closing",
  "/api/vendor/cash-boxes",
  "/api/subscriptions/me",
  "/api/subscriptions/plans",
];

function isCacheableApi(url) {
  if (url.origin !== self.location.origin) return false;
  // Nunca tokens/sesión.
  if (url.pathname.startsWith("/api/auth/")) return false;
  return CACHEABLE_API_PREFIXES.some(
    (p) => url.pathname === p || url.pathname.startsWith(p + "/")
  );
}

// ── Helpers offline (v20) ────────────────────────────────────────────────
// Tope de espera de red antes de caer al caché. Sin esto, un Wi-Fi sin
// internet deja el request colgado hasta el abort del browser y el usuario
// ve la pantalla en blanco (hoy: decenas de segundos) antes del fallback.
const FETCH_TIMEOUT_MS = 3500;

function fetchWithTimeout(request, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms == null ? FETCH_TIMEOUT_MS : ms);
  return fetch(request, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

/** Path canónico: sin barra final; /vendor => /vendor/dashboard. */
function normVendorPath(pathname) {
  let p = pathname || "/";
  if (p.length > 1 && p.endsWith("/")) p = p.replace(/\/+$/, "");
  if (p === "/vendor") return "/vendor/dashboard";
  return p;
}

/**
 * Match tolerante a la query y a la barra final (v20).
 *
 * El documento del panel se guarda con la URL PELITA (/vendor/dashboard),
 * pero la PWA siempre recarga con una pestaña abierta en la URL
 * (?tab=pos|turnos|mesas…), y el push de "Turnos de mañana" abre
 * directamente /vendor/dashboard?tab=turnos. Con el match exacto eso era
 * MISS → offline.html. Ahora se ignora la query y se normaliza el path.
 */
async function matchCached(request) {
  const hit = await caches.match(request, { ignoreSearch: true });
  if (hit) return hit;
  try {
    const url = new URL(request.url);
    const p = normVendorPath(url.pathname);
    if (p === "/vendor/dashboard" && p !== url.pathname) {
      // /vendor (sin subpath) o /vendor/dashboard/ (barra de más).
      return (await caches.match("/vendor/dashboard", { ignoreSearch: true })) || null;
    }
  } catch {
    /* path raro: se devuelve null */
  }
  return null;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll([
        OFFLINE_URL,
        "/icon.svg",
      ]).catch(() => {})
    )
  );
  // No skipWaiting a ciegas: el nuevo SW espera a que el usuario confirme
  // ("Actualizar") para tomar control, así se puede avisar sin recargar
  // de golpe. v20: ese "esperar" ya NO puede durar para siempre —
  // update-available-banner.tsx aplica la actualización al volver la red
  // o si lleva >6 h esperando (si no, un dispositivo sin internet quedaba
  // colgado en un SW viejo que ni cachea el panel: círculo vicioso).
});

// Mensaje del cliente: aplicar la actualización pendiente.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Migrar el documento cacheado de v17 al nombre fijo (no perderlo).
      try {
        const oldDoc = await caches.open("portal659-doc-v17");
        const keys = await oldDoc.keys();
        if (keys.length > 0) {
          const doc = await caches.open(DOC_CACHE);
          await Promise.all(
            keys.map(async (req) => {
              try {
                const res = await oldDoc.match(req);
                if (res) await doc.put(req, res);
              } catch {}
            })
          );
        }
      } catch {}
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => !CURRENT_CACHES.has(name) && name !== "portal659-doc-v17")
          .map((name) => caches.delete(name))
      );
      // Recién ahora se borra el viejo (ya migrado arriba).
      try { await caches.delete("portal659-doc-v17"); } catch {}
    })()
  );
  self.clients.claim();
});

self.addEventListener("push", (event) => {
  let data = { title: "Portal 659", body: "Tienes una notificación", icon: "/icons/icon-192.png", tag: "portal659" };
  try {
    if (event.data) {
      const json = event.data.json();
      data = { ...data, ...json };
    }
  } catch {}

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: data.icon,
      tag: data.tag || "portal659",
      // Pedido nuevo: vuelve a sonar/vibrar aunque haya otra visible y
      // queda fija hasta que la tocan (cocina con celu bloqueado).
      renotify: data.renotify === true,
      requireInteraction: data.requireInteraction === true,
      vibrate: Array.isArray(data.vibrate) ? data.vibrate : [200, 100, 200],
      silent: false,
      badge: "/icons/icon-192.png",
      data: { url: data.link || "/" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.includes(self.location.origin) && "focus" in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return clients.openWindow(url);
    })
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") return;
  // APIs vendor cacheables: network-first con fallback a caché (offline).
  // El resto de /api/ sigue sin interceptarse (webhooks, mutaciones, auth).
  let apiFallback = null;
  try {
    const url = new URL(request.url);
    if (url.pathname.includes("/api/") && !isCacheableApi(url)) return;
    if (isCacheableApi(url)) apiFallback = true;
  } catch {
    return;
  }
  if (!apiFallback && request.url.includes("/_next/")) return;
  // Bypass total de fotos: ni siquiera se interceptan (ver nota v13).
  try {
    if (new URL(request.url).pathname.startsWith("/uploads/")) return;
  } catch {
    return;
  }

  if (apiFallback) {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetchWithTimeout(request);
          const ct = networkResponse.headers.get("content-type") || "";
          if (networkResponse.status === 200 && ct.includes("application/json")) {
            const cache = await caches.open(API_CACHE);
            cache.put(request, networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          // ignoreSearch: el panel pide las mismas APIs con filtros distintos
          // (?status=…, ?limit=…); offline tiene que servir la última buena.
          // Excepción caja: match EXACTO en la query — ?cashBoxId=A y
          // ?cashBoxId=B son cuentas distintas y no se pueden cruzar.
          let isCashApi = false;
          try {
            isCashApi = new URL(request.url).pathname.startsWith("/api/vendor/cash-closing");
          } catch {}
          const cached = isCashApi
            ? await caches.match(request)
            : await matchCached(request);
          if (cached) return cached;
          return new Response(JSON.stringify({ error: "Sin conexión" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }
      })()
    );
    return;
  }

  // Documento del panel vendor (F6): network-first. Con red, siempre fresco
  // (tras un deploy hay red por definición). Sin red, el HTML cacheado
  // permite bootear el dashboard desde el snapshot de IndexedDB.
  // v20: también cubre /vendor (sin subpath) y acepta la query de la
  // pestaña abierta (?tab=…), que es el caso real de uso.
  let docFallback = false;
  try {
    const url = new URL(request.url);
    if (
      request.mode === "navigate" &&
      url.origin === self.location.origin &&
      (url.pathname === "/vendor" || url.pathname.startsWith("/vendor/"))
    ) {
      docFallback = true;
    }
  } catch {
    docFallback = false;
  }
  if (docFallback) {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetchWithTimeout(request);
          const ct = networkResponse.headers.get("content-type") || "";
          if (networkResponse.status === 200 && ct.includes("text/html")) {
            const cache = await caches.open(DOC_CACHE);
            cache.put(request, networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch (firstErr) {
          // Al volver a la app la radio puede estar dormida: si el navegador
          // cree que hay red, se reintenta una vez antes de caer al caché.
          try {
            if (self.navigator && self.navigator.onLine) {
              await new Promise((r) => setTimeout(r, 1500));
              const retry = await fetchWithTimeout(request);
              const ct = retry.headers.get("content-type") || "";
              if (retry.status === 200 && ct.includes("text/html")) {
                const cache = await caches.open(DOC_CACHE);
                cache.put(request, retry.clone()).catch(() => {});
              }
              return retry;
            }
          } catch {}
          // Match tolerante (v20): ?tab=pos, barra final, /vendor pelito.
          const cachedResponse = await matchCached(request);
          if (cachedResponse) return cachedResponse;
          const offlineResponse = await caches.match(OFFLINE_URL);
          if (offlineResponse) return offlineResponse;
          return new Response("Offline", { status: 503, statusText: "Offline" });
        }
      })()
    );
    return;
  }

  // /admin: nunca cachear el documento. Referencia hashes de chunks que rotan
  // en cada deploy; un HTML cacheado = ChunkLoadError / pantalla congelada.
  // Solo red: si la red falla, que lo maneje la app (no HTML viejo).
  // Lo mismo vale para TODA navegación pública (las fotos ya ni se
  // interceptan: bypass total v13).
  let cacheable = true;
  try {
    const url = new URL(request.url);
    if (request.mode === "navigate" || url.pathname.startsWith("/admin")) {
      cacheable = false;
    }
  } catch {
    cacheable = false;
  }

  event.respondWith(
    (async () => {
      try {
        const networkResponse = await fetch(request);
        if (cacheable && networkResponse && networkResponse.status === 200) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(request, networkResponse.clone()).catch(() => {});
        }
        return networkResponse;
      } catch {
        const cachedResponse = await caches.match(request);
        if (cachedResponse) return cachedResponse;
        if (request.mode === "navigate") {
          const offlineResponse = await caches.match(OFFLINE_URL);
          if (offlineResponse) return offlineResponse;
        }
        return new Response("Offline", { status: 503, statusText: "Offline" });
      }
    })()
  );
});
