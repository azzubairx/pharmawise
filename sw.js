/* PharmaWise — service worker.
 *
 * The site is a static reference used at the counter, where the connection is
 * unreliable. The shell (pages, styles, scripts, index data) is precached at
 * install; per-drug interaction files are cached the first time they are read,
 * so a drug opened once stays available offline.
 *
 * Cache keys drop the query string: pages carry ?v= only to defeat the HTTP
 * cache, and a version bump of VERSION below already replaces every entry.
 */

const VERSION = "2026-12-21.2";
const SHELL_CACHE = `pw-shell-${VERSION}`;
const DATA_CACHE = `pw-data-${VERSION}`;
const RUNTIME_CACHE = `pw-runtime-${VERSION}`;

const BASE = new URL(self.registration.scope).pathname;

const SHELL = [
  "",
  "interactions/",
  "otc/",
  "checker/",
  "atc/",
  "tools/",
  "safety/",
  "practice/",
  "sources/",
  "changelog/",
  "offline.html",
  "manifest.json",
  "assets/style.css",
  "assets/fonts.css",
  "assets/app.js",
  "assets/record.js",
  "assets/interactions.js",
  "assets/otc.js",
  "assets/checker.js",
  "assets/atc.js",
  "assets/tools.js",
  "assets/favicon.svg",
  "assets/icon-192.png",
  "assets/icon-512.png",
  "data/drugs.json",
  "data/meta.json",
  "data/brands.json",
  "data/eml.json",
  "data/diseases.json",
  "data/classes_ar.json",
  "data/atc.json",
  "data/aliases.json"
];

const RUNTIME_LIMIT = 400;

function keyOf(url) {
  return new URL(url, self.location.origin).pathname;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // One failing file must not abort the whole install.
      await Promise.all(
        SHELL.map(async (path) => {
          const url = BASE + path;
          try {
            const res = await fetch(url, { cache: "reload" });
            if (res.ok) await cache.put(keyOf(url), res);
          } catch (err) {
            /* skipped; retried on the next visit */
          }
        })
      );
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, DATA_CACHE, RUNTIME_CACHE]);
      for (const key of await caches.keys()) {
        if (key.startsWith("pw-") && !keep.has(key)) await caches.delete(key);
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});

function withinScope(url) {
  return url.origin === self.location.origin && url.pathname.startsWith(BASE);
}

async function trim(cacheName, limit) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= limit) return;
  for (const key of keys.slice(0, keys.length - limit)) await cache.delete(key);
}

async function lookup(key) {
  return (await caches.match(key)) || null;
}

async function navigationResponse(request) {
  const key = keyOf(request.url);
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put(key, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (err) {
    const hit = await lookup(key);
    if (hit) return hit;
    const offline = await lookup(BASE + "offline.html");
    return (
      offline ||
      new Response("تعذر الاتصال. أعد المحاولة عند توفر الشبكة.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      })
    );
  }
}

// Stale-while-revalidate: answer at once from the cache, refresh behind it.
async function staleWhileRevalidate(request) {
  const key = keyOf(request.url);
  const cached = await lookup(key);
  const network = fetch(request)
    .then(async (res) => {
      if (res && res.ok) {
        const cache = await caches.open(DATA_CACHE);
        await cache.put(key, res.clone());
        await trim(DATA_CACHE, RUNTIME_LIMIT);
      }
      return res;
    })
    .catch(() => null);
  return cached || (await network) || new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
}

// Static assets: serve from the cache, fetch and keep when absent.
async function cacheFirst(request) {
  const key = keyOf(request.url);
  const hit = await lookup(key);
  if (hit) return hit;
  try {
    const res = await fetch(request);
    if (res && res.ok) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put(key, res.clone()).catch(() => {});
    }
    return res;
  } catch (err) {
    return new Response("", { status: 504 });
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!withinScope(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(navigationResponse(request));
    return;
  }

  const path = url.pathname.slice(BASE.length);
  if (path.startsWith("data/")) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }
  if (path.startsWith("assets/") || path === "manifest.json") {
    event.respondWith(cacheFirst(request));
  }
});
