// Offline support. Network first, so a new version shows as soon as it is online; saved copy otherwise.
var CACHE = 'piano-time-v1';
var FILES = ['./', 'index.html', 'style.css', 'core.js', 'stage.js', 'score-staff.js', 'log-sync.js', 'app.js',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('piano-time-') === 0 && k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  var font = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  var own = url.origin === self.location.origin && url.href.indexOf(self.registration.scope) === 0;
  if (e.request.method !== 'GET' || (!own && !font)) return;   // the Sheet log is never cached
  e.respondWith(caches.open(CACHE).then(function (c) {
    function saved() { return c.match(e.request, { ignoreSearch: own }); }
    var net = fetch(e.request).then(function (r) {
      if (r.ok || r.type === 'opaque') c.put(e.request, r.clone());
      return r;
    });
    if (font) return saved().then(function (hit) { return hit || net; });
    return net.catch(function () { return saved().then(function (hit) { return hit || Response.error(); }); });
  }));
});
