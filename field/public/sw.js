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
// Keep the version in sync with the scripts in views/partials/bottom.ejs.
var VERSION = 'srca-field-v11';
importScripts('/field/static/outbox.js?v=' + VERSION);
// The whole app is these three screens, so all of them open with no signal.
var PAGES = ['/field/home', '/field/events/new', '/field/sync'];
var ASSETS = [
  '/field/static/field.css?v=' + VERSION,
  '/field/static/field.js?v=' + VERSION,
  '/field/static/outbox.js?v=' + VERSION,
  '/field/static/event.js?v=' + VERSION,
  '/field/static/sync.js?v=' + VERSION,
  '/field/static/home.js?v=' + VERSION,
  '/field/static/brand/srca-icon.svg',
  '/field/static/brand/favicon-32.png',
  '/field/static/brand/srca-icon-maskable-192.png',
  '/field/manifest.webmanifest',
];
var PAGE_TIMEOUT_MS = 4000;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(VERSION)
      .then(function (cache) {
        // Pages need a signed-in agent. If the worker installs while signed
        // out, those requests redirect to the login page; skip them rather
        // than saving the login page as "Home". They get cached later,
        // on the agent's first signed-in visit.
        return cache.addAll(ASSETS.map(function (asset) { return new Request(asset, { cache: 'reload' }); })).then(function () {
          return Promise.all(PAGES.map(function (page) {
            return fetch(page, { credentials: 'same-origin', redirect: 'manual' }).then(function (res) {
              if (res.ok && !res.redirected && res.type === 'basic') return cache.put(page, res);
            }).catch(function () {});
          }));
        });
      })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k.startsWith('srca-field-') && k !== VERSION; }).map(function (k) { return caches.delete(k); }));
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
    // A redirect (signed out → login page) must never be saved as this page.
    if (res.ok && !res.redirected && !url.search) {
      var copy = res.clone();
      caches.open(VERSION).then(function (c) { c.put(url.pathname, copy); });
    }
    return res;
  });
}

function pageFromCache(request) {
  return caches.match(request, { ignoreSearch: true }).then(function (hit) {
    return hit || caches.match('/field/home');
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
