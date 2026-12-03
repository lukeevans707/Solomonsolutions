const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ejs = require('ejs');
const knex = require('knex');
const accounts = require('../lib/password-accounts');
const login = require('../lib/password-login');
const password = require('../lib/password');

test('passwords need 12 characters and can\'t be very common or contain the email name', () => {
  assert.equal(accounts.passwordProblems('blue-tractor-paddle-9', 'sam@example.test').length, 0);
  for (const bad of ['', 'short', 'x'.repeat(201), 'password1234', 'aaaaaaaaaaaa', 'my-samuel-passphrase']) {
    assert.ok(accounts.passwordProblems(bad, 'samuel@example.test').length, bad.slice(0, 20));
  }
});

test('sign-up validation cleans the email, needs a first name and matching passwords', () => {
  const ok = accounts.validateSignup({ firstName: ' Sam ', lastName: '', email: ' SAM@Example.Test ', password: 'blue-tractor-paddle-9', confirm: 'blue-tractor-paddle-9' });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.values, { firstName: 'Sam', lastName: '', email: 'sam@example.test' });
  assert.ok(accounts.validateSignup({ email: 'a@b.test', password: 'blue-tractor-paddle-9', confirm: 'blue-tractor-paddle-9' }).errors.length, 'first name');
  assert.ok(accounts.validateSignup({ firstName: 'S', email: 'nope', password: 'blue-tractor-paddle-9', confirm: 'blue-tractor-paddle-9' }).errors.length, 'email');
  assert.ok(accounts.validateSignup({ firstName: 'S', email: 'a@b.test', password: 'blue-tractor-paddle-9', confirm: 'different-password-9' }).errors.length, 'mismatch');
  assert.ok(accounts.validateSignup({ firstName: 'S', email: 'a@b.test', password: ['x'], confirm: ['x'] }).errors.length, 'non-string password');
});

test('SELF_SIGNUP=off closes sign-up', () => {
  const before = process.env.SELF_SIGNUP;
  process.env.SELF_SIGNUP = 'off';
  try { assert.equal(accounts.signupEnabled(), false); } finally { if (before === undefined) delete process.env.SELF_SIGNUP; else process.env.SELF_SIGNUP = before; }
  assert.equal(accounts.signupEnabled(), true);
});

test('sign-up and change-password pages render with labelled fields', async () => {
  const display = require('../lib/display');
  const reg = join(__dirname, '../views/public/staff-register.ejs');
  const base = { title: 'Create an account', assetVersion: 't', display, errors: [], values: { firstName: 'Sam <b>' }, done: false };
  const form = await ejs.renderFile(reg, base);
  for (const m of form.matchAll(/<input id="([^"]+)"/g)) assert.ok(form.includes(`for="${m[1]}"`), `label for ${m[1]}`);
  assert.doesNotMatch(form, /<b>"/);
  assert.match(form, /autocomplete="new-password"/);
  assert.match(await ejs.renderFile(reg, { ...base, done: true }), /needs to approve your account/);
  const pw = await ejs.renderFile(join(__dirname, '../views/admin/password.ejs'), { ...base, active: '', currentUser: { role: 'viewer', name: 'Sam', mfa: 'password' }, dbReady: true, flash: null });
  for (const m of pw.matchAll(/<input id="([^"]+)"/g)) assert.ok(pw.includes(`for="${m[1]}"`), `label for ${m[1]}`);
  assert.match(pw, /Change password/);
});

const url = process.env.TEST_DATABASE_URL;
test('sign-up waits for approval, never touches existing accounts, and passwords can be changed', { skip: !url }, async () => {
  const schema = `pw_acct_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  const req = { session: { user: { staffId: 1, email: 'admin@example.test' } }, sessionID: 'current-session', headers: {}, ip: '127.0.0.1', get: () => '' };
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../db/migrations/022_remove_retired_staff_accounts.sql'), 'utf8'));
    const signup = (email, secret = 'blue-tractor-paddle-9') => accounts.register(db, req, { firstName: 'Sam', lastName: 'N', email }, secret);

    // New sign-up: stored pending, no access, hash only.
    const made = await signup('sam@example.test');
    assert.equal(made.created, true);
    const row = await db('staffaccount').where({ staffid: made.staffId }).first();
    assert.deepEqual({ active: row.isactive, pending: row.pendingapproval, role: row.accessrole }, { active: false, pending: true, role: 'viewer' });
    assert.ok(row.passwordhash.startsWith('scrypt$') && !row.passwordhash.includes('paddle'));

    // Pending: the right password gets the pending message; others the generic refusal; nobody gets in.
    assert.deepEqual(await login.passwordSignIn('sam@example.test', 'blue-tractor-paddle-9', null, db), { ok: false, code: 'pending' });
    assert.deepEqual(await login.passwordSignIn('sam@example.test', 'wrong-wrong-wrong', null, db), { ok: false, code: 'bad-credentials' });

    // Same email again (any case) changes nothing, including the password.
    assert.equal((await signup('SAM@example.test', 'attacker-chosen-pass-1')).created, false);
    assert.equal(await db('staffaccount').whereRaw('lower(loginemail) = ?', ['sam@example.test']).count('* as n').first().then((r) => Number(r.n)), 1);
    assert.equal(await password.verify('attacker-chosen-pass-1', (await db('staffaccount').where({ staffid: made.staffId }).first()).passwordhash), false);

    // A Google-only account can't be taken over by signing up with its email.
    const [g] = await db('staff').insert({ staffemail: 'google@example.test', staffrole: 'Admin' }).returning('staffid');
    await db('staffaccount').insert({ staffid: g.staffid, loginemail: 'google@example.test', accessrole: 'admin', googlesub: 'sub-1' });
    assert.equal((await signup('google@example.test')).created, false);
    assert.equal((await db('staffaccount').where({ staffid: g.staffid }).first()).passwordhash, null);

    // Approval needs a staff role, then sign-in works with that role.
    await assert.rejects(() => accounts.approve(db, made.staffId, 'field', req), /Choose a staff role/);
    await assert.rejects(() => accounts.approve(db, made.staffId, 'root', req));
    // Email being set up must not block approval: the admin's approval is the only gate.
    process.env.SES_FROM_EMAIL = 'noreply@srca.test';
    await accounts.approve(db, made.staffId, 'editor', req);
    const ok = await login.passwordSignIn('sam@example.test', 'blue-tractor-paddle-9', null, db);
    assert.equal(ok.ok, true);
    assert.equal(ok.user.role, 'editor');
    await assert.rejects(() => accounts.approve(db, made.staffId, 'admin', req), /no longer waiting/);

    // Audit: sign-up and approval recorded, password never logged.
    const events = await db('auditlog').whereIn('auditaction', ['staff.signup', 'staff.approved']);
    assert.equal(events.length, 2);
    assert.ok(events.every((e) => !String(e.auditmessage).includes('paddle')));

    // Changing the password: needs the current one, a good new one, and signs out other sessions.
    await db('session').insert([
      { sid: 'current-session', sess: { user: { staffId: made.staffId } }, expire: new Date(Date.now() + 3600000) },
      { sid: 'other-session', sess: { user: { staffId: made.staffId } }, expire: new Date(Date.now() + 3600000) },
    ]);
    const sreq = { ...req, session: { user: { staffId: made.staffId, email: 'sam@example.test' } } };
    assert.ok((await accounts.changePassword(db, sreq, made.staffId, 'wrong', 'green-lantern-orbit-42', 'green-lantern-orbit-42')).length);
    assert.ok((await accounts.changePassword(db, sreq, made.staffId, 'blue-tractor-paddle-9', 'short', 'short')).length);
    assert.ok((await accounts.changePassword(db, sreq, made.staffId, 'blue-tractor-paddle-9', 'blue-tractor-paddle-9', 'blue-tractor-paddle-9')).length, 'must differ');
    assert.ok((await accounts.changePassword(db, sreq, made.staffId, 'blue-tractor-paddle-9', 'green-lantern-orbit-42', 'nope-nope-nope-nope')).length, 'mismatch');
    assert.deepEqual(await accounts.changePassword(db, sreq, made.staffId, 'blue-tractor-paddle-9', 'green-lantern-orbit-42', 'green-lantern-orbit-42'), []);
    assert.equal((await login.passwordSignIn('sam@example.test', 'blue-tractor-paddle-9', null, db)).ok, false);
    assert.equal((await login.passwordSignIn('sam@example.test', 'green-lantern-orbit-42', null, db)).ok, true);
    assert.deepEqual((await db('session').select('sid')).map((r) => r.sid), ['current-session']);
    // A Google-only account has no password to change.
    assert.ok((await accounts.changePassword(db, { ...req, session: { user: { staffId: g.staffid } } }, g.staffid, 'x', 'green-lantern-orbit-42', 'green-lantern-orbit-42'))[0].includes('Google'));
  } finally {
    delete process.env.SES_FROM_EMAIL;
    await db.destroy();
    await admin.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.destroy();
  }
});
