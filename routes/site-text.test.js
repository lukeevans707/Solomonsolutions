const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const ejs = require('ejs');
const siteTextRoutes = require('./site-text');

test('site text writes require an admin, same origin, token, and a known nonempty key', async (t) => {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = { user: { role: req.get('x-test-role') }, siteTextToken: 'test-token' };
    next();
  });
  app.use(siteTextRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (role, token, body, requestOrigin = origin) => fetch(`${origin}/site-text`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: requestOrigin, 'x-test-role': role, 'x-site-text-token': token },
    body: JSON.stringify(body),
  });
  const valid = { key: 'home.heading', text: 'New heading' };
  assert.equal((await post('viewer', 'test-token', valid)).status, 403);
  assert.equal((await post('admin', 'wrong', valid)).status, 403);
  assert.equal((await post('admin', 'test-token', valid, 'https://other.example')).status, 403);
  assert.equal((await post('admin', 'test-token', { key: '__proto__', text: 'x' })).status, 400);
  assert.equal((await post('admin', 'test-token', { key: 'home.heading', text: '   ' })).status, 400);
  assert.equal((await post('admin', 'test-token', { key: 'home.heading', text: 'a'.repeat(2001) })).status, 400);
  const batch = (role, token, body) => fetch(`${origin}/site-text/batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-test-role': role, 'x-site-text-token': token },
    body: JSON.stringify(body),
  });
  const emptyDraft = { changes: {}, approvals: {}, selections: {}, withdrawals: [] };
  assert.equal((await batch('viewer', 'test-token', emptyDraft)).status, 403);
  assert.equal((await batch('admin', 'wrong', emptyDraft)).status, 403);
  assert.equal((await batch('admin', 'test-token', { ...emptyDraft, changes: { '__proto__': 'x', 'unknown.key': 'x' } })).status, 400);
  assert.equal((await batch('admin', 'test-token', { ...emptyDraft, selections: { 'not-a-slot': 'photo.webp' } })).status, 400);
  assert.equal((await batch('admin', 'test-token', { ...emptyDraft, approvals: { 'photo.webp': { confirmed: true, alttext: 'Photo', consentby: 'Person', consentdate: '2020-01-01', includeschild: true } } })).status, 400);
  assert.equal((await batch('admin', 'test-token', { ...emptyDraft, changes: { 'home.heading': 'Updated' } })).status, 503);
  assert.equal((await fetch(`${origin}/site-images/catalog`, { headers: { 'x-test-role': 'viewer' } })).status, 403);
  assert.equal((await fetch(`${origin}/site-images/preview?key=private.webp`, { headers: { 'x-test-role': 'viewer' } })).status, 403);
  assert.equal((await fetch(`${origin}/site-image/not-a-slot`)).status, 404);
  assert.equal((await fetch(`${origin}/site-history`, { headers: { 'x-test-role': 'editor' } })).status, 403);
  const restore = (role, token, requestOrigin = origin) => fetch(`${origin}/site-history/1/restore`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: requestOrigin, 'x-test-role': role },
    body: new URLSearchParams({ token }),
  });
  assert.equal((await restore('editor', 'test-token')).status, 403);
  assert.equal((await restore('admin', 'wrong')).status, 403);
  assert.equal((await restore('admin', 'test-token', 'https://other.example')).status, 403);
});

test('editable content is rendered as text, not HTML', () => {
  assert.equal(ejs.render('<p><%= siteText("home.heading") %></p>', {
    siteText: () => '<script>alert(1)</script>',
  }), '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
});
