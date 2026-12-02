const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function offlineClient(fetch) {
  const stores = new Map([
    ['outbox', new Map()], ['receipts', new Map()], ['contacts', new Map()], ['meta', new Map()],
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
        };
      };
      setImmediate(() => { if (!tx.pending && tx.oncomplete) tx.oncomplete(); });
      return tx;
    },
    close() {},
  };
  const indexedDB = { open(name, version) {
    assert.equal(version, 4);
    const req = { result: db };
    setImmediate(() => { req.onupgradeneeded({ oldVersion: 3 }); req.onsuccess(); });
    return req;
  } };
  const self = { navigator: { onLine: true }, crypto: require('node:crypto').webcrypto };
  vm.runInNewContext(fs.readFileSync('field/public/outbox.js', 'utf8'), { self, indexedDB, fetch, Uint8Array, Date, Promise, Set });
  return { api: self.SRCAOutbox, stores };
}

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test('upgrade preserves queued photos; conflict survives retry and clears after resolution', async () => {
  let photoStatus = 503;
  let resolved = false;
  const event = { eventId: 'event-1', revision: 2, summary: { site: 'Village' } };
  const { api, stores } = offlineClient(async (url, opts) => {
    if (url === '/field/api/events' && opts.method === 'POST') return response({ eventId: 'event-1', conflict: true });
    if (url.includes('/photos/')) return response({}, photoStatus);
    if (url === '/field/api/contacts') return response({ contacts: [] });
    if (url === '/field/api/events') return response({ events: resolved ? [event] : [], conflictedEventIds: resolved ? [] : ['event-1'] });
    throw new Error(url);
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
  resolved = true;
  await api.fullSync();
  assert.equal((await api.conflicts()).length, 0);
});

test('only selected events are saved and failed downloads retain saved copies', async () => {
  let fail = false;
  const requests = [];
  const { api } = offlineClient(async (url) => {
    requests.push(url);
    if (url === '/field/api/contacts') return response({ contacts: [] });
    if (fail) throw new Error('offline');
    if (url === '/field/api/events/event-1') return response({ event: { eventId: 'event-1', revision: 1, data: { note: 'private' } } });
    return response({ events: [
      { eventId: 'event-1', revision: 1, summary: {} },
      { eventId: 'event-2', revision: 1, summary: {} },
    ], conflictedEventIds: [] });
  });
  const result = await api.fullSync();
  assert.equal(result.events.length, 2);
  assert.equal((await api.allEvents()).length, 0);
  assert.equal(requests.includes('/field/api/events/event-1'), false);
  await api.downloadEvent('event-1');
  assert.equal((await api.getEvent('event-1')).data.note, 'private');
  assert.equal(await api.getEvent('event-2'), undefined);
  fail = true;
  await assert.rejects(api.downloadEvent('event-1'));
  assert.equal((await api.fullSync()).eventsFailed, true);
  assert.equal((await api.getEvent('event-1')).revision, 1);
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
