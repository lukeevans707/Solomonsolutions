// Spam protection for the public inquiry form, using ALTCHA (self-hosted).
//
// Why ALTCHA and not a "click the pictures" CAPTCHA or Cloudflare Turnstile:
//   * Nothing third-party loads, so no extra cookies, no tracking, and nothing
//     extra to download on a slow 3G phone in the Solomon Islands.
//   * No puzzle to solve: the visitor's browser quietly does a small amount of
//     maths (proof of work). That costs a real person a second or two, but makes
//     sending thousands of spam messages expensive for a bot.
//
// How it works:
//   1. The form asks /captcha/challenge (routes/captcha.js) for a challenge.
//      We sign it with a key derived from SESSION_SECRET, so a bot can't make up
//      its own easy challenge.
//   2. The widget finds the answer and puts it in a hidden "altcha" field.
//   3. On submit, consumeCaptcha() checks the signature, the expiry and the
//      answer, then records the challenge as used, so one solved challenge can't
//      be replayed to send many messages.
const crypto = require('crypto');
const { createChallenge, verifySolution } = require('altcha-lib');
const { deriveKey } = require('altcha-lib/algorithms/pbkdf2');

// A challenge must be solved and sent within 10 minutes.
const LIFETIME_SECONDS = 600;

// Two signing keys, both derived from SESSION_SECRET with HMAC and a different
// label, so we don't need another secret in AWS and the keys can't be mixed up.
function secrets() {
  if (!process.env.SESSION_SECRET) throw new Error('SESSION_SECRET is required for inquiry verification');
  const key = label => crypto.createHmac('sha256', process.env.SESSION_SECRET).update(label).digest('hex');
  return { hmacSignatureSecret: key('inquiry-altcha-challenge'), hmacKeySignatureSecret: key('inquiry-altcha-key') };
}

// Creates a fresh signed challenge. "cost" and the random counter (1-5000)
// set how much work the browser must do: enough to slow bots, small enough
// for a cheap Android phone.
async function newChallenge() {
  return createChallenge({
    algorithm: 'PBKDF2/SHA-256', cost: 100, counter: crypto.randomInt(1, 5001),
    keyPrefixLength: 4, deriveKey, expiresAt: new Date(Date.now() + LIFETIME_SECONDS * 1000),
    ...secrets(),
  });
}

// Returns true only for a valid, unexpired, never-used solution. Runs inside the
// same database transaction that saves the inquiry, so a message is never
// saved without a valid check, and the check is never "used up" by a message
// that then failed to save.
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
  //   Reject anything that doesn't look exactly like what newChallenge() made before
  //   spending CPU on the real check (cheap input validation first).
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
  //   Replay protection: the challenge signature is the primary key, so a second
  //   use of the same solution inserts nothing and is refused.
  const inserted = await trx('inquiry_captcha_used')
    .insert({ signature: challenge.signature, expires_at: new Date(p.expiresAt * 1000) })
    .onConflict('signature').ignore().returning('signature');
  if (!inserted.length) return false;
  //   Housekeeping: expired signatures can't be replayed anyway, so drop them.
  await trx('inquiry_captcha_used').where('expires_at', '<', trx.fn.now()).delete();
  return true;
}

module.exports = { newChallenge, consumeCaptcha };
