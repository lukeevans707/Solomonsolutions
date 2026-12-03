// Creating and managing username/password accounts (the sign-in itself is in
// lib/password-login.js).
//
// Sign-up rules, so that "anyone can ask" never means "anyone gets in":
//   * A sign-up creates an account with access OFF and PendingApproval set. It
//     can't sign in until an admin approves it on the Staff access page and
//     chooses its role. Nobody gets a role by signing up.
//   * Sign-up never touches an existing account. If the email is already used
//     (Google or password, active or not) or was removed by an admin, nothing
//     happens and the person sees the same "thanks" page, so the form can't be
//     used to find out who has an account, or to put a password on someone
//     else's account.
//   * Passwords are at least 12 characters and checked against a short list of
//     very common ones. Only a salted scrypt hash is stored (lib/password.js).
//   * Every sign-up, approval and password change is written to the audit log
//     in the same transaction. The password is never logged.
//   * SELF_SIGNUP=off closes the sign-up page.
const { lockAccessChanges, AccessError, ROLES } = require('./staff-access');
const audit = require('./audit');
const password = require('./password');
const emailConfirm = require('./email-confirm');

const MIN_LENGTH = 12;
const MAX_LENGTH = 200;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COMMON = new Set([
  'password1234', 'password12345', 'passwordpassword', '123456789012', '1234567890123', 'qwertyuiop12', 'qwertyuiopasdf',
  'iloveyou1234', 'letmein12345', 'welcome12345', 'admin1234567', 'administrator', 'solomonrise1', 'solomonrise12',
  'changeme1234', 'abcdefghijkl', 'abc123abc123', '111111111111', '000000000000',
]);
const clean = (v, max) => String(v == null ? '' : v).trim().replace(/\s+/g, ' ').slice(0, max);

const signupEnabled = () => String(process.env.SELF_SIGNUP || 'on').trim().toLowerCase() !== 'off';

/** Problems with a proposed password, as sentences to show the person. */
function passwordProblems(secret, email = '') {
  const s = String(secret == null ? '' : secret);
  const problems = [];
  if (s.length < MIN_LENGTH) problems.push(`Use at least ${MIN_LENGTH} characters. A few random words work well.`);
  else if (s.length > MAX_LENGTH) problems.push(`Use at most ${MAX_LENGTH} characters.`);
  else if (COMMON.has(s.toLowerCase()) || /^(.)\1+$/.test(s)) problems.push('That password is too common. Choose something less guessable.');
  else if (email && s.toLowerCase().includes(String(email).split('@')[0].toLowerCase()) && String(email).split('@')[0].length >= 4) {
    problems.push('Don\'t include your email name in your password.');
  }
  return problems;
}

function validateSignup(body) {
  const b = body || {};
  const v = { firstName: clean(b.firstName, 25), lastName: clean(b.lastName, 25), email: clean(b.email, 200).toLowerCase() };
  const errors = [];
  if (!v.firstName) errors.push('Enter your first name.');
  if (!EMAIL_RE.test(v.email)) errors.push('Enter a valid email address. It will be your username.');
  const secret = typeof b.password === 'string' ? b.password : '';
  errors.push(...passwordProblems(secret, v.email));
  if (!errors.length && secret !== String(b.confirm == null ? '' : b.confirm)) errors.push('The two passwords don\'t match.');
  return { values: v, errors, secret };
}

/**
 * Creates a pending account. Always resolves the same way for the caller;
 * `created` says whether a row was added (for tests and the audit log only).
 */
async function register(db, req, input, secret) {
  const v = { ...input, email: String(input.email || '').trim().toLowerCase() };
  const hashed = await password.hash(secret); // outside the lock: slow on purpose
  try {
    const result = await insertPending(db, req, v, hashed);
    // After the sign-up is saved. Best effort: a mail problem never changes the page.
    if (result.created) await emailConfirm.sendConfirmation(db, result.staffId, v.email);
    return result;
  } catch (err) {
    // Two sign-ups for one email at the same moment: the second one loses quietly.
    if (err.code === '23505') return { created: false };
    throw err;
  }
}

function insertPending(db, req, v, hashed) {
  return db.transaction(async (trx) => {
    await lockAccessChanges(trx);
    const taken = await trx('staffaccount').whereRaw('lower(loginemail) = ?', [v.email]).first('staffid');
    const removed = await trx('staff_access_revocation').where({ email: v.email }).first();
    if (taken || removed) return { created: false };
    const [staff] = await trx('staff')
      .insert({ staffemail: v.email, stafffirstname: v.firstName, stafflastname: v.lastName || null, staffrole: 'Viewer' })
      .returning('staffid');
    const staffId = staff.staffid ?? staff;
    await trx('staffaccount').insert({
      staffid: staffId, loginemail: v.email, accessrole: 'viewer', isactive: false, pendingapproval: true,
      passwordhash: hashed, passwordsetat: trx.fn.now(),
    });
    await audit.record(trx, req, {
      action: 'staff.signup', targetType: 'staffaccount', targetId: staffId,
      message: `Sign-up request from ${v.email} (waiting for approval)`, actor: { staffId, email: v.email },
    });
    return { created: true, staffId };
  });
}

/** Admin approves a pending account and chooses its role. */
async function approve(db, staffId, role, req = null) {
  if (!ROLES.includes(role) || role === 'field') throw new AccessError('Choose a staff role: admin, editor or viewer.');
  return db.transaction(async (trx) => {
    await lockAccessChanges(trx);
    const account = await trx('staffaccount').where({ staffid: staffId }).forUpdate().first();
    if (!account || account.removedat || !account.pendingapproval) throw new AccessError('That sign-up is no longer waiting for approval.');
    // With email set up, only approve people who proved the address is theirs.
    if (emailConfirm.enabled() && !account.emailconfirmedat) throw new AccessError('This person hasn\'t confirmed their email yet. Ask them to use the link we emailed.');
    await trx('staffaccount').where({ staffid: staffId }).update({ pendingapproval: false, isactive: true, accessrole: role });
    await trx('staff').where({ staffid: staffId }).update({ staffrole: role.charAt(0).toUpperCase() + role.slice(1) });
    await audit.record(trx, req, {
      action: 'staff.approved', targetType: 'staffaccount', targetId: staffId,
      message: `Approved ${account.loginemail} as ${role}`,
    });
  });
}

/** Signed-in person changes their own password. Returns a list of problems (empty on success). */
async function changePassword(db, req, staffId, current, next, confirm) {
  const account = await db('staffaccount').where({ staffid: staffId }).first();
  if (!account || !account.isactive || account.removedat) return ['Your account is not available. Sign in again.'];
  if (!account.passwordhash) return ['This account signs in with Google, so it has no password to change.'];
  if (!(await password.verify(String(current || ''), account.passwordhash))) return ['Your current password isn\'t right.'];
  const problems = passwordProblems(next, account.loginemail);
  if (!problems.length && String(next) === String(current)) problems.push('Choose a new password that is different from the old one.');
  if (!problems.length && String(next) !== String(confirm == null ? '' : confirm)) problems.push('The two new passwords don\'t match.');
  if (problems.length) return problems;
  const hashed = await password.hash(String(next));
  await db.transaction(async (trx) => {
    await trx('staffaccount').where({ staffid: staffId }).update({ passwordhash: hashed, passwordsetat: trx.fn.now(), failedlogins: 0, lockeduntil: null });
    // Sign out every other session for this person, so a password changed
    // because of a lost laptop takes effect everywhere. This session is kept.
    await trx('session').whereRaw("(sess::jsonb -> 'user' ->> 'staffId') = ?", [String(staffId)])
      .whereNot('sid', req.sessionID).del();
    await audit.record(trx, req, { action: 'staff.password_changed', targetType: 'staffaccount', targetId: staffId, message: 'Changed their own password' });
  });
  return [];
}

module.exports = { MIN_LENGTH, signupEnabled, passwordProblems, validateSignup, register, approve, changePassword };
