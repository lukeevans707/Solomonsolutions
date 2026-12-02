const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');

const url = process.env.TEST_DATABASE_URL;
test('sample cleanup removes isolated graphs but preserves graphs linked to real versions and revisions', { skip: !url }, async () => {
  const schema = `sample_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    const sampleId = (n) => `5a3e0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const protectedGroup = sampleId(1);
    const removedGroup = sampleId(2);
    const revisionGroup = sampleId(3);
    const photoGroup = sampleId(5);
    const peopleGroup = sampleId(6);
    const realGroup = randomUUID();
    await db('field_event').insert([protectedGroup, removedGroup, revisionGroup, realGroup, photoGroup, peopleGroup].map((event_id) => ({ event_id, revision: 1 })));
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
    assert.deepEqual(new Set(await db('field_event').pluck('event_id')), new Set([protectedGroup, revisionGroup, realGroup, photoGroup, peopleGroup]));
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
