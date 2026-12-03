const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const session = require('express-session');
const { OAuth2Client } = require('google-auth-library');

process.env.GOOGLE_CLIENT_ID = 'test-client';
process.env.GOOGLE_CLIENT_SECRET = 'test-secret';

let account = { staffid: 42, loginemail: 'agent@example.test', googlesub: 'google-id', accessrole: 'field', isactive: true };
const trx = (table) => ({
  where() { return this; },
  async first() {
    return table === 'staffaccount' ? account : { stafffirstname: 'Field', stafflastname: 'Agent' };
  },
  async update() { return 1; },
});
trx.fn = { now: () => new Date() };
trx.raw = async () => {};
trx.transaction = (fn) => fn(trx);
require('../lib/db').getDb = () => Promise.resolve(trx);
require('../lib/audit').log = () => {};

const auth = require('../lib/auth');
const originalGetToken = OAuth2Client.prototype.getToken;
const originalVerify = OAuth2Client.prototype.verifyIdToken;
let nonce;
let authTimeOffset = 0;
OAuth2Client.prototype.getToken = async () => ({ tokens: { id_token: 'test-token' } });
OAuth2Client.prototype.verifyIdToken = async () => ({
  getPayload: () => ({ sub: 'google-id', email: account.loginemail, email_verified: true, nonce, auth_time: Math.floor(Date.now() / 1000) + authTimeOffset }),
});

test('field agents can sign in from either entry without gaining staff access', async () => {
  const app = express();
  app.set('view engine', 'ejs');
  app.use(session({ secret: 'local-test-secret', resave: false, saveUninitialized: false }));
  app.use(auth.router());
  app.use('/field', require('../field/router'));
  app.use('/admin', auth.requireArea('staff'), (req, res) => res.send('Staff portal'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = (response) => response.headers.get('set-cookie')?.split(';')[0];
  const login = async (area, next) => {
    const start = await fetch(`${base}/auth/google?app=${area}&next=${encodeURIComponent(next)}`, { redirect: 'manual' });
    const google = new URL(start.headers.get('location'));
    nonce = google.searchParams.get('nonce');
    return fetch(`${base}/auth/google/callback?state=${encodeURIComponent(google.searchParams.get('state'))}&code=test`, {
      redirect: 'manual', headers: { cookie: cookie(start) },
    });
  };
  try {
    let response = await login('staff', '/admin/staff');
    assert.equal(response.headers.get('location'), '/field/home?field_auth=1');
    const fieldCookie = cookie(response);
    assert.match(response.headers.get('set-cookie'), /Expires=/);
    assert.ok(new Date(/Expires=([^;]+)/.exec(response.headers.get('set-cookie'))[1]).getTime() - Date.now() > 29 * 86400000);
    const home = await fetch(`${base}/field/home`, { headers: { cookie: fieldCookie } });
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Install app/);
    const admin = await fetch(`${base}/admin`, { redirect: 'manual', headers: { cookie: fieldCookie } });
    assert.equal(admin.status, 302);
    assert.equal(admin.headers.get('location'), '/staff/login');

    const eventModule = require('../field/events');
    const originalStatus = eventModule.unresolvedClientIds;
    eventModule.unresolvedClientIds = async (db, ids) => ids.slice(0, 1);
    try {
      const id = '00000000-0000-4000-8000-000000000001';
      const status = (ids, userCookie) => fetch(`${base}/field/api/conflicts/status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(userCookie ? { cookie: userCookie } : {}) },
        body: JSON.stringify({ clientIds: ids }),
      });
      assert.equal((await status([id])).status, 401);
      assert.equal((await status(['bad-id'], fieldCookie)).status, 400);
      assert.equal((await status(Array(101).fill(id), fieldCookie)).status, 400);
      const valid = await status([id], fieldCookie);
      assert.equal(valid.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await valid.json(), { unresolved: [id] });
    } finally { eventModule.unresolvedClientIds = originalStatus; }

    response = await login('field', '/field/events/new');
    assert.equal(response.headers.get('location'), '/field/events/new?field_auth=1');
    const event = await fetch(`${base}/field/events/new`, { headers: { cookie: cookie(response) } });
    assert.equal(event.status, 200);
    response = await login('staff', '/field/sync');
    assert.equal(response.headers.get('location'), '/field/sync?field_auth=1');

    const reset = async (signedInCookie) => {
      const start = await fetch(`${base}/auth/google?app=field&pin_reset=1`, {
        redirect: 'manual', headers: signedInCookie ? { cookie: signedInCookie } : {},
      });
      const google = new URL(start.headers.get('location'));
      assert.equal(google.searchParams.get('prompt'), 'login');
      assert.equal(google.searchParams.get('max_age'), '0');
      nonce = google.searchParams.get('nonce');
      return fetch(`${base}/auth/google/callback?state=${encodeURIComponent(google.searchParams.get('state'))}&code=test`, {
        redirect: 'manual', headers: { cookie: cookie(start) || signedInCookie },
      });
    };
    response = await reset();
    assert.equal(response.headers.get('location'), '/field/home?pin_reset=1&field_auth=1');
    const resetCookie = cookie(response);
    const consume = (origin, userCookie = resetCookie) => fetch(`${base}/field/api/pin-reset`, {
      method: 'POST', headers: { cookie: userCookie, origin },
    });
    assert.equal((await consume('https://untrusted.example')).status, 403);
    assert.equal((await consume(base)).status, 200);
    assert.equal((await consume(base)).status, 403);
    response = await reset(fieldCookie);
    const boundResetCookie = cookie(response);
    account = { ...account, staffid: 43, loginemail: 'different@example.test' };
    response = await reset(boundResetCookie);
    assert.equal(response.headers.get('location'), '/field/home?pin_reset_failed=1');
    account = { ...account, staffid: 42, loginemail: 'agent@example.test' };
    authTimeOffset = -3600;
    response = await reset(fieldCookie);
    assert.equal(response.headers.get('location'), '/field/login');
    authTimeOffset = 0;
    // A reset intent without a field session must not authorize a cross-origin or repeat grant.
    response = await reset();
    const noOriginCookie = cookie(response);
    assert.equal((await consume('https://untrusted.example', noOriginCookie)).status, 403);
    assert.equal((await consume(base, noOriginCookie)).status, 200);
    assert.equal((await consume(base, noOriginCookie)).status, 403);

    account = { ...account, isactive: false };
    response = await login('staff', '/admin');
    assert.equal(response.headers.get('location'), '/staff/login');
    account = { ...account, isactive: true, accessrole: 'editor' };
    response = await login('field', '/field/home');
    assert.equal(response.headers.get('location'), '/field/login');
    response = await login('staff', '/admin');
    assert.equal(response.headers.get('location'), '/admin');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    OAuth2Client.prototype.getToken = originalGetToken;
    OAuth2Client.prototype.verifyIdToken = originalVerify;
  }
});
