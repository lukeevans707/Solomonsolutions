const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ejs = require('ejs');
const knex = require('knex');
const emailConfirm = require('../lib/email-confirm');
const accounts = require('../lib/password-accounts');

test('the confirmation email has a link and the site name, nothing about the person', () => {
  const { subject, text } = emailConfirm.buildMessage('tok_ABC-123', 'https://site.test/');
  assert.equal(subject, 'Confirm your Solomon Rise & Care account');
  assert.match(text, /https:\/\/site\.test\/staff\/confirm\?token=tok_ABC-123/);
  assert.match(text, /If it wasn't you, ignore this email/);
  assert.ok(!/@/.test(text), 'no email addresses in the body');
});

test('nothing is sent until SES_FROM_EMAIL is set', async () => {
  let sent = 0;
  const off = await emailConfirm.sendConfirmation({}, 1, 'a@b.test', { send: async () => { sent += 1; }, env: {} });
  assert.equal(off, false);
  assert.equal(sent, 0);
  assert.equal(emailConfirm.enabled(), Boolean(String(process.env.SES_FROM_EMAIL || '').trim()));
});

test('malformed tokens are refused without touching the database', async () => {
  for (const t of [undefined, '', 'short', 'x'.repeat(200), '../../etc/passwd', { $ne: 1 }]) {
    assert.equal(await emailConfirm.confirm({ transaction: () => { throw new Error('db touched'); } }, t), false);
  }
});

test('the confirm page has a button, and shows each outcome', async () => {
  const display = require('../lib/display');
  const file = join(__dirname, '../views/public/staff-confirm.ejs');
  const base = { title: 'Confirm your email', assetVersion: 't', display, token: 'abc<>"', state: 'form' };
  const form = await ejs.renderFile(file, base);
  assert.match(form, /method="post" action="\/staff\/confirm"/);
  assert.doesNotMatch(form, /value="abc<>"/);
  assert.match(await ejs.renderFile(file, { ...base, state: 'done' }), /still needs to approve/);
  assert.match(await ejs.renderFile(file, { ...base, state: 'failed' }), /didn't work/);
});

const url = process.env.TEST_DATABASE_URL;
test('confirming works once, expires, and gates approval when email is set up', { skip: !url }, async () => {
  const schema = `confirm_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  const req = { session: { user: { staffId: 1, email: 'admin@example.test' } }, sessionID: 's', headers: {}, ip: '127.0.0.1', get: () => '' };
  const before = { from: process.env.SES_FROM_EMAIL, base: process.env.APP_BASE_URL };
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../db/migrations/022_remove_retired_staff_accounts.sql'), 'utf8'));

    // Sign-up with email set up: a link is sent, only its hash is stored.
    process.env.SES_FROM_EMAIL = 'noreply@srca.test';
    process.env.APP_BASE_URL = 'https://site.test';
    const made = await accounts.register(db, req, { firstName: 'Sam', email: 'sam@example.test' }, 'blue-tractor-paddle-9');
    assert.equal(made.created, true);
    let row = await db('staffaccount').where({ staffid: made.staffId }).first();
    // register() uses the real sender, which can't reach AWS here: the failure is swallowed,
    // so issue a token ourselves the way the sender does.
    const sent = [];
    assert.equal(await emailConfirm.sendConfirmation(db, made.staffId, 'sam@example.test', { send: async (m) => { sent.push(m); }, env: process.env }), true);
    const token = /token=([^\s]+)/.exec(sent[0].text)[1];
    row = await db('staffaccount').where({ staffid: made.staffId }).first();
    assert.equal(row.confirmtokenhash, emailConfirm.hashToken(token));
    assert.ok(!row.confirmtokenhash.includes(token));

    // Not confirmed yet: approval is refused while email is set up.
    await assert.rejects(() => accounts.approve(db, made.staffId, 'viewer', req), /hasn't confirmed their email/);

    // A wrong token does nothing; the right one works once.
    assert.equal(await emailConfirm.confirm(db, 'A'.repeat(43), req), false);
    assert.equal(await emailConfirm.confirm(db, token, req), true);
    assert.equal(await emailConfirm.confirm(db, token, req), false, 'single use');
    row = await db('staffaccount').where({ staffid: made.staffId }).first();
    assert.ok(row.emailconfirmedat && !row.confirmtokenhash);
    assert.equal((await db('auditlog').where({ auditaction: 'staff.email_confirmed' })).length, 1);

    // Now approval works.
    await accounts.approve(db, made.staffId, 'viewer', req);

    // Expired tokens fail.
    const second = await accounts.register(db, req, { firstName: 'Ann', email: 'ann@example.test' }, 'blue-tractor-paddle-9');
    const t2 = await emailConfirm.issueToken(db, second.staffId);
    await db('staffaccount').where({ staffid: second.staffId }).update({ confirmtokenexpiresat: db.raw("now() - interval '1 minute'") });
    assert.equal(await emailConfirm.confirm(db, t2, req), false);

    // With email NOT set up, approval isn't blocked (admin approval only).
    delete process.env.SES_FROM_EMAIL;
    await accounts.approve(db, second.staffId, 'editor', req);
  } finally {
    for (const [k, v] of [['SES_FROM_EMAIL', before.from], ['APP_BASE_URL', before.base]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await db.destroy();
    await admin.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.destroy();
  }
});
