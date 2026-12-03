const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('event cannot save while selected photos are being processed', async () => {
  const nodes = {};
  function node() {
    return {
      listeners: {}, value: '', hidden: false, disabled: false, files: [],
      addEventListener(name, fn) { this.listeners[name] = fn; },
      querySelector() { return null; }, querySelectorAll() { return []; },
      append() {}, appendChild() {}, setAttribute() {}, focus() {},
    };
  }
  const get = (id) => nodes[id] || (nodes[id] = node());
  const form = get('event-form');
  let image;
  let encode;
  let saved = false;
  const values = { date: '2025-01-02', photoConsent: 'true', consentBy: 'Person', consentDate: '2025-01-02', includesChild: 'yes' };
  const type = { value: 'home_checkin', getAttribute: () => '', parentNode: { textContent: 'Home check-in' } };
  form.querySelector = (selector) => selector === 'input[name="eventType"]:checked' ? type : null;
  const outbox = { newId: () => 'id', allContacts: async () => [], add: () => { saved = true; return Promise.resolve(); } };
  const document = {
    getElementById: get,
    createElement(tag) {
      if (tag === 'canvas') return { getContext: () => ({ drawImage() {} }), toBlob: (fn) => { encode = fn; } };
      return node();
    },
  };
  const window = { indexedDB: {}, SRCAOutbox: outbox, Blob, isSecureContext: true };
  const context = {
    window, document, navigator: { onLine: false }, SRCAOutbox: outbox,
    location: { search: '', assign() {} }, URLSearchParams, Date, Promise, Blob,
    FormData: function () { this.get = (key) => values[key] || null; },
    URL: { createObjectURL: () => 'blob:photo', revokeObjectURL() {} },
    Image: function () { image = this; this.naturalWidth = 100; this.naturalHeight = 100; },
    setTimeout, clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync('field/public/event.js', 'utf8'), context);
  get('photos').files = [{}];
  get('photos').listeners.change();
  assert.equal(get('save-btn').disabled, true);
  form.listeners.submit({ preventDefault() {} });
  assert.equal(saved, false);
  await Promise.resolve();
  image.onload();
  encode(new Blob(['image'], { type: 'image/webp' }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(get('save-btn').disabled, false);
  assert.equal(get('photos').disabled, false);
  form.listeners.submit({ preventDefault() {} });
  assert.equal(saved, false, 'child photo requires guardian consent');
  values.guardianConsent = 'true';
  values.consentDate = '';
  form.listeners.submit({ preventDefault() {} });
  assert.equal(saved, false, 'photo consent requires a date');
  values.consentDate = '2025-01-02';
  form.listeners.submit({ preventDefault() {} });
  assert.equal(saved, true);
});

test('editing a selected shared event submits its loaded revision', async () => {
  const nodes = {};
  function node() {
    return { listeners: {}, value: '', hidden: false, disabled: false, files: [], addEventListener(name, fn) { this.listeners[name] = fn; }, querySelector() { return null; }, querySelectorAll() { return []; }, append() {}, appendChild() {}, setAttribute() {}, focus() {} };
  }
  const get = (id) => nodes[id] || (nodes[id] = node());
  const form = get('event-form');
  const values = { date: '2025-01-02' };
  const type = { value: 'home_checkin', getAttribute: () => '', parentNode: { textContent: 'Home check-in' }, addEventListener() {} };
  let submitted;
  form.elements = Object.fromEntries(['date', 'site', 'note', 'lat', 'lng', 'consentBy', 'consentDate', 'photoConsent', 'guardianConsent', 'includesChild'].map((key) => [key, node()]));
  form.querySelector = (selector) => selector === 'input[name="eventType"]:checked' ? type : null;
  form.querySelectorAll = (selector) => selector === 'input[name="eventType"]' ? [type] : [];
  const response = { eventId: 'event-1', revision: 4, data: { eventType: 'home_checkin', date: values.date, answers: {}, contactIds: [] } };
  let savedCopy;
  const outbox = {
    newId: () => 'new-client-id',
    allContacts: async () => [],
    downloadEvent: async () => { savedCopy = response; return savedCopy; },
    getEvent: async () => savedCopy,
    add: (data) => { submitted = data; return Promise.resolve(); },
  };
  const event = await outbox.downloadEvent('event-1');
  const document = { getElementById: get, createElement: () => node() };
  const window = { indexedDB: {}, SRCAOutbox: outbox, Blob, isSecureContext: true };
  const context = {
    window, document, navigator: { onLine: false }, SRCAOutbox: outbox,
    location: { search: '?edit=event-1', assign() {} }, URLSearchParams, Date, Promise, Blob,
    FormData: function () { this.get = (key) => values[key] || null; },
    URL: { createObjectURL: () => 'blob:photo', revokeObjectURL() {} }, setTimeout, clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync('field/public/event.js', 'utf8'), context);
  await new Promise((resolve) => setImmediate(resolve));
  form.listeners.submit({ preventDefault() {} });
  assert.equal(submitted.eventId, event.eventId);
  assert.equal(submitted.baseRevision, event.revision);
});
