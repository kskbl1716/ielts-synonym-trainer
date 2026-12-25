'use strict';
const CACHE_NAME = 'ielts-trainer-6ed297f0ad81';
const ASSET_CACHE = 'ielts-assets-v1';
const CORE_ASSETS = ["./","./index.html","./manifest.webmanifest","./icon.svg"];
const ACTIVE_ASSET_URLS = ["./assets/book-awl.d10027323630.json","./assets/book-band9.c813a0f50d5f.json","./assets/book-camb.76268ff2b69e.json","./assets/book-chart.ddafe4c4caa1.json","./assets/book-default.dc415ed64c77.json","./assets/book-jianqiao.b72df23904f8.json","./assets/book-listening.9507a4f32f82.json","./assets/book-nawl.a83a01ab5c19.json","./assets/book-new-oriental-ielts.0874eadff4d6.json","./assets/book-oxford.d5fa459faf5b.json","./assets/book-part2.97de99bd96a6.json","./assets/book-phrasal.3f8557a9468f.json","./assets/book-reading.2e5da4dee0c4.json","./assets/book-spoken.4f57ea11ea87.json","./assets/book-task2.cc196a21ea8a.json","./assets/book-zhenjing.a5734c5af3a4.json","./assets/dict.2c1e8fa97300.json","./assets/lex-index.d8c04e97de2d.json","./assets/notices.7d6b754b8240.txt","./assets/supabase.ec004176d101.js"];
const NET_TIMEOUT_MS = 1200;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS.map((u) => new Request(u, { cache: 'no-cache' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const activeAssetPaths = new Set(
    ACTIVE_ASSET_URLS.map((u) => new URL(u, self.registration.scope).pathname)
  );
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('ielts-trainer-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
      ))
      .then(() => caches.open(ASSET_CACHE).then((cache) =>
        cache.keys().then((reqs) => Promise.all(
          reqs.filter((req) => !activeAssetPaths.has(new URL(req.url).pathname))
              .map((req) => cache.delete(req))
        ))
      ))
      .then(() => self.clients.claim())
  );
});

function matchAny(keys) {
  return keys.reduce((p, k) => p.then((hit) => hit || caches.match(k)), Promise.resolve(null));
}

function networkWithTimeout(event, req, cacheKey, fallbackKeys, isValid) {
  let bgPut = Promise.resolve();
  const netTask = fetch(req).then((res) => {
    if (res && isValid(res)) {
      const clone = res.clone();
      bgPut = caches.open(CACHE_NAME).then((c) => c.put(cacheKey, clone)).catch(() => {});
      return { res: res, ok: true };
    }
    return { res: res || null, ok: false };
  }).catch(() => ({ res: null, ok: false }));

  event.waitUntil(netTask.then(() => bgPut));

  return matchAny(fallbackKeys).then((cached) => {
    if (!cached) {
      return netTask.then((r) => r.res || new Response('', { status: 503, statusText: 'Offline' }));
    }
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; resolve(cached); }
      }, NET_TIMEOUT_MS);
      netTask.then((r) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (r.ok || (r.res && r.res.type === 'opaqueredirect')) {
          resolve(r.res);
        } else {
          resolve(cached);
        }
      });
    });
  });
}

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
      networkWithTimeout(
        event, req, './daily.json', ['./daily.json'],
        (res) => res.ok && res.type === 'basic'
      )
    );
    return;
  }

  if (isShellDoc) {
    event.respondWith(
      networkWithTimeout(
        event, req, './index.html', ['./index.html', './'],
        (res) => {
          const ct = ((res.headers && res.headers.get('content-type')) || '').toLowerCase();
          return res.ok && res.type === 'basic' && ct.includes('text/html');
        }
      )
    );
    return;
  }

  const isAsset = url.pathname.startsWith(scopePath + 'assets/');
  const targetCacheName = isAsset ? ASSET_CACHE : CACHE_NAME;
  function isValidAssetResponse(res) {
    if (!res || !res.ok || res.type !== 'basic') return false;
    if (!isAsset) return true;
    const ct = ((res.headers && res.headers.get('content-type')) || '').toLowerCase();
    if (ct.includes('text/html')) return false;
    const p = url.pathname.toLowerCase();
    if (p.endsWith('.json')) return ct.includes('application/json');
    if (p.endsWith('.js')) return ct.includes('javascript');
    if (p.endsWith('.txt')) return ct.includes('text/plain');
    return true;
  }
  let bgPut = Promise.resolve();
  const resp = caches.match(req, { ignoreSearch: true }).then((cached) => {
    if (cached) return cached;
    return fetch(req).then((res) => {
      if (isValidAssetResponse(res)) {
        const copy = res.clone();
        bgPut = caches.open(targetCacheName).then((cache) => cache.put(req, copy)).catch(() => {});
      }
      return res;
    });
  });
  event.respondWith(resp);
  event.waitUntil(resp.then(() => bgPut).catch(() => {}));
});
