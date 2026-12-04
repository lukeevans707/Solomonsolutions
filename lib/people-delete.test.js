const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const { roleAllows } = require('./admin-access');
const peopleDelete = require('./people-delete');

test('only admins may permanently delete people', () => {
  assert.equal(roleAllows('admin', 'people:delete'), true);
  for (const role of ['editor', 'viewer', 'field']) assert.equal(roleAllows(role, 'people:delete'), false);
});

test('the delete form token must match the session', () => {
  const req = { session: {} };
  const t = peopleDelete.token(req);
  assert.equal(peopleDelete.validToken(req, t), true);
  assert.equal(peopleDelete.validToken(req, 'a'.repeat(64)), false);
  assert.equal(peopleDelete.validToken({ session: {} }, t), false);
  assert.equal(peopleDelete.validToken(req, undefined), false);
});

test('deleting a person removes their own records, keeps field reports, and leaves the protections on', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const url = process.env.TEST_DATABASE_URL;
  const schema = `people_delete_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  const req = { session: { user: { role: 'admin', staffId: null, email: 'admin@example.test' } }, get: () => '', ip: '127.0.0.1' };
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../db/migrations/020_donation_corrections.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../db/migrations/035_klin_koko_and_person_delete.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../db/migrations/036_cleanup_deletes.sql'), 'utf8'));

    const [ben] = await db('beneficiary').insert({ beneficiaryfirstname: 'Ana' }).returning('beneficiaryid');
    const [entry] = await db('fieldentry').insert({ fieldentryreviewstatus: 'approved' }).returning('fieldentryid');
    await db('fieldentrybeneficiary').insert({ fieldentryid: entry.fieldentryid, beneficiaryid: ben.beneficiaryid });
    const [donor] = await db('donor').insert({ donorfirstname: 'Dee' }).returning('donorid');
    const [gift] = await db('donation').insert({ donorid: donor.donorid, donationdate: '2026-01-01', donationamount: 10 }).returning('donationid');
    await db('donation_correction').insert({ donationid: gift.donationid, donorid: donor.donorid, proposed_date: '2026-01-01', proposed_amount: 12, reason: 'Typo' });
    await db('crmnote').insert({ donorid: donor.donorid, notebody: 'Donor note' });
    const [inq] = await db('inquiry').insert({ inquiryfirstname: 'Ivy', inquirydonorid: donor.donorid }).returning('inquiryid');
    await db('crmnote').insert({ inquiryid: inq.inquiryid, notebody: 'Inquiry note' });
    await db('inquirycontactlog').insert({ inquiryid: inq.inquiryid, contactmethod: 'call', contactnote: 'Called' });
    const [keep] = await db('inquiry').insert({ inquiryfirstname: 'Keep' }).returning('inquiryid');
    await db('crmnote').insert({ inquiryid: keep.inquiryid, notebody: 'Keep this' });

    // Outside an admin delete, notes still can't be deleted or edited.
    await assert.rejects(db('crmnote').where({ inquiryid: keep.inquiryid }).del(), /never edited or deleted/);
    await assert.rejects(db('crmnote').where({ inquiryid: keep.inquiryid }).update({ notebody: 'x' }), /never edited or deleted/);

    assert.equal(await peopleDelete.deletePerson(db, req, 'beneficiary', ben.beneficiaryid), true);
    assert.equal((await db('beneficiary')).length, 0);
    assert.equal((await db('fieldentry')).length, 1, 'the field report stays');

    assert.equal(await peopleDelete.deletePerson(db, req, 'donor', donor.donorid), true);
    assert.equal((await db('donation')).length, 0);
    assert.equal((await db('donation_correction')).length, 0, 'gift corrections go with the donor');
    assert.equal((await db('inquiry').where({ inquiryid: inq.inquiryid }).first()).inquirydonorid, null, 'the inquiry it came from stays');

    assert.equal(await peopleDelete.deletePerson(db, req, 'inquiry', inq.inquiryid), true);
    assert.equal((await db('inquirycontactlog')).length, 0);
    assert.deepEqual((await db('crmnote')).map((n) => n.notebody), ['Keep this']);
    assert.equal(await peopleDelete.deletePerson(db, req, 'inquiry', inq.inquiryid), false, 'already gone');

    // The permission to delete ended with each transaction.
    await assert.rejects(db('crmnote').del(), /never edited or deleted/);
    const audits = (await db('auditlog').orderBy('auditlogid')).map((a) => a.auditaction);
    assert.deepEqual(audits, ['beneficiary.deleted', 'donor.deleted', 'inquiry.deleted']);
    assert.ok(!(await db('auditlog')).some((a) => /Ana|Dee|Ivy/.test(a.auditmessage)), 'no names in the audit log');
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});

test('delete routes refuse editors and posts without the token', async (t) => {
  const express = require('express');
  const database = require('./db');
  const audit = require('./audit');
  t.mock.method(database, 'getDb', () => null);
  t.mock.method(audit, 'log', async () => {});
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = { user: { role: req.get('x-role'), staffId: 1 }, personDeleteToken: 'b'.repeat(64) };
    res.render = (view) => res.status(res.statusCode).json({ view });
    next();
  });
  app.use('/admin', require('../routes/admin'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/admin`;
  const post = (path, role, token) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'x-role': role }, body: new URLSearchParams({ csrfToken: token, confirm: 'yes' }) });
  for (const path of ['/contacts/1/delete', '/inquiries/1/delete', '/donors/1/delete']) {
    assert.equal((await post(path, 'editor', 'b'.repeat(64))).status, 403, path);
    assert.equal((await post(path, 'admin', 'a'.repeat(64))).status, 403, path);
    assert.equal((await post(path, 'admin', 'b'.repeat(64))).status, 303, path); // no database here: back to the list
  }
});
