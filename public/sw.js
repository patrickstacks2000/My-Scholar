const CACHE_NAME = 'myscholar-pwa-cache-v9';
const STUDY_DOCS_CACHE = 'myscholar-study-docs-v1';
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
          keys.map((key) =>
            key !== CACHE_NAME && key !== STUDY_DOCS_CACHE ? caches.delete(key) : Promise.resolve(false)
          )
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const payload = event.data;
  if (!payload || typeof payload !== 'object') return;

  if (payload.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (payload.type === 'CACHE_STUDY_ASSET' && typeof payload.url === 'string') {
    const targetUrl = payload.url;
    const resourceId = payload.resourceId || '';
    event.waitUntil(
      (async () => {
        let ok = false;
        try {
          const cache = await caches.open(STUDY_DOCS_CACHE);
          const response = await fetch(targetUrl, {
            method: 'GET',
            mode: 'cors',
            credentials: 'omit',
          });
          if (response && response.ok) {
            await cache.put(targetUrl, response.clone());
            ok = true;
          }
        } catch {
          ok = false;
        }
        if (event.source && typeof event.source.postMessage === 'function') {
          event.source.postMessage({
            type: 'CACHE_STUDY_ASSET_RESULT',
            ok,
            resourceId,
            url: targetUrl,
          });
        }
      })()
    );
    return;
  }

  if (payload.type === 'REMOVE_STUDY_ASSET' && typeof payload.url === 'string') {
    const targetUrl = payload.url;
    event.waitUntil(
      caches
        .open(STUDY_DOCS_CACHE)
        .then((cache) => cache.delete(targetUrl))
        .catch(() => false)
    );
  }
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'My Scholar',
    body: 'You have a new academic update.',
    section: 'dashboard',
    url: '/',
    tag: 'myscholar-alert',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : payload.title,
          body: typeof parsed.body === 'string' && parsed.body.trim() ? parsed.body.trim() : payload.body,
          section:
            typeof parsed.linkSection === 'string' && parsed.linkSection.trim()
              ? parsed.linkSection.trim()
              : typeof parsed.section === 'string' && parsed.section.trim()
                ? parsed.section.trim()
                : payload.section,
          url: typeof parsed.url === 'string' && parsed.url.trim() ? parsed.url.trim() : payload.url,
          tag: typeof parsed.tag === 'string' && parsed.tag.trim() ? parsed.tag.trim() : payload.tag,
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text && text.trim()) {
          payload.body = text.trim();
        }
      } catch {
        // Use default payload
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: payload.tag,
      renotify: true,
      data: {
        section: payload.section,
        url: payload.url,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const section = typeof notifData.section === 'string' ? notifData.section : 'dashboard';
  const rawUrl = typeof notifData.url === 'string' && notifData.url ? notifData.url : '/';
  const targetUrl = new URL(
    rawUrl.includes('?') ? rawUrl : `${rawUrl}?section=${encodeURIComponent(section)}`,
    self.location.origin
  ).toString();

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.focus();
          client.postMessage({
            type: 'MYSCHOLAR_PUSH_NAVIGATE',
            section,
            url: targetUrl,
          });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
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

  // Allow explicitly saved study slides/past papers in STUDY_DOCS_CACHE to open offline
  if (
    request.method === 'GET' &&
    !request.headers.has('authorization') &&
    !request.headers.has('range') &&
    (url.pathname.includes('/storage/') || url.pathname.endsWith('.pdf') || url.pathname.endsWith('.pptx'))
  ) {
    event.respondWith(
      fetch(request).catch(async () => {
        const docsCache = await caches.open(STUDY_DOCS_CACHE);
        const cachedDoc = await docsCache.match(request.url);
        if (cachedDoc) return cachedDoc;
        return new Response('Offline — this material was not saved for offline reading.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
    );
    return;
  }

  if (shouldBypassCache(request, url)) {
    return;
  }

  // Navigation requests: network-first so auth/session resets always get fresh HTML;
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
