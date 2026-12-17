// Service worker for the static build. scripts/generate-service-worker.mjs fills in
// VERSION and PRECACHE_URLS and writes the result to out/sw.js.
//
// Every file of the app is stored on install, so the app works offline once it has loaded.
// A new deploy changes VERSION, which makes the browser install the new version in the background;
// it waits until the app is closed and reopened, locked (when no other tab is open), or reloaded
// from the "App updated" notice. Skipping waiting automatically would replace the running tab's
// RSC payloads (/*/index.txt) with a newer buildId, causing Next.js to fall back to a full-page
// reload on the next tab switch and wipe the in-memory passcode key.

const VERSION = __VERSION__;
const PRECACHE_URLS = __PRECACHE_URLS__;

// Files under /_next/static/ have content hashes in their names and never change, so they share one
// cache across versions. Known limitation: on activate, chunks the new version doesn't use are pruned
// (below, so storage doesn't grow with every deploy), so a page still running the previous version can
// no longer load a chunk it hasn't fetched yet — e.g. a lazily loaded modal. That fails online too: the
// fetch handler below does try the network, but the host serves only the current deploy's files, so the
// old chunk is a 404. This happens only to a tab left open after another tab chose "Update all tabs";
// the error boundary ((app)/error.tsx) and toSafeErrorMessage recognise the failed chunk and ask for a
// reload. The passcode screens are not lazy, so unlocking is never blocked by this.
const STATIC_CACHE = 'tallymetrics-static';
const PAGES_CACHE = `tallymetrics-pages-${VERSION}`;
// The caches' names before 5.9.3. Hashed chunks already in the old static cache are copied over on install
// instead of downloaded again, and both old caches are deleted on activate.
const LEGACY_STATIC_CACHE = 'ascended-static';
const LEGACY_PAGES_PREFIX = 'ascended-pages-';
const MATCH_OPTIONS = { ignoreSearch: true, ignoreVary: true };

const isStaticAsset = (pathname) => pathname.startsWith('/_next/static/');

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const staticCache = await caches.open(STATIC_CACHE);
    const pagesCache = await caches.open(PAGES_CACHE);
    const legacyStatic = (await caches.keys()).includes(LEGACY_STATIC_CACHE) ? await caches.open(LEGACY_STATIC_CACHE) : null;
    const staticUrls = [];
    for (const url of PRECACHE_URLS.filter(isStaticAsset)) {
      if (await staticCache.match(url)) continue;
      // Static assets are content-hashed, so a copy under the old cache name is the same file.
      const legacy = legacyStatic && await legacyStatic.match(url);
      if (legacy) await staticCache.put(url, legacy);
      else staticUrls.push(url);
    }
    await staticCache.addAll(staticUrls);
    // Bypass the browser HTTP cache for unhashed pages and RSC payloads so a new version's cache
    // never mixes files from an earlier deploy.
    const pageRequests = PRECACHE_URLS
      .filter((url) => !isStaticAsset(url))
      .map((url) => new Request(url, { cache: 'reload' }));
    await pagesCache.addAll(pageRequests);
  })());
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') {
    const port = event.ports && event.ports[0];
    event.waitUntil((async () => {
      await self.skipWaiting();
      // Confirm on the reply port (like SKIP_WAITING_IF_ALONE) so the client extends its wait for
      // controllerchange instead of timing out and reloading under this worker.
      if (port) port.postMessage({ activated: true });
    })());
  } else if (type === 'COUNT_WINDOW_CLIENTS') {
    // How many Tallymetrics tabs and windows are open, whatever version they run (StorageNamesGate.tsx).
    const port = event.ports && event.ports[0];
    event.waitUntil((async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (port) port.postMessage({ count: clients.length });
    })());
  } else if (type === 'SKIP_WAITING_IF_ALONE') {
    const port = event.ports && event.ports[0];
    event.waitUntil((async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (clients.length <= 1) {
        await self.skipWaiting();
        if (port) port.postMessage({ activated: true });
      } else if (port) {
        port.postMessage({ activated: false });
      }
    })());
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('tallymetrics-pages-') && key !== PAGES_CACHE) await caches.delete(key);
      if (key === LEGACY_STATIC_CACHE || key.startsWith(LEGACY_PAGES_PREFIX)) await caches.delete(key);
    }
    // Chunks from earlier versions that this one doesn't use, so storage doesn't grow with every deploy.
    // This is the pruning the header comment describes: an old, not-yet-reloaded tab loses access
    // to lazy chunks it hasn't loaded yet. Accepted trade-off, not removed: keeping every version's chunks
    // would grow storage on every deploy.
    const current = new Set(PRECACHE_URLS.filter(isStaticAsset));
    const staticCache = await caches.open(STATIC_CACHE);
    for (const request of await staticCache.keys()) {
      if (!current.has(new URL(request.url).pathname)) await staticCache.delete(request);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    if (request.mode === 'navigate') {
      // Pages are stored as /route/ (trailingSlash export); fall back to the start page.
      // Read only from this version's PAGES_CACHE so a waiting update's cache never mixes in.
      const pagesCache = await caches.open(PAGES_CACHE);
      const pathname = url.pathname.endsWith('/') || url.pathname.includes('.') ? url.pathname : `${url.pathname}/`;
      return (await pagesCache.match(pathname, MATCH_OPTIONS))
        || fetch(request).catch(async () => (await pagesCache.match('/', MATCH_OPTIONS)) || Response.error());
    }

    if (isStaticAsset(url.pathname)) {
      const staticCache = await caches.open(STATIC_CACHE);
      const cached = await staticCache.match(request, MATCH_OPTIONS);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) staticCache.put(request, response.clone());
      return response;
    }

    // Non-static assets (including Next.js RSC payloads /*/index.txt) come only from this build's
    // PAGES_CACHE so client-side tab switches always match the running page's buildId.
    const pagesCache = await caches.open(PAGES_CACHE);
    const cached = await pagesCache.match(request, MATCH_OPTIONS);
    if (cached) return cached;
    return fetch(request);
  })());
});
