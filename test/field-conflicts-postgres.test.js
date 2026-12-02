const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const knex = require('knex');
const { resolveConflict } = require('../routes/field-conflicts');

const url = process.env.TEST_DATABASE_URL;
test('concurrent administrators cannot overwrite a resolution', { skip: !url }, async () => {
  const schema = `conflict_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  const eventId = '00000000-0000-4000-8000-000000000001';
  try {
    await admin.schema.createSchema(schema);
    await db.schema.createTable('field_event', (t) => { t.uuid('event_id').primary(); t.integer('revision'); t.integer('head_entry_id'); t.boolean('conflicted'); });
    await db.schema.createTable('fieldentry', (t) => { t.integer('fieldentryid').primary(); t.uuid('event_id'); t.text('fieldentryreviewstatus'); });
    await db.schema.createTable('field_event_revision', (t) => { t.uuid('event_id'); t.integer('revision'); t.integer('fieldentryid'); t.primary(['event_id', 'revision']); });
    await db.schema.createTable('photo', (t) => { t.integer('fieldentryid'); t.text('fieldentryphotospath'); });
    await db.schema.createTable('auditlog', (t) => {
      t.integer('actorstaffid'); t.text('actoremail'); t.text('auditaction'); t.text('auditoutcome');
      t.text('targettype'); t.text('targetid'); t.text('auditmessage'); t.text('ipaddress'); t.text('useragent');
    });
    await db('field_event').insert({ event_id: eventId, revision: 1, head_entry_id: 1, conflicted: true });
    await db('fieldentry').insert([{ event_id: eventId, fieldentryid: 1, fieldentryreviewstatus: 'conflict' }, { event_id: eventId, fieldentryid: 2, fieldentryreviewstatus: 'conflict' }]);
    await db('photo').insert([{ fieldentryid: 1, fieldentryphotospath: 'first' }, { fieldentryid: 2, fieldentryphotospath: 'second' }]);
    const req = { session: { user: { staffId: 1, role: 'admin' } } };
    const results = await Promise.all([
      resolveConflict(db, req, eventId, 1, ['1', '2'], '1'),
      resolveConflict(db, req, eventId, 1, ['1', '2'], '2'),
    ]);
    assert.equal(results.filter(Boolean).length, 1);
    const group = await db('field_event').first();
    assert.equal(group.revision, 2);
    assert.equal(group.conflicted, false);
    const entries = await db('fieldentry').orderBy('fieldentryid');
    assert.equal(entries.find((entry) => entry.fieldentryreviewstatus === 'approved').fieldentryid, group.head_entry_id);
    assert.equal(entries.filter((entry) => entry.fieldentryreviewstatus === 'superseded').length, 1);
    assert.equal((await db('photo')).length, 2);
    assert.equal((await db('field_event_revision').first()).fieldentryid, group.head_entry_id);
    assert.equal((await db('auditlog')).length, 1);
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
