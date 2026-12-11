// StockPilot Service Worker: macht die Web-App installierbar und startet sie schnell.
// Oberfläche: erst Netz (immer aktuelle Version), bei Funkloch aus dem Speicher.
// Lagerdaten (/api) werden nie zwischengespeichert – Bestände müssen immer live sein.
const CACHE = 'stockpilot-v4';
// Relative Pfade: läuft unter / (lokal) genauso wie unter /reich-stockpilot-app/ (GitHub Pages).
const SHELL = ['./', 'index.html', 'app.js', 'style.css', 'config.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || /\/(api|stockpilot|foto)\//.test(url.pathname)) return;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
