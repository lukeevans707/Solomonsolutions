const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const database = require('../lib/db');

 test('field approval rejects invalid ID and token before database access', async (t) => {
  let dbCalls = 0;
  t.mock.method(database, 'getDb', () => { dbCalls++; return null; });
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, _res, next) => { req.session = { user: { role: 'admin' }, fieldApprovalToken: 'a'.repeat(64) }; next(); });
  app.use('/admin/field-approval', require('../routes/field-approval'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/admin/field-approval`;
  const post = (path, csrfToken) => fetch(`${base}${path}`, { method: 'POST', body: new URLSearchParams({ csrfToken }) });
  assert.equal((await post('/0/approve', 'a'.repeat(64))).status, 404);
  assert.equal((await post('/1/approve', 'wrong')).status, 403);
  assert.equal(dbCalls, 0);
});

test('site history rejects invalid revision and token before database access', async (t) => {
  let dbCalls = 0;
  t.mock.method(database, 'getDb', () => { dbCalls++; return null; });
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, _res, next) => { req.session = { user: { role: 'admin' }, siteTextToken: 'a'.repeat(64) }; next(); });
  app.use(require('../routes/site-text'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, token) => fetch(`${origin}${path}`, { method: 'POST', headers: { origin }, body: new URLSearchParams({ token }) });
  assert.equal((await post('/site-history/0/restore', 'a'.repeat(64))).status, 400);
  assert.equal((await post('/site-history/1/restore', 'wrong')).status, 403);
  assert.equal(dbCalls, 0);
});

test('newsletter rejects invalid token before database access or side effects', async (t) => {
  let dbCalls = 0;
  t.mock.method(database, 'getDb', () => { dbCalls++; return null; });
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => { req.session = { user: { role: 'admin', email: 'admin@example.test' }, newsletterToken: 'a'.repeat(64) }; res.render = () => res.sendStatus(403); next(); });
  app.use('/admin/newsletter', require('../routes/newsletter'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const action of ['test', 'send']) {
    const response = await fetch(`${origin}/admin/newsletter/${action}`, {
      method: 'POST', headers: { origin }, body: new URLSearchParams({ csrfToken: 'wrong' }),
    });
    assert.equal(response.status, 403);
  }
  assert.equal(dbCalls, 0);
});
test('field events are mounted under admin access and restricted to admins', async (t) => {
  const audit = require('../lib/audit');
  t.mock.method(database, 'getDb', () => null);
  t.mock.method(audit, 'log', async () => {});
  const app = express();
  app.use((req, res, next) => {
    req.session = { user: { role: req.get('x-role'), staffId: 1 } };
    res.render = (view) => res.status(res.statusCode).json({ view });
    next();
  });
  app.use('/admin', require('../routes/admin'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/admin/field-events`;
  const admin = await fetch(base, { headers: { 'x-role': 'admin' } });
  assert.equal(admin.status, 503);
  assert.equal((await admin.json()).view, 'admin/field-events');
  const editor = await fetch(base, { headers: { 'x-role': 'editor' } });
  assert.equal(editor.status, 403);
  assert.equal((await editor.json()).view, 'admin/access-denied');
});
