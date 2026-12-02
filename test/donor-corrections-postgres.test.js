const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const knex = require('knex');
const crm = require('../lib/crm');
const { requestCorrection, reviewCorrection } = require('../routes/donor-corrections');

const url = process.env.TEST_DATABASE_URL;
test('gift requests preserve originals, approve once and reject stale corrections', { skip: !url }, async () => {
  const schema = `gift_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 3 } });
  const req = { session: { user: { staffId: 1, role: 'admin' } } };
  try {
    await admin.schema.createSchema(schema);
    await db.schema.createTable('staff', (t) => { t.integer('staffid').primary(); });
    await db.schema.createTable('donor', (t) => { t.increments('donorid'); });
    await db.schema.createTable('donation', (t) => { t.increments('donationid'); t.integer('donorid'); t.date('donationdate'); t.decimal('donationamount', 12, 2); t.text('donationnote'); });
    await db.schema.createTable('auditlog', (t) => { t.integer('actorstaffid'); t.text('actoremail'); t.text('auditaction'); t.text('auditoutcome'); t.text('targettype'); t.text('targetid'); t.text('auditmessage'); t.text('ipaddress'); t.text('useragent'); });
    await db.raw(fs.readFileSync(path.join(__dirname, '../db/migrations/020_donation_corrections.sql'), 'utf8'));
    await db('staff').insert({ staffid: 1 });
    await db('donor').insert({ donorid: 1 });
    await db('donation').insert([{ donationid: 1, donorid: 1, donationdate: '2020-05-01', donationamount: '10.25', donationnote: 'original' }, { donationid: 2, donorid: 1, donationdate: '2020-06-01', donationamount: '4.50' }]);
    const original = JSON.stringify(['2020-05-01', '10.25', 'original']);
    assert.equal(await requestCorrection(db, req, 1, 1, original, { date: '2019-01-01', amount: '11.75', note: 'fixed' }, 'Receipt'), 'saved');
    assert.equal((await db('donation').where({ donationid: 1 }).first()).donationamount, '10.25');
    assert.equal(await requestCorrection(db, req, 1, 1, original, { date: '2018-01-01', amount: '12.99', note: '' }, 'Other receipt'), 'saved');
    const ids = (await db('donation_correction').orderBy('id')).map((r) => r.id);
    const results = await Promise.all(ids.map((id) => reviewCorrection(db, req, id, 'approved')));
    assert.deepEqual(results.sort(), ['approved', 'stale']);
    const rows = await db('donation_correction').orderBy('id');
    const approved = rows.find((r) => r.status === 'approved');
    const gift = await db('donation').where({ donationid: 1 }).first();
    assert.equal(gift.donationamount, approved.proposed_amount);
    assert.equal(approved.original_amount, '10.25');
    assert.equal(approved.original_note, 'original');
    assert.equal(await reviewCorrection(db, req, approved.id, 'approved'), 'reviewed');
    assert.equal(await requestCorrection(db, req, 1, 1, original, { date: '2019-01-01', amount: '11.75', note: '' }, 'Old form'), 'stale');
    const donor = await crm.getDonor(db, 1);
    assert.equal(donor.given, Number(approved.proposed_amount) + 4.5);
    assert.equal(String(donor.firstGift).slice(0, 10), String(approved.proposed_date).slice(0, 10));
    assert.equal((await db('auditlog').where({ auditaction: 'donation.correction_approved' })).length, 1);
    assert.equal(await reviewCorrection(db, req, rows.find((r) => r.status === 'pending').id, 'rejected'), 'rejected');
    const current = await db('donation').where({ donationid: 1 }).select(db.raw('donationdate::text as date'), 'donationamount as amount', 'donationnote as note').first();
    const currentSnapshot = JSON.stringify([current.date, current.amount, current.note]);
    assert.equal(await requestCorrection(db, req, 1, 1, currentSnapshot, { date: '2017-01-01', amount: '20.00', note: '' }, 'Another correction'), 'saved');
    const pending = await db('donation_correction').where({ status: 'pending' }).first();
    await db.schema.dropTable('auditlog');
    await assert.rejects(reviewCorrection(db, req, pending.id, 'approved'));
    assert.equal((await db('donation').where({ donationid: 1 }).first()).donationamount, current.amount);
    assert.equal((await db('donation_correction').where({ id: pending.id }).first()).status, 'pending');
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
