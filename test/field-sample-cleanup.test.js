const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const { resolveConflict } = require('../routes/field-conflicts');
const { migrate } = require('./helpers/migrated-schema');

const url = process.env.TEST_DATABASE_URL;
test('sample cleanup removes isolated graphs but preserves graphs linked to real versions and revisions', { skip: !url }, async () => {
  const schema = `sample_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  try {
    await admin.schema.createSchema(schema);
    await migrate(db);
    const sampleId = (n) => `5a3e0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const protectedGroup = sampleId(1);
    const removedGroup = sampleId(2);
    const revisionGroup = sampleId(3);
    const photoGroup = sampleId(5);
    const peopleGroup = sampleId(6);
    const realGroup = randomUUID();
    const pairProtected = sampleId(7);
    const pointerProtected = sampleId(8);
    const pairRemovedA = sampleId(9);
    const pairRemovedB = sampleId(10);
    await db('field_event').insert([protectedGroup, removedGroup, revisionGroup, realGroup, photoGroup, peopleGroup, pairProtected, pointerProtected, pairRemovedA, pairRemovedB].map((event_id) => ({ event_id, revision: 1 })));
    await db('field_event').where('event_id', pointerProtected).update({ duplicate_of: realGroup });
    const pair = (a, b) => { const [event_a, event_b] = [a, b].sort(); return { event_a, event_b }; };
    await db('field_event_duplicate').insert([pair(pairProtected, realGroup), pair(pairRemovedA, pairRemovedB)]);
    async function entry(clientId, eventId, baseEntryId = null) {
      const [row] = await db('fieldentry').insert({
        fieldentryclientid: clientId, event_id: eventId, base_entry_id: baseEntryId,
        fieldentrydate: '2025-01-02', fieldentryreviewstatus: 'approved',
      }).returning('fieldentryid');
      return row.fieldentryid;
    }
    const sample = await entry(protectedGroup, protectedGroup);
    const realDescendant = await entry(randomUUID(), protectedGroup, sample);
    const removable = await entry(removedGroup, removedGroup);
    const removableChild = await entry(sampleId(4), removedGroup, removable);
    const referenced = await entry(revisionGroup, revisionGroup);
    const real = await entry(randomUUID(), realGroup);
    const photographed = await entry(photoGroup, photoGroup);
    const withRealPerson = await entry(peopleGroup, peopleGroup);
    for (const [id, head] of [[protectedGroup, realDescendant], [removedGroup, removableChild], [revisionGroup, referenced], [realGroup, real], [photoGroup, photographed], [peopleGroup, withRealPerson]]) {
      await db('field_event').where('event_id', id).update({ head_entry_id: head });
    }
    await db('field_event_revision').insert([
      { event_id: protectedGroup, revision: 1, fieldentryid: sample },
      { event_id: removedGroup, revision: 1, fieldentryid: removable },
      { event_id: revisionGroup, revision: 1, fieldentryid: referenced },
      { event_id: realGroup, revision: 1, fieldentryid: referenced },
    ]);
    const [person] = await db('beneficiary').insert({ beneficiaryfirstname: 'Example', beneficiaryaddress: 'Place [sample]' }).returning('beneficiaryid');
    const [realPerson] = await db('beneficiary').insert({ beneficiaryfirstname: 'Real person' }).returning('beneficiaryid');
    await db('fieldentrybeneficiary').insert([
      { fieldentryid: sample, beneficiaryid: person.beneficiaryid },
      { fieldentryid: real, beneficiaryid: person.beneficiaryid },
      { fieldentryid: withRealPerson, beneficiaryid: realPerson.beneficiaryid },
    ]);
    await db('photo').insert([
      { fieldentryid: sample, fieldentryphotospath: 'protected-photo' },
      { fieldentryid: photographed, fieldentryphotospath: 'late-photo' },
    ]);
    const [donor] = await db('donor').insert({ donoremail: 'donor@sample.srca.test' }).returning('donorid');
    await db('donation').insert({ donorid: donor.donorid, donationnote: 'Real donation', donationamount: 2 });

    const cleanup = readFileSync(join(__dirname, '../db/seed/remove-sample-data.sql'), 'utf8');
    await db.transaction((trx) => trx.raw(cleanup));
    await db.transaction((trx) => trx.raw(cleanup));
    assert.deepEqual((await db('fieldentry').select('fieldentryid').orderBy('fieldentryid')).map((r) => r.fieldentryid), [sample, realDescendant, referenced, real, photographed, withRealPerson]);
    assert.deepEqual(new Set(await db('field_event').pluck('event_id')), new Set([protectedGroup, revisionGroup, realGroup, photoGroup, peopleGroup, pairProtected, pointerProtected]));
    assert.equal((await db('field_event_duplicate').select()).length, 1);
    assert.equal((await db('field_event').where('event_id', pointerProtected).first()).duplicate_of, realGroup);
    assert.deepEqual(new Set(await db('photo').pluck('fieldentryphotospath')), new Set(['protected-photo', 'late-photo']));
    assert.equal(await db('fieldentrybeneficiary').count('* as n').first().then((r) => Number(r.n)), 3);
    assert.ok(await db('beneficiary').where('beneficiaryid', person.beneficiaryid).first());
    assert.ok(await db('field_event_revision').where({ event_id: realGroup, fieldentryid: referenced }).first());
    assert.ok(await db('donation').where({ donorid: donor.donorid, donationnote: 'Real donation' }).first());
    assert.ok(await db('donor').where('donorid', donor.donorid).first());
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});

test('sample conflict can be reviewed and resolved without removing connected real versions', { skip: !url }, async () => {
  const schema = `sample_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  const eventId = '5a3e0000-0000-4000-8000-000000000200';
  const cleanup = readFileSync(join(__dirname, '../db/seed/remove-sample-data.sql'), 'utf8');
  const seed = readFileSync(join(__dirname, '../db/seed/sample-data.sql'), 'utf8');
  const run = (load) => db.transaction(async (trx) => {
    const conn = await trx.client.acquireConnection();
    await conn.query(cleanup);
    if (load) await conn.query(seed);
  });
  try {
    await admin.schema.createSchema(schema);
    await migrate(db);
    await run(true);
    await run(true);
    const group = await db('field_event as e').leftJoin('fieldentry as h', 'h.fieldentryid', 'e.head_entry_id')
      .where('e.conflicted', true).where('e.event_id', eventId).select('e.*', 'h.fieldentrylocation').first();
    assert.equal(group.revision, 1);
    assert.equal(group.fieldentrylocation, 'Sample record — Auki, Malaita');
    const entries = await db('fieldentry').where({ event_id: eventId, fieldentryreviewstatus: 'conflict' }).orderBy('fieldentryid');
    assert.equal(entries.length, 2);
    assert.ok(entries.every((entry) => entry.fieldentrylocation === 'Sample record — Auki, Malaita'));
    assert.notEqual(entries[0].fieldentrynotes, entries[1].fieldentrynotes);
    assert.ok(entries.every((entry) => entry.fieldentrylatitude === null && entry.fieldentrylongitude === null));
    assert.equal((await db('field_event_revision').where({ event_id: eventId, revision: 1 }).first()).fieldentryid, group.head_entry_id);
    const ids = entries.map((entry) => String(entry.fieldentryid)).sort();
    const req = { session: { user: { role: 'admin' } } };
    assert.equal(await resolveConflict(db, req, eventId, 1, ids, ids[1]), true);
    assert.equal((await db('field_event').where({ event_id: eventId }).first()).conflicted, false);
    await run(true);
    assert.equal(await db('fieldentry').whereIn('fieldentryid', entries.map((entry) => entry.fieldentryid)).count('* as n').first().then((r) => Number(r.n)), 0);
    assert.equal((await db('field_event').where({ event_id: eventId }).first()).conflicted, true);

    const reloaded = await db('fieldentry').where({ event_id: eventId, fieldentryreviewstatus: 'conflict' }).orderBy('fieldentryid');
    const reloadedIds = reloaded.map((entry) => String(entry.fieldentryid)).sort();
    assert.equal(await resolveConflict(db, req, eventId, 1, reloadedIds, reloadedIds[0]), true);
    const [real] = await db('fieldentry').insert({
      fieldentryclientid: randomUUID(), event_id: eventId, base_revision: 2,
      base_entry_id: Number(reloadedIds[0]), fieldentryreviewstatus: 'pending', fieldentrynotes: 'Real visit',
    }).returning('fieldentryid');
    await run(true);
    await run(false);
    assert.equal((await db('fieldentry').where({ fieldentryid: real.fieldentryid }).first()).fieldentrynotes, 'Real visit');
    assert.equal((await db('field_event').where({ event_id: eventId }).first()).revision, 2);
    assert.equal((await db('field_event_revision').where({ event_id: eventId, revision: 2 }).first()).fieldentryid, Number(reloadedIds[0]));
    assert.equal(await db('fieldentry').where({ event_id: eventId }).count('* as n').first().then((r) => Number(r.n)), 3);
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});

test('sample reload still works after staff corrected a sample gift and wrote on sample people', { skip: !url }, async () => {
  const schema = `sample_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  const cleanup = readFileSync(join(__dirname, '../db/seed/remove-sample-data.sql'), 'utf8');
  const seed = readFileSync(join(__dirname, '../db/seed/sample-data.sql'), 'utf8');
  const run = (load) => db.transaction(async (trx) => {
    const conn = await trx.client.acquireConnection();
    await conn.query(cleanup);
    if (load) await conn.query(seed);
  });
  const count = async (table, where = {}) => Number((await db(table).where(where).count('* as n').first()).n);
  try {
    await admin.schema.createSchema(schema);
    await migrate(db);
    await run(true);
    const before = { staff: await count('staff'), days: await count('businesslaborday'), donors: await count('donor'), projects: await count('project') };

    // What happened on the live site: a correction on a sample gift, plus notes and a reply.
    const gift = await db('donation').where({ donationnote: 'Sample data' }).first();
    await db('donation_correction').insert({
      donationid: gift.donationid, donorid: gift.donorid, original_date: gift.donationdate, original_amount: gift.donationamount,
      proposed_date: gift.donationdate, proposed_amount: 1, reason: 'Typo',
    });
    await db('crmnote').insert({ donorid: gift.donorid, notebody: 'Called them' });
    const inq = await db('inquiry').where('inquiryemail', 'like', '%@sample.srca.test').first();
    await db('crmnote').insert({ inquiryid: inq.inquiryid, notebody: 'Follow up' });
    await db('inquiryreply').insert({ inquiryid: inq.inquiryid, replysubject: 'Hi', replybody: 'Thanks!', replystatus: 'draft', replysource: 'manual' });

    await run(true);
    assert.equal(await count('donation_correction'), 0);
    assert.equal(await count('crmnote'), 0);
    assert.deepEqual({ staff: await count('staff'), days: await count('businesslaborday'), donors: await count('donor'), projects: await count('project') }, before, 'nothing added twice');

    // A sample agent kept because a real visit points at it is reused, not copied.
    const agent = await db('staff').where({ staffemail: 'peter.ramo@sample.srca.test' }).first();
    await db('fieldentry').insert({ fieldentryclientid: randomUUID(), staffid: agent.staffid, fieldentryreviewstatus: 'pending', fieldentrynotes: 'Real visit' });
    await run(true);
    assert.equal(await count('staff', { staffemail: 'peter.ramo@sample.srca.test' }), 1);
    assert.equal(await count('businesslaborday'), before.days);

    // The exception lasts only for the clean-up's own transaction.
    const [real] = await db('donor').insert({ donorfirstname: 'Real' }).returning('donorid');
    const [realGift] = await db('donation').insert({ donorid: real.donorid, donationdate: '2026-01-01', donationamount: 5 }).returning('donationid');
    await db('donation_correction').insert({ donationid: realGift.donationid, donorid: real.donorid, proposed_date: '2026-01-01', proposed_amount: 6, reason: 'Real' });
    await assert.rejects(db('donation_correction').del(), /cannot be changed or deleted/);
    await run(false);
    assert.equal(await count('donation_correction'), 1, 'real corrections stay');
    assert.equal(await count('donor', { donorid: real.donorid }), 1);
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
