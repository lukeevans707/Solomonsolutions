const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const database = require('../lib/db');
const stories = require('../lib/stories');
const photos = require('../lib/photos');
const audit = require('../lib/audit');
const ai = require('../lib/ai');
const storyAssist = require('../lib/story-assist');

function appFor(t) {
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
  return (path, body, role) => fetch(`http://127.0.0.1:${server.address().port}/admin${path}`, {
    method: body ? 'POST' : 'GET', headers: { 'x-role': role || 'admin' },
    ...(body ? { body: new URLSearchParams(body) } : {}), redirect: 'manual',
  });
}

test('manual drafts save incomplete input privately, preserve photos, and cannot unpublish edits', async (t) => {
  const rows = new Map();
  const events = [];
  const db = { transaction: (fn) => fn(db) };
  t.mock.method(database, 'getDb', async () => db);
  t.mock.method(stories, 'find', async (_db, id) => rows.get(Number(id)) || null);
  t.mock.method(stories, 'save', async (_db, post) => {
    const id = Number(post.id || 1);
    rows.set(id, { ...post, id, status: 'draft' });
    return id;
  });
  t.mock.method(stories, 'publish', async (_db, post) => {
    const id = Number(post.id || 1);
    rows.set(id, { ...post, id, status: 'published' });
    return id;
  });
  t.mock.method(photos, 'isUsable', async () => false);
  t.mock.method(audit, 'record', async (_db, _req, event) => events.push(event.action));
  const request = appFor(t);
  const photoId = '11111111-1111-4111-8111-111111111111';
  assert.equal((await request('/editor', { action: 'draft' }, 'viewer')).status, 403);
  assert.equal((await request('/editor', { action: 'draft' }, 'editor')).status, 403);
  assert.equal((await request('/editor', { action: 'draft' })).status, 302);
  assert.equal(rows.get(1).status, 'draft');
  Object.assign(rows.get(1), { consentName: 'Earlier contributor', consentDate: '2020-01-01', child: 'yes', guardianName: 'Parent', guardianDate: '2020-01-02', consentConfirmed: 'yes' });
  assert.equal((await request('/editor/1', { action: 'draft', title: 'Part', child: 'yes', photoId })).status, 302);
  const edit = await (await request('/editor/1/edit')).json();
  assert.equal(edit.post.title, 'Part');
  assert.equal(edit.post.photoId, photoId);
  assert.equal(edit.post.child, 'yes');
  assert.equal(edit.post.consentName, 'Earlier contributor');
  assert.equal(edit.post.guardianName, 'Parent');
  assert.equal((await request('/editor/1', { action: 'publish', title: 'Part' })).status, 400);
  assert.equal(rows.get(1).status, 'draft');
  const valid = { action: 'confirm', title: 'Story', pillar: 'Education', summary: 'Summary', body: 'Body', consentName: 'Person', consentDate: '2020-01-01', child: 'no', consentConfirmed: 'yes' };
  assert.equal((await request('/editor/1', { ...valid, action: 'publish' })).status, 200);
  assert.equal(rows.get(1).status, 'draft');
  assert.equal((await request('/editor/1', { ...valid, photoId })).status, 400);
  assert.equal((await request('/editor/1', { ...valid, consentConfirmed: '' })).status, 400);
  assert.equal((await request('/editor/1', { ...valid, child: 'yes' })).status, 400);
  assert.equal((await request('/editor/1', valid)).status, 302);
  assert.equal(rows.get(1).status, 'published');
  assert.equal((await request('/editor/1', { action: 'draft', title: 'Oops' })).status, 409);
  assert.equal(rows.get(1).status, 'published');
  assert.equal((await request('/editor/1', { ...valid, title: 'Edited' })).status, 302);
  assert.equal(rows.get(1).title, 'Edited');
  assert.deepEqual(events, ['story.save_draft', 'story.save_draft', 'story.publish', 'story.publish']);
});
test('story notes reject non-text input without coercion', () => {
  const result = storyAssist.checkNotes({ notes: ['private data'], pillar: 'Education', noPrivate: 'yes' });
  assert.ok(result.errors.some((error) => /as text/.test(error)));
  assert.equal(result.values.notes, '');
});


test('AI publication requires human review on both steps', async (t) => {
  const db = { transaction: (fn) => fn(db) };
  let published = false;
  t.mock.method(database, 'getDb', async () => db);
  t.mock.method(storyAssist, 'getDraft', async () => ({ id: 7, status: 'draft' }));
  t.mock.method(storyAssist, 'warningsFor', () => ({ numbers: [], names: [] }));
  t.mock.method(storyAssist, 'markPublished', async () => true);
  t.mock.method(stories, 'publish', async () => { published = true; return 1; });
  t.mock.method(audit, 'record', async () => {});
  const request = appFor(t);
  const form = { draftId: '7', title: 'Story', pillar: 'Education', summary: 'Summary', body: 'Body', consentName: 'Person', consentDate: '2020-01-01', child: 'no', consentConfirmed: 'yes' };
  assert.equal((await request('/editor', { ...form, action: 'publish' })).status, 400);
  assert.equal((await request('/editor', { ...form, action: 'confirm' })).status, 400);
  assert.equal(published, false);
  const confirmation = await request('/editor', { ...form, action: 'publish', aiChecked: 'yes' });
  assert.equal((await confirmation.json()).view, 'admin/editor-story-publish');
  assert.equal((await request('/editor', { ...form, action: 'confirm', aiChecked: 'yes' })).status, 302);
  assert.equal(published, true);
});

test('unavailable AI cannot be opened or used to generate', async (t) => {
  t.mock.method(ai, 'availability', async () => ({ ok: false, reason: 'network' }));
  const request = appFor(t);
  const page = await request('/editor/assist');
  assert.equal(page.status, 503);
  assert.equal((await page.json()).aiEnabled, false);
  const submit = await request('/editor/assist', { notes: 'private input' });
  assert.equal(submit.status, 503);
  assert.equal((await submit.json()).values.notes, 'private input');
});
