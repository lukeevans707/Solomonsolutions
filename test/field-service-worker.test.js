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
  let activation;
  handlers.activate({ waitUntil: (promise) => { activation = promise; } });
  await activation;
  assert.deepEqual(deleted, ['srca-field-obsolete']);
  assert.equal(claimed, true);
});
