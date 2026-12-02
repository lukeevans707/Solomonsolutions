const test = require('node:test');
const assert = require('node:assert/strict');
const { KnexSessionStore } = require('../lib/session-store');

test('stale sign-in sessions cannot survive revoked access or role changes', async () => {
  let account = { isactive: true, removedat: null, accessrole: 'admin' };
  let saved = { cookie: {}, user: { staffId: 1, role: 'admin' } };
  let accountReads = 0;
  const db = (table) => ({
    where() { return this; },
    andWhere() { return this; },
    async first() {
      if (table === 'session') return { sess: JSON.stringify(saved) };
      accountReads += 1;
      return account;
    },
  });
  const store = new KnexSessionStore();
  store.db = async () => db;
  const load = () => new Promise((resolve, reject) => store.get('sid', (err, sess) => err ? reject(err) : resolve(sess)));

  assert.deepEqual(await load(), saved);
  account = { ...account, isactive: false };
  assert.equal(await load(), null);
  account = { ...account, isactive: true, accessrole: 'viewer' };
  assert.equal(await load(), null);
  account = { ...account, accessrole: 'admin', removedat: new Date() };
  assert.equal(await load(), null);
  account = null;
  assert.equal(await load(), null);

  saved = { cookie: {}, oauth: { state: 'pending' } };
  const reads = accountReads;
  assert.deepEqual(await load(), saved);
  assert.equal(accountReads, reads);
});
