const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const stories = require('../lib/stories');

const url = process.env.TEST_DATABASE_URL;
test('migration preserves old public stories and lifecycle hides drafts while retaining AI history', { skip: !url }, async () => {
  const schema = `story_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/migrations/010_stories.sql'), 'utf8'));
    await db.schema.alterTable('stories', (table) => table.uuid('photoid'));
    await db.raw('CREATE TABLE storydraft (storydraftid serial primary key, draftstatus text not null, draftstoryid integer REFERENCES stories(storyid), CONSTRAINT storydraft_published_ck CHECK (draftstatus <> \'published\' OR draftstoryid IS NOT NULL))');
    const [old] = await db('stories').insert({ title: 'Old', pillar: 'Education', summary: 'Summary', body: 'Body', consentname: 'Person', consentdate: '2020-01-02', includeschild: false }).returning('storyid');
    await db('storydraft').insert({ draftstatus: 'published', draftstoryid: old.storyid });
    await db.raw(readFileSync(join(__dirname, '../db/migrations/019_story_lifecycle.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../db/migrations/023_manual_story_drafts.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../db/migrations/037_story_order.sql'), 'utf8'));
    const blank = stories.values({});
    const draftId = await stories.save(db, blank, true);
    assert.equal(await stories.find(db, draftId, true), null);
    let draft = await stories.find(db, draftId);
    assert.equal(draft.status, 'draft');
    assert.equal(draft.child, '');
    const partial = { ...blank, id: draftId, title: 'Unfinished', child: 'yes', guardianName: 'Parent', consentConfirmed: 'yes' };
    await stories.save(db, partial, true);
    draft = await stories.find(db, draftId);
    assert.equal(draft.title, 'Unfinished');
    assert.equal(draft.guardianName, 'Parent');
    assert.equal(draft.consentConfirmed, 'yes');
    assert.equal(await stories.find(db, draftId, true), null);
    await stories.publish(db, { ...partial, pillar: 'Education', summary: 'Summary', body: 'Body', consentName: 'Person', consentDate: '2020-01-02', guardianDate: '2020-01-02' });
    assert.equal((await stories.find(db, draftId, true)).status, 'published');
    assert.equal(await stories.save(db, partial, true), null);
    assert.equal((await stories.find(db, draftId, true)).title, 'Unfinished');
    await stories.unpublish(db, draftId);
    await stories.deleteDraft(db, draftId);
    assert.equal((await stories.find(db, old.storyid, true)).status, 'published');
    assert.equal(await stories.deleteDraft(db, old.storyid), false);
    assert.equal(await stories.unpublish(db, old.storyid), true);
    assert.equal(await stories.find(db, old.storyid, true), null);
    assert.equal((await stories.list(db, true)).length, 0);
    assert.equal((await stories.find(db, old.storyid)).status, 'draft');
    const post = { id: old.storyid, title: 'Old', pillar: 'Education', summary: 'Summary', body: 'Body', consentName: 'Person', consentDate: '2020-01-02', child: 'no' };
    await stories.publish(db, post);
    assert.equal((await stories.find(db, old.storyid, true)).status, 'published');
    assert.equal(await stories.deleteDraft(db, old.storyid), false);
    await stories.unpublish(db, old.storyid);
    assert.equal(await stories.deleteDraft(db, old.storyid), true);
    const aiDraft = await db('storydraft').first();
    assert.equal(aiDraft.draftstatus, 'published');
    assert.equal(aiDraft.draftstoryid, null);
    assert.equal(await stories.find(db, old.storyid), null);
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});

test('story order: drag to reorder, publish or unpublish, with the editor consent rules', { skip: !url }, async () => {
  const { migrate } = require('./helpers/migrated-schema');
  const schema = `story_order_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  try {
    await admin.schema.createSchema(schema);
    await migrate(db);
    const ready = { pillar: 'Education', summary: 'S', body: 'B', consentname: 'Person', consentdate: '2020-01-02', includeschild: false, consentconfirmed: true };
    const add = async (row) => (await db('stories').insert({ summary: '', body: '', consentname: '', consentdate: '2020-01-02', includeschild: false, pillar: 'Education', ...row }).returning('storyid'))[0].storyid;
    const a = await add({ ...ready, title: 'A', published: true });
    const b = await add({ ...ready, title: 'B', published: true });
    const unfinished = await add({ title: 'Unfinished', published: false, consentname: '', consentconfirmed: false });
    const finished = await add({ ...ready, title: 'Finished', published: false });
    const withdrawn = await add({ ...ready, title: 'Withdrawn', published: false, consentwithdrawnat: new Date() });
    const titles = async (publicOnly) => (await stories.list(db, publicOnly)).map((s) => s.title);

    // Reorder and show a finished draft.
    let r = await stories.saveOrder(db, [finished, b, a], [unfinished, withdrawn]);
    assert.equal(r.ok, true);
    assert.deepEqual(r.published, [finished]);
    assert.deepEqual(await titles(true), ['Finished', 'B', 'A']);

    // Hiding unpublishes; it stays a draft that can be shown again.
    r = await stories.saveOrder(db, [b, a], [finished, unfinished, withdrawn]);
    assert.deepEqual(r.unpublished, [finished]);
    assert.deepEqual(await titles(true), ['B', 'A']);
    assert.equal((await stories.find(db, finished)).status, 'draft');

    // Refused: unfinished consent, withdrawn consent, a stale list. Nothing changes.
    assert.deepEqual(await stories.saveOrder(db, [unfinished, b, a], [finished, withdrawn]), { ok: false, reason: 'incomplete', title: 'Unfinished' });
    assert.deepEqual(await stories.saveOrder(db, [withdrawn, b, a], [finished, unfinished]), { ok: false, reason: 'withdrawn', title: 'Withdrawn' });
    assert.equal((await stories.saveOrder(db, [b, a], [finished])).reason, 'stale');
    assert.equal((await stories.saveOrder(db, [b, a, a], [finished, unfinished, withdrawn])).reason, 'stale');
    assert.deepEqual(await titles(true), ['B', 'A']);

    // New stories nobody has placed yet come first.
    await add({ ...ready, title: 'New', published: true });
    assert.deepEqual((await titles(true))[0], 'New');
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
