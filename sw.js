/* Service worker RV Chat: cache cangkang aplikasi + notifikasi push.
   Hanya menangani file aplikasi ini; halaman lain di folder yang sama (games, dll) tidak disentuh. */

const VERSION = "rv-chat-v2";
const LIB_CACHE = "rv-chat-firebase-sdk";
const SCOPE_PATH = new URL(self.registration.scope).pathname;           // mis. /rv/
const SHELL = ["", "index.html", "lock-zoom.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "icons/favicon-32.png"];
const SHELL_PATHS = new Set(SHELL.map((file) => SCOPE_PATH + file));

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL.map((file) => new URL(file, self.registration.scope).href)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION && key !== LIB_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.cache === "no-store") return;   // pemeriksaan versi / muat paksa: langsung ke jaringan
  const url = new URL(request.url);

  // SDK Firebase dari CDN: URL-nya berversi, jadi aman disimpan permanen (aplikasi tetap bisa dibuka tanpa internet).
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) {
    event.respondWith(
      caches.open(LIB_CACHE).then((cache) =>
        cache.match(request).then((hit) => hit || fetch(request).then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        }))
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Halaman utama: jaringan dulu, cache kalau offline.
  if (request.mode === "navigate") {
    if (url.pathname !== SCOPE_PATH && url.pathname !== SCOPE_PATH + "index.html") return;
    event.respondWith(
      fetch(request, { cache: "no-cache" })
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(new URL("index.html", self.registration.scope).href, copy));
          }
          return response;
        })
        .catch(() => caches.match(new URL("index.html", self.registration.scope).href))
    );
    return;
  }

  // File statis aplikasi: pakai cache, perbarui di belakang layar.
  if (SHELL_PATHS.has(url.pathname)) {
    event.respondWith(
      caches.match(request).then((hit) => {
        const refresh = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => hit);
        return hit || refresh;
      })
    );
  }
});

/* ---------- Push ---------- */
// iOS mewajibkan SETIAP push menampilkan notifikasi (userVisibleOnly), jadi tidak ada push "diam".
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "RV Chat";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "Pesan baru",
      tag: data.tag || (data.roomId ? `room-${data.roomId}` : "rv-chat"),
      renotify: true,
      icon: new URL("icons/icon-192.png", self.registration.scope).href,
      data: { roomId: data.roomId || "" }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const roomId = (event.notification.data && event.notification.data.roomId) || "";
  const target = new URL(roomId ? `./?room=${encodeURIComponent(roomId)}` : "./", self.registration.scope).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.registration.scope) && !client.url.includes("embed=1")) {
        await client.focus();
        client.postMessage({ type: "open-room", roomId });
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
