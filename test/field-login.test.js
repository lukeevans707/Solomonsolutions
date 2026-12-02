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
OAuth2Client.prototype.getToken = async () => ({ tokens: { id_token: 'test-token' } });
OAuth2Client.prototype.verifyIdToken = async () => ({
  getPayload: () => ({ sub: 'google-id', email: account.loginemail, email_verified: true, nonce }),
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
    assert.equal(response.headers.get('location'), '/field/home');
    const fieldCookie = cookie(response);
    assert.match(response.headers.get('set-cookie'), /Expires=/);
    assert.ok(new Date(/Expires=([^;]+)/.exec(response.headers.get('set-cookie'))[1]).getTime() - Date.now() > 29 * 86400000);
    const home = await fetch(`${base}/field/home`, { headers: { cookie: fieldCookie } });
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Install app/);
    const admin = await fetch(`${base}/admin`, { redirect: 'manual', headers: { cookie: fieldCookie } });
    assert.equal(admin.status, 302);
    assert.equal(admin.headers.get('location'), '/staff/login');

    response = await login('field', '/field/events/new');
    assert.equal(response.headers.get('location'), '/field/events/new');
    const event = await fetch(`${base}/field/events/new`, { headers: { cookie: cookie(response) } });
    assert.equal(event.status, 200);
    response = await login('staff', '/field/sync');
    assert.equal(response.headers.get('location'), '/field/sync');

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
