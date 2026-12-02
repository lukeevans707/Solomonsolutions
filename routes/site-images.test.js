const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const express = require('express');
const dbModule = require('../lib/db');
const images = require('../lib/site-images');
const history = require('../lib/site-text-history');
const audit = require('../lib/audit');

test('public photos require admin approval and disappear when withdrawn', async (t) => {
  const assets = new Map();
  const selected = new Map();
  const db = (table) => {
    let criteria = {};
    const builder = {
      join() { return this; },
      where(value) { criteria = value; return this; },
      select() { return this; },
      forUpdate() { return this; },
      async first() {
        if (table === 'siteimage as s') {
          const asset = assets.get(selected.get(criteria['s.imagekey']));
          return asset && !asset.withdrawn ? { objectkey: asset.objectkey, objectetag: asset.objectetag } : undefined;
        }
        const asset = assets.get(criteria.objectkey);
        return asset && (criteria.withdrawn === undefined || asset.withdrawn === criteria.withdrawn) ? asset : undefined;
      },
      insert(row) { return { onConflict: () => ({ merge: async () => {
        if (table === 'siteimageasset') assets.set(row.objectkey, row);
        else selected.set(row.imagekey, row.objectkey);
      } }) }; },
      async update(values) { if (assets.has(criteria.objectkey)) Object.assign(assets.get(criteria.objectkey), values); },
      async delete() {
        if (criteria.imagekey) selected.delete(criteria.imagekey);
        else for (const [slot, key] of selected) if (key === criteria.objectkey) selected.delete(slot);
      },
    };
    return builder;
  };
  db.fn = { now: () => 'now' };
  db.raw = async () => {};
  db.transaction = async (fn) => {
    const oldAssets = new Map(assets); const oldSelected = new Map(selected);
    try { return await fn(db); } catch (err) {
      assets.clear(); oldAssets.forEach((v, k) => assets.set(k, v));
      selected.clear(); oldSelected.forEach((v, k) => selected.set(k, v));
      throw err;
    }
  };
  t.mock.method(dbModule, 'getDb', () => Promise.resolve(db));
  t.mock.method(history, 'saveMany', async () => []);
  t.mock.method(images, 'head', async () => ({ ETag: 'test-version' }));
  t.mock.method(images, 'get', async () => ({ Body: Readable.from(['photo']) }));
  t.mock.method(audit, 'log', () => {});
  // The router captures getDb at load time.
  delete require.cache[require.resolve('./site-text')];
  const router = require('./site-text');
  const app = express();
  app.use((req, res, next) => { req.session = { user: { role: req.get('x-test-role'), email: 'admin@example.test' }, siteTextToken: 'test-token' }; next(); });
  app.use(router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const send = (body, role = 'admin') => fetch(`${origin}/site-text/batch`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, 'x-test-role': role, 'x-site-text-token': 'test-token' }, body: JSON.stringify(body),
  });
  const empty = { changes: {}, approvals: {}, selections: {}, withdrawals: [] };
  assert.equal((await fetch(`${origin}/site-image/home.hero`)).status, 404);
  assert.equal((await send({ ...empty, selections: { 'home.hero': 'photo.webp' } })).status, 400);
  assert.equal((await fetch(`${origin}/site-image/home.hero`)).status, 404);
  const approval = { objectetag: 'test-version', alttext: 'A test photo', consentby: 'Example', consentdate: '2020-01-01', includeschild: false, confirmed: true };
  assert.equal((await send({ ...empty, approvals: { 'photo.webp': { ...approval, objectetag: 'old-version' } } })).status, 400);
  assert.equal((await fetch(`${origin}/site-image/home.hero`)).status, 404);
  assert.equal((await send({ ...empty, approvals: { 'photo.webp': approval }, selections: { 'home.hero': 'photo.webp' } }, 'viewer')).status, 403);
  assert.equal((await send({ ...empty, approvals: { 'photo.webp': approval }, selections: { 'home.hero': 'photo.webp' } })).status, 200);
  const response = await fetch(`${origin}/site-image/home.hero`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(await response.text(), 'photo');
  assert.equal((await send({ ...empty, withdrawals: ['photo.webp'] })).status, 200);
  assert.equal((await fetch(`${origin}/site-image/home.hero`)).status, 404);
});
