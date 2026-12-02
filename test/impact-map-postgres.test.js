const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const knex = require('knex');
const dbModule = require('../lib/db');

const url = process.env.TEST_DATABASE_URL;
test('map includes legacy approved entries and only current conflict-free heads', { skip: !url }, async (t) => {
  const schema = `map_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema] });
  try {
    await admin.schema.createSchema(schema);
    await db.schema.createTable('project', (table) => {
      table.integer('projectid').primary();
      table.text('projectname');
    });
    await db.schema.createTable('fieldentry', (table) => {
      table.integer('fieldentryid').primary();
      table.integer('projectid');
      table.text('event_id');
      table.text('fieldentryreviewstatus');
      table.decimal('fieldentrylatitude', 8, 5);
      table.decimal('fieldentrylongitude', 8, 5);
      table.text('fieldentrylocation');
    });
    await db.schema.createTable('field_event', (table) => {
      table.text('event_id').primary();
      table.integer('head_entry_id');
      table.boolean('conflicted');
    });
    await db('project').insert({ projectid: 1, projectname: 'Water' });
    const entry = (id, event, status, lat) => ({ fieldentryid: id, projectid: 1, event_id: event, fieldentryreviewstatus: status, fieldentrylatitude: lat, fieldentrylongitude: 160.04, fieldentrylocation: 'Private place' });
    await db('fieldentry').insert([
      entry(1, null, 'approved', -9.44), entry(2, null, 'pending', -9.44),
      entry(3, 'current', 'approved', -9.46), entry(4, 'current', 'approved', -9.44),
      entry(5, 'conflict', 'approved', -9.44), entry(6, 'old', 'superseded', -9.44),
    ]);
    await db('field_event').insert([
      { event_id: 'current', head_entry_id: 3, conflicted: false },
      { event_id: 'conflict', head_entry_id: 5, conflicted: true },
      { event_id: 'old', head_entry_id: 6, conflicted: false },
    ]);
    t.mock.method(dbModule, 'getDb', () => db);
    const { loadMap } = require('../lib/impact-map');
    const result = await loadMap();
    assert.equal(result.mapUnavailable, false);
    assert.deepEqual(result.locations.sort((a, b) => a.lat - b.lat), [
      { lat: -9.5, lng: 160, title: 'Water' },
      { lat: -9.4, lng: 160, title: 'Water' },
    ]);
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
