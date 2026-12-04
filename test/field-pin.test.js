const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { create, verify } = require('../field/public/pin');
const ejs = require('ejs');
const display = require('../lib/display');

test('field home renders the local PIN data warning', async () => {
  const html = await ejs.renderFile('field/views/home.ejs', {
    title: 'Field home', agent: { email: 'agent@example.test', name: 'Field Agent', role: 'field' },
    display, tab: 'home', savedOk: false,
  });
  assert.match(html, /This PIN does not encrypt data stored on this device\./);
});

function page(storage, options = {}) {
  const elements = {};
  for (const id of ['pin-lock', 'field-content', 'pin-form', 'pin-input', 'pin-confirm', 'pin-confirm-field', 'pin-error', 'pin-submit', 'pin-title', 'pin-help', 'main']) {
    elements[id] = { hidden: false, value: '', dataset: {}, listeners: {}, focus() {}, addEventListener(type, fn) { this.listeners[type] = fn; } };
  }
  elements['pin-lock'].dataset.account = options.account || 'agent@example.test';
  elements['field-content'].hidden = true;
  const listeners = {};
  const window = {
    sessionStorage: options.session || store(),
    performance: { getEntriesByType: () => [{ type: options.navigation || 'reload' }] },
    setTimeout,
    opener: options.opener || null,
    document: { hidden: false, referrer: options.referrer ?? 'https://example.test/field/home', getElementById: (id) => elements[id], addEventListener(type, fn) { listeners[type] = fn; } },
    localStorage: storage,
    crypto: options.unsupported ? {} : webcrypto,
    location: { href: 'https://example.test/field/home' + (options.query || '') },
    history: { replaceState() {} },
    fetch: options.fetch || (async () => ({ ok: false })),
    addEventListener(type, fn) { listeners[type] = fn; },
  };
  vm.runInNewContext(fs.readFileSync('field/public/pin.js', 'utf8'), { window, URL, TextEncoder, Uint8Array });
  return { elements, listeners, window, submit: () => elements['pin-form'].listeners.submit({ preventDefault() {} }) };
}
function store() {
  const data = new Map();
  return { getItem: (key) => data.has(key) ? data.get(key) : null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) };
}

test('salted PIN hashes verify without storing the PIN', async () => {
  const first = await create(webcrypto, '123456');
  const second = await create(webcrypto, '123456');
  assert.deepEqual(Object.keys(JSON.parse(first)).sort(), ['hash', 'salt']);
  assert.notEqual(first, second);
  assert.equal(await verify(webcrypto, '123456', first), true);
  assert.equal(await verify(webcrypto, '654321', first), false);
  await assert.rejects(verify(webcrypto, '123456', '{}'));
});

test('PIN inputs remove non-digit characters', () => {
  const p = page(store());
  for (const id of ['pin-input', 'pin-confirm']) {
    const field = p.elements[id];
    field.value = '12a3 4-56x7890';
    field.listeners.input({ target: field });
    assert.equal(field.value, '1234567890');
  }
});

test('setup, reopen, wrong PIN, account change and unavailable crypto stay locked', async () => {
  const storage = store();
  let p = page(storage);
  p.elements['pin-input'].value = '123456';
  p.elements['pin-confirm'].value = '123456';
  await p.submit();
  assert.equal(p.elements['field-content'].hidden, false);
  p = page(storage);
  p.elements['pin-input'].value = '654321';
  await p.submit();
  assert.equal(p.elements['field-content'].hidden, true);
  p.elements['pin-input'].value = '123456';
  await p.submit();
  assert.equal(p.elements['field-content'].hidden, false);
  const session = store();
  let navigation = page(storage, { session });
  navigation.elements['pin-input'].value = '123456';
  await navigation.submit();
  navigation = page(storage, { session, navigation: 'navigate' });
  assert.equal(navigation.elements['field-content'].hidden, false);
  // A refresh in the same tab stays unlocked.
  const reloaded = page(storage, { session, navigation: 'reload' });
  assert.equal(reloaded.elements['field-content'].hidden, false);
  // Opened by another window: locked even if the marker was copied.
  const opened = page(storage, { session, opener: {} });
  assert.equal(opened.elements['field-content'].hidden, true);
  const again = page(storage, { session });
  again.elements['pin-input'].value = '123456';
  await again.submit();
  // A quick trip away (camera or photo picker) keeps it unlocked.
  again.window.document.hidden = true;
  again.listeners.visibilitychange();
  again.window.document.hidden = false;
  again.listeners.visibilitychange();
  assert.equal(again.elements['field-content'].hidden, false);
  again.listeners.pageshow({ persisted: true });
  assert.equal(again.elements['field-content'].hidden, false);
  // Away longer than 15 minutes: locked, and a refresh stays locked.
  again.window.document.hidden = true;
  again.listeners.visibilitychange();
  session.setItem('srca-field-pin-away', String(Date.now() - 16 * 60 * 1000));
  again.window.document.hidden = false;
  again.listeners.visibilitychange();
  assert.equal(again.elements['field-content'].hidden, true);
  assert.equal(page(storage, { session }).elements['field-content'].hidden, true);
  navigation = again;
  storage.setItem('srca-field-pin-account', 'other@example.test');
  p.listeners.storage({ key: 'srca-field-pin-account' });
  assert.equal(p.elements['field-content'].hidden, true);
  p.elements['pin-input'].value = '123456';
  await p.submit();
  assert.equal(p.elements['field-content'].hidden, true);
  p = page(storage, { unsupported: true });
  assert.equal(p.elements['field-content'].hidden, true);
  assert.equal(p.elements['pin-submit'].disabled, true);
  assert.equal(p.elements['pin-error'].hidden, false);
});

test('reset requires successful one-shot authorization and preserves old PIN otherwise', async () => {
  const storage = store();
  const key = 'srca-field-pin:agent@example.test';
  const old = await create(webcrypto, '123456');
  storage.setItem(key, old);
  let p = page(storage, { query: '?pin_reset=1', fetch: async () => ({ ok: false }) });
  await new Promise(setImmediate);
  p.elements['pin-input'].value = '999999';
  p.elements['pin-confirm'].value = '999999';
  await p.submit();
  assert.equal(storage.getItem(key), old);
  p = page(storage, { query: '?pin_reset=1', fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }) });
  await new Promise(setImmediate);
  p.elements['pin-input'].value = '999999';
  p.elements['pin-confirm'].value = '999999';
  await p.submit();
  assert.equal(await verify(webcrypto, '999999', storage.getItem(key)), true);
});
