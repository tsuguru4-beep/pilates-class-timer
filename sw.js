// オフライン用のキャッシュ。
// 中身を変えて GitHub に上げたら、CACHE の番号を1つ上げてください。
// → 端末は次に開いたとき（または別のアプリから戻ったとき）に新しい版を取り込み、
//   クラスの進行中でなければ自動で読み込み直します（js/app.js の setupUpdates）。
// ファイルを増やした・消したときは FILES も直してください。
const CACHE = 'pilates-timer-v2';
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
  // cache: 'reload' … ブラウザに残っている古いファイルではなく、必ずサーバーから取る
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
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
