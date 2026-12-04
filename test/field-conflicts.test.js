const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveConflict } = require('../routes/field-conflicts');
const express = require('express');
const ejs = require('ejs');
const path = require('path');
const display = require('../lib/display');
const router = require('../routes/field-conflicts');
const { roleAllows } = require('../lib/admin-access');

const eventId = '00000000-0000-4000-8000-000000000001';
const req = { session: { user: { staffId: 2, role: 'admin' } } };

function memoryDb({ failAudit = false } = {}) {
  let state = {
    field_event: [{ event_id: eventId, revision: 2, head_entry_id: 1, conflicted: true }],
    fieldentry: [
      { event_id: eventId, fieldentryid: 1, fieldentryreviewstatus: 'conflict' },
      { event_id: eventId, fieldentryid: 2, fieldentryreviewstatus: 'conflict' },
      { event_id: eventId, fieldentryid: 3, fieldentryreviewstatus: 'superseded' },
    ],
    photo: [{ fieldentryid: 1, fieldentryphotospath: 'one' }, { fieldentryid: 2, fieldentryphotospath: 'two' }],
    field_event_revision: [{ event_id: eventId, revision: 2, fieldentryid: 1 }],
    auditlog: [],
  };
  const db = {
    get state() { return state; },
    async transaction(work) {
      const draft = structuredClone(state);
      function trx(table) {
        let criteria = {};
        const query = {
          where(value) { criteria = value; return query; },
          forUpdate() { return query; },
          async first() { return draft[table].find((row) => Object.entries(criteria).every(([key, value]) => row[key] === value)); },
          async select() { return draft[table].filter((row) => Object.entries(criteria).every(([key, value]) => row[key] === value)); },
          async update(values) {
            for (const row of draft[table]) if (Object.entries(criteria).every(([key, value]) => row[key] === value)) Object.assign(row, values);
          },
          async insert(value) {
            if (table === 'auditlog' && failAudit) throw new Error('audit unavailable');
            draft[table].push(value);
          },
        };
        return query;
      }
      const result = await work(trx);
      state = draft;
      return result;
    },
  };
  return db;
}

test('admins and editors review field conflicts', () => {
  for (const role of ['admin', 'editor']) assert.equal(roleAllows(role, 'field-conflicts:review'), true);
  for (const role of ['viewer', 'field']) assert.equal(roleAllows(role, 'field-conflicts:review'), false);
});

test('resolution preserves snapshots and photos while recording head, revision and audit', async () => {
  const db = memoryDb();
  assert.equal(await resolveConflict(db, req, eventId, 2, ['1', '2'], '2'), true);
  assert.deepEqual(db.state.fieldentry.map((entry) => entry.fieldentryreviewstatus), ['superseded', 'approved', 'superseded']);
  assert.deepEqual(db.state.field_event[0], { event_id: eventId, revision: 3, head_entry_id: 2, conflicted: false });
  assert.deepEqual(db.state.field_event_revision[1], { event_id: eventId, revision: 3, fieldentryid: 2 });
  assert.equal(db.state.photo.length, 2);
  assert.equal(db.state.auditlog[0].auditaction, 'field.conflict.resolved');
  assert.equal(db.state.auditlog[0].targetid, '2');
  assert.equal(db.state.auditlog[0].auditmessage, null);
});
test('deleted conflicted event cannot be restored', async () => {
  const db = memoryDb();
  db.state.field_event[0].deleted_at = new Date();
  assert.equal(await resolveConflict(db, req, eventId, 2, ['1', '2'], '2'), false);
  assert.equal(db.state.field_event[0].head_entry_id, 1);
  assert.equal(db.state.field_event[0].revision, 2);
  assert.equal(db.state.field_event_revision.length, 1);
});

test('unseen conflicts, stale revisions and unrelated choices cannot resolve', async () => {
  for (const [revision, visible, chosen] of [[2, ['1'], '1'], [1, ['1', '2'], '1'], [2, ['1', '2'], '3']]) {
    const db = memoryDb();
    const before = structuredClone(db.state);
    assert.equal(await resolveConflict(db, req, eventId, revision, visible, chosen), false);
    assert.deepEqual(db.state, before);
  }
});

test('audit failure rolls back the resolution', async () => {
  const db = memoryDb({ failAudit: true });
  const before = structuredClone(db.state);
  await assert.rejects(resolveConflict(db, req, eventId, 2, ['1', '2'], '2'), /audit unavailable/);
  assert.deepEqual(db.state, before);
});

test('viewers cannot access queue, snapshots, photos or resolution, and POST requires CSRF token', async () => {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((request, response, next) => {
    request.session = { user: { role: request.get('x-test-role') } };
    response.render = (view) => response.send(view);
    next();
  });
  app.use('/admin/field-conflicts', router);
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const base = `http://127.0.0.1:${server.address().port}/admin/field-conflicts`;
  try {
    for (const role of ['viewer', 'field']) {
      for (const [method, suffix] of [['GET', ''], ['GET', `/${eventId}`], ['GET', `/${eventId}/photos/1/a`], ['POST', `/${eventId}/resolve`], ['GET', '/duplicates/1'], ['GET', '/duplicates/1/photos/1/a'], ['POST', '/duplicates/1/resolve']]) {
        const response = await fetch(base + suffix, { method, headers: { 'x-test-role': role } });
        assert.equal(response.status, 403);
      }
    }
    for (const role of ['admin', 'editor']) {
      const response = await fetch(`${base}/${eventId}/resolve`, { method: 'POST', headers: { 'x-test-role': role } });
      assert.equal(response.status, 403);
      const duplicateResponse = await fetch(`${base}/duplicates/1/resolve`, { method: 'POST', headers: { 'x-test-role': role } });
      assert.equal(duplicateResponse.status, 403);
    }
  } finally {
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});

test('review page escapes snapshot content', async () => {
  const unsafe = '<img src=x onerror=alert(1)>';
  const entry = {
    fieldentryid: 1, fieldentrytype: unsafe, fieldentrylocation: unsafe, fieldentrynotes: unsafe,
    fieldentryphotoconsentsignature: unsafe, photos: [],
    contacts: [{ beneficiaryfirstname: unsafe, beneficiaryid: 1 }],
    answers: [{ checklistitemprompt: unsafe, checklistanswer: 'yes' }],
  };
  const html = await ejs.renderFile(path.join(__dirname, '../views/admin/field-conflict.ejs'), {
    title: 'Review field conflict', active: 'field-conflicts', currentUser: { role: 'admin' },
    assetVersion: 'test', display, eventTypeLabel: require('../lib/crm').eventTypeLabel, csrfToken: 'token', error: null,
    conflict: { group: { event_id: eventId, revision: 1, head_entry_id: 1 }, entries: [entry] },
  });
  assert.equal(html.includes(unsafe), false);
  assert.ok(html.includes('&lt;img'));
  assert.match(html, /href="#version-1"/);
  assert.match(html, /does not publish it on the public website/);
  assert.match(html, /Photo consent/);
  assert.match(html, /name="entryId"/);
  assert.match(html, /Approve selected version/);
});

test('duplicate review presents both records, evidence and separate decisions', async () => {
  const entries = [1, 2].map((id) => ({
    fieldentryid: id, event_id: eventId.replace(/1$/, String(id)), fieldentrytype: 'home_checkin',
    fieldentryphotoconsentsignature: `Parent ${id}`, fieldentryconsentdate: '2025-01-02',
    fieldentryincludeschild: true, fieldentryguardianconsent: true,
    photos: [{ key: `key${id}` }], contacts: [], answers: [],
  }));
  const html = await ejs.renderFile(path.join(__dirname, '../views/admin/field-conflict.ejs'), {
    title: 'Review possible duplicate', active: 'field-conflicts', currentUser: { role: 'admin' },
    assetVersion: 'test', display, eventTypeLabel: require('../lib/crm').eventTypeLabel, csrfToken: 'token', error: null,
    conflict: null, match: { duplicate: { duplicate_id: 7 }, groups: [{ conflicted: false }], entries },
  });
  assert.match(html, /name="csrfToken" value="token"/);
  assert.match(html, /name="visibleIds" value="1,2"/);
  assert.match(html, /Parent 1/);
  assert.match(html, /Parent 2/);
  assert.match(html, /duplicates\/7\/photos\/1\/key1/);
  assert.match(html, /duplicates\/7\/photos\/2\/key2/);
  assert.match(html, /name="decision" value="duplicate"/);
  assert.match(html, /name="decision" value="distinct"/);
  assert.match(html, /Consent date/);
  assert.match(html, /Child shown/);
});
