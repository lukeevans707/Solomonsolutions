const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const extras = require('../lib/crm-extras');

test('note validation requires text, keeps line breaks and caps the length', () => {
  assert.ok(extras.validateNote({ note: '   ' }).errors.length);
  assert.ok(extras.validateNote({}).errors.length);
  assert.ok(extras.validateNote({ note: 'x'.repeat(2001) }).errors.length);
  assert.ok(extras.validateNote({ note: ['not text'] }).errors.length);
  const ok = extras.validateNote({ note: ' Called Peter.\r\nWill visit Friday. ' });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.values.note, 'Called Peter.\nWill visit Friday.');
});

test('extra contact validation needs a name and a way to reach them', () => {
  assert.ok(extras.validateExtraContact({ email: 'a@b.co' }).errors.length);
  assert.ok(extras.validateExtraContact({ name: 'Ana' }).errors.length);
  assert.ok(extras.validateExtraContact({ name: 'Ana', email: 'nope' }).errors.length);
  assert.ok(extras.validateExtraContact({ name: 'Ana', phone: '12345678901234' }).errors.length);
  const ok = extras.validateExtraContact({ name: ' Ana  Bula ', email: 'ANA@B.CO', phone: '+123' });
  assert.ok(ok.errors.length, 'a plus sign is not allowed, same rule as other phones');
  assert.deepEqual(extras.validateExtraContact({ name: ' Ana  Bula ', email: 'ANA@B.CO' }).values, { name: 'Ana Bula', role: '', email: 'ana@b.co', phone: '' });
  const long = extras.validateExtraContact({ name: 'A'.repeat(121), email: 'a@b.co' });
  assert.equal(long.values.name.length, 121);
  assert.ok(long.errors.length);
});

test('unknown subjects are rejected', async () => {
  await assert.rejects(() => extras.list({}, 'staff', 1), /Unknown CRM subject/);
});

const url = process.env.TEST_DATABASE_URL;
test('notes and extra contacts: one parent, audited, append-only', { skip: !url }, async () => {
  const schema = `crm_extras_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  const req = { session: { user: { email: 'staff@example.test', staffId: null } }, headers: {}, ip: '127.0.0.1', socket: {} };
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    const [{ donorid }] = await db('donor').insert({ donorfirstname: 'Dee' }).returning('donorid');
    const [{ inquiryid }] = await db('inquiry').insert({ inquiryemail: 'i@example.test' }).returning('inquiryid');

    assert.equal(await extras.addNote(db, req, 'donors', donorid, { note: 'Met at the fair' }), true);
    assert.equal(await extras.addNote(db, req, 'inquiries', inquiryid, { note: 'Asked about tanks' }), true);
    assert.equal(await extras.addContact(db, req, 'donors', donorid, { name: 'Ana', role: 'Treasurer', email: 'ana@example.test', phone: '' }), true);
    assert.equal(await extras.addNote(db, req, 'donors', 99999, { note: 'x' }), false, 'missing parent is reported, not thrown');

    const d = await extras.list(db, 'donors', donorid);
    assert.equal(d.notes.length, 1);
    assert.equal(d.notes[0].author, 'staff@example.test');
    assert.equal(d.contacts[0].name, 'Ana');
    assert.equal((await extras.list(db, 'inquiries', inquiryid)).notes[0].body, 'Asked about tanks');
    assert.equal((await extras.list(db, 'inquiries', inquiryid)).contacts.length, 0);

    // Each add left an audit event that does not repeat the note text.
    const events = await db('auditlog').whereIn('auditaction', ['donor.note_added', 'inquiry.note_added', 'donor.contact_added']);
    assert.equal(events.length, 3);
    assert.ok(events.every((e) => !String(e.auditmessage).includes('Met at the fair')));

    // The database itself refuses: both parents, no parent, edits, deletes.
    await assert.rejects(() => db('crmnote').insert({ donorid, inquiryid, notebody: 'x' }));
    await assert.rejects(() => db('crmnote').insert({ notebody: 'x' }));
    await assert.rejects(() => db('crmnote').update({ notebody: 'changed' }), /never edited or deleted/);
    await assert.rejects(() => db('crmcontact').del(), /never edited or deleted/);
  } finally {
    await db.destroy();
    await admin.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.destroy();
  }
});

test('the notes and contacts section renders, escapes text and hides forms from read-only roles', async () => {
  const ejs = require('ejs');
  const display = require('../lib/display');
  const file = join(__dirname, '../views/admin/_crm-extras.ejs');
  const data = {
    base: '/admin/donors/1', idp: 'donor', display,
    extras: {
      notes: [{ id: 1, body: '<script>alert(1)</script>', author: 'a@b.test', at: new Date('2026-11-30T01:00:00Z') }],
      contacts: [{ id: 1, name: 'Ana', role: 'Treasurer', email: 'ana@b.test', phone: '+67 7123' }],
    },
  };
  const edit = await ejs.renderFile(file, { ...data, canWrite: true });
  assert.doesNotMatch(edit, /<script>alert/);
  assert.match(edit, /&lt;script&gt;/);
  assert.match(edit, /action="\/admin\/donors\/1\/notes"/);
  assert.match(edit, /action="\/admin\/donors\/1\/contacts"/);
  for (const m of edit.matchAll(/<input id="([^"]+)"|<textarea id="([^"]+)"/g)) {
    assert.ok(edit.includes(`for="${m[1] || m[2]}"`), `label for ${m[1] || m[2]}`);
  }
  const readOnly = await ejs.renderFile(file, { ...data, canWrite: false });
  assert.doesNotMatch(readOnly, /<form/);
  assert.match(readOnly, /Ana/);
  const failed = await ejs.renderFile(file, { ...data, canWrite: true, extraErrors: ['Write the note before saving it.'], extraValues: { kind: 'note', note: 'keep me' } });
  assert.match(failed, /Write the note before saving it\./);
  assert.match(failed, />keep me</);
});
