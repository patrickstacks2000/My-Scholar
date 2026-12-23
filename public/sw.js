const CACHE_NAME = 'myscholar-pwa-cache-v8';
const OFFLINE_URL = '/offline.html';
const PRECACHE_ASSETS = [
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/manifest.json',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
];

function shouldBypassCache(request, url) {
  // NetworkOnly: never cache or intercept non-GET, cross-origin, search, Supabase, auth, media, or API requests
  if (request.method !== 'GET') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (request.cache === 'no-store') return true;
  if (request.destination === 'video' || request.destination === 'audio') return true;
  if (request.headers.has('range') || request.headers.has('authorization')) return true;

  // Always bypass search, API, and all Supabase REST/Auth/Storage/Realtime endpoints
  if (
    url.hostname.endsWith('.supabase.co') ||
    url.hostname.includes('supabase.co') ||
    url.pathname === '/search' ||
    url.pathname.startsWith('/search/') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/rest/v1/') ||
    url.pathname.startsWith('/auth/v1/') ||
    url.pathname.startsWith('/storage/v1/') ||
    url.pathname.includes('/storage/') ||
    url.pathname.startsWith('/realtime/v1/')
  ) {
    return true;
  }

  if (url.origin !== self.location.origin) return true;

  const p = url.pathname;

  // Bypass cache and SW interception for password recovery and auth callback tokens
  if (
    p.startsWith('/reset-password') ||
    url.searchParams.has('code') ||
    url.search.includes('code=') ||
    url.hash.includes('access_token') ||
    url.hash.includes('type=recovery')
  ) {
    return true;
  }

  // NEVER cache Digital Asset Links, auth paths, dev/Vite modules, or the service worker script itself
  if (
    p.startsWith('/.well-known/') ||
    p === '/sw.js' ||
    p.includes('/auth/') ||
    p.startsWith('/src/') ||
    p.startsWith('/@vite/') ||
    p.startsWith('/@fs/') ||
    p.startsWith('/@id/') ||
    p === '/@react-refresh' ||
    p.startsWith('/node_modules/')
  ) {
    return true;
  }

  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(PRECACHE_ASSETS.map((asset) => cache.add(asset)));
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => (key !== CACHE_NAME ? caches.delete(key) : Promise.resolve(false)))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypassCache(request, url)) {
    return;
  }

  // Navigation requests: network-first so auth/session/413 resets always get fresh HTML;
  // fall back to /offline.html when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const offline = await cache.match(OFFLINE_URL);
        if (offline) return offline;
        return new Response(
          '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline — My Scholar</title></head><body style="font-family:sans-serif;text-align:center;padding:48px;"><h1>You are offline</h1><p>Please check your internet connection and reload.</p></body></html>',
          {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }
        );
      })
    );
    return;
  }

  // Manifest: network-first with cache fallback
  if (url.pathname === '/manifest.webmanifest' || url.pathname === '/manifest.json') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(() => caches.match(request).then((hit) => hit || Response.error()))
    );
    return;
  }

  // Static same-origin assets: cache-first with background refresh
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(() => null);

      if (cached) {
        return cached;
      }

      return networkFetch.then((response) => {
        if (response) return response;
        return new Response('Offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      });
    })
  );
});
