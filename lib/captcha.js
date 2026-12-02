const crypto = require('crypto');
const { createChallenge, verifySolution } = require('altcha-lib');
const { deriveKey } = require('altcha-lib/algorithms/pbkdf2');

const LIFETIME_SECONDS = 600;

function secrets() {
  if (!process.env.SESSION_SECRET) throw new Error('SESSION_SECRET is required for inquiry verification');
  const key = label => crypto.createHmac('sha256', process.env.SESSION_SECRET).update(label).digest('hex');
  return { hmacSignatureSecret: key('inquiry-altcha-challenge'), hmacKeySignatureSecret: key('inquiry-altcha-key') };
}

async function newChallenge() {
  return createChallenge({
    algorithm: 'PBKDF2/SHA-256', cost: 100, counter: crypto.randomInt(1, 5001),
    keyPrefixLength: 4, deriveKey, expiresAt: new Date(Date.now() + LIFETIME_SECONDS * 1000),
    ...secrets(),
  });
}

async function consumeCaptcha(trx, payload) {
  const keys = secrets();
  if (typeof payload !== 'string' || payload.length > 4096) return false;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
  } catch (_) {
    return false;
  }
  const challenge = parsed?.challenge;
  const p = challenge?.parameters;
  const solution = parsed?.solution;
  if (!p || p.algorithm !== 'PBKDF2/SHA-256' || p.cost !== 100 || p.keyLength !== 32 ||
      !Number.isInteger(p.expiresAt) || p.expiresAt <= Date.now() / 1000 ||
      p.expiresAt > Date.now() / 1000 + LIFETIME_SECONDS ||
      !/^[0-9a-f]{64}$/.test(challenge.signature || '') ||
      !/^[0-9a-f]{64}$/.test(p.keySignature || '') ||
      !/^[0-9a-f]{64}$/.test(solution?.derivedKey || '') ||
      !Number.isInteger(solution?.counter) || solution.counter < 1 || solution.counter > 5000) return false;
  let result;
  try {
    result = await verifySolution({ challenge, solution, deriveKey, ...keys });
  } catch (_) {
    return false;
  }
  if (!result.verified) return false;
  const inserted = await trx('inquiry_captcha_used')
    .insert({ signature: challenge.signature, expires_at: new Date(p.expiresAt * 1000) })
    .onConflict('signature').ignore().returning('signature');
  if (!inserted.length) return false;
  await trx('inquiry_captcha_used').where('expires_at', '<', trx.fn.now()).delete();
  return true;
}

module.exports = { newChallenge, consumeCaptcha };
