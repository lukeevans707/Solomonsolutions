const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const knex = require('knex');
const access = require('../lib/staff-access');
const audit = require('../lib/audit');

const url = process.env.TEST_DATABASE_URL;
test('concurrent access changes cannot remove the last active admin', { skip: !url }, async (t) => {
  const schema = `staff_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  t.mock.method(audit, 'record', async () => {});
  try {
    await admin.schema.createSchema(schema);
    await db.schema.createTable('staffaccount', (table) => {
      table.integer('staffid').primary();
      table.text('loginemail');
      table.text('accessrole');
      table.boolean('isactive');
      table.timestamp('removedat');
    });
    await db.schema.createTable('session', (table) => {
      table.text('sid');
      table.jsonb('sess');
    });
    const changes = [
      (id) => access.setRole(db, id, 'editor'),
      (id) => access.setActive(db, id, false),
      (id) => access.removeAccount(db, id),
    ];
    for (let i = 0; i < changes.length; i += 1) {
      for (let j = i; j < changes.length; j += 1) {
        await db('staffaccount').del();
        await db('staffaccount').insert([
          { staffid: 1, loginemail: 'a@example.test', accessrole: 'admin', isactive: true },
          { staffid: 2, loginemail: 'b@example.test', accessrole: 'admin', isactive: true },
        ]);
        const results = await Promise.allSettled([changes[i](1), changes[j](2)]);
        assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
        const failure = results.find((result) => result.status === 'rejected');
        assert.match(failure.reason.message, /at least one active admin/);
        const remaining = await db('staffaccount').where({ accessrole: 'admin', isactive: true }).whereNull('removedat');
        assert.equal(remaining.length, 1);
      }
    }
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
