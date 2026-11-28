// Jobfather service worker: keeps the app shell (HTML, CSS, JS, icons) on the device so the app opens
// without a blank screen on a weak connection. Data is never cached: /api and every other dynamic
// route always go straight to the network.
const VERSION = 'jf-shell-v31';
const SHELL = ['/', '/app.js', '/comms.js', '/team.js', '/schedule.js', '/dispatch.js', '/forms.js', '/automations.js', '/catalog.js', '/insights.js', '/marketing.js', '/junk.js', '/admin.js', '/billing.js', '/records.js', '/inbox.js', '/mobile.js', '/style.css', '/login', '/login.js', '/manifest.webmanifest', '/mark.webp', '/logo.webp', '/icon-192.png', '/apple-touch-icon.png', '/favicon.ico'];
const NEVER = /^\/(api|intake|webhooks|pay|print|oauth|calendar|twilio|hub|u|brand)(\/|$)/;
const NETWORK_TIMEOUT = 3000;

// Only store real, same-origin, successful responses (never a redirect to the login page).
const cacheable = res => res && res.ok && res.type === 'basic' && !res.redirected;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await Promise.all(SHELL.map(async url => {
      try { const res = await fetch(url, {credentials: 'same-origin', cache: 'no-store'}); if (cacheable(res)) await cache.put(url, res); } catch {}
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== VERSION) await caches.delete(key);
    await self.clients.claim();
  })());
});

// Network first; if the network is slow or offline, fall back to the saved copy.
async function networkFirst(request, cacheKey) {
  const cache = await caches.open(VERSION);
  const network = fetch(request).then(async res => { if (cacheable(res)) await cache.put(cacheKey, res.clone()); return res; });
  const timeout = new Promise(resolve => setTimeout(resolve, NETWORK_TIMEOUT, null));
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
  } catch {}
  const cached = await cache.match(cacheKey);
  if (cached) return cached;
  try { return await network; } catch {}
  return new Response('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title><body style="font:16px system-ui;padding:40px;text-align:center;color:#344054">You’re offline. Reconnect and reopen Jobfather.</body>', {status: 503, headers: {'Content-Type': 'text/html; charset=utf-8'}});
}

// Icons and images rarely change: serve the saved copy instantly and refresh it in the background.
async function staleWhileRevalidate(request) {
  const cache = await caches.open(VERSION);
  const cached = await cache.match(request);
  const refresh = fetch(request).then(async res => { if (cacheable(res)) await cache.put(request, res.clone()); return res; }).catch(() => null);
  return cached || (await refresh) || Response.error();
}

// The app asks "is there a newer version?" when it returns to the foreground. Compare the live app files with
// the saved copies; refresh the saved copies and answer whether anything changed.
const WATCH = ['/', '/app.js', '/comms.js', '/team.js', '/schedule.js', '/dispatch.js', '/forms.js', '/automations.js', '/catalog.js', '/insights.js', '/marketing.js', '/junk.js', '/admin.js', '/billing.js', '/records.js', '/inbox.js', '/mobile.js', '/style.css'];
self.addEventListener('message', event => {
  if (event.data?.type !== 'check-update' || !event.ports?.[0]) return;
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    let changed = false;
    for (const path of WATCH) {
      try {
        const res = await fetch(path, {credentials: 'same-origin', cache: 'no-store'});
        if (!cacheable(res)) continue;
        const [fresh, old] = [await res.clone().text(), await (await cache.match(path))?.text()];
        if (old != null && old !== fresh) changed = true;
        await cache.put(path, res);
      } catch {}
    }
    event.ports[0].postMessage({changed});
  })());
});

self.addEventListener('fetch', event => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || NEVER.test(url.pathname)) return;
  if (request.mode === 'navigate') {
    const key = url.pathname === '/login' || url.pathname === '/login.html' ? '/login' : url.pathname === '/' || url.pathname === '/index.html' ? '/' : null;
    if (!key) return;
    event.respondWith(networkFirst(request, key));
    return;
  }
  if (/\.(png|webp|ico|webmanifest)$/.test(url.pathname)) { event.respondWith(staleWhileRevalidate(request)); return; }
  if (/\.(js|css)$/.test(url.pathname)) event.respondWith(networkFirst(request, url.pathname));
});

// Phone/desktop alerts (Web Push). The payload is encrypted by the server for this device only.
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = {title: event.data?.text() || 'Jobfather'}; }
  event.waitUntil(self.registration.showNotification(d.title || 'Jobfather', {body: d.body || '', tag: d.tag || undefined, icon: '/icon-192.png', badge: '/icon-192.png', data: {link: d.link || ''}}));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const link = String(event.notification.data?.link || '');
  const target = '/' + (link.startsWith('#/') ? link : '#/');
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    for (const w of wins) if (new URL(w.url).origin === self.location.origin) { await w.focus(); return w.navigate(target).catch(() => w.postMessage({type: 'go', link})); }
    return self.clients.openWindow(target);
  })());
});
