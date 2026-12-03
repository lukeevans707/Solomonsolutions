const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../public/js/site-text.js'), 'utf8');

function page(storage, fetchImpl = async () => ({ ok: true, json: async () => ({}) })) {
  const element = (text = '', key = '') => ({
    textContent: text, dataset: key ? { siteText: key } : {}, attributes: {}, handlers: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, handler) { this.handlers[name] = handler; },
    focus() {}, showModal() {}, close() {}, removeAttribute() {},
  });
  const main = element('Original', 'link.contact');
  const footer = element('Contact us', 'link.contact');
  const header = element('Navigation', 'link.contact');
  const ids = {};
  for (const id of ['site-text-toolbar', 'site-text-status', 'site-text-save', 'site-text-dialog', 'site-text-input', 'site-text-error', 'site-text-cancel', 'site-text-form', 'site-image-dialog', 'site-image-picker', 'site-image-default', 'site-image-cancel']) ids[id] = element();
  ids['site-text-toolbar'].dataset.token = 'token';
  ids['site-text-save'].dataset.available = 'true';
  const exit = element();
  const document = {
    getElementById: (id) => ids[id],
    querySelector: () => exit,
    querySelectorAll(selector) {
      if (selector === '#main [data-site-text]') return [main];
      if (selector === '[data-site-text]') return [header, main, footer];
      return [];
    },
  };
  const sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const windowHandlers = {};
  const window = { addEventListener(name, handler) { windowHandlers[name] = handler; }, confirm: () => true };
  const location = { href: 'https://example.test/', origin: 'https://example.test', reload() {} };
  vm.runInNewContext(script, { document, sessionStorage, window, location, URL, fetch: (...args) => fetchImpl(...args) });
  return { main, footer, header, ids, windowHandlers, location };
}

test('website editing changes and previews main text only across pages', () => {
  const storage = new Map();
  const first = page(storage);
  assert.equal(first.footer.handlers.click, undefined);
  assert.equal(first.header.handlers.click, undefined);
  first.main.handlers.click({ preventDefault() {} });
  first.ids['site-text-input'].value = 'Updated';
  first.ids['site-text-form'].handlers.submit({ preventDefault() {} });
  assert.equal(first.main.textContent, 'Updated');
  assert.equal(first.footer.textContent, 'Contact us');
  assert.equal(first.header.textContent, 'Navigation');
  const next = page(storage);
  assert.equal(next.main.textContent, 'Updated');
  assert.equal(next.footer.textContent, 'Contact us');
  assert.equal(next.header.textContent, 'Navigation');
  assert.equal(next.footer.attributes.role, undefined);
  assert.equal(next.header.attributes.role, undefined);
});
test('beforeunload warns only for in-flight or unsafe pending changes', async () => {
  let finishRequest;
  const request = new Promise((resolve) => { finishRequest = resolve; });
  const editor = page(new Map(), () => request);
  editor.main.handlers.click({ preventDefault() {} });
  editor.ids['site-text-input'].value = 'Updated';
  editor.ids['site-text-form'].handlers.submit({ preventDefault() {} });

  const event = () => ({ prevented: false, preventDefault() { this.prevented = true; } });
  const safelyStored = event();
  editor.windowHandlers.beforeunload(safelyStored);
  assert.equal(safelyStored.prevented, false);

  const saving = editor.ids['site-text-save'].handlers.click();
  const inFlight = event();
  editor.windowHandlers.beforeunload(inFlight);
  assert.equal(inFlight.prevented, true);
  assert.equal(inFlight.returnValue, '');

  finishRequest({ ok: true, json: async () => ({ ok: true }) });
  await saving;
  const afterSave = event();
  editor.windowHandlers.beforeunload(afterSave);
  assert.equal(afterSave.prevented, false);

  const unavailableStorage = new Map();
  unavailableStorage.set = () => { throw new Error('Storage unavailable'); };
  const unavailable = page(unavailableStorage);
  unavailable.main.handlers.click({ preventDefault() {} });
  unavailable.ids['site-text-input'].value = 'Updated';
  unavailable.ids['site-text-form'].handlers.submit({ preventDefault() {} });
  const storageUnavailable = event();
  unavailable.windowHandlers.beforeunload(storageUnavailable);
  assert.equal(storageUnavailable.prevented, true);
  assert.equal(storageUnavailable.returnValue, '');
});
