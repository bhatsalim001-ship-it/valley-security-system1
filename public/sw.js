/**
 * Valley Security System (VSA) - Service Worker
 * Phase 9 (P9-01): Strict Sensitive-API Exclusion & Stale-While-Revalidate Static Strategy
 */

const CACHE_NAME = 'vsa-cache-v28';

// Critical public application shell assets to pre-cache on install
const PRECACHE_ASSETS = [
  '/login.html',
  '/register.html',
  '/verification.html',
  '/offline.html',
  '/styles.css',
  '/accessibility.css?v=4',
  '/fonts/fonts.css',
  '/firm-config.js',
  '/portrait-studio.js',
  '/favicon.png',
  '/manifest.json'
];

// Static asset extensions & directories eligible for stale-while-revalidate caching
const STATIC_EXTENSIONS = [
  '.css', '.js', '.png', '.jpg', '.jpeg', '.svg', '.webp', '.ico',
  '.woff', '.woff2', '.ttf', '.eot'
];

// Strict allowlist of non-sensitive public configuration APIs eligible for offline cache fallback
const CACHEABLE_API_PREFIXES = [
  '/api/firm-config',
  '/api/public/classifications'
];

function isSensitiveEndpoint(pathname) {
  if (pathname === '/storage' || pathname.startsWith('/storage/')) {
    return true;
  }
  if (pathname.startsWith('/api/')) {
    const isAllowed = CACHEABLE_API_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(prefix + '/') || pathname.startsWith(prefix + '?')
    );
    return !isAllowed;
  }
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cachePromises = PRECACHE_ASSETS.map(async (url) => {
        try {
          const response = await fetch(url, { cache: 'no-cache' });
          if (response && response.status === 200) {
            await cache.put(url, response);
          }
        } catch (_) {
          // Non-blocking: populated on subsequent navigation
        }
      });
      await Promise.all(cachePromises);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((name) => {
          if (name.startsWith('vsa-cache-') && name !== CACHE_NAME) {
            return caches.delete(name);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // 1. Only intercept same-origin requests
  if (url.origin !== self.location.origin) {
    return;
  }

  // 2. Never cache non-GET mutating requests
  if (request.method !== 'GET') {
    event.respondWith(
      fetch(request).catch(() => new Response(
        JSON.stringify({
          offline: true,
          error: 'Network unavailable. Changes cannot be synchronized offline.'
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      ))
    );
    return;
  }

  // 3. STRICT NEVER-CACHE GUARD: Sensitive APIs, PII, Documents, Settings, Audit Logs, Storage
  if (url.searchParams.has('token') || url.searchParams.has('sig') || url.pathname === '/' || url.pathname === '/index.html' ||
      url.pathname === '/app.js' || url.pathname.startsWith('/kill-switch') || url.pathname === '/upload-photo.html') {
    event.respondWith(fetch(request, {cache:'no-store'}).catch(async () =>
      request.mode==='navigate' ? (await caches.match('/offline.html') || Response.error()) : Response.error()));
    return;
  }
  if (isSensitiveEndpoint(url.pathname.toLowerCase())) {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).catch(() => new Response(
        JSON.stringify({
          offline: true,
          error: 'Network unavailable. Sensitive endpoints are never served from cache.'
        }),
        {
          status: 503,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store'
          }
        }
      ))
    );
    return;
  }

  // 4. Explicitly cacheable public configuration APIs -> Network-First with Cache Fallback
  const isCacheableApi = CACHEABLE_API_PREFIXES.some(
    (prefix) => url.pathname === prefix || url.pathname.startsWith(prefix + '/')
  );
  if (isCacheableApi) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && !networkResponse.redirected && networkResponse.status === 200 && !/private|no-store/.test(networkResponse.headers.get('cache-control') || '')) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedResponse = await caches.match(request);
          if (cachedResponse) return cachedResponse;
          return new Response(
            JSON.stringify({ error: 'Network offline and no cached configuration available.' }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        })
    );
    return;
  }

  // 5. Navigation requests (HTML shell pages) -> Network-First with Cache Fallback -> /offline.html
  const isNavigation = request.mode === 'navigate' ||
    (request.headers.get('accept') && request.headers.get('accept').includes('text/html'));

  if (isNavigation) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && !url.search && PRECACHE_ASSETS.includes(url.pathname)) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedResponse = await caches.match(request);
          if (cachedResponse) return cachedResponse;
          const offlinePage = await caches.match('/offline.html');
          return offlinePage || new Response('Offline - Valley Security System', {
            status: 503,
            headers: { 'Content-Type': 'text/plain' }
          });
        })
    );
    return;
  }

  // 6. Static Assets (CSS, JS, Fonts, Images) -> Stale-While-Revalidate
  const isStaticAsset = STATIC_EXTENSIONS.some((ext) => url.pathname.endsWith(ext)) ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname.startsWith('/lib/') ||
    url.pathname.startsWith('/img/');

  if (isStaticAsset) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cachedResponse = await cache.match(request);
        const networkPromise = fetch(request)
          .then((networkResponse) => {
            if (networkResponse && !networkResponse.redirected && networkResponse.status === 200 && !/private|no-store/.test(networkResponse.headers.get('cache-control') || '')) {
              cache.put(request, networkResponse.clone());
            }
            return networkResponse;
          })
          .catch(() => null);

        if (cachedResponse) {
          event.waitUntil(networkPromise);
          return cachedResponse;
        }

        const fresh = await networkPromise;
        return fresh || new Response('Asset unavailable offline.', { status: 503 });
      })
    );
    return;
  }

  // 7. Default for remaining non-static requests: network-only (no blind caching)
  event.respondWith(fetch(request));
});
