const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const ejs = require('ejs');
const database = require('../lib/db');
const eventModel = require('../field/events');
const audit = require('../lib/audit');
const display = require('../lib/display');

const id = '123e4567-e89b-42d3-a456-426614174000';
const data = {
  eventType: 'home_checkin', date: '2026-12-02', site: 'Village', contactIds: [], checks: [], answers: {}, note: '',
  lat: '', lng: '', photoConsent: false, storyConsent: false, guardianConsent: false,
  consentBy: '', consentDate: '', includesChild: null, recordedAt: '',
};

test('field event admin lists, revises, validates and soft-deletes events for admins and editors', async (t) => {
  const updates = [], audits = [], saves = [], readOptions = [];
  const session = {};
  const group = { head_entry_id: 7, deleted_at: null, conflicted: false };
  const row = {
    event_id: id, revision: 1, conflicted: false, duplicate_review: false, fieldentryid: 7,
    fieldentrytype: 'home_checkin', fieldentrydate: '2026-12-02', fieldentrylocation: 'Village',
    fieldentryreviewstatus: 'approved', fieldentryreceivedat: new Date('2026-12-02T00:00:00Z'),
  };
  const db = (table) => {
    const query = {
      join() { return this; }, where() { return this; }, whereNotNull() { return this; }, whereNull() { return this; }, orderBy() { return this; },
      select: async () => [row],
      forUpdate() { return this; },
      first: async () => group,
      update: async (values) => { updates.push(values); return 1; },
    };
    return query;
  };
  db.transaction = (work) => work(db);
  db.fn = { now: () => 'now' };
  let deleted = false;
  t.mock.method(database, 'getDb', () => db);
  t.mock.method(eventModel, 'getEvent', async (_db, _eventId, options) => { readOptions.push(options); return deleted ? null : { eventId: id, revision: 1, data }; });
  t.mock.method(eventModel, 'saveEvent', async (_db, values, options) => { saves.push({ values, options }); return { conflict: false }; });
  t.mock.method(audit, 'log', async () => {});
  t.mock.method(audit, 'record', async (_trx, _req, entry) => audits.push(entry));
  const routePath = require.resolve('../routes/field-events');
  delete require.cache[routePath];
  t.after(() => { delete require.cache[routePath]; });

  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = session;
    req.session.user = { role: req.get('x-role') || 'admin' };
    req.staffAccount = { staffId: 4, role: req.session.user.role };
    res.render = (view, locals) => res.json({ view, ...locals });
    next();
  });
  app.use('/admin/field-events', require('../routes/field-events'));
  const server = app.listen(0);
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const base = `${url}/admin/field-events`;
  const get = (path, role = 'admin') => fetch(`${base}${path}`, { headers: { 'x-role': role } });
  const post = (path, body, role = 'admin') => fetch(`${base}${path}`, {
    method: 'POST', headers: { 'x-role': role }, body: new URLSearchParams(body), redirect: 'manual',
  });
  const listing = await (await get('/')).json();
  assert.equal(listing.view, 'admin/field-events');
  assert.equal(listing.events[0].event_id, id);
  const csrfToken = listing.csrfToken;
  assert.equal((await get('/', 'editor')).status, 200);
  assert.equal((await get('/', 'viewer')).status, 403);
  const editPage = await get(`/${id}/edit`);
  assert.equal(editPage.status, 200);
  assert.deepEqual(readOptions[0], { includeRejected: true });
  assert.ok((await editPage.json()).today);

  const bad = await post(`/${id}/edit`, { csrfToken, eventId: id, baseRevision: '1', clientId: id, eventType: 'home_checkin', date: '', site: 'Village' });
  const badBody = await bad.text();
  assert.equal(bad.status, 400, badBody);
  assert.match(JSON.parse(badBody).errors.join(' '), /date/);
  const saved = await post(`/${id}/edit`, {
    csrfToken, eventId: id, baseRevision: '1', clientId: id,
    eventType: 'school', date: '2020-01-02', site: 'Village', photoConsent: 'true', consentBy: 'Consent giver',
    contactIds: '7', answer_school_attending: 'yes', answer_basic_water: 'yes', answer_basic_home: 'no', answer_basic_food: 'na',
  });
  const savedText = await saved.text();
  assert.equal(saved.status, 303, savedText);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].options.staffId, 4);
  assert.equal(saves[0].values.eventId, id);
  assert.equal(saves[0].values.photoConsent, true);
  assert.deepEqual(saves[0].values.checks, ['family']);
  assert.deepEqual(saves[0].values.answers, { school_attending: 'yes', basic_water: 'yes', basic_home: 'no', basic_food: 'na' });
  assert.deepEqual(saves[0].values.contactIds, ['7']);
  const unconfirmed = await post(`/${id}/delete`, { csrfToken });
  assert.equal(unconfirmed.status, 400);
  assert.equal(updates.length, 0);
  assert.equal((await post(`/${id}/delete`, { csrfToken, confirm: 'yes' }, 'viewer')).status, 403);
  group.conflicted = true;
  assert.equal((await post(`/${id}/delete`, { csrfToken, confirm: 'yes' })).status, 409);
  group.conflicted = false;
  group.duplicate_review = true;
  assert.equal((await post(`/${id}/delete`, { csrfToken, confirm: 'yes' })).status, 409);
  assert.equal(updates.length, 0);
  group.duplicate_review = false;
  const deletedResponse = await post(`/${id}/delete`, { csrfToken, confirm: 'yes' });
  assert.equal(deletedResponse.status, 303);
  assert.deepEqual(updates[0], { head_entry_id: null, deleted_at: 'now' });
  assert.equal(audits[0].action, 'field.event_deleted');
  deleted = true;
  assert.equal((await get(`/${id}/edit`)).status, 404);
});

test('field event delete action requires an explicit confirmation control', async () => {
  const html = await ejs.renderFile(path.join(__dirname, '../views/admin/field-events.ejs'), {
    title: 'Field events', active: 'field-events', events: [{
      event_id: id, fieldentrytype: 'home_checkin', fieldentrydate: '2026-12-02', fieldentrylocation: 'Village',
      fieldentryreviewstatus: 'approved', conflicted: false,
    }], unavailable: false, csrfToken: 'token', message: null, currentUser: { role: 'admin', name: 'Admin' }, display, assetVersion: 'test',
  });
  // Two presses: Delete reveals Confirm delete; no checkbox.
  assert.match(html, /<summary class="btn"><span class="when-closed">Delete<\/span>/);
  assert.match(html, /type="hidden" name="confirm" value="yes"/);
  assert.match(html, /class="btn danger" type="submit"[^>]*>Confirm delete<\/button>/);
  assert.doesNotMatch(html, /type="checkbox" name="confirm"/);
  assert.match(html, new RegExp(`/admin/field-events/${id}/edit`));
  const reviewHtml = await ejs.renderFile(path.join(__dirname, '../views/admin/field-events.ejs'), {
    title: 'Field events', active: 'field-events', events: [{
      event_id: id, fieldentrytype: 'home_checkin', fieldentryreviewstatus: 'pending', conflicted: false, duplicate_review: true,
    }], unavailable: false, csrfToken: 'token', message: null, currentUser: { role: 'admin', name: 'Admin' }, display, assetVersion: 'test',
  });
  assert.doesNotMatch(reviewHtml, /name="confirm"/);
  assert.match(reviewHtml, /Deletion is unavailable until field review is complete/);
  const formHtml = await ejs.renderFile(path.join(__dirname, '../views/admin/field-event-form.ejs'), {
    title: 'Edit field event', active: 'field-events', data: {
      ...data, photoConsent: true, eventId: id, baseRevision: 1, clientId: id, date: '2026-12-02',
    }, errors: [], csrfToken: 'token', today: '2026-12-02', eventTypes: eventModel.EVENT_TYPES,
    checklists: eventModel.CHECKLISTS, answers: eventModel.ANSWERS, currentUser: { role: 'admin' }, display, assetVersion: 'test',
  });
  assert.match(formHtml, /name="photoConsent" value="true" checked/);
  assert.match(formHtml, /name="date" type="date" min="1900-01-01" max="2026-12-02"/);
});
