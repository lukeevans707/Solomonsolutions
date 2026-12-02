const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookies = require('../lib/cookies');

test('cookie choices return only to same-site paths', async (t) => {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    res.render = (view, locals) => res.json(locals);
    next();
  });
  app.use(cookies.router());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/\\evil.example', '/\t/evil.example', '//evil.example']) {
    const page = await fetch(`${origin}/cookies?return=${encodeURIComponent(path)}`);
    assert.equal((await page.json()).returnTo, '/');
    const response = await fetch(`${origin}/cookies`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ choice: 'essential', returnTo: path }),
    });
    assert.equal(response.headers.get('location'), '/');
  }
  const response = await fetch(`${origin}/cookies`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ choice: 'all', returnTo: '/get-involved?interest=donate' }),
  });
  assert.equal(response.headers.get('location'), '/get-involved?interest=donate');
});
