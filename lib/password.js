// Password hashing for reviewer sign-in (lib/auth.js). Uses scrypt from Node's
// own crypto module, so there is no extra package to trust. Format stored:
//   scrypt$N$r$p$salt(base64)$hash(base64)
// The cost settings are stored with each hash so they can be raised later
// without breaking passwords that already exist.
const crypto = require('crypto');

const N = 2 ** 15;
const R = 8;
const P = 1;
const KEYLEN = 32;
const MAXMEM = 64 * 1024 * 1024;

const scrypt = (password, salt, n, r, p) => new Promise((resolve, reject) => {
  crypto.scrypt(password, salt, KEYLEN, { N: n, r, p, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key)));
});

async function hash(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt, N, R, P);
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

/** True when the password matches the stored hash. Never throws on bad input. */
async function verify(password, stored) {
  try {
    const [scheme, n, r, p, salt, key] = String(stored || '').split('$');
    if (scheme !== 'scrypt' || !salt || !key) return false;
    const expected = Buffer.from(key, 'base64');
    const actual = await scrypt(String(password), Buffer.from(salt, 'base64'), Number(n), Number(r), Number(p));
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

// A real hash to compare against when the account doesn't exist, so a wrong
// username takes as long as a wrong password and can't be told apart by timing.
let decoy = null;
async function verifyDecoy(password) {
  if (!decoy) decoy = await hash(crypto.randomBytes(8).toString('hex'));
  await verify(password, decoy);
}

// 16 characters from an alphabet without look-alikes (no 0/O, 1/l/I), about
// 90 bits, easy to read out loud or copy from a chat.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
function generate(length = 16) {
  let out = '';
  while (out.length < length) {
    const b = crypto.randomBytes(1)[0];
    if (b < 256 - (256 % ALPHABET.length)) out += ALPHABET[b % ALPHABET.length]; // no modulo bias
  }
  return out;
}

module.exports = { hash, verify, verifyDecoy, generate };
