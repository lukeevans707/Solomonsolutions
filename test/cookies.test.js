const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const cookies = require('../lib/cookies');

test('cookie posts retain safe return paths and clear obsolete preferences', async t => {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(cookies.router());
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/cookies`;
  const post = (body, headers = {}) => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(body),
    redirect: 'manual',
  });

  const saved = await post({ choice: 'essential', from: 'settings', returnTo: '/stories?tag=hope' });
  assert.equal(saved.status, 302);
  assert.equal(saved.headers.get('location'), '/cookies?saved=1&return=%2Fstories%3Ftag%3Dhope');
  assert.match(saved.headers.get('set-cookie'), /srca_consent=v1%3Aessential/);
  assert.match(saved.headers.get('set-cookie'), /srca_prefs=;/);
  const unsafe = await post({ choice: 'all', from: 'settings', returnTo: '/\\evil.example' });
  assert.equal(unsafe.headers.get('location'), '/cookies?saved=1&return=%2F');
  const asyncChoice = await post({ choice: 'all', returnTo: '/' }, { 'X-Requested-With': 'XMLHttpRequest' });
  assert.equal(asyncChoice.status, 204);
  assert.match(asyncChoice.headers.get('set-cookie'), /srca_consent=v1%3Aall/);
});

test('banner keeps controls usable on failure and dismisses after retry', async () => {
  let submit;
  let removed = false;
  let focused = false;
  let attempts = 0;
  const error = { textContent: '' };
  const form = { action: '/cookies', addEventListener: (_, callback) => { submit = callback; } };
  const banner = {
    querySelector: () => error,
    querySelectorAll: () => [form],
    contains: () => true,
    remove: () => { removed = true; },
  };
  const document = {
    activeElement: {},
    querySelector: selector => selector === '.cookie-banner' ? banner : { focus: () => { focused = true; } },
  };
  const fetch = async () => ({ ok: ++attempts > 1 });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/cookie-banner.js'), 'utf8'), {
    document, window: { fetch }, fetch, URLSearchParams,
    FormData: class { constructor() { return [['choice', 'all']]; } },
  });
  let prevented = false;
  const event = { preventDefault: () => { prevented = true; } };
  await submit(event);
  assert.equal(prevented, true);
  assert.equal(removed, false);
  assert.match(error.textContent, /try again/i);
  await submit(event);
  assert.equal(removed, true);
  assert.equal(focused, true);
  assert.equal(error.textContent, '');
});
