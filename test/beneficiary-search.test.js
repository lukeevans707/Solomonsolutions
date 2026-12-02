const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../public/js/beneficiary-search.js'), 'utf8');

function page(initial = 'https://example.test/admin/contacts?page=3') {
  const timers = new Map();
  let nextTimer = 0;
  const requests = [];
  const events = {};
  const history = [];
  const control = (value = '') => ({
    value, handlers: {},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    emit(type, event = {}) { this.handlers[type](event); },
  });
  const elements = { q: control(), seen: control(), village: control(), sort: control() };
  const form = { action: 'https://example.test/admin/contacts', elements };
  const results = {
    childNodes: ['initial'], attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    replaceChildren(...children) { this.childNodes = children; },
  };
  const status = { textContent: '', className: 'sr-only' };
  const location = { href: initial, reload() { location.reloaded = true; } };
  const window = {
    location,
    history: {
      pushState(state, title, url) { history.push(['push', String(url)]); location.href = String(url); },
      replaceState(state, title, url) { history.push(['replace', String(url)]); location.href = String(url); },
    },
    addEventListener(type, handler) { events[type] = handler; },
  };
  const document = { getElementById(id) {
    return { 'beneficiary-filters': form, 'beneficiary-results': results, 'beneficiary-search-status': status }[id];
  } };
  class DOMParser {
    parseFromString(body) {
      const parsed = JSON.parse(body);
      const updated = parsed.missing ? null : {
        childNodes: parsed.nodes,
        querySelector() { return { textContent: parsed.summary }; },
      };
      return { getElementById() { return updated; } };
    }
  }
  function fetch(url, options) {
    return new Promise((resolve, reject) => requests.push({ url: new URL(url), options, resolve, reject }));
  }
  vm.runInNewContext(script, {
    document, window, URL, DOMParser, fetch, AbortController,
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  });
  function tick() {
    const pending = [...timers.values()];
    timers.clear();
    pending.forEach(({ fn }) => fn());
  }
  return { elements, results, status, requests, timers, history, events, location, tick };
}

function respond(request, nodes, summary = 'Showing 1–1 of 1 beneficiaries') {
  request.resolve({ ok: true, redirected: false, text: async () => JSON.stringify({ nodes, summary }) });
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('debounces input, requests the server with filters and resets pagination', async () => {
  const p = page();
  Object.assign(p.elements.seen, { value: 'yes' });
  Object.assign(p.elements.village, { value: 'Auki' });
  Object.assign(p.elements.sort, { value: 'events' });
  p.elements.q.value = 'A';
  p.elements.q.emit('input');
  p.elements.q.value = 'Alice';
  p.elements.q.selectionStart = 2;
  p.elements.q.emit('input');
  assert.equal(p.requests.length, 0);
  assert.equal(p.timers.size, 1);
  assert.equal([...p.timers.values()][0].delay, 300);
  p.tick();
  assert.equal(p.requests.length, 1);
  const request = p.requests[0];
  assert.equal(request.url.searchParams.get('q'), 'Alice');
  assert.equal(request.url.searchParams.get('seen'), 'yes');
  assert.equal(request.url.searchParams.get('village'), 'Auki');
  assert.equal(request.url.searchParams.get('sort'), 'events');
  assert.equal(request.url.searchParams.has('page'), false);
  // The matching row was not in the initial page; the server returns it here.
  respond(request, ['Alice from server', 'server next page link'], 'Showing 1–25 of 30 beneficiaries');
  await settle();
  assert.deepEqual(p.results.childNodes, ['Alice from server', 'server next page link']);
  assert.equal(p.status.textContent, 'Showing 1–25 of 30 beneficiaries');
  assert.equal(p.elements.q.value, 'Alice');
  assert.equal(p.elements.q.selectionStart, 2);
  assert.equal(p.history[0][0], 'push');
});

test('clearing search fetches the first filtered page and replaces search history', async () => {
  const p = page('https://example.test/admin/contacts?seen=no');
  p.elements.seen.value = 'no';
  p.elements.q.value = 'Jane';
  p.elements.q.emit('input');
  p.tick();
  respond(p.requests[0], ['Jane']);
  await settle();
  p.elements.q.value = '';
  p.elements.q.emit('input');
  p.tick();
  assert.equal(p.requests[1].url.searchParams.has('q'), false);
  assert.equal(p.requests[1].url.searchParams.get('seen'), 'no');
  respond(p.requests[1], ['first filtered server page']);
  await settle();
  assert.deepEqual(p.results.childNodes, ['first filtered server page']);
  assert.deepEqual(p.history.map(([action]) => action), ['push', 'replace']);
  p.events.popstate();
  assert.equal(p.location.reloaded, true);
});

test('stale responses cannot overwrite newer results, even if abort is ignored', async () => {
  const p = page();
  p.elements.q.value = 'old';
  p.elements.q.emit('input');
  p.tick();
  p.elements.q.value = 'new';
  p.elements.q.emit('input');
  assert.equal(p.requests[0].options.signal.aborted, true);
  p.tick();
  respond(p.requests[1], ['new result']);
  await settle();
  respond(p.requests[0], ['old result']);
  await settle();
  assert.deepEqual(p.results.childNodes, ['new result']);
  assert.equal(p.history.length, 1);
});

test('filter changes update the server query and failures leave Apply available', async () => {
  const p = page();
  p.elements.q.value = 'Mae';
  p.elements.village.value = 'Honiara';
  p.elements.village.emit('change');
  p.tick();
  assert.equal(p.requests[0].url.searchParams.get('q'), 'Mae');
  assert.equal(p.requests[0].url.searchParams.get('village'), 'Honiara');
  p.requests[0].reject(new Error('offline'));
  await settle();
  assert.deepEqual(p.results.childNodes, ['initial']);
  assert.equal(p.status.textContent, 'Search could not update. Press Apply to try again.');
  assert.equal(p.status.className, 'hint');
  assert.equal(p.results.attributes['aria-busy'], undefined);
});

test('composition waits until the completed text is available', () => {
  const p = page();
  p.elements.q.emit('compositionstart');
  p.elements.q.emit('input', { isComposing: true });
  assert.equal(p.timers.size, 0);
  p.elements.q.value = '漢';
  p.elements.q.emit('compositionend');
  p.tick();
  assert.equal(p.requests[0].url.searchParams.get('q'), '漢');
});
