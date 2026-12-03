const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const events = require('../field/events');

function event(overrides = {}) {
  const raw = {
    clientId: randomUUID(), eventType: 'home_checkin', date: '2025-01-02', site: 'Village',
    contactIds: [], newContacts: [], answers: {}, note: 'Original', lat: '-9.12345', lng: '160.12345',
    photoConsent: true, storyConsent: true, guardianConsent: false, consentBy: 'Witness',
    recordedAt: '2025-01-02T12:00:00.000Z', ...overrides,
  };
  const validated = events.validateEvent(raw);
  assert.deepEqual(validated.errors, []);
  return validated.values;
}

test('event validation rejects malformed version keys and preserves legacy visits', () => {
  const raw = { clientId: randomUUID(), eventType: 'home_checkin', date: '2025-01-02' };
  for (const version of [
    { eventId: randomUUID() }, { baseRevision: 1 }, { eventId: 'bad', baseRevision: 1 },
    { eventId: randomUUID(), baseRevision: '1' }, { eventId: randomUUID(), baseRevision: 0 },
    { eventId: randomUUID(), baseRevision: 2147483648 },
  ]) assert.ok(events.validateEvent({ ...raw, ...version }).errors.length);
  assert.ok(events.validateEvent({ ...raw, clientId: `${raw.clientId}x` }).errors.length);
  assert.ok(events.validateEvent({ ...raw, contactIds: ['not-a-person'] }).errors.length);
  const answers = Object.fromEntries(events.CHECKLISTS[0].items.map((item) => [item.code, 'na']));
  const legacy = events.validateEvent({ ...raw, eventType: undefined, checks: ['wash'], answers });
  assert.deepEqual(legacy.errors, []);
  assert.equal(legacy.values.eventType, 'visit');
  assert.deepEqual(legacy.values.answers, answers);
  const changedType = events.validateEvent({ ...raw, answers });
  assert.deepEqual(changedType.errors, []);
  assert.deepEqual(changedType.values.answers, answers);
  assert.ok(events.validateEvent({ ...raw, answers: { unknown_question: 'yes' } }).errors.length);
});

test('photo consent validates new submissions but accepts old queued photos', () => {
  const raw = { clientId: randomUUID(), eventType: 'home_checkin', date: '2025-01-02', photoCount: 1, photoConsent: true, consentBy: 'Parent' };
  assert.deepEqual(events.validateEvent(raw).errors, []);
  assert.ok(events.validateEvent({ ...raw, consentDate: '', includesChild: false }).errors.length);
  assert.ok(events.validateEvent({ ...raw, consentDate: '2025-02-29', includesChild: false }).errors.length);
  assert.ok(events.validateEvent({ ...raw, consentDate: '2025-01-02', includesChild: true }).errors.length);
  assert.ok(events.validateEvent({ ...raw, consentDate: '2025-01-02' }).errors.length);
  assert.ok(events.validateEvent({ ...raw, consentDate: '2025-01-02', includesChild: null }).errors.length);
  assert.ok(events.validateEvent({ ...raw, consentDate: '2025-01-02', includesChild: '' }).errors.length);
  assert.ok(events.validateEvent({ ...raw, consentDate: '2025-01-02', includesChild: 'yes' }).errors.length);
  assert.deepEqual(events.validateEvent({ ...raw, consentDate: '2025-01-02', includesChild: 'no' }).errors, []);
  const valid = events.validateEvent({ ...raw, consentDate: '2025-01-02', includesChild: true, guardianConsent: true });
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.values.consentDate, '2025-01-02');
  assert.equal(valid.values.includesChild, true);
  assert.ok(events.validateEvent({ ...raw, photoCount: 6 }).errors.length);
});

test('event validation rejects impossible calendar dates', () => {
  const raw = { clientId: randomUUID(), eventType: 'home_checkin' };
  assert.ok(events.validateEvent({ ...raw, date: '2025-02-29' }).errors.includes('Enter the date of the event.'));
  assert.deepEqual(events.validateEvent({ ...raw, date: '2024-02-29' }).errors, []);
});

test('event dates use Honiara today and exact calendar bounds', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T14:00:00Z') });
  const raw = { clientId: randomUUID(), eventType: 'home_checkin' };
  for (const date of ['1900-01-01', '2000-02-29', '2026-12-02']) {
    assert.deepEqual(events.validateEvent({ ...raw, date }).errors, []);
  }
  for (const date of ['1899-12-31', '1900-02-29', '2026-12-03', '2026-12-02extra']) {
    assert.ok(events.validateEvent({ ...raw, date }).errors.length);
  }
});

const url = process.env.TEST_DATABASE_URL;
test('migration and concurrent versions retain retries, conflicts, people, consent and delayed photos', { skip: !url }, async () => {
  const schema = `field_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 4 } });
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    await db.raw(`
      DROP TABLE field_event_duplicate;
      DROP TABLE field_event_revision;
      ALTER TABLE fieldentry DROP COLUMN event_id, DROP COLUMN base_revision,
        DROP COLUMN base_entry_id, DROP COLUMN submitted_conflict;
      DROP TABLE field_event;
    `);
    const legacyId = randomUUID();
    const [old] = await db('fieldentry').insert({ fieldentryclientid: legacyId, fieldentryreviewstatus: 'pending' }).returning('fieldentryid');
    const migration = readFileSync(join(__dirname, '../db/migrations/015_field_event_versions.sql'), 'utf8');
    await db.raw(migration);
    await db.raw(migration);
    const duplicateMigration = readFileSync(join(__dirname, '../db/migrations/024_field_duplicate_review.sql'), 'utf8');
    await db.raw(duplicateMigration);
    await db.raw(duplicateMigration);
    const retentionMigration = readFileSync(join(__dirname, '../db/migrations/031_field_event_retention.sql'), 'utf8');
    await db.raw(retentionMigration);
    assert.equal((await db('field_event').where('event_id', legacyId).first()).head_entry_id, old.fieldentryid);
    assert.equal((await db('fieldentry').where('fieldentryid', old.fieldentryid).first()).fieldentryreviewstatus, 'pending');
    await db('checklistitem').insert(events.CHECKLISTS[0].items.map((item, index) => ({
      checklistitemcode: item.code, checklistname: 'WASH', checklistitemprompt: item.prompt, checklistitemsortorder: index + 1,
    })));
    const answers = Object.fromEntries(events.CHECKLISTS[0].items.map((item) => [item.code, 'na']));

    const initial = event({ eventType: 'water', answers, newContacts: [{ first: 'Ada', last: 'Example' }] });
    const [first, retry] = await Promise.all([events.saveEvent(db, initial), events.saveEvent(db, initial)]);
    assert.equal(first.fieldEntryId, retry.fieldEntryId);
    assert.deepEqual([first.duplicate, retry.duplicate].sort(), [false, true]);
    await db('fieldentry').where({ event_id: initial.clientId }).update({ fieldentryreviewstatus: 'rejected' });
    assert.equal(await events.getEvent(db, initial.clientId), null);
    assert.ok(await events.getEvent(db, initial.clientId, { includeRejected: true }));
    await db('fieldentry').where({ event_id: initial.clientId }).update({ fieldentryreviewstatus: 'pending' });
    assert.equal(await db('beneficiary').count('* as n').first().then((r) => Number(r.n)), 1);
    const contacts = await events.listContacts(db);
    assert.deepEqual(contacts.map((p) => Object.keys(p).sort()), [['id', 'name']]);
    assert.equal(contacts[0].name, 'Ada Example');
    const snapshot = { eventId: initial.clientId };
    const editA = event({ ...initial, newContacts: [], contactIds: [String(contacts[0].id)], clientId: randomUUID(), eventId: snapshot.eventId, baseRevision: 1, note: 'A' });
    const editB = event({ ...initial, newContacts: [], contactIds: [String(contacts[0].id)], clientId: randomUUID(), eventId: snapshot.eventId, baseRevision: 1, note: 'B' });
    const results = await Promise.all([events.saveEvent(db, editA), events.saveEvent(db, editB)]);
    assert.equal(results.filter((r) => r.conflict).length, 1);
    const duplicate = await events.saveEvent(db, results[0].conflict ? editA : editB);
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.conflict, true);
    const versions = await db('fieldentry').where('event_id', snapshot.eventId).orderBy('fieldentryid');
    assert.deepEqual(versions.map((v) => v.fieldentryreviewstatus).sort(), ['conflict', 'conflict', 'superseded']);
    assert.deepEqual(versions.map((v) => v.fieldentrynotes).sort(), ['A', 'B', 'Original']);
    const photo = `field-entries/${first.fieldEntryId}/${randomUUID()}.jpg`;
    assert.equal(await events.savePhotoRecord(db, first.fieldEntryId, photo), true);
    assert.equal(await events.savePhotoRecord(db, first.fieldEntryId, photo), false);
    const photos = await db('photo').where('fieldentryphotospath', photo).orderBy('fieldentryid');
    assert.deepEqual(photos.map((p) => p.fieldentryid), versions.map((v) => v.fieldentryid));
    assert.equal((await events.findEntryByClientId(db, initial.clientId)).fieldentryid, first.fieldEntryId);
    assert.equal(await db('auditlog').whereIn('auditaction', ['field.event_submitted', 'field.event_conflict']).count('* as n').first().then((r) => Number(r.n)), 3);
    await assert.rejects(events.saveEvent(db, event({ eventId: randomUUID(), baseRevision: 1 })), (err) => err.status === 404);
    await assert.rejects(events.saveEvent(db, event({ eventId: snapshot.eventId, baseRevision: 999 })), (err) => err.status === 400);
    await db('field_event').where({ event_id: snapshot.eventId }).update({ deleted_at: new Date() });
    assert.equal(await events.getEvent(db, snapshot.eventId, { includeRejected: true }), null);
    await assert.rejects(events.saveEvent(db, editA), (err) => err.status === 404);
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
