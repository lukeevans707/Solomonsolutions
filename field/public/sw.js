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
var VERSION = 'srca-field-v17';
importScripts('/field/static/outbox.js?v=' + VERSION);
// These three screens open with no signal. Businesses pages need signal.
var PAGES = ['/field/home', '/field/events/new', '/field/sync'];
var ASSETS = [
  '/field/static/field.css?v=' + VERSION,
  '/field/static/field.js?v=' + VERSION,
  '/field/static/pin.js?v=' + VERSION,
  '/field/static/outbox.js?v=' + VERSION,
  '/field/static/event.js?v=' + VERSION,
  '/field/static/sync.js?v=' + VERSION,
  '/field/static/home.js?v=' + VERSION,
  '/field/static/business.js?v=' + VERSION,
  '/field/static/brand/srca-icon.svg',
  '/field/static/brand/favicon-32.png',
  '/field/static/brand/srca-icon-maskable-192.png',
  '/field/manifest.webmanifest',
];
var PAGE_TIMEOUT_MS = 4000;
var ACCOUNT_KEY = '/field/__cache_account__';
var accountGeneration = 0;
var accountWork = Promise.resolve();

function useAccount(account, observedGeneration, page, response) {
  var work = accountWork.catch(function () {}).then(function () {
    return caches.open(VERSION).then(function (cache) {
      return cache.match(ACCOUNT_KEY).then(function (saved) {
        return saved ? saved.text() : '';
      }).then(function (previous) {
        if (previous !== account) {
          if (observedGeneration !== accountGeneration) return false;
          accountGeneration += 1;
          return Promise.all(PAGES.map(function (path) { return cache.delete(path); })).then(function () {
            return account ? cache.put(ACCOUNT_KEY, new Response(account)) : cache.delete(ACCOUNT_KEY);
          }).then(function () { return true; });
        }
        return true;
      }).then(function (current) {
        if (!current || !page) return current;
        return cache.put(page, response).then(function () { return true; });
      });
    });
  });
  accountWork = work;
  return work;
}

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
            var generation = accountGeneration;
            return fetch(page, { credentials: 'same-origin', redirect: 'manual' }).then(function (res) {
              var account = res.headers.get('X-SRCA-Field-Account');
              if (!res.ok || res.redirected || res.type !== 'basic' || !account) return;
              return useAccount(account, generation, page, res);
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
  var generation = accountGeneration;
  return fetch(request).then(function (res) {
    var finalPath = new URL(res.url || request.url).pathname;
    if (finalPath === '/field/login') {
      return useAccount('', generation).then(function () { return res; });
    }
    var account = res.headers.get('X-SRCA-Field-Account');
    if (!res.ok || res.redirected || !account || PAGES.indexOf(url.pathname) === -1) return res;
    var safeQuery = Array.from(url.searchParams.keys()).every(function (key) {
      return key === 'field_auth' || key === 'pin_reset';
    });
    return useAccount(account, generation, safeQuery ? url.pathname : null, safeQuery ? res.clone() : null).then(function () {
      return res;
    });
  });
}

function pageFromCache(request) {
  var path = new URL(request.url).pathname;
  if (PAGES.indexOf(path) === -1) return Promise.resolve(null);
  return caches.open(VERSION).then(function (cache) { return cache.match(path); });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  var url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/field/') || url.pathname.startsWith('/field/api/')) return;

  if (request.mode === 'navigate') {
    var network = pageFromNetwork(request);
    if (url.searchParams.has('field_auth') || url.searchParams.has('pin_reset') || url.searchParams.has('pin_reset_failed')) {
      event.respondWith(network);
      return;
    }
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
