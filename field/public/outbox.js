// SRCA Field offline queue ("outbox"), plus the phone's offline copy of people.
// Events are saved here first, in the phone's IndexedDB, and uploaded later.
// People (contacts) are downloaded on Sync and kept here, so the event form
// can search them with no signal.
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
  // IndexedDB object stores: the outbox of unsent events, receipts for events that uploaded, people for offline search,
  // downloaded shared events, and small facts.
  var STORE = 'outbox';
  var RECEIPTS = 'receipts';
  var CONTACTS = 'contacts'; // offline copy of people, for the event form's search
  var EVENTS = 'events';
  var META = 'meta'; // small facts: when we last synced, when contacts were downloaded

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

  // One shared connection, opened on first use. It is dropped if another tab upgrades the database.
  var dbPromise = null;
  function openDb() {
    if (!dbPromise) {
      dbPromise = new Promise(function (resolve, reject) {
        // Version 5. Each `oldVersion <` step adds what that version introduced, so a phone upgrading from any earlier version
        // keeps its unsent events.
        var req = indexedDB.open(DB_NAME, 5);
        req.onupgradeneeded = function (event) {
          if (event.oldVersion < 1) req.result.createObjectStore(STORE, { keyPath: 'clientId' });
          // Existing queues keep all of their unsent events through every upgrade.
          if (event.oldVersion < 2) req.result.createObjectStore(RECEIPTS, { keyPath: 'clientId' });
          if (event.oldVersion < 3) {
            req.result.createObjectStore(CONTACTS, { keyPath: 'id' });
            req.result.createObjectStore(META, { keyPath: 'key' });
          }
          if (event.oldVersion < 4) req.result.createObjectStore(EVENTS, { keyPath: 'eventId' });
          if (event.oldVersion < 5) {
            req.transaction.objectStore(EVENTS).clear();
            var contacts = req.transaction.objectStore(CONTACTS).openCursor();
            contacts.onsuccess = function () {
              var cursor = contacts.result;
              if (!cursor) return;
              cursor.update({ id: cursor.value.id, name: cursor.value.name });
              cursor.continue();
            };
          }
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

  // Resolves after the transaction commits (not when the request succeeds), so a caller never reads data that isn't saved yet.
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
      current.onsuccess = function () { if (current.result && current.result.queueId === entry.queueId) store.put(entry); };
    });
  }

  // Record the receipt and remove the visit together, so a background upload
  // can be confirmed later without keeping a second copy of the visit details.
  function finish(entry) {
    return withTransaction([STORE, RECEIPTS], 'readwrite', function (tx) {
      var pending = tx.objectStore(STORE);
      var current = pending.get(entry.clientId);
      current.onsuccess = function () {
        if (!current.result || current.result.queueId !== entry.queueId) return;
        pending.delete(entry.clientId);
        tx.objectStore(RECEIPTS).put({
          clientId: entry.clientId,
          conflict: !!entry.conflict,
          eventId: entry.eventId || entry.data.eventId || entry.clientId,
          date: entry.data.date,
          site: entry.data.site,
          photoRejected: entry.photos.some(function (photo) { return photo.rejected; }),
        });
      };
    });
  }

  // Hands back receipts for finished uploads and deletes them. Conflict receipts stay until staff resolve them.
  function takeReceipts() {
    return withTransaction([RECEIPTS], 'readwrite', function (tx) {
      var store = tx.objectStore(RECEIPTS);
      var receipts = store.getAll();
      receipts.onsuccess = function () {
        receipts.result.forEach(function (receipt) { if (!receipt.conflict) store.delete(receipt.clientId); });
      };
      return receipts;
    }).then(function (receipts) { return receipts.filter(function (receipt) { return !receipt.conflict; }); });
  }
  function conflicts() {
    return withTransaction([RECEIPTS], 'readonly', function (tx) { return tx.objectStore(RECEIPTS).getAll(); })
      .then(function (rows) { return rows.filter(function (receipt) { return receipt.conflict; }); });
  }
  function all() {
    return withStore('readonly', function (s) { return s.getAll(); }).then(function (rows) {
      return (rows || []).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
    });
  }

  /** Queue a visit. `data` is the form as JSON; `photos` is [{ id, blob }]. */
  // queueId identifies this particular queued copy. saveProgress and finish check it before writing,
  // so a stale upload can't overwrite or resurrect an entry that was already finished.
  function add(data, photos) {
    return put({
      clientId: data.clientId,
      queueId: newId(),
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

  // ---------- Pause and resume ----------
  // An upload that starts with no signal, or loses it halfway, pauses instead
  // of failing: what already arrived is remembered (entry.sent, and each
  // photo's `uploaded`), and the rest resumes on its own when the signal is
  // back. Three things make that work on a patchy connection:
  //   * every request has a time limit, so a stalled upload gives up instead
  //     of hanging and blocking the queue;
  //   * losing signal ("offline") cancels requests in flight at once;
  //   * while something is waiting, sync tries again with a growing delay
  //     (15 s up to 2 min), and straight away when the signal comes back.
  var EVENT_TIMEOUT_MS = 30000;
  var PHOTO_TIMEOUT_MS = 120000; // a 3 MB photo on slow 3G
  var inFlight = [];
  var paused = false;
  var retryTimer = null;
  var retryDelay = 15000;
  // Timers come from the page or service worker (root), so the queue also runs where they are missing.
  function later(fn, ms) { return typeof root.setTimeout === 'function' ? root.setTimeout(fn, ms) : null; }
  function cancel(timer) { if (timer && typeof root.clearTimeout === 'function') root.clearTimeout(timer); }

  function timedFetch(url, options, ms) {
    if (typeof root.AbortController !== 'function') return fetch(url, options);
    var controller = new root.AbortController();
    inFlight.push(controller);
    var timer = later(function () { controller.abort(); }, ms);
    var done = function () { cancel(timer); inFlight = inFlight.filter(function (c) { return c !== controller; }); };
    options.signal = controller.signal;
    return fetch(url, options).then(function (res) { done(); return res; }, function (err) { done(); throw err; });
  }
  function online() { return !(root.navigator && root.navigator.onLine === false); }
  function setPaused(value) {
    if (paused === value) return;
    paused = value;
    notify();
  }
  /** Cancel uploads in flight (the phone lost signal). They resume later. */
  function pause() {
    inFlight.slice().forEach(function (c) { c.abort(); });
    setPaused(true);
  }
  function scheduleRetry() {
    cancel(retryTimer);
    if (!root.document) return; // the service worker relies on background sync instead
    retryTimer = later(function () { if (online()) sync(); }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 120000);
  }
  function resume() {
    cancel(retryTimer);
    retryDelay = 15000;
    return sync();
  }
  if (root.document && root.addEventListener) {
    root.addEventListener('offline', pause);
    root.addEventListener('online', function () { resume(); });
  }

  // Upload one queued visit, then its photos. Resolves to true when it is done
  // and can leave the phone. Rejects on a network or server problem, which
  // stops this round of syncing; everything stays queued for next time.
  function sendEntry(entry) {
    var step = Promise.resolve();
    if (!entry.sent) {
      step = timedFetch('/field/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry.data),
        credentials: 'same-origin',
      }, EVENT_TIMEOUT_MS).then(function (res) {
        if (res.status === 400) {
          // Retrying won't fix a bad entry. Park it and show the agent why.
          return res.json().catch(function () { return {}; }).then(function (body) {
            entry.status = 'error';
            entry.errors = body.errors || ['The server could not accept this visit.'];
            return saveProgress(entry).then(function () { throw { parked: true }; });
          });
        }
        if (res.status === 401) throw { signin: true }; // session expired: keep it queued
        if (!res.ok) throw new Error('Server ' + res.status);
        return res.json().then(function (body) {
          entry.sent = true;
          entry.conflict = !!(body.conflict || body.duplicateReview);
          if (body.eventId) entry.eventId = body.eventId;
          return saveProgress(entry);
        });
      });
    }
    return step.then(function () {
      var waiting = entry.photos.filter(function (p) { return !p.uploaded; });
      // One at a time: on slow 3G parallel uploads just compete for the same bandwidth.
      return waiting.reduce(function (chain, photo) {
        return chain.then(function () {
          return timedFetch('/field/api/events/' + entry.clientId + '/photos/' + photo.id, {
            method: 'PUT',
            headers: { 'Content-Type': photo.blob.type },
            body: photo.blob,
            credentials: 'same-origin',
          }, PHOTO_TIMEOUT_MS).then(function (res) {
            if (res.status === 400 || res.status === 409) {
              entry.status = 'error';
              entry.errors = ['A photo was not accepted. It remains on this phone; contact staff for help.'];
              return saveProgress(entry).then(function () { throw { parked: true }; });
            }
            if (res.status === 401) throw { signin: true };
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
    if (!online()) {
      // No signal: nothing is tried; it resumes on the "online" event.
      return all().then(function (entries) {
        if (entries.some(function (e) { return e.status !== 'error'; })) setPaused(true);
        return { sent: 0, ok: false, offline: true };
      });
    }
    running = all().then(function (entries) {
      var todo = entries.filter(function (e) { return e.status !== 'error'; });
      var sent = 0;
      return todo.reduce(function (chain, entry) {
        return chain.then(function () {
          return sendEntry(entry).then(function () { sent += 1; notify(); });
        });
      }, Promise.resolve()).then(function () {
        cancel(retryTimer);
        retryDelay = 15000;
        setPaused(false);
        return { sent: sent, ok: true };
      }, function (err) {
        notify();
        if (err && err.parked) return sync.continueAfterPark(sent);
        if (err && err.signin) { setPaused(false); return { sent: sent, ok: false, signin: true }; }
        // Lost signal, timed out or server down: pause, and try again soon.
        setPaused(true);
        scheduleRetry();
        return { sent: sent, ok: false, paused: true };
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
    return withStore('readonly', function (s) { return s.get(clientId); });
  }

  // ---------- Small facts (last sync time, etc.) ----------
  function setMeta(key, value) {
    return withTransaction([META], 'readwrite', function (tx) { tx.objectStore(META).put({ key: key, value: value }); });
  }
  function getMeta(key) {
    return withTransaction([META], 'readonly', function (tx) { return tx.objectStore(META).get(key); })
      .then(function (row) { return row ? row.value : null; });
  }

  // ---------- People, for searching with no signal ----------
  /** Replace the phone's copy of people with a fresh download. */
  function saveContacts(list, at) {
    return withTransaction([CONTACTS, META], 'readwrite', function (tx) {
      var store = tx.objectStore(CONTACTS);
      store.clear();
      (list || []).forEach(function (c) { store.put({ id: c.id, name: c.name }); });
      tx.objectStore(META).put({ key: 'contactsAt', value: at || new Date().toISOString() });
    });
  }
  function allContacts() {
    return withTransaction([CONTACTS], 'readonly', function (tx) { return tx.objectStore(CONTACTS).getAll(); })
      .then(function (rows) { return rows || []; });
  }
  /** Search by any part of the name. Works with no signal. */
  function searchContacts(q, limit) {
    var words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    return allContacts().then(function (rows) {
      if (!words.length) return [];
      return rows.filter(function (c) {
        var hay = c.name.toLowerCase();
        return words.every(function (w) { return hay.indexOf(w) !== -1; });
      }).slice(0, limit || 8);
    });
  }
  function downloadContacts() {
    return fetch('/field/api/contacts', { credentials: 'same-origin', cache: 'no-store' }).then(function (res) {
      if (res.status === 401) throw { signin: true };
      if (!res.ok) throw new Error('Contacts ' + res.status);
      return res.json();
    }).then(function (body) {
      return saveContacts(body.contacts, body.at).then(function () { return body.contacts.length; });
    });
  }

  function allEvents() {
    return withTransaction([EVENTS], 'readonly', function (tx) { return tx.objectStore(EVENTS).getAll(); });
  }
  function getEvent(eventId) {
    return withTransaction([EVENTS], 'readonly', function (tx) { return tx.objectStore(EVENTS).get(eventId); });
  }
  // Checks the shape of everything the server sends before it is trusted or stored.
  function downloadEvents() {
    return fetch('/field/api/events', { credentials: 'same-origin', cache: 'no-store' }).then(function (res) {
      if (res.status === 401) throw { signin: true };
      if (!res.ok) throw new Error('Events ' + res.status);
      return res.json();
    }).then(function (body) {
      if (!Array.isArray(body.events) || !Array.isArray(body.conflictedEventIds)) throw new Error('Invalid events');
      if (body.events.some(function (event) {
        return !event || typeof event.eventId !== 'string' || !Number.isSafeInteger(event.revision) ||
          event.revision < 1 || !event.summary || typeof event.summary !== 'object';
      })) throw new Error('Invalid event');
      return body.events;
    });
  }
  function downloadEvent(eventId) {
    return fetch('/field/api/events/' + encodeURIComponent(eventId), { credentials: 'same-origin', cache: 'no-store' })
      .then(function (res) {
        if (res.status === 401) throw { signin: true };
        if (!res.ok) throw new Error('Event ' + res.status);
        return res.json();
      }).then(function (body) {
        var event = body.event;
        if (!event || event.eventId !== eventId || !Number.isSafeInteger(event.revision) ||
            event.revision < 1 || !event.data || typeof event.data !== 'object') throw new Error('Invalid event');
        return withTransaction([EVENTS], 'readwrite', function (tx) {
          tx.objectStore(EVENTS).put(event);
        }).then(function () { return event; });
      });
  }
  // Asks the server, in batches of 100, which conflicts are still unresolved, then removes the receipts for the resolved ones.
  function clearResolvedConflicts() {
    return conflicts().then(function (rows) {
      var ids = rows.map(function (row) { return row.clientId; }).filter(function (id) {
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
      });
      function next() {
        var batch = ids.splice(0, 100);
        if (!batch.length) return Promise.resolve();
        return fetch('/field/api/conflicts/status', {
          method: 'POST', credentials: 'same-origin', cache: 'no-store',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientIds: batch }),
        }).then(function (res) {
          if (res.status === 401) throw { signin: true };
          if (!res.ok) throw new Error('Conflict status ' + res.status);
          return res.json();
        }).then(function (body) {
          if (!body || !Array.isArray(body.unresolved) || body.unresolved.some(function (id) { return batch.indexOf(id) === -1; })) {
            throw new Error('Invalid conflict status');
          }
          var unresolved = new Set(body.unresolved);
          return withTransaction([RECEIPTS], 'readwrite', function (tx) {
            var store = tx.objectStore(RECEIPTS);
            batch.forEach(function (id) {
              if (unresolved.has(id)) return;
              var current = store.get(id);
              current.onsuccess = function () { if (current.result && current.result.conflict) store.delete(id); };
            });
          });
        }).then(next);
      }
      return next();
    });
  }



  /**
   * The Sync button: upload everything waiting, then download people for
   * offline search. Never tries without a connection.
   * Resolves to { offline } or { sent, ok, signin, contacts }.
   */
  function fullSync() {
    if (root.navigator && root.navigator.onLine === false) return Promise.resolve({ offline: true });
    return sync().then(function (up) {
      if (up.signin) return up;
      return Promise.all([
        downloadContacts().then(function (n) { up.contacts = n; }, function (err) {
          if (err && err.signin) up.signin = true;
          up.contactsFailed = true;
        }),
        downloadEvents().then(function (events) { up.events = events; }, function (err) {
          if (err && err.signin) up.signin = true;
          up.eventsFailed = true;
        }),
        clearResolvedConflicts().catch(function (err) { if (err && err.signin) up.signin = true; }),
      ]).then(function () { return up; });
    }).then(function (r) {
      if (r.ok && !r.signin && !r.contactsFailed && !r.eventsFailed) return setMeta('lastSync', new Date().toISOString()).then(function () { return r; });
      return r;
    });
  }

  // The public API used by the field pages. `self` is the window in a page and the worker in sw.js.
  root.SRCAOutbox = {
    newId: newId, add: add, all: all, sync: sync, take: take, takeReceipts: takeReceipts, conflicts: conflicts, notify: notify,
    fullSync: fullSync, searchContacts: searchContacts, allContacts: allContacts, downloadContacts: downloadContacts,
    allEvents: allEvents, getEvent: getEvent, downloadEvent: downloadEvent,
    getMeta: getMeta, setMeta: setMeta,
    pause: pause, resume: resume, isPaused: function () { return paused; },
  };
})(self);
