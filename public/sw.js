// Service worker: caches the app shell so Halves opens instantly and works offline.
// Firestore handles data offline itself, so API traffic is never intercepted here.
// Leave VERSION as it is: the deploy replaces it with the commit, so phones pick up every release.
const VERSION = 'halves-dev';
// The Tab's header photo, kept so it shows offline. Only the current one is kept.
const PHOTO_CACHE = 'header-photo';
// Add any new file the app needs to start.
const SHELL = [
  './',
  './index.html',
  './css/styles.css',
  './js/app.js',
  './js/money.js',
  './js/entries.js',
  './js/expense-form.js',
  './js/csv.js',
  './js/tab.js',
  './js/push.js',
  './js/error-report.js',
  './js/config.js',
  './js/firebase-backend.js',
  // The Firebase SDK, which scripts/vendor-firebase.js copies in. Keep the version in step with FB_VERSION in
  // firebase-backend.js (tests/sw.test.js checks). Storage and messaging load only when they're used.
  // App Check starts with the app on the live site.
  './vendor/firebasejs/13.4.0/firebase-app.js',
  './vendor/firebasejs/13.4.0/firebase-auth.js',
  './vendor/firebasejs/13.4.0/firebase-firestore.js',
  './vendor/firebasejs/13.4.0/firebase-app-check.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => ![VERSION, PHOTO_CACHE].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // A header photo from Firebase Storage. Each photo has its own address, so one that's cached never changes.
  // Only the file itself (alt=media): Storage's other requests, like asking for that address, need the network.
  if (url.hostname === 'firebasestorage.googleapis.com' && url.searchParams.get('alt') === 'media') {
    event.respondWith(
      caches.open(PHOTO_CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const res = await fetch(request);
        if (res.ok) {
          await Promise.all((await cache.keys()).map((old) => cache.delete(old)));
          await cache.put(request, res.clone());
        }
        return res;
      }),
    );
    return;
  }

  // Same-origin app files: serve from cache, refresh in the background (stale-while-revalidate).
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(VERSION).then(async (cache) => {
        const hit = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
        const network = fetch(request).then((res) => {
          if (res.ok) cache.put(request, res.clone());
          return res;
        }).catch(() => hit);
        return hit || network;
      }),
    );
  }
  // Everything else (Firestore, Auth, uploads) goes straight to the network.
});

// ---------- Notifications ----------
// The notify-partner Cloud Function (functions/) sends these through FCM as data only, and FCM wraps them
// as { data: { title, body, tag }, … }. Every push must show a notification: Safari stops sending them otherwise.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data?.json()?.data ?? {}; } catch { /* not JSON: show the default */ }
  event.waitUntil(self.registration.showNotification(data.title || 'Halves', {
    body: data.body || 'Your partner added an expense',
    tag: data.tag,
    icon: './icons/icon-192.png',
  }));
});

// Tapping one opens the app, or brings it forward if it's already open.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = open.find((c) => new URL(c.url).origin === self.location.origin);
    if (app) return app.focus();
    return self.clients.openWindow(self.registration.scope);
  })());
});
