const { test } = require('node:test');
const assert = require('node:assert/strict');
const { save } = require('./site-text-history');
const { defaults } = require('./site-text');

test('saves previous text and editor together with each change', async () => {
  const values = new Map();
  const revisions = [];
  const trx = (table) => table === 'sitetext' ? {
    where: ({ textkey }) => ({ first: async () => values.has(textkey) ? { textvalue: values.get(textkey) } : undefined }),
    insert: (row) => ({ onConflict: () => ({ merge: async () => values.set(row.textkey, row.textvalue) }) }),
  } : { insert: async (row) => revisions.push(row) };
  trx.fn = { now: () => 'now' };
  trx.raw = async () => {};
  const db = { transaction: (fn) => fn(trx) };
  assert.equal(await save(db, 'home.heading', 'First', 'admin@example.com'), true);
  assert.equal(await save(db, 'home.heading', 'Second', 'admin@example.com'), true);
  assert.equal(await save(db, 'home.heading', 'Second', 'admin@example.com'), false);
  assert.deepEqual(revisions.map((r) => [r.previousvalue, r.textvalue, r.actoremail]), [
    [defaults['home.heading'], 'First', 'admin@example.com'], ['First', 'Second', 'admin@example.com'],
  ]);
});

test('versions group one save, rebuild the site as of a version, and restore it as a new version', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const knex = require('knex');
  const { randomBytes } = require('node:crypto');
  const { readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const h = require('./site-text-history');
  const url = process.env.TEST_DATABASE_URL;
  const schema = `sitehistory_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 4 } });
  try {
    await admin.schema.createSchema(schema);
    await db.raw('CREATE TABLE sitetext (textkey varchar(100) PRIMARY KEY, textvalue text NOT NULL, updatedat timestamptz);');
    await db.raw(readFileSync(join(__dirname, '../db/migrations/012_site_text_history.sql'), 'utf8'));
    await h.saveMany(db, { 'about.projects': 'First', 'impact.heading': 'Results' }, 'a@example.test');
    await h.saveMany(db, { 'about.projects': 'Second' }, 'b@example.test');

    const versions = await h.listVersions(db);
    assert.equal(versions.length, 2);
    assert.deepEqual(versions[1].keys, ['about.projects', 'impact.heading']);
    const first = versions[1].id;
    assert.deepEqual((await h.versionChanges(db, first)).map((c) => [c.key, c.previous]), [['about.projects', defaults['about.projects']], ['impact.heading', defaults['impact.heading']]]);
    assert.equal(await h.versionChanges(db, '1'), null); // inside a version, not its id

    const then = await h.textAt(db, first);
    assert.equal(then['about.projects'], 'First');
    assert.equal(then['impact.heading'], 'Results');

    assert.deepEqual(await h.restoreVersion(db, first, 'c@example.test'), ['about.projects']);
    assert.equal((await h.currentText(db))['about.projects'], 'First');
    assert.equal((await h.listVersions(db)).length, 3);
    assert.equal(h.pageFor('impact.heading').path, '/impact');
    assert.equal(h.pageFor('footer.tagline').path, '/');
  } finally {
    await db.destroy();
    await admin.schema.dropSchemaIfExists(schema, true);
    await admin.destroy();
  }
});
