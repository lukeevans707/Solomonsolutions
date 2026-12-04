const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const inquiries = require('../lib/inquiries');

test('status posts enforce permission and token, report failures, and the old page opens the card', async (t) => {
  const dbPath = require.resolve('../lib/db');
  const routePath = require.resolve('../routes/admin');
  const oldDb = require.cache[dbPath];
  const oldRoute = require.cache[routePath];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { getDb: () => ({}) } };
  delete require.cache[routePath];
  t.after(() => {
    if (oldDb) require.cache[dbPath] = oldDb; else delete require.cache[dbPath];
    if (oldRoute) require.cache[routePath] = oldRoute; else delete require.cache[routePath];
  });
  let saved = true;
  const setStatus = t.mock.method(inquiries, 'setStatus', async () => {
    if (saved === 'error') throw new Error('database error');
    return saved;
  });
  t.mock.method(inquiries, 'board', async () => inquiries.STATUSES.map((st) => ({ ...st, cards: [], total: 0 })));
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = { user: { role: req.get('x-role') || 'admin' }, inquiryStatusToken: 'secret' };
    res.render = (view, locals) => res.json({ view, ...locals });
    next();
  });
  app.use('/admin', require('../routes/admin'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (status, options = {}) => fetch(base + '/admin/inquiries/1/status', {
    method: 'POST', redirect: 'manual', headers: { Accept: 'application/json', ...(options.headers || {}) },
    body: new URLSearchParams({ token: options.token || 'secret', status }),
  });
  assert.equal((await post('contacted', { token: 'wrong' })).status, 403);
  assert.equal((await post('contacted', { headers: { 'x-role': 'field' } })).status, 403);
  // Viewers move people through the board.
  assert.deepEqual(await (await post('contacted', { headers: { 'x-role': 'viewer' } })).json(), { status: 'contacted' });
  assert.equal((await post('wrong')).status, 400);
  assert.equal(setStatus.mock.callCount(), 1);
  assert.deepEqual(await (await post('contacted')).json(), { status: 'contacted' });
  assert.deepEqual(await (await post('new')).json(), { status: 'new' });
  saved = false;
  assert.equal((await post('not_interested')).status, 404);
  saved = 'error';
  assert.equal((await post('not_interested')).status, 500);
  saved = true;
  const closed = await fetch(base + '/admin/inquiries/1/status', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ token: 'secret', status: 'not_interested' }) });
  assert.equal(closed.status, 303);
  assert.equal(closed.headers.get('location'), '/admin/inquiries');
  const list = await (await fetch(base + '/admin/inquiries')).json();
  assert.deepEqual(list.statuses, inquiries.STATUSES);
  // The old inquiry page now opens the card on the board.
  const old = await fetch(base + '/admin/inquiries/12', { redirect: 'manual' });
  assert.equal(old.status, 303);
  assert.equal(old.headers.get('location'), '/admin/inquiries?open=12');
});
