const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const ejs = require('ejs');
const database = require('../lib/db');
const stories = require('../lib/stories');
const audit = require('../lib/audit');
const display = require('../lib/display');

test('admins can unpublish or delete only confirmed drafts; editors and viewers cannot change stories', async (t) => {
  const rows = new Map([[1, { id: 1, status: 'published' }], [2, { id: 2, status: 'draft' }], [3, { id: 3, status: 'withdrawn' }]]);
  const events = [];
  const db = { transaction: (work) => work(db) };
  t.mock.method(database, 'getDb', () => db);
  t.mock.method(stories, 'find', async (_db, id) => rows.get(Number(id)) || null);
  t.mock.method(stories, 'unpublish', async (_db, id) => { const row = rows.get(id); if (row.status !== 'published') return false; row.status = 'draft'; return true; });
  t.mock.method(stories, 'deleteDraft', async (_db, id) => { if (rows.get(id).status !== 'draft') return false; rows.delete(id); return true; });
  t.mock.method(audit, 'record', async (_db, _req, event) => events.push(event));
  t.mock.method(audit, 'log', async () => {});
  const routePath = require.resolve('../routes/admin');
  delete require.cache[routePath];
  t.after(() => { delete require.cache[routePath]; });
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = { user: { role: req.get('x-role') || 'admin' } };
    res.render = (view, locals) => res.json({ view, ...locals });
    next();
  });
  app.use('/admin', require('../routes/admin'));
  const server = app.listen(0);
  t.after(() => server.close());
  const submit = (id, action, role, confirm = 'yes') => fetch(`http://127.0.0.1:${server.address().port}/admin/editor/${id}/${action}`, {
    method: 'POST', headers: { 'x-role': role }, body: new URLSearchParams({ confirm }), redirect: 'manual',
  });
  assert.equal((await submit(1, 'delete', 'admin')).status, 409);
  assert.equal((await submit(2, 'delete', 'viewer')).status, 403);
  assert.equal((await submit(1, 'unpublish', 'viewer')).status, 403);
  assert.equal((await submit(1, 'unpublish', 'editor')).status, 403);
  assert.equal((await submit(1, 'unpublish', 'admin', '')).status, 400);
  assert.equal((await submit(3, 'delete', 'admin')).status, 409);
  assert.equal((await submit(1, 'unpublish', 'admin')).status, 303);
  assert.equal(rows.get(1).status, 'draft');
  assert.equal((await submit(1, 'delete', 'admin')).status, 303);
  assert.equal(rows.has(1), false);
  assert.deepEqual(events.map((event) => event.action), ['story.unpublish', 'story.delete_draft']);
});

test('publish confirmation renders persisted consent dates and edit form keeps unpublish', async () => {
  const row = { storyid: 1, title: 'Story', pillar: 'Education', consentdate: new Date(2020, 0, 2), includeschild: true, guardiandate: new Date(2020, 1, 3), published: true };
  const db = () => ({ where() { return this; }, async first() { return row; } });
  const post = await stories.find(db, 1);
  const html = await ejs.renderFile(path.join(__dirname, '../views/admin/editor-story.ejs'), {
    title: 'Edit story', active: 'editor', post, pillars: stories.PILLARS, errors: [], currentUser: { role: 'admin' }, display, assetVersion: 'test',
  });
  assert.doesNotMatch(html, /<label for="consentDate">/);
  assert.doesNotMatch(html, /value="draft" formnovalidate/);
  assert.match(html, /action="\/admin\/editor\/1\/unpublish"/);
  const confirmation = await ejs.renderFile(path.join(__dirname, '../views/admin/editor-story-publish.ejs'), {
    title: 'Confirm publication', active: 'editor', post, errors: [], aiDraft: null, today: stories.today(), currentUser: { role: 'admin' }, display, assetVersion: 'test',
  });
  assert.match(confirmation, /name="consentDate"[^>]*min="1900-01-01"[^>]*max="\d{4}-\d{2}-\d{2}"[^>]*value="2020-01-02"/);
  assert.match(confirmation, /name="guardianDate"[^>]*min="1900-01-01"[^>]*max="\d{4}-\d{2}-\d{2}"[^>]*value="2020-02-03"/);
  assert.match(confirmation, /name="consentConfirmed"[^>]*required/);
});
