/* 夫婦の家計簿：オフライン用（版 202612262330） */
const V = 'fufu-202612262330';
const SHELL = ["./", "index.html", "app.js", "core.js", "report.js", "qr.js", "ocr.js", "parser.js", "upload-e49d446eaa39df5c.txt", "manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png"];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const cacheable = url.origin === location.origin || /(^|\.)(jsdelivr\.net|googleapis\.com|gstatic\.com)$/.test(url.hostname);
  if (!cacheable) return;
  // 接続先（config.js）は、つながっていれば必ず最新を使う
  if (url.origin === location.origin && /config\.js$/.test(url.pathname)) {
    e.respondWith(fetch(req).then(r => { if (r.ok) caches.open(V).then(c => c.put(req, r.clone())); return r; }).catch(() => caches.match(req).then(h => h || new Response('window.KAKEIBO_CLOUD = window.KAKEIBO_CLOUD || null;', { headers: { 'Content-Type': 'text/javascript' } }))));
    return;
  }
  // 保存済みのものをすぐ返し、裏で最新に入れ替える（次に開いたときに新しい版になる）
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(req, { ignoreSearch: url.origin === location.origin });
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || new Response('オフラインです', { status: 503 });
  }));
});
