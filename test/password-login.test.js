const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ejs = require('ejs');
const knex = require('knex');
const password = require('../lib/password');
const login = require('../lib/password-login');

test('passwords are hashed with a salt and only the right one verifies', async () => {
  const a = await password.hash('correct horse');
  const b = await password.hash('correct horse');
  assert.notEqual(a, b, 'a fresh salt each time');
  assert.match(a, /^scrypt\$\d+\$8\$1\$/);
  assert.ok(!a.includes('correct horse'));
  assert.equal(await password.verify('correct horse', a), true);
  assert.equal(await password.verify('Correct horse', a), false);
  for (const bad of [null, '', 'plain', 'scrypt$1$1$1$x', 'scrypt$x$y$z$a$b']) assert.equal(await password.verify('correct horse', bad), false);
});

test('generated passwords are 16 characters without look-alike characters', () => {
  const seen = new Set();
  for (let i = 0; i < 50; i += 1) {
    const p = password.generate();
    assert.match(p, /^[A-HJ-NP-Za-km-z2-9]{16}$/);
    seen.add(p);
  }
  assert.equal(seen.size, 50);
});

test('the login form post must come from this site', () => {
  const req = (headers) => ({ get: (h) => headers[h.toLowerCase()] });
  assert.equal(login.sameOrigin(req({ origin: 'https://site.test', host: 'site.test' })), true);
  assert.equal(login.sameOrigin(req({ referer: 'https://site.test/staff/login', host: 'site.test' })), true);
  assert.equal(login.sameOrigin(req({ origin: 'https://evil.test', host: 'site.test' })), false);
  assert.equal(login.sameOrigin(req({ host: 'site.test' })), false);
  assert.equal(login.sameOrigin(req({ origin: 'not a url', host: 'site.test' })), false);
});

test('PASSWORD_LOGIN=off refuses before touching the database', async () => {
  const before = process.env.PASSWORD_LOGIN;
  process.env.PASSWORD_LOGIN = 'off';
  try {
    assert.deepEqual(await login.passwordSignIn('a@b.test', 'x'), { ok: false, code: 'password-off' });
  } finally {
    if (before === undefined) delete process.env.PASSWORD_LOGIN; else process.env.PASSWORD_LOGIN = before;
  }
});

test('the staff login page shows the password form and sign-up link only when password sign-in is on', async () => {
  const display = require('../lib/display');
  const file = join(__dirname, '../views/public/staff-login.ejs');
  const base = { title: 'Staff login', message: null, next: '/admin', configured: true, assetVersion: 't', display };
  const on = await ejs.renderFile(file, { ...base, passwordEnabled: true, signupEnabled: true });
  assert.match(on, /action="\/auth\/password"/);
  assert.match(on, /href="\/staff\/register"/);
  assert.match(on, /for="pw-user"/);
  assert.match(on, /for="pw-pass"/);
  assert.match(on, /autocomplete="current-password"/);
  const off = await ejs.renderFile(file, { ...base, passwordEnabled: false });
  assert.doesNotMatch(off, /auth\/password/);
  const noSignup = await ejs.renderFile(file, { ...base, passwordEnabled: true, signupEnabled: false });
  assert.doesNotMatch(noSignup, /staff\/register/);
  const failed = await ejs.renderFile(file, { ...base, passwordEnabled: true, signupEnabled: true, message: { code: 'bad-credentials', text: 'That username or password didn\'t work' } });
  assert.match(failed, /role="alert"[^>]*>That username or password/);
});

const url = process.env.TEST_DATABASE_URL;
test('password sign-in: roles, lockout, retired accounts, audit', { skip: !url }, async () => {
  const schema = `pw_login_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    const add = async (email, role, extra = {}) => {
      const [s] = await db('staff').insert({ staffemail: email, stafffirstname: 'T', staffrole: role }).returning('staffid');
      await db('staffaccount').insert({ staffid: s.staffid, loginemail: email, accessrole: role, passwordhash: await password.hash('Right-pass-1'), ...extra });
      return s.staffid;
    };
    const viewerId = await add('viewer@example.test', 'viewer');
    await add('field@example.test', 'field');
    await add('off@example.test', 'editor', { isactive: false });
    await add('removed@example.test', 'editor', { removedat: new Date() });
    const [{ staffid: nohash }] = await db('staff').insert({ staffemail: 'nohash@example.test', staffrole: 'viewer' }).returning('staffid');
    await db('staffaccount').insert({ staffid: nohash, loginemail: 'nohash@example.test', accessrole: 'viewer' });
    const run = (u, p) => login.passwordSignIn(u, p, null, db);

    const ok = await run(' Viewer@Example.test ', 'Right-pass-1');
    assert.equal(ok.ok, true);
    assert.deepEqual({ role: ok.user.role, email: ok.user.email, staffId: ok.user.staffId }, { role: 'viewer', email: 'viewer@example.test', staffId: viewerId });

    // Every kind of refusal looks the same.
    for (const [u, p] of [['viewer@example.test', 'wrong'], ['nobody@example.test', 'Right-pass-1'],
      ['off@example.test', 'Right-pass-1'], ['removed@example.test', 'Right-pass-1'], ['nohash@example.test', 'anything'], ['', ''], ['viewer@example.test', 'x'.repeat(500)]]) {
      assert.deepEqual(await run(u, p), { ok: false, code: 'bad-credentials' }, u);
    }

    // Field agents can sign in with a password too (the route decides which app they enter).
    const field = await run('field@example.test', 'Right-pass-1');
    assert.equal(field.ok, true);
    assert.equal(field.user.role, 'field');

    // Lockout: wrong passwords up to the limit, then even the right one is refused.
    for (let i = 0; i < login.MAX_FAILURES; i += 1) await run('viewer@example.test', 'bad');
    assert.equal((await run('viewer@example.test', 'Right-pass-1')).ok, false, 'locked');
    const events = await db('auditlog').where({ auditaction: 'auth.sign_in', auditoutcome: 'denied' });
    assert.ok(events.some((e) => /locked for 15 minutes/.test(e.auditmessage)));
    assert.ok(events.every((e) => !String(e.auditmessage).includes('bad')), 'attempted passwords are never logged');

    // The lock ends, and a good sign-in clears the failure count.
    await db('staffaccount').where({ staffid: viewerId }).update({ lockeduntil: db.raw("now() - interval '1 minute'") });
    assert.equal((await run('viewer@example.test', 'Right-pass-1')).ok, true);
    assert.equal((await db('staffaccount').where({ staffid: viewerId }).first()).failedlogins, 0);
  } finally {
    await db.destroy();
    await admin.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.destroy();
  }
});
