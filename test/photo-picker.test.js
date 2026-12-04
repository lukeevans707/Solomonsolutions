const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

test('dropping photos checks size, shows progress and prevents duplicate uploads', () => {
  const node = () => ({ listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; } });
  const input = Object.assign(node(), { files: [], setCustomValidity(value) { this.error = value; } });
  const drop = Object.assign(node(), { classList: { add() {}, remove() {} } });
  const button = node(), progress = node(), status = node();
  const form = Object.assign(node(), {
    action: '/admin/photos/upload',
    querySelector(selector) { return { 'input[type=file]': input, '.photo-drop': drop, 'button[type=submit]': button, '.photo-progress': progress, '.photo-upload-status': status }[selector]; },
    reportValidity() { return !input.error; },
  });
  const document = { addEventListener() {}, querySelector: () => form, getElementById: () => null, querySelectorAll: () => [] };
  const window = { parent: {}, location: { assign() {} } };
  let request;
  class XMLHttpRequest {
    constructor() { request = this; this.listeners = {}; this.upload = node(); }
    open() {}
    addEventListener(name, fn) { this.listeners[name] = fn; }
    send() { this.sent = true; }
  }
  vm.runInNewContext(readFileSync('public/js/photo-picker.js', 'utf8'), { document, window, XMLHttpRequest, FormData: class {} });
  const dropFile = (size) => drop.listeners.drop({ preventDefault() {}, dataTransfer: { files: [{ size }] } });
  dropFile(3 * 1024 * 1024 + 1);
  assert.match(status.textContent, /3 MB/);
  form.listeners.submit({ preventDefault() {} });
  assert.equal(request, undefined);
  dropFile(100);
  form.listeners.submit({ preventDefault() {} });
  assert.equal(button.disabled, true);
  assert.equal(input.disabled, true);
  assert.equal(progress.hidden, false);
  request.upload.listeners.progress({ lengthComputable: true, loaded: 50, total: 100 });
  assert.equal(progress.value, 50);
  const first = request;
  form.listeners.submit({ preventDefault() {} });
  assert.equal(request, first);
  request.listeners.error();
  assert.equal(button.disabled, false);
  assert.match(status.textContent, /connection/);
});
