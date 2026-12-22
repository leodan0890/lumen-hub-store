/* =========================================================
   LUMEN HUB — Service Worker (PWA + Caché + Push Nativo)
   Versión: v5.0
   ========================================================= */

const CACHE_NAME = "lumen-hub-cache-v5";
const CORE_ASSETS = [
  "/",
  "/index.html",
  "/login.html",
  "/perfil.html",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png"
];

// Instalación: precachear recursos base y activar sin esperas
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

// Activación: limpiar cachés antiguas y tomar control inmediato
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Estrategia de red:
// - Nunca cachear llamadas a Supabase, APIs externas ni peticiones que no sean GET
// - HTML / navegación: Network-First (siempre trae la versión más reciente y usa caché si no hay internet)
// - Imágenes / iconos locales: Cache-First con actualización en segundo plano
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Ignorar API interna de Lumi IA (/api) y APIs externas
  if (
    url.pathname.startsWith("/api") ||
    url.hostname.includes("supabase.co") ||
    url.hostname.includes("googleapis.com") ||
    url.hostname.includes("mymemory.translated.net") ||
    url.hostname.includes("er-api.com")
  ) {
    return;
  }

  // Navegación HTML: Network-First
  if (req.mode === "navigate" || (req.headers.get("accept") || "").includes("text/html")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200 && url.origin === self.location.origin) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match("/index.html")))
    );
    return;
  }

  // Recursos estáticos del mismo origen: Stale-While-Revalidate
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});

// Recepción de notificaciones Push nativas (incluso con el navegador cerrado)
self.addEventListener("push", (event) => {
  let payload = {
    title: "Lumen Hub",
    body: "Tienes una nueva actualización u oferta disponible.",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    url: "/index.html",
    tag: "lumen-hub-push"
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        ...payload,
        ...parsed,
        body: parsed.body || parsed.message || payload.body,
        url: parsed.url || (parsed.product_id ? `/index.html?producto=${encodeURIComponent(parsed.product_id)}` : payload.url)
      };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  const options = {
    body: payload.body,
    icon: payload.icon || "/icon-192.png",
    badge: payload.badge || "/icon-192.png",
    image: payload.image || undefined,
    tag: payload.tag || "lumen-hub-push",
    renotify: true,
    vibrate: [180, 90, 180],
    data: {
      url: payload.url || "/index.html",
      product_id: payload.product_id || ""
    }
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

// Al tocar la notificación en la barra del celular: enfocar o abrir la URL exacta del producto/sección
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const targetUrl = new URL(notifData.url || "/index.html", self.location.origin).href;

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url === targetUrl && "focus" in client) {
          return client.focus();
        }
      }
      if (windowClients.length > 0 && "navigate" in windowClients[0]) {
        return windowClients[0].navigate(targetUrl).then((c) => (c ? c.focus() : undefined));
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});

// Mensajes desde la página (ej. actualizar SW inmediatamente o disparar notificación local)
self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (event.data.type === "SHOW_LOCAL_NOTIFICATION") {
    const p = event.data.payload || {};
    self.registration.showNotification(p.title || "Lumen Hub", {
      body: p.body || "Notificaciones activadas correctamente.",
      icon: p.icon || "/icon-192.png",
      badge: p.badge || "/icon-192.png",
      tag: p.tag || "lumen-hub-local",
      data: { url: p.url || "/index.html" }
    });
  }
});
