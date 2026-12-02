const test = require('node:test');
const assert = require('node:assert/strict');
const { createChallenge, solveChallenge } = require('altcha-lib');
const { deriveKey } = require('altcha-lib/algorithms/pbkdf2');
const crypto = require('node:crypto');
const { newChallenge, consumeCaptcha } = require('../lib/captcha');

function transaction() {
  const used = new Set();
  function trx() {
    return {
      insert(row) {
        return { onConflict() { return { ignore() { return { async returning() {
          if (used.has(row.signature)) return [];
          used.add(row.signature);
          return [row.signature];
        } }; } }; } };
      },
      where() { return { async delete() {} }; },
    };
  }
  trx.fn = { now: () => new Date() };
  return trx;
}

async function payload(challenge) {
  const solution = await solveChallenge({ challenge, deriveKey });
  return Buffer.from(JSON.stringify({ challenge, solution })).toString('base64');
}

test('accepts a valid challenge only once and rejects tampering', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  const trx = transaction();
  const challenge = await newChallenge();
  const solved = await payload(challenge);
  const altered = JSON.parse(Buffer.from(solved, 'base64').toString());
  altered.challenge.parameters.cost = 1;
  assert.equal(await consumeCaptcha(trx, Buffer.from(JSON.stringify(altered)).toString('base64')), false);
  assert.equal(await consumeCaptcha(trx, solved), true);
  assert.equal(await consumeCaptcha(trx, solved), false);
  assert.equal(await consumeCaptcha(trx, 'invalid'), false);
});

test('rejects expired signed challenges', async () => {
  process.env.SESSION_SECRET = 'test-secret';
  const key = label => crypto.createHmac('sha256', process.env.SESSION_SECRET).update(label).digest('hex');
  const challenge = await createChallenge({
    algorithm: 'PBKDF2/SHA-256', cost: 100, counter: 1, keyPrefixLength: 4, deriveKey,
    expiresAt: new Date(Date.now() - 10000),
    hmacSignatureSecret: key('inquiry-altcha-challenge'),
    hmacKeySignatureSecret: key('inquiry-altcha-key'),
  });
  assert.equal(await consumeCaptcha(transaction(), await payload(challenge)), false);
});
