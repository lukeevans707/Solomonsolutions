const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const db = require('../lib/db');
const access = require('../lib/staff-access');
const audit = require('../lib/audit');

test('staff access changes require confirmation and retain authorization checks', async (t) => {
  t.mock.method(db, 'getDb', () => ({}));
  t.mock.method(audit, 'log', () => {});
  const changes = [];
  t.mock.method(access, 'setActive', async (conn, id, active) => changes.push(['access', id, active]));
  t.mock.method(access, 'removeAccount', async (conn, id) => changes.push(['remove', id]));
  const router = require('../routes/staff-access');
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = { user: { role: req.get('x-role') || 'admin', staffId: 1 } };
    res.redirect = () => res.json({ notice: req.session.staffNotice });
    res.render = () => res.end();
    next();
  });
  app.use(router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, role = 'admin') => fetch(origin + path, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-role': role },
    body: new URLSearchParams(body),
  });

  assert.match((await (await post('/2/access', { active: 'off' })).json()).notice.text, /Confirm/);
  assert.match((await (await post('/2/remove', {})).json()).notice.text, /Confirm/);
  assert.match((await (await post('/2/access', { active: 'invalid', confirm: 'yes' })).json()).notice.text, /Choose/);
  assert.match((await (await post('/1/remove', { confirm: 'yes' })).json()).notice.text, /own access/);
  assert.equal((await post('/2/remove', { confirm: 'yes' }, 'viewer')).status, 403);
  assert.deepEqual(changes, []);
  await post('/2/access', { active: 'on' });
  await post('/2/access', { active: 'off', confirm: 'yes' });
  await post('/2/remove', { confirm: 'yes' });
  assert.deepEqual(changes, [['access', 2, true], ['access', 2, false], ['remove', 2]]);
  const invalidRole = await fetch(origin + '/invalid/role', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-role': 'admin', 'X-Requested-With': 'XMLHttpRequest' },
    body: new URLSearchParams({ role: 'editor' }),
  });
  assert.equal(invalidRole.status, 400);
  assert.deepEqual(await invalidRole.json(), { error: 'That account no longer exists.' });
});

test('staff access handles database connection rejection in every route', async (t) => {
  const routePath = require.resolve('../routes/staff-access');
  const previousRoute = require.cache[routePath];
  t.mock.method(db, 'getDb', async () => { throw new Error('connection refused'); });
  t.mock.method(audit, 'log', () => {});
  delete require.cache[routePath];
  t.after(() => {
    delete require.cache[routePath];
    if (previousRoute) require.cache[routePath] = previousRoute;
  });

  let rendered;
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = { user: { role: 'admin', staffId: 1 } };
    res.redirect = () => res.json({ notice: req.session.staffNotice });
    res.render = (_view, locals) => { rendered = locals; res.end(); };
    next();
  });
  app.use(require('../routes/staff-access'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(origin)).status, 500);
  assert.equal(rendered.dbReady, false);
  const requests = [
    ['/', { email: 'person@example.test', role: 'editor' }],
    ['/2/role', { role: 'editor' }],
    ['/2/access', { active: 'on' }],
    ['/2/remove', { confirm: 'yes' }],
  ];
  for (const [path, fields] of requests) {
    const headers = path.endsWith('/role') ? { 'X-Requested-With': 'XMLHttpRequest' } : {};
    const response = await fetch(origin + path, { method: 'POST', headers, body: new URLSearchParams(fields) });
    if (path.endsWith('/role')) assert.equal(response.status, 500);
    else {
      assert.notEqual(response.status, 500, path);
      assert.match((await response.json()).notice.text, path.endsWith('/remove') ? /Could not remove/ : /Could not save/);
    }
  }
});
