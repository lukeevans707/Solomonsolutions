const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const knex = require('knex');
const express = require('express');
const audit = require('../lib/audit');

const url = process.env.TEST_DATABASE_URL;
test('audit backlog pages deterministically and combines literal search with event type', { skip: !url }, async () => {
  const schema = `audit_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema] });
  try {
    await admin.schema.createSchema(schema);
    await db.schema.createTable('staff', (t) => {
      t.increments('staffid'); t.text('stafffirstname'); t.text('stafflastname');
    });
    await db.schema.createTable('beneficiary', (t) => {
      t.increments('beneficiaryid'); t.text('beneficiaryfirstname'); t.text('beneficiarylastname');
    });
    await db.schema.createTable('auditlog', (t) => {
      t.bigIncrements('auditlogid'); t.timestamp('auditat', { useTz: true });
      t.integer('actorstaffid'); t.text('actoremail'); t.text('auditaction'); t.text('auditoutcome');
      t.text('auditmessage'); t.text('targettype'); t.text('targetid'); t.text('ipaddress');
    });
    await db('auditlog').insert(Array.from({ length: 205 }, (_, i) => ({
      auditat: '2026-01-01T00:00:00Z', auditaction: i % 2 ? 'auth.sign_in' : 'contact.edited',
      auditoutcome: 'success', auditmessage: i === 0 ? 'literal 100% complete' : 'Routine action',
    })));
    await db('beneficiary').insert({ beneficiaryfirstname: '<Ada>', beneficiarylastname: 'Example' });
    await db('auditlog').where('auditlogid', 205).update({ targettype: 'beneficiary', targetid: '1' });
    await db('auditlog').where('auditlogid', 204).update({ targettype: 'contact', targetid: 'missing' });
    const first = await audit.backlog(db);
    assert.equal(first.events.length, 100);
    assert.equal(String(first.events[0].auditlogid), '205');
    assert.equal(first.events[0].beneficiaryfirstname, '<Ada>');
    assert.equal(first.events[1].beneficiaryfirstname, null);
    assert.equal((await audit.backlog(db, { search: '<Ada> Example' })).events[0].targetid, '1');
    const second = await audit.backlog(db, { before: first.next });
    assert.equal(String(second.events[0].auditlogid), '105');
    const third = await audit.backlog(db, { before: second.next });
    assert.equal(third.events.length, 5);
    assert.equal(String(third.events[4].auditlogid), '1');
    const back = await audit.backlog(db, { after: third.previous });
    assert.deepEqual(back.events.map(e => e.auditlogid), second.events.map(e => e.auditlogid));
    const filtered = await audit.backlog(db, { search: '100%', action: 'contact.edited' });
    assert.deepEqual(filtered.events.map(e => String(e.auditlogid)), ['1']);
    assert.equal((await audit.backlog(db, { search: '100%', action: 'auth.sign_in' })).events.length, 0);
    assert.equal((await audit.backlog(db, { search: 'sign in' })).events.length, 100);
    assert.equal((await audit.backlog(db, { search: "' OR 1=1 --" })).events.length, 0);
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});

test('audit route only lets admins query the backlog', async (t) => {
  const dbPath = require.resolve('../lib/db');
  const routePath = require.resolve('../routes/audit');
  const oldDb = require.cache[dbPath];
  const oldRoute = require.cache[routePath];
  const oldBacklog = audit.backlog;
  const oldActions = audit.actions;
  const oldLog = audit.log;
  let calls = 0;
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { getDb: () => Promise.resolve({}) } };
  audit.backlog = async (_db, filters) => { calls++; return { events: [], previous: '', next: '', filters }; };
  audit.actions = async () => [];
  audit.log = () => {};
  delete require.cache[routePath];
  t.after(() => {
    audit.backlog = oldBacklog; audit.actions = oldActions; audit.log = oldLog;
    if (oldDb) require.cache[dbPath] = oldDb; else delete require.cache[dbPath];
    if (oldRoute) require.cache[routePath] = oldRoute; else delete require.cache[routePath];
  });
  const app = express();
  app.use((req, res, next) => {
    req.session = { user: { role: req.get('x-role') } };
    res.render = (_view, locals) => res.json(locals);
    next();
  });
  app.use('/admin/audit', require('../routes/audit'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/admin/audit`;
  assert.equal((await fetch(base, { headers: { 'x-role': 'staff' } })).status, 403);
  assert.equal(calls, 0);
  const response = await fetch(`${base}?search=hello&action=auth.sign_in`, { headers: { 'x-role': 'admin' } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.search, 'hello');
  assert.equal(body.action, 'auth.sign_in');
  assert.equal(calls, 1);
});

test('audit records client IP only through the trusted proxy chain', async () => {
  const app = express();
  app.set('trust proxy', audit.trustProxy);
  const request = (remote, forwarded) => {
    const req = Object.create(app.request);
    req.app = app;
    req.socket = { remoteAddress: remote };
    req.headers = { 'x-forwarded-for': forwarded };
    return req;
  };
  const rows = [];
  const db = () => ({ insert: async row => rows.push(row) });
  const event = { action: 'test' };
  await audit.record(db, request('127.0.0.1', '203.0.113.99, 198.51.100.4, 10.0.0.8'), event);
  await audit.record(db, request('::1', '2001:db8::123, 10.0.0.8'), event);
  await audit.record(db, request('198.51.100.7', '203.0.113.99, 10.0.0.8'), event);
  await audit.record(db, request('::ffff:192.0.2.7', '203.0.113.99'), event);
  assert.deepEqual(rows.map(row => row.ipaddress), ['198.51.100.4', '2001:db8::123', '198.51.100.7', '192.0.2.7']);
});

test('audit view escapes beneficiary names and falls back to missing IDs', async () => {
  const ejs = require('ejs');
  const path = require('node:path');
  const html = await ejs.renderFile(path.join(__dirname, '../views/admin/audit.ejs'), {
    title: 'Audit log', active: 'audit', currentUser: { role: 'admin' }, assetVersion: '',
    display: require('../lib/display'), forbidden: false, dbReady: true, loadError: false,
    search: '', action: '', eventTypes: [], previous: '', next: '', actionLabel: audit.actionLabel,
    events: [
      { targettype: 'beneficiary', targetid: '1', beneficiaryfirstname: '<script>', beneficiarylastname: 'Name', auditoutcome: 'success' },
      { targettype: 'contact', targetid: 'deleted-2', auditoutcome: 'success' },
    ],
  });
  assert.match(html, /&lt;script&gt; Name/);
  assert.doesNotMatch(html, /<script> Name/);
  assert.match(html, /contact deleted-2/);
});
