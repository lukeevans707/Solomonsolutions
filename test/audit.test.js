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
    await db.schema.createTable('auditlog', (t) => {
      t.bigIncrements('auditlogid'); t.timestamp('auditat', { useTz: true });
      t.integer('actorstaffid'); t.text('actoremail'); t.text('auditaction'); t.text('auditoutcome');
      t.text('auditmessage'); t.text('targettype'); t.text('targetid'); t.text('ipaddress');
    });
    await db('auditlog').insert(Array.from({ length: 205 }, (_, i) => ({
      auditat: '2026-01-01T00:00:00Z', auditaction: i % 2 ? 'auth.sign_in' : 'contact.edited',
      auditoutcome: 'success', auditmessage: i === 0 ? 'literal 100% complete' : 'Routine action',
    })));
    const first = await audit.backlog(db);
    assert.equal(first.events.length, 100);
    assert.equal(String(first.events[0].auditlogid), '205');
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
