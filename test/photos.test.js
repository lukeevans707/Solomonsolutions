const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const photos = require('../lib/photos');
const ejs = require('ejs');
const display = require('../lib/display');
const { multipart } = require('../routes/photos');

const valid = { alt_text: 'A water tank', consent_name: 'Person', consent_date: '2025-01-02', includes_child: 'no', confirm: 'yes' };
test('photo consent requires a real date, named consent, explicit child answer and guardian', () => {
  assert.deepEqual(photos.reviewValues(valid).errors, []);
  for (const change of [{ consent_name: '' }, { consent_date: '2025-02-30' }, { includes_child: '' }, { includes_child: 'yes', guardian_name: '' }, { includes_child: 'yes', guardian_name: 'Guardian', guardian_consent_date: '2025-02-30' }, { confirm: '' }]) {
    assert.ok(photos.reviewValues({ ...valid, ...change }).errors.length);
  }
  assert.deepEqual(photos.reviewValues({ ...valid, includes_child: 'yes', guardian_name: 'Guardian', guardian_consent_date: '2025-01-03' }).errors, []);
});

test('photo review shows recorded field consent date and child status', async () => {
  const render = (field, status = 'pending') => ejs.renderFile(join(__dirname, '../views/admin/photo-detail.ejs'), {
    title: 'Review photo', assetVersion: 'test', picker: true, usable: false, errors: [], values: {},
    photo: { id: randomUUID(), status }, field, display, csrfToken: 'test',
    today: '2025-01-02', dateValue: photos.dateValue,
  });
  const detail = await render(null);
  assert.match(detail, /Remove from library/);
  assert.match(detail, /confirmArchive/);
  assert.match(detail, /stops public use.*file, consent evidence, and field record remain stored/);
  assert.doesNotMatch(await render(null, 'archived'), /Remove from library/);
  const recorded = await render({ fieldentryconsentdate: '2025-01-02', fieldentryincludeschild: true });
  assert.match(recorded, /<dt>Consent date<\/dt><dd>2 Jan 2025<\/dd>/);
  assert.match(recorded, /<dt>Child shown<\/dt><dd>Yes<\/dd>/);
  const legacy = await render({ fieldentryconsentdate: null, fieldentryincludeschild: null });
  assert.match(legacy, /<dt>Consent date<\/dt><dd>Not recorded<\/dd>/);
  assert.match(legacy, /<dt>Child shown<\/dt><dd>Not recorded<\/dd>/);
});

test('photo consent dates use Honiara today and reject dates before 1900', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T14:00:00Z') });
  assert.equal(photos.today(), '2026-12-02');
  assert.deepEqual(photos.reviewValues({ ...valid, consent_date: '2026-12-02' }).errors, []);
  assert.deepEqual(photos.reviewValues({ ...valid, consent_date: '1900-01-01' }).errors, []);
  assert.deepEqual(photos.reviewValues({ ...valid, consent_date: '2000-02-29' }).errors, []);
  for (const date of ['1899-12-31', '1900-02-29', '2026-12-03']) {
    assert.ok(photos.reviewValues({ ...valid, consent_date: date }).errors.length);
    assert.ok(photos.reviewValues({ ...valid, includes_child: 'yes', guardian_name: 'Guardian', guardian_consent_date: date }).errors.length);
    assert.ok(photos.reviewValues({ ...valid, guardian_consent_date: date }).errors.length);
  }
  assert.equal(photos.dateValue(new Date(2020, 0, 1)), '2020-01-01');
});

test('PNG is sniffed by bytes and uses a safe library key', () => {
  const { sniffImage } = require('../field/events');
  assert.deepEqual(sniffImage(Buffer.from('89504e470d0a1a0a00000000', 'hex')), { ext: 'png', type: 'image/png' });
  assert.equal(sniffImage(Buffer.from('89504e470d0a1a0b00000000', 'hex')), null);
  assert.equal(photos.safeKey(`library/${randomUUID()}.png`), true);
  assert.equal(photos.safeKey('../outside.png'), false);
});

test('multipart parser preserves image bytes and rejects duplicate fields', () => {
  const boundary = 'test-boundary';
  const image = Buffer.from([255, 216, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const field = (name, value) => Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n`), value, Buffer.from('\r\n')]);
  const make = (...parts) => ({ get: () => `multipart/form-data; boundary=${boundary}`, body: Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`)]) });
  const token = field('csrfToken', Buffer.from('token'));
  const file = field('image', image);
  assert.deepEqual(multipart(make(token, file)).image, image);
  assert.equal(multipart(make(token, token, file)), null);
});

const url = process.env.TEST_DATABASE_URL;
test('public eligibility ends with withdrawal, field conflicts or superseded evidence', { skip: !url }, async () => {
  const schema = `photo_test_${randomUUID().replaceAll('-', '')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema] });
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../db/migrations/015_photo_library.sql'), 'utf8'));
    const eventId = randomUUID(), id = randomUUID();
    await db('field_event').insert({ event_id: eventId, revision: 1 });
    const [entry] = await db('fieldentry').insert({ event_id: eventId, fieldentryreviewstatus: 'approved', fieldentryphotoconsent: true, fieldentryguardianconsent: true }).returning('fieldentryid');
    await db('field_event').where({ event_id: eventId }).update({ head_entry_id: entry.fieldentryid });
    const key = `field-entries/${entry.fieldentryid}/${randomUUID()}.jpg`;
    await db('photo').insert({ fieldentryid: entry.fieldentryid, fieldentryphotospath: key });
    await db('photo_library').insert({ id, object_key: key, field_entry_id: entry.fieldentryid, status: 'approved', alt_text: 'Water tank', consent_name: 'Person', consent_date: '2025-01-02', includes_child: true, guardian_name: 'Guardian', guardian_consent_date: '2025-01-03' });
    assert.equal(await photos.isUsable(db, id), true);
    await db('field_event').where({ event_id: eventId }).update({ conflicted: true });
    assert.equal(await photos.isUsable(db, id), false);
    await db('field_event').where({ event_id: eventId }).update({ conflicted: false, head_entry_id: null });
    assert.equal(await photos.isUsable(db, id), false);
    await db('field_event').where({ event_id: eventId }).update({ head_entry_id: entry.fieldentryid });
    await db('photo_library').where({ id }).update({ status: 'withdrawn' });
    assert.equal(await photos.isUsable(db, id), false);
    assert.equal(await photos.isUsable(db, 'bad-id'), false);
  } finally {
    await db.destroy();
    await admin.schema.dropSchemaIfExists(schema, true);
    await admin.destroy();
  }
});

test('legacy website photos keep consent, version and placements in the shared library', { skip: !url }, async () => {
  const schema = `photo_migration_${randomUUID().replaceAll('-', '')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema] });
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    for (const file of ['015_photo_library.sql', '015_site_images.sql']) await db.raw(readFileSync(join(__dirname, '../db/migrations', file), 'utf8'));
    await db('siteimageasset').insert([
      { objectkey: 'old/photo.png', objectetag: 'version', alttext: 'Family', consentby: 'Parent', consentdate: '2025-01-02', includeschild: true, guardianby: 'Parent', guardiandate: '2025-01-02' },
      { objectkey: 'old/withdrawn.jpg', objectetag: 'version-2', alttext: 'Other', consentby: 'Person', consentdate: '2025-01-02', includeschild: false, withdrawn: true },
    ]);
    await db('siteimage').insert({ imagekey: 'home.hero', objectkey: 'old/photo.png' });
    await db.raw(readFileSync(join(__dirname, '../db/migrations/021_shared_photo_library.sql'), 'utf8'));
    const slot = await db('siteimage').where({ imagekey: 'home.hero' }).first();
    const photo = await db('photo_library').where({ id: slot.photoid }).first();
    assert.equal(photo.object_key, 'old/photo.png');
    assert.equal(photo.object_etag, 'version');
    assert.equal(photo.guardian_name, 'Parent');
    assert.equal(await photos.isUsable(db, photo.id), true);
    const withdrawn = await db('photo_library').where({ object_key: 'old/withdrawn.jpg' }).first();
    assert.equal(await photos.isUsable(db, withdrawn.id), false);
  } finally {
    await db.destroy();
    await admin.schema.dropSchemaIfExists(schema, true);
    await admin.destroy();
  }
});
