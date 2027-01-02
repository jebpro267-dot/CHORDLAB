// ChordLab offline PWA Service Worker (app shell & Indic fonts cache-first, /api network-only)
const CACHE_NAME = "chordlab-shell-v1";
const PRECACHE = [
  "/",
  "/manifest.webmanifest",
  "/fonts/NotoSansTamil-Regular.ttf",
  "/fonts/NotoSansDevanagari-Regular.ttf",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Never cache authenticated API requests, share tokens, or admin console data
  if (url.pathname.startsWith("/api/") || url.pathname === "/health" || url.pathname.startsWith("/admin")) {
    return;
  }

  // Same-origin static assets & fonts: cache-first with background network fallback
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((res) => {
            if (res.ok && (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/fonts/"))) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() =>
            caches.match("/").then(
              (fallback) =>
                fallback || new Response("Offline — please reconnect.", { status: 503, headers: { "Content-Type": "text/plain" } }),
            ),
          );
      }),
    );
  }
});
