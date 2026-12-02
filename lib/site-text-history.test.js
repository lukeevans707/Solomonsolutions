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
