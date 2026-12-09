// オフライン用のキャッシュ。
// ふだんの更新は何もしなくても次回起動時に反映されます。
// ファイルを増やした・消したときは FILES を直して CACHE の番号を上げてください（古いキャッシュが消えます）。
const CACHE = 'pilates-timer-v1';
const FILES = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/timecalc.js',
  './js/store.js',
  './js/default-data.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // github.io は他のアプリと同じ場所なので、自分の接頭辞のキャッシュだけを消す
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pilates-timer-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// キャッシュをすぐ返し（オフラインでも起動が速い）、裏でネットから最新版を取ってキャッシュを更新する。
// → GitHub Pages を更新すると、次にアプリを開いたときから新しい版になる。
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = new URL(req.url);
    key.search = ''; // ?debug などは同じファイル扱い
    const hit = await cache.match(key.href) || (req.mode === 'navigate' ? await cache.match('./index.html') : undefined);
    const fromNet = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok) cache.put(key.href, res.clone());
      return res;
    });
    if (hit) {
      event.waitUntil(fromNet.catch(() => {}));
      return hit;
    }
    return fromNet.catch(() => Response.error());
  })());
});
