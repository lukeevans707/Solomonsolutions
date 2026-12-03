const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const events = require('../field/events');
const { resolveDuplicate, resolveConflict } = require('../routes/field-conflicts');

const url = process.env.TEST_DATABASE_URL;
test('independent concurrent events enter review, preserve evidence, and resolve safely', { skip: !url }, async () => {
  const schema = `duplicate_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 4 } });
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    const staff = await db('staff').insert([{ stafffirstname: 'One' }, { stafffirstname: 'Two' }]).returning('staffid');
    const req = { session: { user: { staffId: staff[0].staffid, role: 'admin' } } };
    const make = (site, extra = {}) => {
      const result = events.validateEvent({
        clientId: randomUUID(), eventType: 'home_checkin', date: '2025-01-02', site,
        photoCount: 1, photoConsent: true, consentBy: 'Parent', consentDate: '2025-01-02',
        includesChild: 'yes', guardianConsent: true, ...extra,
      });
      assert.deepEqual(result.errors, []);
      return result.values;
    };
    const unrelated = make('Unrelated');
    const sameAgent = make('Unrelated');
    const differentDay = make('Unrelated', { date: '2025-01-03' });
    await events.saveEvent(db, unrelated, { staffId: staff[0].staffid });
    await events.saveEvent(db, sameAgent, { staffId: staff[0].staffid });
    await events.saveEvent(db, differentDay, { staffId: staff[1].staffid });
    assert.equal((await db('field_event_duplicate')).length, 0);
    const a = make('Village'), b = make(' village ');
    const [first, second] = await Promise.all([
      events.saveEvent(db, a, { staffId: staff[0].staffid }),
      events.saveEvent(db, b, { staffId: staff[1].staffid }),
    ]);
    const retry = await events.saveEvent(db, a, { staffId: staff[0].staffid });
    assert.equal(retry.duplicate, true);
    assert.equal(retry.fieldEntryId, first.fieldEntryId);
    assert.equal(retry.duplicateReview, true);
    const pair = await db('field_event_duplicate').first();
    assert.ok(pair);
    const ids = [String(first.fieldEntryId), String(second.fieldEntryId)].sort();
    const entries = await db('fieldentry').whereIn('fieldentryid', ids);
    assert.deepEqual(entries.map((row) => row.fieldentryreviewstatus), ['duplicate_review', 'duplicate_review']);
    assert.ok(entries.every((row) => row.fieldentryincludeschild && row.fieldentryguardianconsent && row.fieldentryconsentdate));
    const photoA = `field-entries/${first.fieldEntryId}/${randomUUID()}.jpg`;
    const photoB = `field-entries/${second.fieldEntryId}/${randomUUID()}.jpg`;
    await events.savePhotoRecord(db, first.fieldEntryId, photoA);
    await events.savePhotoRecord(db, second.fieldEntryId, photoB);
    assert.deepEqual((await events.unresolvedClientIds(db, [a.clientId, b.clientId])).sort(), [a.clientId, b.clientId].sort());

    const edit = make('Village', { eventId: first.eventId, baseRevision: 1, note: 'Updated' });
    const updated = await events.saveEvent(db, edit, { staffId: staff[0].staffid });
    assert.equal((await db('fieldentry').where('fieldentryid', updated.fieldEntryId).first()).fieldentryreviewstatus, 'duplicate_review');
    const branch = make('Village', { eventId: first.eventId, baseRevision: 1, note: 'Concurrent version' });
    const conflicted = await events.saveEvent(db, branch, { staffId: staff[0].staffid });
    assert.equal(conflicted.conflict, true);
    const conflictingIds = [String(updated.fieldEntryId), String(conflicted.fieldEntryId)].sort();
    assert.equal(await resolveDuplicate(db, req, pair.duplicate_id, [String(updated.fieldEntryId), String(second.fieldEntryId)].sort(), 'distinct'), false);
    assert.equal(await resolveConflict(db, req, first.eventId, 2, conflictingIds, String(updated.fieldEntryId)), true);
    assert.equal((await db('fieldentry').where('fieldentryid', updated.fieldEntryId).first()).fieldentryreviewstatus, 'duplicate_review');
    assert.equal(await resolveDuplicate(db, req, pair.duplicate_id, ids, 'distinct'), false);
    const currentIds = [String(updated.fieldEntryId), String(second.fieldEntryId)].sort();
    const badReq = { session: { user: { staffId: 99999999, role: 'admin' } } };
    await assert.rejects(resolveDuplicate(db, badReq, pair.duplicate_id, currentIds, 'distinct'));
    assert.equal((await db('field_event_duplicate').where('duplicate_id', pair.duplicate_id).first()).decision, null);
    assert.equal(await resolveDuplicate(db, req, pair.duplicate_id, currentIds, 'distinct'), true);
    assert.equal(await resolveDuplicate(db, req, pair.duplicate_id, currentIds, 'distinct'), false);
    assert.deepEqual(await events.unresolvedClientIds(db, [a.clientId, b.clientId, edit.clientId]), []);
    assert.equal((await db('fieldentry').whereIn('fieldentryid', currentIds).where('fieldentryreviewstatus', 'approved')).length, 2);
    assert.equal((await db('photo').whereIn('fieldentryphotospath', [photoA, photoB])).length, 4);

    const c = make('Another village'), d = make('Another village');
    const third = await events.saveEvent(db, c, { staffId: staff[0].staffid });
    const fourth = await events.saveEvent(db, d, { staffId: staff[1].staffid });
    const pair2 = await db('field_event_duplicate').whereNull('decision').first();
    const ids2 = [String(third.fieldEntryId), String(fourth.fieldEntryId)].sort();
    const decisions = await Promise.all([
      resolveDuplicate(db, req, pair2.duplicate_id, ids2, 'duplicate', third.eventId),
      resolveDuplicate(db, req, pair2.duplicate_id, ids2, 'duplicate', third.eventId),
    ]);
    assert.equal(decisions.filter(Boolean).length, 1);
    const resolved = await db('field_event_duplicate').where('duplicate_id', pair2.duplicate_id).first();
    const heads = await db('fieldentry').whereIn('fieldentryid', ids2);
    assert.equal(heads.length, 2);
    assert.equal(resolved.decision, 'duplicate');
    assert.equal(heads.filter((row) => row.fieldentryreviewstatus === 'approved').length, 1);
    assert.equal(heads.filter((row) => row.fieldentryreviewstatus === 'duplicate').length, 1);
    assert.equal((await db('auditlog').where('auditaction', `field.duplicate.${resolved.decision}`)).length >= 1, true);

    const [person] = await db('beneficiary').insert({ beneficiaryfirstname: 'Person' }).returning('beneficiaryid');
    const shared = { date: '2025-01-05', contactIds: [person.beneficiaryid] };
    const withoutLocationA = make('', shared);
    const withoutLocationB = make('', shared);
    const [samePersonA, samePersonB] = await Promise.all([
      events.saveEvent(db, withoutLocationA, { staffId: staff[0].staffid }),
      events.saveEvent(db, withoutLocationB, { staffId: staff[1].staffid }),
    ]);
    const pair3 = await db('field_event_duplicate').whereNull('decision').first();
    assert.ok(pair3);
    assert.deepEqual(new Set([pair3.event_a, pair3.event_b]), new Set([samePersonA.eventId, samePersonB.eventId]));
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
