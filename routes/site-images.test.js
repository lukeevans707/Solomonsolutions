const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const express = require('express');
const dbModule = require('../lib/db');
const photos = require('../lib/photos');
const history = require('../lib/site-text-history');
const audit = require('../lib/audit');

test('website selections use shared permission and disappear on withdrawal', async (t) => {
  const id = randomUUID();
  const records = new Map([[id, { id, status: 'approved', object_key: `library/${id}.jpg`, alt_text: 'A photo' }]]);
  const selected = new Map();
  const db = (table) => {
    let criteria = {};
    return {
      where(value) { criteria = value; return this; },
      forUpdate() { return this; },
      async first() { return table === 'siteimage' ? selected.get(criteria.imagekey) : records.get(criteria.id); },
      insert(row) { return { onConflict: () => ({ merge: async () => selected.set(row.imagekey, row) }) }; },
      async delete() { selected.delete(criteria.imagekey); },
    };
  };
  db.fn = { now: () => 'now' };
  db.transaction = async (fn) => fn(db);
  t.mock.method(dbModule, 'getDb', () => Promise.resolve(db));
  t.mock.method(history, 'saveMany', async () => []);
  t.mock.method(photos, 'isUsable', async (_, photoId) => records.get(photoId)?.status === 'approved');
  t.mock.method(photos, 'getFile', async () => Buffer.from([0xff, 0xd8, 0xff, 0, 1, 2, 3, 4, 5, 6, 7, 8]));
  t.mock.method(audit, 'log', () => {});
  delete require.cache[require.resolve('./site-text')];
  delete require.cache[require.resolve('./photos')];
  const app = express();
  app.use((req, res, next) => { req.session = { user: { role: req.get('x-test-role'), email: 'admin@example.test' }, siteTextToken: 'test-token' }; next(); });
  app.use(require('./site-text'));
  app.use(require('./photos').media);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const send = (selections, role = 'admin') => fetch(`${origin}/site-text/batch`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, 'x-test-role': role, 'x-site-text-token': 'test-token' },
    body: JSON.stringify({ changes: {}, selections }),
  });
  assert.equal((await fetch(`${origin}/site-image/home.hero`)).status, 404);
  assert.equal((await send({ 'education.image': id }, 'viewer')).status, 403);
  assert.equal((await send({ 'education.image': randomUUID() })).status, 400);
  assert.equal((await send({ 'home.hero': id })).status, 400);
  assert.equal((await send({ 'education.image': id })).status, 200);
  assert.equal((await fetch(`${origin}/site-image/education.image`)).status, 200);
  assert.equal((await fetch(`${origin}/media/${id}`)).status, 200);
  records.get(id).status = 'withdrawn';
  assert.equal((await fetch(`${origin}/site-image/education.image`)).status, 404);
  assert.equal((await fetch(`${origin}/media/${id}`)).status, 404);
  assert.equal((await send({ 'education.image': id })).status, 400);
});
