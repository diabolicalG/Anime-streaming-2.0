const CACHE_NAME = 'kuro-anime-v1';
const STATIC_CACHE = 'kuro-static-v1';
const DYNAMIC_CACHE = 'kuro-dynamic-v1';

// Core assets to cache on install
const STATIC_ASSETS = [
  '/',
  '/manifest.json',
  '/favicon.ico',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
];

// API endpoints that should be cached (non-sensitive)
const CACHEABLE_API_PATTERNS = [
  '/api/anime/search',
  '/api/anime/browse',
  '/api/anime/popular',
  '/api/anime/seasonal',
  '/api/anime/trending',
  '/api/anime/schedule',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== STATIC_CACHE && key !== DYNAMIC_CACHE && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ).then(() => self.clients.claim());
    })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== 'GET') return;

  // Skip non-http(s) requests
  if (!url.protocol.startsWith('http')) return;

  // Skip chrome-extension and other non-web requests
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Handle static assets
  if (url.origin === self.location.origin && url.pathname.startsWith('/src/') || url.pathname.endsWith('.js') || url.pathname.endsWith('.css') || url.pathname.endsWith('.svg') || url.pathname.endsWith('.png') || url.pathname.endsWith('.ico')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          const responseClone = response.clone();
          caches.open(STATIC_CACHE).then((cache) => cache.put(request, responseClone));
          return response;
        }).catch(() => caches.match(request));
      })
    );
    return;
  }

  // Handle API requests
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) {
    const isCacheable = CACHEABLE_API_PATTERNS.some((pattern) => url.pathname.startsWith(pattern));
    
    if (isCacheable) {
      event.respondWith(
        caches.open(DYNAMIC_CACHE).then((cache) => {
          return cache.match(request).then((cached) => {
            if (cached) return cached;
            return fetch(request).then((response) => {
              if (response.ok) {
                cache.put(request, response.clone());
              }
              return response;
            }).catch(() => cached || new Response(JSON.stringify({ error: 'offline' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' }
            }));
          });
        })
      );
    } else {
      // For non-cacheable API calls (auth, sync, etc.), try network first
      event.respondWith(
        fetch(request).catch(() => new Response(JSON.stringify({ error: 'offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        }))
      );
    }
    return;
  }

  // For everything else, try network first, fall back to cache
  event.respondWith(
    fetch(request).catch(() => caches.match(request))
  );
});

// Handle background sync for actions performed while offline
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-watch-history') {
    event.waitUntil(
      // Replay any queued watch events when back online
      Promise.resolve()
    );
  }
});
