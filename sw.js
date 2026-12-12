// sw.js — saves the app on the phone so it opens with no internet.
// Core files are saved automatically. Games are saved separately when someone
// opens or downloads them (see js/library.js), so adding a game never needs a
// change here. When you change a core file, bump VERSION.
const VERSION = 'v26';
const GAME_CACHE = 'tg-games'; // kept across versions
const CORE = [
  './',
  'index.html',
  'css/style.css',
  'js/app.js',
  'js/net.js',
  'js/config.js',
  'js/qr.js',
  'js/cards.js',
  'js/dice.js',
  'js/library.js',
  'games/catalog.js',
  'vendor/qrcode.mjs',
  'vendor/jsQR.js',
  'vendor/peerjs.min.js',
  'manifest.webmanifest',
  'icon.svg',
  'icon-180.png',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  // 'reload' skips the browser's own cache so a new version never saves old files.
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== GAME_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first (so updates arrive), saved copy when offline.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith((async () => {
    try {
      // 'no-cache' checks with the site every time, so old and new files never mix.
      const res = await fetch(e.request, { cache: 'no-cache' });
      if (res.ok) {
        const copy = res.clone();
        const games = await caches.open(GAME_CACHE);
        // Keep downloaded games up to date; everything else goes in the app cache.
        const target = (await games.match(e.request)) ? games : await caches.open(VERSION);
        target.put(e.request, copy);
      }
      return res;
    } catch {
      const hit = await caches.match(e.request, { ignoreSearch: true });
      return hit || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error());
    }
  })());
});

// Remote games: show a turn notification sent by the remote-games service.
self.addEventListener('push', (e) => {
  let msg = {};
  try { msg = e.data ? e.data.json() : {}; } catch { msg = { title: 'Table Games', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(msg.title || 'Table Games', {
    body: msg.body || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: msg.tag || 'table-games',
    renotify: true,
    data: { url: msg.url || './' },
  }));
});

// Tapping a notification opens the game (or brings the open app to it).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || './', self.registration.scope);
  // Open the remote game on this site even if the link was made for another address.
  const url = new URL(self.registration.scope);
  url.hash = target.hash;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope)) {
        await w.focus();
        return w.navigate(url.href).catch(() => self.clients.openWindow(url.href));
      }
    }
    return self.clients.openWindow(url.href);
  })());
});
