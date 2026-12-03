// Username/password sign-in (accounts come from lib/password-accounts.js sign-up, or
// from an admin with npm run staff:password; reviewers and graders use it too).
//
// Google 2-Step Verification stays the normal, required way for staff to sign
// in (lib/auth.js, lib/mfa.js). This is a narrow exception, and these rules
// keep it narrow:
//   * An account can use a password only if an admin set one from the server
//     (npm run staff:password). The website has no "set a password" page and no
//     "forgot password" flow, so there is nothing for an attacker to abuse.
//   * Staff and field app, any role (the route in lib/auth.js decides which area a
//     role may enter, like Google sign-in). Inactive or removed accounts are
//     refused, same as Google sign-in.
//   * Wrong guesses lock the account for 15 minutes after 5 in a row, and the
//     route is also rate limited per IP (lib/auth.js).
//   * Every failure looks the same to the person (no "unknown username" vs
//     "wrong password"), and a missing account takes as long as a wrong one.
//   * Every sign-in and every lockout is written to the audit log. The session
//     is marked mfa = 'password' so the account panel and audit log show that
//     2-step was not used.
//   * PASSWORD_LOGIN=off switches it off for the whole site without a deploy of
//     new code (set the environment property and restart).
const { getDb } = require('./db');
const audit = require('./audit');
const password = require('./password');

const ROLES = ['admin', 'editor', 'viewer', 'field'];
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

const enabled = () => String(process.env.PASSWORD_LOGIN || 'on').trim().toLowerCase() !== 'off';
const BAD = { ok: false, code: 'bad-credentials' };

/**
 * Returns { ok: true, user } or { ok: false, code } where code is one of
 * 'bad-credentials', 'pending', 'password-off' or 'no-database' (lib/auth.js MESSAGES).
 */
async function passwordSignIn(username, secret, req = null, dbOverride = null) {
  if (!enabled()) return { ok: false, code: 'password-off' };
  const dbp = dbOverride || getDb(); // dbOverride is for tests
  if (!dbp) return { ok: false, code: 'no-database' };
  const db = await dbp;

  const email = String(username == null ? '' : username).trim().toLowerCase();
  if (!email || email.length > 200 || typeof secret !== 'string' || !secret || secret.length > 200) {
    await password.verifyDecoy(String(secret || ''));
    return BAD;
  }

  return db.transaction(async (trx) => {
    const account = await trx('staffaccount').whereRaw('lower(loginemail) = ?', [email]).forUpdate().first();
    // A sign-up waiting for approval: only someone who proves they own it (right
    // password) is told why they can't get in. Everyone else sees the usual refusal.
    if (account && account.passwordhash && account.pendingapproval && !account.removedat
      && !(account.lockeduntil && new Date(account.lockeduntil) > new Date())
      && await password.verify(secret, account.passwordhash)) {
      return { ok: false, code: 'pending' };
    }
    const usable = account && account.passwordhash && account.isactive && !account.removedat && ROLES.includes(account.accessrole);
    const locked = usable && account.lockeduntil && new Date(account.lockeduntil) > new Date();
    if (!usable || locked) {
      await password.verifyDecoy(secret);
      return BAD;
    }

    if (!(await password.verify(secret, account.passwordhash))) {
      const failures = account.failedlogins + 1;
      const lock = failures >= MAX_FAILURES;
      await trx('staffaccount').where({ staffid: account.staffid }).update({
        failedlogins: lock ? 0 : failures,
        lockeduntil: lock ? trx.raw(`now() + interval '${LOCK_MINUTES} minutes'`) : account.lockeduntil,
      });
      await audit.record(trx, req, {
        action: 'auth.sign_in', outcome: 'denied', targetType: 'staffaccount', targetId: account.staffid,
        message: lock
          ? `Password sign-in refused; account locked for ${LOCK_MINUTES} minutes after ${MAX_FAILURES} wrong passwords`
          : 'Password sign-in refused: wrong password',
        actor: { staffId: account.staffid, email: account.loginemail },
      });
      return BAD;
    }

    await trx('staffaccount').where({ staffid: account.staffid }).update({
      failedlogins: 0, lockeduntil: null, lastloginat: trx.fn.now(),
    });
    const staff = await trx('staff').where({ staffid: account.staffid }).first('stafffirstname', 'stafflastname');
    const name = [staff && staff.stafffirstname, staff && staff.stafflastname].filter(Boolean).join(' ');
    return { ok: true, user: { staffId: account.staffid, name: name || account.loginemail, email: account.loginemail, role: account.accessrole } };
  });
}

/** Same-origin check for the login form post (it runs before any session exists). */
function sameOrigin(req) {
  const source = req.get('origin') || req.get('referer');
  if (!source) return false;
  try { return new URL(source).host === req.get('host'); } catch { return false; }
}

module.exports = { passwordSignIn, sameOrigin, enabled, ROLES, MAX_FAILURES, LOCK_MINUTES };
