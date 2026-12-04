/*
 * Уеб версията: пази файловете на приложението, за да се отваря и без интернет.
 * Винаги пробва първо новото от сървъра (до 4 секунди), иначе дава запазеното.
 * Картите и синхронизацията не минават оттук.
 */
const CACHE = 'ponkarta-app-v1';
const EXTRA = [
  './', 'index.html', 'manifest.webmanifest', 'img/icon.svg', 'img/icon-192.png',
  'lib/maplibre/maplibre-gl.css', 'lib/maplibre/maplibre-gl.js', 'lib/maplibre/leaflet-maplibre-gl.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // всичко, което index.html зарежда, плюс няколко файла, които се зареждат по-късно
    const html = await (await fetch('index.html', { cache: 'no-store' })).text();
    const refs = Array.from(html.matchAll(/(?:src|href)="([^"#:?]+)"/g)).map(m => m[1]);
    const all = Array.from(new Set(EXTRA.concat(refs)));
    await Promise.all(all.map(u => cache.add(new Request(u, { cache: 'no-store' })).catch(() => null)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/api') || url.search) return; // заявки към собствения сървър
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const net = fetch(req).then(res => {
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
      return res;
    });
    net.catch(() => {});
    const timeout = new Promise(resolve => setTimeout(resolve, 4000, null));
    try {
      const res = await Promise.race([net, timeout]);
      if (res) return res;
    } catch (err) { /* няма мрежа */ }
    const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await cache.match('index.html') : null);
    if (hit) return hit;
    return net;
  })());
});
