'use strict';

// Staff access list: default order (pending first, then role, then name) and
// the role / state filter. Needs TEST_DATABASE_URL; each run uses its own schema.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const knex = require('knex');
const access = require('../lib/staff-access');

const url = process.env.TEST_DATABASE_URL;

test('staff list sorts pending first, then by role, and filters by role ', { skip: !url }, async () => {
  const schema = `staff_filter_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  try {
    await admin.schema.createSchema(schema);
    await db.schema.createTable('staff', (t) => {
      t.integer('staffid').primary();
      t.text('stafffirstname');
      t.text('stafflastname');
    });
    await db.schema.createTable('staffaccount', (t) => {
      t.integer('staffid').primary();
      t.text('loginemail');
      t.text('accessrole');
      t.boolean('isactive').defaultTo(true);
      t.boolean('pendingapproval').defaultTo(false);
      t.timestamp('emailconfirmedat');
      t.timestamp('lastloginat');
      t.timestamp('removedat');
      t.text('googlesub');
    });
    await db('staff').insert([
      { staffid: 1, stafffirstname: 'Zed', stafflastname: 'Viewer' },
      { staffid: 2, stafffirstname: 'Amy', stafflastname: 'Admin' },
      { staffid: 3, stafffirstname: 'Bo', stafflastname: 'Editor' },
      { staffid: 4, stafffirstname: 'Cy', stafflastname: 'Pending' },
      { staffid: 5, stafffirstname: 'Di', stafflastname: 'Off' },
    ]);
    await db('staffaccount').insert([
      { staffid: 1, loginemail: 'zed@example.test', accessrole: 'viewer' },
      { staffid: 2, loginemail: 'amy@example.test', accessrole: 'admin' },
      { staffid: 3, loginemail: 'bo@example.test', accessrole: 'editor' },
      { staffid: 4, loginemail: 'cy@example.test', accessrole: 'viewer', pendingapproval: true, isactive: false },
      { staffid: 5, loginemail: 'di@example.test', accessrole: 'editor', isactive: false },
    ]);
    const emails = async (filter) => (await access.listAccounts(db, { search: '', page: 1, filter })).accounts.map((a) => a.loginemail);

    assert.deepEqual(await emails(''), ['cy@example.test', 'amy@example.test', 'bo@example.test', 'di@example.test', 'zed@example.test']);
    assert.deepEqual(await emails('editor'), ['bo@example.test', 'di@example.test']);
    assert.deepEqual(await emails('pending'), ['cy@example.test']);
    // "off" is no longer a filter, so it behaves like no filter.
    assert.equal((await emails('off')).length, 5);
    // A pending person isn't counted as a viewer yet.
    assert.deepEqual(await emails('viewer'), ['zed@example.test']);
    // Unknown values behave like no filter.
    assert.equal((await emails('bogus')).length, 5);
  } finally {
    await admin.raw(`drop schema if exists "${schema}" cascade`);
    await db.destroy();
    await admin.destroy();
  }
});
