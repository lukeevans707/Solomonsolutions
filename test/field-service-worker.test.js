const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('field worker activation removes only old field caches', async () => {
  const handlers = {};
  const deleted = [];
  let claimed = false;
  const self = {
    addEventListener: (name, handler) => { handlers[name] = handler; },
    clients: { claim: async () => { claimed = true; } },
  };
  let current;
  const caches = {
    keys: async () => ['srca-field-obsolete', current, 'other-app'],
    delete: async (name) => { deleted.push(name); },
  };
  const worker = { self, caches, importScripts() {} };
  vm.runInNewContext(fs.readFileSync('field/public/sw.js', 'utf8'), worker);
  current = worker.VERSION;
  const bottom = fs.readFileSync('field/views/partials/bottom.ejs', 'utf8');
  assert.match(bottom, new RegExp(`fieldScriptVersion = "${worker.VERSION}"`));
  let activation;
  handlers.activate({ waitUntil: (promise) => { activation = promise; } });
  await activation;
  assert.deepEqual(deleted, ['srca-field-obsolete']);
  assert.equal(claimed, true);
});

test('field page cache follows the authenticated account and never falls back after sign-in', async () => {
  const handlers = {};
  const data = new Map();
  const cache = {
    match: async (key) => data.get(key)?.clone(),
    put: async (key, value) => { data.set(key, value.clone()); },
    delete: async (key) => data.delete(key),
  };
  const worker = {
    self: { location: { origin: 'https://example.test' }, addEventListener: (name, fn) => { handlers[name] = fn; } },
    caches: { open: async () => cache }, importScripts() {}, Response, URL, setTimeout,
    fetch: async () => { throw new Error('offline'); },
  };
  vm.runInNewContext(fs.readFileSync('field/public/sw.js', 'utf8'), worker);
  await worker.useAccount('first@example.test', worker.accountGeneration, '/field/home', new Response('First account'));
  await worker.useAccount('first@example.test', worker.accountGeneration, '/field/sync', new Response('First sync'));
  let navigation;
  const navigate = (url) => {
    handlers.fetch({ request: { method: 'GET', mode: 'navigate', url }, respondWith: (promise) => { navigation = promise; } });
    return navigation;
  };
  assert.equal(await (await navigate('https://example.test/field/home')).text(), 'First account');
  await assert.rejects(navigate('https://example.test/field/home?field_auth=1'), /offline/);
  await assert.rejects(navigate('https://example.test/field/home?pin_reset_failed=1'), /offline/);
  const staleGeneration = worker.accountGeneration;
  await worker.useAccount('second@example.test', worker.accountGeneration, '/field/home', new Response('Second account'));
  assert.equal(data.has('/field/sync'), false);
  assert.equal(await worker.useAccount('first@example.test', staleGeneration, '/field/home', new Response('Stale')), false);
  assert.equal(await data.get('/field/home').text(), 'Second account');
  await worker.useAccount('', worker.accountGeneration);
  assert.equal(data.has('/field/home'), false);
  assert.equal(await worker.pageFromCache({ url: 'https://example.test/field/login' }), null);
});
