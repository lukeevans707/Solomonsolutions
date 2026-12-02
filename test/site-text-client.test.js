const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../public/js/site-text.js'), 'utf8');

function page(storage) {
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
  const window = { addEventListener() {}, confirm: () => true };
  vm.runInNewContext(script, { document, sessionStorage, window, location: { href: 'https://example.test/', origin: 'https://example.test' }, URL });
  return { main, footer, header, ids };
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
