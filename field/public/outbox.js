// SRCA Field offline queue ("outbox").
// Visits are saved here first, in the phone's IndexedDB, and uploaded later.
// Loaded by every field page AND by the service worker (importScripts), so
// both can run the same sync code. That's why it uses `self` (which is the
// window in a page and the worker inside the service worker) and no DOM.
//
// How duplicates are prevented: every visit gets a random client ID on the
// phone when it is saved. The server stores each client ID once (a UNIQUE
// index), so if an upload works but the reply is lost on a bad connection,
// the retry just gets "already have it" back instead of making a second copy.
(function (root) {
  'use strict';

  var DB_NAME = 'srca-field';
  var STORE = 'outbox';
  var RECEIPTS = 'receipts';

  // crypto.randomUUID only exists on HTTPS pages; getRandomValues works on
  // plain HTTP too, so this fallback keeps the queue working before HTTPS is on.
  function newId() {
    if (root.crypto && root.crypto.randomUUID) {
      try { return root.crypto.randomUUID(); } catch (e) { /* not a secure page */ }
    }
    var b = root.crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; // version 4
    b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  var dbPromise = null;
  function openDb() {
    if (!dbPromise) {
      dbPromise = new Promise(function (resolve, reject) {
        var req = indexedDB.open(DB_NAME, 2);
        req.onupgradeneeded = function (event) {
          if (event.oldVersion < 1) req.result.createObjectStore(STORE, { keyPath: 'clientId' });
          // Existing queues keep all of their unsent visits.
          if (event.oldVersion < 2) req.result.createObjectStore(RECEIPTS, { keyPath: 'clientId' });
        };
        req.onsuccess = function () {
          var db = req.result;
          db.onversionchange = function () { db.close(); dbPromise = null; };
          resolve(db);
        };
        req.onerror = function () { dbPromise = null; reject(req.error); };
      });
    }
    return dbPromise;
  }

  function withTransaction(stores, mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(stores, mode);
        var result = fn(tx);
        tx.oncomplete = function () { resolve(result && 'result' in result ? result.result : undefined); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    });
  }

  function withStore(mode, fn) {
    return withTransaction([STORE], mode, function (tx) { return fn(tx.objectStore(STORE)); });
  }

  function put(entry) { return withStore('readwrite', function (s) { s.put(entry); }); }

  // A page and the service worker can upload the same visit. An upload that
  // finishes late must not put that visit back after the other one removes it.
  function saveProgress(entry) {
    return withStore('readwrite', function (store) {
      var current = store.get(entry.clientId);
      current.onsuccess = function () { if (current.result) store.put(entry); };
    });
  }

  // Record the receipt and remove the visit together, so a background upload
  // can be confirmed later without keeping a second copy of the visit details.
  function finish(entry) {
    return withTransaction([STORE, RECEIPTS], 'readwrite', function (tx) {
      var pending = tx.objectStore(STORE);
      var current = pending.get(entry.clientId);
      current.onsuccess = function () {
        if (!current.result) return;
        pending.delete(entry.clientId);
        tx.objectStore(RECEIPTS).put({
          clientId: entry.clientId,
          photoRejected: entry.photos.some(function (photo) { return photo.rejected; }),
        });
      };
    });
  }

  function takeReceipts() {
    return withTransaction([RECEIPTS], 'readwrite', function (tx) {
      var store = tx.objectStore(RECEIPTS);
      var receipts = store.getAll();
      receipts.onsuccess = function () { store.clear(); };
      return receipts;
    });
  }
  function remove(clientId) { return withStore('readwrite', function (s) { s.delete(clientId); }); }
  function all() {
    return withStore('readonly', function (s) { return s.getAll(); }).then(function (rows) {
      return (rows || []).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
    });
  }

  /** Queue a visit. `data` is the form as JSON; `photos` is [{ id, blob }]. */
  function add(data, photos) {
    return put({
      clientId: data.clientId,
      data: data,
      photos: (photos || []).map(function (p) { return { id: p.id, blob: p.blob, uploaded: false }; }),
      sent: false, // true once the server has the visit (photos may still be waiting)
      status: 'waiting', // 'waiting' or 'error' (server said the entry itself is wrong)
      errors: [],
      createdAt: new Date().toISOString(),
    });
  }

  // Tell open pages the queue changed (from the page itself or from the worker).
  function notify() {
    if (root.clients && root.clients.matchAll) {
      root.clients.matchAll({ includeUncontrolled: true }).then(function (list) {
        list.forEach(function (c) { c.postMessage({ type: 'outbox-changed' }); });
      });
    } else if (root.dispatchEvent && root.CustomEvent) {
      root.dispatchEvent(new CustomEvent('outbox-changed'));
    }
  }

  // Upload one queued visit, then its photos. Resolves to true when it is done
  // and can leave the phone. Rejects on a network or server problem, which
  // stops this round of syncing; everything stays queued for next time.
  function sendEntry(entry) {
    var step = Promise.resolve();
    if (!entry.sent) {
      step = fetch('/field/api/visits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry.data),
        credentials: 'same-origin',
      }).then(function (res) {
        if (res.status === 400) {
          // Retrying won't fix a bad entry. Park it and show the agent why.
          return res.json().catch(function () { return {}; }).then(function (body) {
            entry.status = 'error';
            entry.errors = body.errors || ['The server could not accept this visit.'];
            return saveProgress(entry).then(function () { throw { parked: true }; });
          });
        }
        if (!res.ok) throw new Error('Server ' + res.status);
        entry.sent = true; // 201 created, or 200 = it was already there (a safe duplicate)
        return saveProgress(entry);
      });
    }
    return step.then(function () {
      var waiting = entry.photos.filter(function (p) { return !p.uploaded; });
      // One at a time: on slow 3G parallel uploads just compete for the same bandwidth.
      return waiting.reduce(function (chain, photo) {
        return chain.then(function () {
          return fetch('/field/api/visits/' + entry.clientId + '/photos/' + photo.id, {
            method: 'PUT',
            headers: { 'Content-Type': photo.blob.type },
            body: photo.blob,
            credentials: 'same-origin',
          }).then(function (res) {
            if (res.status === 400) { photo.uploaded = true; photo.rejected = true; return saveProgress(entry); } // unreadable image: don't retry forever
            if (!res.ok) throw new Error('Photo ' + res.status);
            photo.uploaded = true;
            photo.blob = null; // free the space on the phone straight away
            return saveProgress(entry);
          });
        });
      }, Promise.resolve());
    }).then(function () { return finish(entry); });
  }

  var running = null;
  /**
   * Upload everything that's waiting. Safe to call often (on load, when the
   * signal comes back, after saving): a second call while one is running
   * just shares the first one's result.
   */
  function sync() {
    if (running) return running;
    running = all().then(function (entries) {
      var todo = entries.filter(function (e) { return e.status !== 'error'; });
      var sent = 0;
      return todo.reduce(function (chain, entry) {
        return chain.then(function () {
          return sendEntry(entry).then(function () { sent += 1; notify(); });
        });
      }, Promise.resolve()).then(function () {
        return { sent: sent, ok: true };
      }, function (err) {
        notify();
        if (err && err.parked) return sync.continueAfterPark(sent);
        return { sent: sent, ok: false }; // offline or server down: try again later
      });
    }).then(function (r) { running = null; return r; }, function (e) { running = null; throw e; });
    return running;
  }
  // A parked (bad) entry shouldn't block the ones behind it, so start again;
  // parked entries are skipped by the filter above.
  sync.continueAfterPark = function (sentSoFar) {
    running = null;
    return sync().then(function (r) { r.sent += sentSoFar; return r; });
  };

  /** Let the agent fix a parked entry by loading it back into the form. */
  function take(clientId) {
    return withStore('readonly', function (s) { return s.get(clientId); }).then(function (entry) {
      return entry ? remove(clientId).then(function () { return entry; }) : null;
    });
  }

  root.SRCAOutbox = { newId: newId, add: add, all: all, sync: sync, take: take, takeReceipts: takeReceipts, notify: notify };
})(self);
