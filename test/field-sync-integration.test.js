const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const knex = require('knex');
const express = require('express');
const display = require('../lib/display');

const url = process.env.TEST_DATABASE_URL;
test('offline edits sync, conflict, and resolve without losing snapshots or delayed photos', { skip: !url }, async () => {
  const schema = `field_sync_${randomUUID().replace(/-/g, '')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 4 } });
  let server;
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8'));
    await db.raw(readFileSync(path.join(__dirname, '../db/migrations/003_field_visits.sql'), 'utf8'));
    await db.raw(readFileSync(path.join(__dirname, '../db/migrations/034_family_check.sql'), 'utf8'));
    const [person] = await db('beneficiary').insert({ beneficiaryfirstname: 'Test', beneficiarylastname: 'Person' }).returning('beneficiaryid');
    const dbModule = require('../lib/db');
    dbModule.getDb = () => Promise.resolve(db);
    require('../lib/storage').putFileIfAbsent = async () => true;
    const app = express();
    const session = { user: { role: 'admin', area: 'field', staffId: null, name: 'Test Admin', email: 'Admin@Example.org' } };
    app.set('view engine', 'ejs');
    app.set('views', path.join(__dirname, '../views'));
    app.use(express.urlencoded({ extended: false }));
    app.use((req, res, next) => {
      req.session = session;
      res.locals.display = display;
      res.locals.currentUser = session.user;
      res.locals.assetVersion = 'test';
      next();
    });
    app.use('/field', require('../field/router'));
    app.use('/admin', require('../routes/admin'));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const root = `http://127.0.0.1:${server.address().port}`;
    const home = await fetch(`${root}/field/home`);
    assert.equal(home.headers.get('x-srca-field-account'), 'admin@example.org');
    const post = (body) => fetch(`${root}/field/api/events`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const clientId = randomUUID();
    const base = { clientId, eventType: 'home_checkin', date: '2025-01-02', site: 'Test village', note: 'Private base', answers: { school_attending: 'yes', basic_water: 'yes', basic_home: 'no', basic_food: 'na' }, form: 2, contactIds: [String(person.beneficiaryid)], newContacts: [], lat: '-9.12345', lng: '160.12345' };
    let response = await post(base);
    assert.equal(response.status, 201);
    const created = await response.json();
    assert.equal(created.conflict, false);
    const groupId = created.eventId;
    assert.equal((await db('fieldentry').where('fieldentryid', created.fieldEntryId).first()).fieldentryreviewstatus, 'pending');
    response = await fetch(`${root}/field/api/events`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const summary = await response.text();
    assert(!summary.includes('Test Person'));
    assert(!summary.includes('Private base'));
    assert(!summary.includes('-9.12345'));
    response = await fetch(`${root}/field/api/events/${groupId}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const detail = await response.text();
    assert.match(detail, /Private base/);
    assert.match(detail, /Test Person/);
    const first = { ...base, clientId: randomUUID(), eventId: groupId, baseRevision: 1, note: 'First offline edit' };
    const second = { ...first, clientId: randomUUID(), note: 'Second offline edit' };
    response = await post(first);
    assert.equal(response.status, 201);
    const accepted = await response.json();
    assert.equal(accepted.conflict, false);
    response = await post(second);
    assert.equal(response.status, 201);
    const conflict = await response.json();
    assert.equal(conflict.conflict, true);
    response = await post(second);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).duplicate, true);
    assert.equal((await db('fieldentry').where({ event_id: groupId })).length, 3);
    assert.equal((await db('field_event').where({ event_id: groupId }).first()).conflicted, true);
    response = await fetch(`${root}/field/api/events/${groupId}`);
    assert.equal(response.status, 409);
    const photo = Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    response = await fetch(`${root}/field/api/events/${clientId}/photos/${randomUUID()}`, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: photo });
    assert.equal(response.status, 201);
    assert.equal(Number((await db('photo').count({ n: '*' }).first()).n), 3);
    response = await fetch(`${root}/admin/field-conflicts/${groupId}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /First offline edit/);
    assert.match(html, /Second offline edit/);
    const token = html.match(/name="csrfToken" value="([^"]+)"/)[1];
    const revision = html.match(/name="revision" value="([^"]+)"/)[1];
    const visibleIds = html.match(/name="visibleIds" value="([^"]+)"/)[1];
    response = await fetch(`${root}/admin/field-conflicts/${groupId}/resolve`, {
      method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrfToken: token, revision, visibleIds, entryId: String(conflict.fieldEntryId) }),
    });
    assert.equal(response.status, 302);
    const group = await db('field_event').where({ event_id: groupId }).first();
    assert.equal(group.conflicted, false);
    assert.equal(group.head_entry_id, conflict.fieldEntryId);
    assert.equal((await db('fieldentry').where('fieldentryid', conflict.fieldEntryId).first()).fieldentryreviewstatus, 'approved');
    assert.equal((await db('photo').where('fieldentryid', conflict.fieldEntryId)).length, 1);
    assert.equal((await db('fieldentry').where({ event_id: groupId })).length, 3);
    assert.equal((await db('auditlog').where('auditaction', 'field.conflict.resolved')).length, 1);
    const crm = require('../lib/crm');
    assert.equal((await crm.getContact(db, person.beneficiaryid)).events.length, 1);
    assert.equal((await crm.listContacts(db, crm.parseContactFilters({}))).contacts[0].events, 1);
    assert.equal(Number(await require('../lib/field-reports').averageReportsReceivedPerDay(db)), 0.1);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
