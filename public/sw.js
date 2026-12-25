/**
 * Valley Security System (VSA) - Service Worker
 * Phase 9 (P9-01): Strict Sensitive-API Exclusion & Stale-While-Revalidate Static Strategy
 */

const CACHE_NAME = 'vsa-cache-v32';
const REQUIRED = ['/offline.html', '/styles.css', '/favicon.png', '/icon-512.png', '/manifest.json'];
const PUBLIC_FILES = new Set([...REQUIRED, '/favicon.ico', '/accessibility.css', '/firm-config.js', '/portrait-studio.js']);
const PUBLIC_CONFIG = new Set(['/api/firm-config', '/api/public/classifications']);

function mayStore(response) {
  return response.status === 200 && !response.redirected &&
    !/private|no-store/i.test(response.headers.get('cache-control') || '');
const CACHE_NAME = 'vsa-cache-v31';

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
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Reject installation if even one essential file is missing. The previous
    // worker and its cache stay in use until a complete update is available.
    await Promise.all(REQUIRED.map(async (path) => {
      const response = await fetch(path, { cache: 'no-cache', credentials: 'omit' });
      const type = response.headers.get('content-type') || '';
      const expected = path.endsWith('.css') ? 'text/css' : path.endsWith('.png') ? 'image/png' :
        path.endsWith('.html') ? 'text/html' : 'application/manifest+json';
      if (!mayStore(response) || !type.startsWith(expected)) throw new Error('Offline assets unavailable');
      await cache.put(path, response);
    }));
    await self.skipWaiting();
  })());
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

  const isNavigation = request.mode === 'navigate' || (request.headers.get('accept') || '').includes('text/html');
  const config = PUBLIC_CONFIG.has(url.pathname) && !url.search;
  const asset = (PUBLIC_FILES.has(url.pathname) || /^\/fonts\/[\w./-]+\.(css|woff2?|ttf)$/.test(url.pathname)) &&
    (!url.search || /^\?v=[\w.-]{1,40}$/.test(url.search));

  if (isNavigation || (!config && !asset) || request.headers.get('authorization')) {
    event.respondWith(fetch(request, { cache: 'no-store' }).catch(async () => {
      if (isNavigation) {
        const cache = await caches.open(CACHE_NAME);
        const fallback = await cache.match('/offline.html');
        if (fallback) return fallback;
      }
      return new Response(JSON.stringify({ offline: true, error: 'Network unavailable.' }),
        { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }));
    return;
  }

  // Register lifetime extension synchronously. The browser can stop the worker
  // once respondWith settles, even while an untracked cache write is pending.
  const bucket = caches.open(CACHE_NAME).catch(() => null);
  const cached = bucket.then(cache => cache?.match(request)).catch(() => null);
  const network = fetch(request, { credentials: 'omit' }).then(response => {
    const copy = mayStore(response) ? response.clone() : null;
    const write = bucket.then(cache => copy && cache?.put(request, copy));
    return { response, write };
  }).catch(() => null);
  event.waitUntil(network.then(result => result?.write).catch(() => {
    console.warn('Public cache refresh failed');
  }));
  event.respondWith((async () => {
    if (!config) {
      const previous = await cached;
      if (previous) return previous;
    }
    const fresh = await network;
    return fresh?.response || (await cached) || new Response('Resource unavailable offline.', { status: 503 });
  })());
});
