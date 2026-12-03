// Tests for the staff 2-Step Verification check (lib/mfa.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const mfa = require('../lib/mfa');

function withMode(value, fn) {
  const old = process.env.STAFF_MFA;
  if (value === undefined) delete process.env.STAFF_MFA; else process.env.STAFF_MFA = value;
  try { fn(); } finally {
    if (old === undefined) delete process.env.STAFF_MFA; else process.env.STAFF_MFA = old;
  }
}

test('reads Google amr claim as confirmed, not-used or unknown', () => {
  assert.equal(mfa.statusFrom({ amr: ['mfa', 'pwd', 'tel'] }), 'confirmed');
  assert.equal(mfa.statusFrom({ amr: ['pwd'] }), 'not-used');
  assert.equal(mfa.statusFrom({}), 'unknown');
  assert.equal(mfa.statusFrom({ amr: 'mfa' }), 'unknown'); // must be an array
});

test('record mode (the default) never refuses anyone', () => withMode(undefined, () => {
  assert.equal(mfa.mode(), 'record');
  assert.equal(mfa.allows('admin', 'unknown'), true);
  assert.equal(mfa.allows('admin', 'not-used'), true);
  assert.deepEqual(mfa.authUrlParams(), { claims: mfa.CLAIMS_REQUEST });
}));

test('require mode refuses staff-portal roles without confirmed MFA', () => withMode('require', () => {
  for (const role of ['admin', 'editor', 'viewer']) {
    assert.equal(mfa.allows(role, 'confirmed'), true);
    assert.equal(mfa.allows(role, 'not-used'), false);
    assert.equal(mfa.allows(role, 'unknown'), false);
  }
  assert.equal(mfa.allows('field', 'unknown'), true); // field agents use the device PIN
}));

test('a typo falls back to record, never to require', () => withMode('requre', () => {
  assert.equal(mfa.mode(), 'record');
  assert.equal(mfa.allows('admin', 'unknown'), true);
}));

test('off mode does not ask Google for the claims', () => withMode('off', () => {
  assert.deepEqual(mfa.authUrlParams(), {});
}));

test('the claims request is valid OpenID Connect JSON', () => {
  assert.deepEqual(JSON.parse(mfa.CLAIMS_REQUEST), {
    id_token: { amr: { essential: true }, auth_time: { essential: true } },
  });
});

test('Google sign-in URL carries the claims request', async () => {
  const express = require('express');
  const session = require('express-session');
  const old = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
  process.env.GOOGLE_CLIENT_ID = 'test-client';
  process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
  const app = express();
  app.use(session({ secret: 'test', resave: false, saveUninitialized: true }));
  app.use(require('../lib/auth').router());
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/auth/google`, { redirect: 'manual' });
    const url = new URL(res.headers.get('location'));
    assert.equal(url.hostname, 'accounts.google.com');
    assert.equal(url.searchParams.get('claims'), mfa.CLAIMS_REQUEST);
  } finally {
    server.close();
    for (const [k, v] of [['GOOGLE_CLIENT_ID', old.id], ['GOOGLE_CLIENT_SECRET', old.secret]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});
