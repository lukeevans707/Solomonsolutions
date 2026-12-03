const test = require('node:test');
const assert = require('node:assert/strict');
const { KnexSessionStore } = require('../lib/session-store');

const express = require('express');
const { router: authRouter } = require('../lib/auth');
const audit = require('../lib/audit');

test('logout destroys session and redirects staff and field users to their destinations; GET cannot log out', async (t) => {
  t.mock.method(audit, 'log', () => {});
  for (const [area, expected] of [['staff', '/'], ['field', '/field/login']]) {
    let destroyed = false;
    const app = express();
    app.use((req, res, next) => {
      req.session = { user: { area }, destroy(callback) { destroyed = true; callback(); } };
      next();
    });
    app.use(authRouter());
    const server = app.listen(0);
    t.after(() => server.close());
    const url = `http://127.0.0.1:${server.address().port}/auth/logout`;

    assert.equal((await fetch(url, { redirect: 'manual' })).status, 404);
    assert.equal(destroyed, false);

    const response = await fetch(url, { method: 'POST', redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), expected);
    assert.match(response.headers.get('set-cookie'), /^srca\.sid=/);
    assert.equal(destroyed, true);
  }
});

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
