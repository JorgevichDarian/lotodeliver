/* App del modulador: guarda la app para que abra sin señal (primero intenta la red) y muestra los avisos
   de descuentos y visitas no concretadas que manda el Tablero. Los datos (Firebase) no pasan por acá. */
const CACHE = 'modulador-lt-1.48.1.e9d5a4';
const BASICO = ['./', './index.html', './mod.js', './mod.css', '../app/app.css', './manifest.webmanifest', './icono-192.png',
  '../lt-firebase.js', '../firebase-config.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASICO)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k.indexOf('modulador-lt-') === 0).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /version\.json$/.test(u.pathname)) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'LoToDeliver · Modulador', {
    body: d.body || '', icon: 'icono-192.png', badge: 'icono-192.png', tag: d.tag || 'mod', renotify: true, data: { url: d.url || './' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if (w.url.split('#')[0] === url.split('#')[0] && 'focus' in w) { if ('navigate' in w) w.navigate(url); return w.focus(); }
    return self.clients.openWindow(url);
  }));
});
