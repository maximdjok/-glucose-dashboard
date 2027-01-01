/* Network-first navigation with a cached shell for offline reopening. */
var SHELL_CACHE = 'glucose-dashboard-shell-refresh-diagnostics8';
var SHELL = [
  '/',
  '/index.html',
  '/legacy.css?v=refresh-diagnostics8',
  '/styles-clock-weather-fix37.css?v=refresh-diagnostics8',
  '/app-clock-weather-fix37.js?v=refresh-diagnostics8',
  '/manifest.webmanifest',
  '/icon.svg?v=monitor1',
  '/icon-180.png?v=monitor1',
  '/offline.appcache'
];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(SHELL_CACHE).then(function (cache) { return cache.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.map(function (key) {
      return key.indexOf('glucose-dashboard-shell-') === 0 && key !== SHELL_CACHE ? caches.delete(key) : null;
    }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (event) {
  var request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.indexOf('/api/') === 0) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(function (response) {
      var copy = response.clone(); caches.open(SHELL_CACHE).then(function (cache) { cache.put('/index.html', copy); });
      return response;
    }).catch(function () { return caches.match('/index.html'); }));
    return;
  }
  event.respondWith(caches.match(request).then(function (cached) {
    if (cached) return cached;
    return fetch(request).then(function (response) {
      if (response && response.ok) { var copy = response.clone(); caches.open(SHELL_CACHE).then(function (cache) { cache.put(request, copy); }); }
      return response;
    });
  }));
});
