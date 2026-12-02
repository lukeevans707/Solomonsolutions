const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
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
    await db.schema.createTable('staff_access_revocation', (table) => table.text('email').primary());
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

test('removal frees sign-in identities while preserving staff history and audit', { skip: !url }, async (t) => {
  const schema = `staff_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  const database = require('../lib/db');
  t.mock.method(database, 'getDb', () => db);
  const authPath = require.resolve('../lib/auth');
  const previousAuth = require.cache[authPath];
  delete require.cache[authPath];
  const auth = require('../lib/auth');
  const oldEmails = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = 'person@example.test,legacy@example.test,first@example.test';
  t.after(() => {
    if (oldEmails === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = oldEmails;
    if (previousAuth) require.cache[authPath] = previousAuth;
    else delete require.cache[authPath];
  });
  try {
    await admin.schema.createSchema(schema);
    await db.schema.createTable('staff', (table) => {
      table.increments('staffid').primary();
      table.text('staffemail');
      table.text('stafffirstname');
      table.text('stafflastname');
      table.text('staffrole');
    });
    await db.schema.createTable('staffaccount', (table) => {
      table.integer('staffid').primary().references('staff.staffid');
      table.text('loginemail').notNullable();
      table.text('googlesub').unique();
      table.text('accessrole').notNullable();
      table.boolean('isactive').notNullable().defaultTo(true);
      table.timestamp('lastloginat');
      table.timestamp('removedat');
    });
    await db.schema.createTable('staff_access_revocation', (table) => table.text('email').primary());
    await db.raw('CREATE UNIQUE INDEX staffaccount_loginemail_uq ON staffaccount (lower(loginemail))');
    await db.schema.createTable('session', (table) => {
      table.text('sid').primary();
      table.json('sess').notNullable();
      table.timestamp('expire').defaultTo(db.raw("now() + interval '1 day'"));
    });
    await db.schema.createTable('fieldentry', (table) => {
      table.increments('fieldentryid').primary();
      table.integer('staffid').references('staff.staffid');
    });
    await db.raw(fs.readFileSync(path.join(__dirname, '../db/migrations/004_audit_log.sql'), 'utf8'));

    const [adminPerson, person, legacy] = await db('staff').insert([
      { staffemail: 'admin@example.test' },
      { staffemail: 'person@example.test', stafffirstname: 'Original' },
      { staffemail: 'legacy@example.test', stafffirstname: 'Legacy' },
    ]).returning('*');
    await db('staffaccount').insert([
      { staffid: adminPerson.staffid, loginemail: adminPerson.staffemail, accessrole: 'admin' },
      { staffid: person.staffid, loginemail: person.staffemail, googlesub: 'google-person', accessrole: 'field' },
      { staffid: legacy.staffid, loginemail: legacy.staffemail, googlesub: 'google-legacy', accessrole: 'admin', isactive: true, removedat: new Date() },
    ]);
    await db('fieldentry').insert([{ staffid: person.staffid }, { staffid: legacy.staffid }]);
    await db('session').insert([
      { sid: 'person-1', sess: JSON.stringify({ user: { staffId: person.staffid } }) },
      { sid: 'person-2', sess: JSON.stringify({ user: { staffId: person.staffid } }) },
      { sid: 'legacy', sess: JSON.stringify({ user: { staffId: legacy.staffid } }) },
      { sid: 'admin', sess: JSON.stringify({ user: { staffId: adminPerson.staffid } }) },
    ]);
    const req = { session: { user: { staffId: adminPerson.staffid, email: adminPerson.staffemail } } };
    await audit.record(db, { session: { user: { staffId: person.staffid, email: person.staffemail } } }, { action: 'field.saved' });

    await assert.rejects(access.removeAccount(db, adminPerson.staffid, req), /at least one active admin/);
    assert.ok(await db('staffaccount').where({ staffid: adminPerson.staffid }).first());
    assert.ok(await db('session').where({ sid: 'admin' }).first());

    const failure = t.mock.method(audit, 'record', async () => { throw new Error('audit unavailable'); });
    await assert.rejects(access.removeAccount(db, person.staffid, req), /audit unavailable/);
    failure.mock.restore();
    assert.ok(await db('staffaccount').where({ staffid: person.staffid }).first());
    assert.equal((await db('session').whereIn('sid', ['person-1', 'person-2'])).length, 2);

    const payload = { email: person.staffemail, sub: 'google-person' };
    const [, concurrentLogin] = await Promise.all([
      access.removeAccount(db, person.staffid, req),
      auth.resolveStaff(payload),
    ]);
    assert.ok(concurrentLogin.ok || concurrentLogin.code === 'no-access');
    assert.deepEqual(await auth.resolveStaff(payload), { ok: false, code: 'no-access' });
    assert.equal(await db('staffaccount').where({ staffid: person.staffid }).first(), undefined);
    assert.deepEqual((await db('session').orderBy('sid').pluck('sid')), ['admin', 'legacy']);
    assert.equal((await db('staff').where({ staffid: person.staffid }).first()).stafffirstname, 'Original');
    assert.ok(await db('fieldentry').where({ staffid: person.staffid }).first());
    assert.ok(await db('auditlog').where({ actorstaffid: person.staffid, auditaction: 'field.saved' }).first());
    assert.ok(await db('auditlog').where({ actorstaffid: adminPerson.staffid, auditaction: 'staff.removed', targetid: String(person.staffid) }).first());
    const { KnexSessionStore } = require('../lib/session-store');
    const store = new KnexSessionStore();
    store.db = async () => db;
    await db('session').insert({ sid: 'late-login', sess: JSON.stringify({ user: { staffId: person.staffid, role: 'field' } }) });
    const staleSession = await new Promise((resolve, reject) => store.get('late-login', (err, sess) => err ? reject(err) : resolve(sess)));
    assert.equal(staleSession, null);
    await db('session').where({ sid: 'late-login' }).del();

    const firstLogin = await auth.resolveStaff({ email: 'first@example.test', sub: 'google-first' });
    assert.equal(firstLogin.ok, true);

    const replacement = await access.grantAccess(db, { email: 'PERSON@example.test', role: 'field' }, req);
    assert.notEqual(replacement.staffId, person.staffid);
    const reconnected = await auth.resolveStaff(payload);
    assert.equal(reconnected.ok, true);
    assert.equal(reconnected.user.staffId, replacement.staffId);

    await db.transaction(async (trx) => {
      await trx.raw(fs.readFileSync(path.join(__dirname, '../db/migrations/022_remove_retired_staff_accounts.sql'), 'utf8'));
    });
    assert.equal(await db('staffaccount').where({ staffid: legacy.staffid }).first(), undefined);
    assert.equal(await db('session').where({ sid: 'legacy' }).first(), undefined);
    assert.ok(await db('staff').where({ staffid: legacy.staffid }).first());
    assert.ok(await db('fieldentry').where({ staffid: legacy.staffid }).first());
    assert.deepEqual(await auth.resolveStaff({ email: legacy.staffemail, sub: 'google-legacy' }), { ok: false, code: 'no-access' });
    const readded = await access.grantAccess(db, { email: 'legacy@example.test', role: 'viewer' }, req);
    const legacyLogin = await auth.resolveStaff({ email: legacy.staffemail, sub: 'google-legacy' });
    assert.equal(legacyLogin.ok, true);
    assert.equal(legacyLogin.user.staffId, readded.staffId);
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
