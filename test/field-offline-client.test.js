const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function offlineClient(fetch) {
  const stores = new Map([
    ['outbox', new Map()], ['receipts', new Map()], ['contacts', new Map()], ['meta', new Map()], ['events', new Map()],
  ]);
  const keys = { outbox: 'clientId', receipts: 'clientId', contacts: 'id', meta: 'key', events: 'eventId' };
  const db = {
    createObjectStore(name) { stores.set(name, new Map()); },
    transaction() {
      const tx = { pending: 0 };
      function request(fn) {
        const req = {};
        tx.pending++;
        setImmediate(() => {
          req.result = fn();
          if (req.onsuccess) req.onsuccess();
          if (!--tx.pending) setImmediate(() => { if (!tx.pending && tx.oncomplete) tx.oncomplete(); });
        });
        return req;
      }
      tx.objectStore = (name) => {
        const store = stores.get(name);
        return {
          put: (row) => request(() => { store.set(row[keys[name]], structuredClone(row)); }),
          get: (key) => request(() => structuredClone(store.get(key))),
          getAll: () => request(() => [...store.values()].map((row) => structuredClone(row))),
          delete: (key) => request(() => store.delete(key)),
          clear: () => request(() => store.clear()),
          openCursor: () => {
            const rows = [...store.values()];
            let index = 0;
            const cursorRequest = {};
            function advance() {
              setImmediate(() => {
                const value = rows[index++];
                cursorRequest.result = value ? {
                  value,
                  update(row) { store.set(row[keys[name]], structuredClone(row)); },
                  continue: advance,
                } : null;
                if (cursorRequest.onsuccess) cursorRequest.onsuccess();
              });
            }
            advance();
            return cursorRequest;
          },
        };
      };
      setImmediate(() => { if (!tx.pending && tx.oncomplete) tx.oncomplete(); });
      return tx;
    },
    close() {},
  };
  const indexedDB = { open(name, version) {
    assert.equal(version, 5);
    const req = { result: db, transaction: db.transaction() };
    setImmediate(() => { req.onupgradeneeded({ oldVersion: 4 }); setImmediate(() => req.onsuccess()); });
    return req;
  } };
  const self = { navigator: { onLine: true }, crypto: require('node:crypto').webcrypto };
  vm.runInNewContext(fs.readFileSync('field/public/outbox.js', 'utf8'), { self, indexedDB, fetch, Uint8Array, Date, Promise, Set });
  return { api: self.SRCAOutbox, stores };
}

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test('upgrade preserves queued photos and conflict survives retries', async () => {
  let photoStatus = 503;
  const { api, stores } = offlineClient(async (url, opts) => {
    if (url === '/field/api/events' && opts.method === 'POST') return response({ eventId: 'event-1', conflict: true });
    if (url.includes('/photos/')) return response({}, photoStatus);
    if (url === '/field/api/contacts') return response({ contacts: [] });
    throw new Error('Unexpected request: ' + url);
  });
  stores.get('outbox').set('legacy', { clientId: 'legacy', data: { clientId: 'legacy', eventId: 'event-1' }, photos: [{ id: 'photo', blob: new Blob(['photo'], { type: 'image/jpeg' }), uploaded: false }], status: 'waiting', sent: false, createdAt: '2020' });
  await api.fullSync();
  let pending = await api.all();
  assert.equal(pending[0].conflict, true);
  assert.equal(await pending[0].photos[0].blob.text(), 'photo');
  photoStatus = 200;
  await api.fullSync();
  assert.equal((await api.all()).length, 0);
  assert.equal((await api.conflicts())[0].eventId, 'event-1');
  assert.equal((await api.takeReceipts()).length, 0);
});

test('upgrade removes shared copies and private contact fields without touching queue', async () => {
  const requests = [];
  const { api, stores } = offlineClient(async (url) => {
    requests.push(url);
    return response({ contacts: [{ id: 2, name: 'New Name', place: 'Private village', phone: '123' }] });
  });
  stores.get('events').set('shared', { eventId: 'shared', data: { note: 'Private' } });
  stores.get('contacts').set(1, { id: 1, name: 'Old Name', place: 'Private village', notes: 'Private' });
  stores.get('outbox').set('pending', { clientId: 'pending', data: { note: 'Keep' }, photos: [], status: 'error', createdAt: '2020' });
  await api.all();
  assert.equal(stores.get('events').size, 0);
  assert.deepEqual(stores.get('contacts').get(1), { id: 1, name: 'Old Name' });
  assert.equal(stores.get('outbox').get('pending').data.note, 'Keep');
  await api.fullSync();
  assert.deepEqual(requests, ['/field/api/contacts', '/field/api/events']);
  assert.deepEqual(stores.get('contacts').get(2), { id: 2, name: 'New Name' });
  assert.equal((await api.searchContacts('village')).length, 0);
});


test('possible duplicate remains visible until human review is resolved', async () => {
  const clientId = '00000000-0000-4000-8000-000000000003';
  let resolved = false;
  const { api } = offlineClient(async (url) => {
    if (url === '/field/api/events') return response({ eventId: clientId, duplicateReview: true });
    if (url === '/field/api/contacts') return response({ contacts: [] });
    if (url === '/field/api/conflicts/status') return response({ unresolved: resolved ? [] : [clientId] });
    throw new Error(url);
  });
  await api.add({ clientId, date: '2025-01-01' }, []);
  await api.fullSync();
  assert.equal((await api.conflicts())[0].clientId, clientId);
  resolved = true;
  await api.fullSync();
  assert.equal((await api.conflicts()).length, 0);
});
test('conflict status retains unresolved and failed checks, and clears only resolved receipts', async () => {
  const first = '00000000-0000-4000-8000-000000000001';
  const second = '00000000-0000-4000-8000-000000000002';
  let status = 503;
  const { api, stores } = offlineClient(async (url, opts) => {
    if (url === '/field/api/contacts') return response({ contacts: [] });
    assert.equal(url, '/field/api/conflicts/status');
    assert.deepEqual(JSON.parse(opts.body).clientIds.sort(), [first, second]);
    return response({ unresolved: [second] }, status);
  });
  stores.get('receipts').set(first, { clientId: first, conflict: true });
  stores.get('receipts').set(second, { clientId: second, conflict: true });
  await api.fullSync();
  assert.equal((await api.conflicts()).length, 2);
  status = 200;
  await api.fullSync();
  assert.deepEqual([...stores.get('receipts').keys()], [second]);
});

test('rejected photo stays on the phone for recovery', async () => {
  const { api } = offlineClient(async (url, opts) => {
    if (url === '/field/api/events' && opts.method === 'POST') return response({ eventId: 'event-2', conflict: false });
    if (url.includes('/photos/')) return response({}, 400);
    throw new Error(url);
  });
  await api.add({ clientId: 'event-2', date: '2020-01-01' }, [{ id: 'photo', blob: new Blob(['keep']) }]);
  await api.sync();
  const [entry] = await api.all();
  assert.equal(entry.status, 'error');
  assert.equal(entry.sent, true);
  assert.equal(await entry.photos[0].blob.text(), 'keep');
});

test('photo ID conflict keeps the photo for staff recovery', async () => {
  const { api } = offlineClient(async (url) => url.includes('/photos/') ? response({}, 409) : response({ eventId: 'event-3' }));
  await api.add({ clientId: 'event-3', date: '2020-01-01' }, [{ id: 'photo', blob: new Blob(['keep']) }]);
  await api.sync();
  const [entry] = await api.all();
  assert.equal(entry.status, 'error');
  assert.equal(await entry.photos[0].blob.text(), 'keep');
});

test('late upload cannot overwrite or remove a replacement queue item', async () => {
  let release;
  let started;
  const waiting = new Promise((resolve) => { started = resolve; });
  const { api } = offlineClient(async () => {
    started();
    return new Promise((resolve) => { release = resolve; });
  });
  await api.add({ clientId: 'same', note: 'old' }, []);
  const sync = api.sync();
  await waiting;
  await api.add({ clientId: 'same', note: 'corrected' }, []);
  release(response({ eventId: 'same' }));
  await sync;
  const [entry] = await api.all();
  assert.equal(entry.data.note, 'corrected');
  assert.equal(entry.sent, false);
});
test('shared event downloads keep the previous copy when fetch fails', async () => {
  const old = { eventId: 'event-1', revision: 1, data: { eventType: 'home_checkin', note: 'Saved' } };
  let fail = true;
  const { api, stores } = offlineClient(async (url) => {
    if (url === '/field/api/events/event-1') return fail
      ? response({ error: 'unavailable' }, 503)
      : response({ event: { eventId: 'event-1', revision: 2, data: { eventType: 'home_checkin', note: 'Updated' } } });
    throw new Error(url);
  });
  stores.get('events').set(old.eventId, old);
  await assert.rejects(api.downloadEvent(old.eventId));
  assert.deepEqual(stores.get('events').get(old.eventId), old);
  fail = false;
  const event = await api.downloadEvent(old.eventId);
  assert.equal(event.revision, 2);
  assert.equal((await api.getEvent(old.eventId)).data.note, 'Updated');
});

test('sync metadata remains readable after saving', async () => {
  const { api } = offlineClient(async (url) => {
    if (url === '/field/api/contacts') return response({ contacts: [], at: '2025-12-03T00:00:00.000Z' });
    throw new Error('Unexpected request: ' + url);
  });
  await api.setMeta('lastSync', '2025-12-03T01:00:00.000Z');
  await api.downloadContacts();
  assert.equal(await api.getMeta('lastSync'), '2025-12-03T01:00:00.000Z');
  assert.equal(await api.getMeta('contactsAt'), '2025-12-03T00:00:00.000Z');
});
