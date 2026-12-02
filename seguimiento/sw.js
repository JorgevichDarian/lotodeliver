/* Service worker de la página de seguimiento: muestra las notificaciones "AVISAME" de Logística Total. */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Logística Total', {
    body: d.body || 'Tu pedido salió en reparto.',
    icon: '../icono.png', badge: '../icono.png', tag: d.tag || 'lt', renotify: true,
    data: { url: d.url || './' },
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (ws) {
    for (var i = 0; i < ws.length; i++) if (ws[i].url === url && 'focus' in ws[i]) return ws[i].focus();
    return self.clients.openWindow(url);
  }));
});
