'use strict';
const CACHE_NAME = 'ielts-trainer-__CACHE_HASH__';
const CORE_ASSETS = ['./', './index.html', './words.js', './supabase.js', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('ielts-trainer-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const scopePath = new URL('./', self.registration.scope).pathname;
  const isShellDoc = url.pathname === scopePath || url.pathname === scopePath + 'index.html';
  const isDailyJson = url.pathname === scopePath + 'daily.json';

  if (isDailyJson) {
    event.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const clone = res.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((c) => c.put('./daily.json', clone)).catch(() => {}));
          return res;
        }
        return caches.match('./daily.json').then((cached) => cached || res || new Response('', { status: 503, statusText: 'Offline' }));
      }).catch(() => caches.match('./daily.json').then((cached) => cached || new Response('', { status: 503, statusText: 'Offline' })))
    );
    return;
  }

  if (isShellDoc) {
    event.respondWith(
      fetch(req).then((res) => {
        const ct = ((res && res.headers && res.headers.get('content-type')) || '').toLowerCase();
        if (res && res.ok && res.type === 'basic' && ct.includes('text/html')) {
          const clone = res.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', clone)).catch(() => {}));
          return res;
        }
        return caches.match('./index.html')
          .then((c) => c || caches.match('./'))
          .then((c) => c || res);
      }).catch(() =>
        caches.match('./index.html')
          .then((c) => c || caches.match('./'))
          .then((c) => c || new Response('', { status: 503, statusText: 'Offline' }))
      )
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
