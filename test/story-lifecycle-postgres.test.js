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
