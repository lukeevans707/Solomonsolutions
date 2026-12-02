const { test } = require('node:test');
const assert = require('node:assert/strict');
const stories = require('./stories');
const photos = require('./photos');

const valid = { title: 'A story', pillar: 'Education', summary: 'A summary', body: 'The story', consentName: 'Contributor', consentDate: '2020-01-01', child: 'no', guardianName: '', guardianDate: '', consentConfirmed: 'yes' };

test('publishing requires valid permission including guardian consent for children', () => {
  assert.deepEqual(stories.validate(valid), []);
  assert.ok(stories.validate({ ...valid, child: 'yes' }).some((error) => error.includes('guardian')));
  assert.deepEqual(stories.validate({ ...valid, child: 'yes', guardianName: 'Guardian', guardianDate: '2020-01-01' }), []);
  assert.ok(stories.validate({ ...valid, consentDate: '2020-02-30', consentConfirmed: '' }).length >= 2);
  assert.ok(stories.validate({ ...valid, pillar: '' }).some((error) => error.includes('pillar')));
});

test('drafts accept empty and partial fields but publication requires story consent without a photo', () => {
  assert.deepEqual(stories.validate({}, true), []);
  assert.deepEqual(stories.validate({ title: 'In progress', child: 'yes' }, true), []);
  assert.ok(stories.validate({ ...valid, photoId: '', consentConfirmed: '' }).some((error) => error.includes('permission')));
  assert.deepEqual(stories.validate({ ...valid, child: 'no', guardianName: '', guardianDate: '' }), []);
});

test('consent dates use the Honiara calendar and reject invalid or out-of-range dates', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T14:00:00Z') });
  assert.equal(stories.today(), '2026-12-03');
  for (const date of ['1899-12-31', '1900-02-29', '2020-02-30', '2026-12-04']) {
    assert.ok(stories.validate({ ...valid, consentDate: date }).some((error) => error.includes('consent date')));
    assert.ok(stories.validate({ ...valid, child: 'yes', guardianName: 'Parent', guardianDate: date }).some((error) => error.includes('guardian consent date')));
    assert.ok(stories.validate({ consentDate: date }, true).some((error) => error.includes('consent date')));
    assert.ok(stories.validate({ guardianDate: date }, true).some((error) => error.includes('guardian consent date')));
  }
  for (const date of ['1900-01-01', '2000-02-29', '2026-12-03']) {
    assert.deepEqual(stories.validate({ ...valid, consentDate: date, child: 'yes', guardianName: 'Parent', guardianDate: date }), []);
  }
});

test('invalid story ids do not reach the database', async () => {
  assert.equal(await stories.find(() => { throw new Error('unexpected query'); }, 'not-an-id', true), null);
});

test('public stories show only usable photos, and edits retain withdrawn selections', async (t) => {
  const id = '11111111-1111-4111-8111-111111111111';
  let usable = true;
  t.mock.method(photos, 'isUsable', async () => usable);
  const row = { storyid: 1, title: 'A story', photoid: id };
  const db = (table) => ({
    where() { return this; },
    whereNull() { return this; },
    async first() { return table === 'stories' ? row : { alt_text: 'A family outside' }; },
  });
  let story = await stories.find(db, 1, true);
  assert.equal(story.photoId, id);
  assert.equal(story.photoAlt, 'A family outside');
  usable = false;
  story = await stories.find(db, 1, true);
  assert.equal(story.photoId, '');
  story = await stories.find(db, 1);
  assert.equal(story.photoId, id);
  assert.equal(story.photoUsable, false);
  row.photoid = null;
  assert.equal((await stories.find(db, 1, true)).photoId, '');
});

test('public queries exclude drafts and withdrawn stories through their complete lifecycle', async () => {
  const rows = [
    { storyid: 1, title: 'Published', published: true, consentwithdrawnat: null },
    { storyid: 2, title: 'Withdrawn', published: true, consentwithdrawnat: new Date() },
  ];
  const db = () => {
    const conditions = [];
    const matching = () => rows.filter((row) => conditions.every((condition) => condition(row)));
    const query = {
      where(key, value) {
        const values = typeof key === 'object' ? key : { [key]: value };
        Object.entries(values).forEach(([name, expected]) => conditions.push((row) => String(row[name]) === String(expected)));
        return this;
      },
      whereNull(name) { conditions.push((row) => row[name] == null); return this; },
      orderBy() { return this; },
      first() { return Promise.resolve(matching()[0]); },
      update(values) {
        const found = matching();
        found.forEach((row) => Object.assign(row, values));
        return { returning: async () => found.map((row) => ({ storyid: row.storyid })), then: (resolve) => resolve(found.length) };
      },
      del() {
        const found = matching();
        found.forEach((row) => rows.splice(rows.indexOf(row), 1));
        return Promise.resolve(found.length);
      },
      then(resolve) { return Promise.resolve(matching()).then(resolve); },
    };
    return query;
  };
  db.fn = { now: () => new Date() };
  assert.deepEqual((await stories.list(db, true)).map((story) => story.id), [1]);
  assert.equal(await stories.deleteDraft(db, 1), false);
  assert.equal(await stories.unpublish(db, 1), true);
  assert.equal(await stories.find(db, 1, true), null);
  assert.equal((await stories.find(db, 1)).status, 'draft');
  assert.deepEqual(await stories.list(db, true), []);
  await stories.publish(db, { ...valid, id: 1 });
  assert.equal((await stories.find(db, 1, true)).status, 'published');
  assert.equal(await stories.deleteDraft(db, 1), false);
  assert.equal(await stories.unpublish(db, 1), true);
  assert.equal(await stories.deleteDraft(db, 1), true);
  assert.equal(await stories.find(db, 1), null);
  assert.equal(await stories.unpublish(db, 2), false);
  assert.equal(await stories.deleteDraft(db, 2), false);
});
