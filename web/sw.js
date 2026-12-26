// Keeps the app working without a connection. Always asks the network first,
// so a new version shows up straight away; the kept copy is only a fallback.
const CACHE = 'coach';
const FILES = [
  './', 'app.css', 'icon.svg', 'icon-180.png', 'manifest.webmanifest',
  ...['align', 'app', 'board-view', 'camera', 'colors', 'detect', 'engine', 'geometry', 'moves', 'overlay', 'pieces', 'tracker', 'view', 'words'].map((n) => `js/${n}.js`),
  'vendor/chess.js', 'vendor/stockfish/stockfish-19-lite-single.js', 'vendor/stockfish/stockfish-19-lite-single.wasm',
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method === 'GET' && new URL(e.request.url).origin === location.origin) e.respondWith(answer(e.request));
});

async function answer(request) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(request, { ignoreSearch: true });
  const live = fetch(request).then((res) => { if (res.ok) cache.put(request, res.clone()); return res; });
  if (!kept) return live;
  return Promise.race([live.catch(() => kept), new Promise((ok) => setTimeout(() => ok(kept), 4000))]);
}
