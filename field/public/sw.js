// SRCA Field service worker: lets the field app open and work with no signal.
// Served at /field/sw.js so it controls every page under /field/.
//
// Caching plan:
//   * App files (CSS, JS, icons): cache first. They change only on deploy,
//     and bumping VERSION below makes phones fetch the new ones.
//   * Pages: network first with a short timeout, falling back to the copy
//     saved last time. Online agents see fresh pages; offline agents (or ones
//     on a connection too slow to wait for) still get the form.
//   * /field/api/*: never cached. Uploads go straight to the network.
importScripts('/field/static/outbox.js');

var VERSION = 'srca-field-v1';
var PAGES = ['/field/visits/new', '/field/contacts', '/field/events/new'];
var ASSETS = [
  '/field/static/field.css',
  '/field/static/field.js',
  '/field/static/outbox.js',
  '/field/static/visit.js',
  '/field/static/brand/srca-icon.svg',
  '/field/static/brand/favicon-32.png',
  '/field/static/brand/srca-icon-maskable-192.png',
  '/field/manifest.webmanifest',
];
var PAGE_TIMEOUT_MS = 4000;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(VERSION)
      .then(function (cache) { return cache.addAll(ASSETS.concat(PAGES)); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

function timeout(ms) {
  return new Promise(function (resolve, reject) { setTimeout(function () { reject(new Error('timeout')); }, ms); });
}

function pageFromNetwork(request) {
  var url = new URL(request.url);
  return fetch(request).then(function (res) {
    // Only save clean URLs: "?saved=1" or a search result shouldn't become
    // what the agent sees offline.
    if (res.ok && !url.search) {
      var copy = res.clone();
      caches.open(VERSION).then(function (c) { c.put(url.pathname, copy); });
    }
    return res;
  });
}

function pageFromCache(request) {
  return caches.match(request, { ignoreSearch: true }).then(function (hit) {
    return hit || caches.match('/field/visits/new');
  });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  var url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/field/') || url.pathname.startsWith('/field/api/')) return;

  if (request.mode === 'navigate') {
    var network = pageFromNetwork(request);
    event.respondWith(
      Promise.race([network, timeout(PAGE_TIMEOUT_MS)]).catch(function () {
        return pageFromCache(request).then(function (cached) {
          // Nothing cached yet: keep waiting for the slow network after all.
          return cached || network;
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(function (hit) {
      return hit || fetch(request).then(function (res) {
        if (res.ok && url.pathname.startsWith('/field/static/')) {
          var copy = res.clone();
          caches.open(VERSION).then(function (c) { c.put(request, copy); });
        }
        return res;
      });
    })
  );
});

// Background Sync (Chrome on Android): the phone wakes the worker when signal
// returns, even if the app is closed, and it uploads the queue. Browsers
// without it fall back to the page syncing on load and on the "online" event.
self.addEventListener('sync', function (event) {
  // Rejecting when the upload didn't finish tells the browser to retry later.
  if (event.tag === 'outbox') {
    event.waitUntil(self.SRCAOutbox.sync().then(function (r) { if (!r.ok) throw new Error('retry later'); }));
  }
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'sync') event.waitUntil(self.SRCAOutbox.sync());
});
