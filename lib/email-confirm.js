// Confirms that a password sign-up owns the email address it gave.
//
// What this is, and isn't: it proves the person can read mail sent to that
// address, once, at sign-up. It is NOT a second factor at sign-in (that would
// ask for a fresh code every time), so it doesn't replace 2-Step Verification.
//
// How it works:
//   * Sign-up creates a random token, stores only its SHA-256 hash and an
//     expiry (7 days), and emails a link: /staff/confirm?token=...
//   * The link opens a page with a button (so a mail scanner that "clicks" links
//     can't confirm by accident); the button posts the token back. A token works
//     once and then is cleared.
//   * The admin sees "Email confirmed" next to the sign-up, and can't approve an
//     unconfirmed one while email sending is set up.
//   * Off until SES is configured (SES_FROM_EMAIL), same as the inquiry
//     notifications (lib/notify.js): with no email set up, sign-ups behave as before
//     (admin approval only) and the admin page says the email wasn't confirmed.
//   * The email never contains anything but a link and the site name.
const crypto = require('crypto');
const audit = require('./audit');
const notify = require('./notify');

const TTL_DAYS = 7;
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const enabled = () => Boolean(String(process.env.SES_FROM_EMAIL || '').trim());

/** Stores a fresh token for the account and returns it (the only time it exists in clear). */
async function issueToken(db, staffId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db('staffaccount').where({ staffid: staffId }).update({
    confirmtokenhash: hashToken(token),
    confirmtokenexpiresat: db.raw(`now() + interval '${TTL_DAYS} days'`),
  });
  return token;
}

function buildMessage(token, baseUrl) {
  const link = `${String(baseUrl || '').replace(/\/+$/, '')}/staff/confirm?token=${encodeURIComponent(token)}`;
  return {
    subject: 'Confirm your Solomon Rise & Care account',
    text: [
      'Someone asked for a staff account on the Solomon Rise & Care website with this email address.',
      '',
      `If it was you, confirm your email here (the link works for ${TTL_DAYS} days):`,
      link,
      '',
      'An SRCA admin still has to approve the account before you can sign in.',
      'If it wasn\'t you, ignore this email and nothing will happen.',
    ].join('\n'),
  };
}

/**
 * Emails the confirmation link. Best effort: a mail failure is logged and never
 * changes what the person sees. `send` is injectable for tests.
 */
async function sendConfirmation(db, staffId, email, { send = notify.sendWithSes, env = process.env } = {}) {
  if (!String(env.SES_FROM_EMAIL || '').trim()) return false;
  try {
    const token = await issueToken(db, staffId);
    const { subject, text } = buildMessage(token, env.APP_BASE_URL || '');
    await send({ from: env.SES_FROM_EMAIL, to: email, subject, text });
    return true;
  } catch (err) {
    console.error('Sign-up confirmation email failed:', err.message);
    return false;
  }
}

/** Uses a token once. Returns true when an account was confirmed. */
async function confirm(db, token, req = null) {
  const t = String(token || '');
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(t)) return false;
  return db.transaction(async (trx) => {
    const account = await trx('staffaccount').where({ confirmtokenhash: hashToken(t) })
      .where('confirmtokenexpiresat', '>', trx.fn.now()).forUpdate().first();
    if (!account || account.removedat) return false;
    await trx('staffaccount').where({ staffid: account.staffid }).update({
      emailconfirmedat: trx.fn.now(), confirmtokenhash: null, confirmtokenexpiresat: null,
    });
    await audit.record(trx, req, {
      action: 'staff.email_confirmed', targetType: 'staffaccount', targetId: account.staffid,
      message: `${account.loginemail} confirmed their email address`, actor: { staffId: account.staffid, email: account.loginemail },
    });
    return true;
  });
}

module.exports = { TTL_DAYS, enabled, issueToken, buildMessage, sendConfirmation, confirm, hashToken };
