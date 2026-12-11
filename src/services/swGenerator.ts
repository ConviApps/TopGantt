/**
 * Generates a lightweight, zero-dependency offline Service Worker script that precaches
 * the TopGantt static shell and hashed build assets so full page reloads work offline,
 * while strictly bypassing cross-origin APIs (such as Google Drive / GIS OAuth).
 */
export function buildServiceWorkerSource(
  basePath: string,
  precacheUrls: readonly string[],
  cacheVersion: string,
): string {
  const normalizedBase = basePath.endsWith("/") ? basePath : `${basePath}/`;
  const uniqueUrls = Array.from(new Set(precacheUrls)).sort();
  const cacheName = `topgantt-shell-${cacheVersion}`;

  return `// TopGantt Offline Service Worker (generated at build time)
const CACHE_NAME = ${JSON.stringify(cacheName)};
const BASE_PATH = ${JSON.stringify(normalizedBase)};
const PRECACHE_URLS = ${JSON.stringify(uniqueUrls, null, 2)};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("topgantt-shell-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  // Never intercept cross-origin requests (e.g. Google Drive API or GIS OAuth)
  if (url.origin !== self.location.origin) {
    return;
  }
  if (!url.pathname.startsWith(BASE_PATH)) {
    return;
  }

  // Navigation requests: network-first with cached app-shell fallback for offline reload
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(BASE_PATH + "index.html", copy));
          }
          return response;
        })
        .catch(async () => {
          const cached =
            (await caches.match(BASE_PATH + "index.html")) ||
            (await caches.match(BASE_PATH));
          return cached || Response.error();
        }),
    );
    return;
  }

  // Static assets: cache-first, falling back to network and populating cache
  event.respondWith(
    caches.match(request, { ignoreVary: true }).then(
      (cached) =>
        cached ||
        caches.match(url.pathname, { ignoreVary: true }) ||
        fetch(request).then((response) => {
          if (response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
`;
}

/**
 * Computes a short deterministic hash from the list of precached URLs for cache busting.
 */
export function computePrecacheVersion(urls: readonly string[]): string {
  let hash = 2166136261;
  const sorted = [...urls].sort().join("|");
  for (let i = 0; i < sorted.length; i++) {
    hash ^= sorted.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(36);
}
