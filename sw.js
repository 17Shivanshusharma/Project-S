// Project S service worker: makes S installable and lets it open with no internet.
// - The app itself (index.html, icons) is cached; when online the newest version is fetched first.
// - Chats, Library and Study tools already live in the browser (IndexedDB), so they open offline.
// - The maths engine (Pyodide/SymPy from cdn.jsdelivr.net) is cached after its first use.
// - AI, search and sync requests always go to the network (never cached).
const VERSION = "d99c47ba748a";
const APP = "s-app-" + VERSION;
const CDN = "s-cdn-v1";
const CORE = ["./", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/maskable-512.png", "./icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(APP)
      .then((c) => Promise.all(CORE.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("s-app-") && k !== APP).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (req.mode === "navigate") {
      // Network first (so updates show up), cached copy when offline or very slow.
      e.respondWith(
        (async () => {
          const cache = await caches.open(APP);
          try {
            const res = await Promise.race([fetch(req), timeout(6000)]);
            if (res.ok) cache.put("./", res.clone());
            return res;
          } catch {
            return (await cache.match("./")) || (await cache.match(req, { ignoreSearch: true })) || new Response("Project S is offline and not cached yet. Open it once with internet.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
          }
        })(),
      );
      return;
    }
    // Icons, manifest: cache first.
    e.respondWith(
      caches.match(req, { ignoreSearch: true }).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) caches.open(APP).then((c) => c.put(req, res.clone()));
            return res;
          }),
      ),
    );
    return;
  }
  if (url.hostname === "cdn.jsdelivr.net") {
    // Versioned files (Pyodide, SymPy wheels) never change: cache first.
    e.respondWith(
      caches.open(CDN).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === "opaque") c.put(req, res.clone()).catch(() => {});
        return res;
      }),
    );
  }
  // Everything else (AI providers, search, Supabase): straight to the network.
});
