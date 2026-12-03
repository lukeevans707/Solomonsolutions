// Who can sign in, and with which role. Used by the admin portal's Staff
// access page (routes/staff-access.js) and the command line
// (scripts/add-staff.js), so both follow the same rules.
//
// Rules:
//   * Removing sign-in retains the Staff row and its history.
//   * There must always be at least one active admin; otherwise nobody could
//     manage access any more.
//   * Each change is written to the audit log (lib/audit.js) in the same
//     transaction as the change, so no access change goes unrecorded.
const ROLES = ['admin', 'editor', 'viewer', 'field'];
const ROLE_LABELS = {
  admin: 'Admin: everything, including staff access',
  editor: 'Editor: staff portal, can make changes',
  viewer: 'Viewer: staff portal, read-only',
  field: 'Field agent: field app only',
};

const audit = require('./audit');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class AccessError extends Error {}

// `req` is the admin's request from the Staff access page, or null for the
// command line (scripts/add-staff.js), which has no signed-in person.
async function logChange(trx, req, action, staffId, message) {
  await audit.record(trx, req, {
    action,
    targetType: 'staffaccount',
    targetId: staffId,
    message: req ? message : `${message} (command line)`,
  });
}

// Values the Staff access filter accepts: one per role, plus two states.
const FILTERS = [...ROLES, 'pending', 'off'];

async function listAccounts(db, { search, page, filter }) {
  const query = db('staffaccount as a').leftJoin('staff as s', 's.staffid', 'a.staffid');
  query.whereNull('a.removedat');
  if (search) {
    const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    query.whereRaw("concat_ws(' ', s.stafffirstname, s.stafflastname, a.loginemail) ILIKE ? ESCAPE '\\'", [pattern]);
  }
  // Unknown filter values are ignored rather than shown as an empty list.
  if (ROLES.includes(filter)) query.where({ 'a.accessrole': filter, 'a.pendingapproval': false });
  else if (filter === 'pending') query.where('a.pendingapproval', true);
  else if (filter === 'off') query.where({ 'a.isactive': false, 'a.pendingapproval': false });
  const [{ total }] = await query.clone().count({ total: 'a.staffid' });
  const pages = Math.max(1, Math.ceil(Number(total) / 10));
  page = Math.min(page, pages);
  const accounts = await query.select(
    'a.staffid', 'a.loginemail', 'a.accessrole', 'a.isactive', 'a.pendingapproval', 'a.emailconfirmedat', 'a.lastloginat',
    db.raw('a.googlesub is not null as linked'), 's.stafffirstname', 's.stafflastname',
  ).orderByRaw(
    // Pending approvals first (they need an admin), then by role, then name.
    "a.pendingapproval desc, array_position(?::text[], a.accessrole), lower(concat_ws(' ', s.stafffirstname, s.stafflastname, a.loginemail)), a.staffid",
    [ROLES],
  ).limit(10).offset((page - 1) * 10);
  return { accounts, page, pages, total: Number(total) };
}

// Sign the person out everywhere, so a new role or turned-off access takes
// effect now instead of when their cookie expires. Sessions store the user as
// JSON (see lib/auth.js), so match on its staffId.
async function endSessions(trx, staffId) {
  await trx('session').whereRaw("(sess::jsonb -> 'user' ->> 'staffId') = ?", [String(staffId)]).del();
}

async function countActiveAdmins(trx, exceptStaffId = null) {
  const q = trx('staffaccount').where({ accessrole: 'admin', isactive: true }).whereNull('removedat');
  if (exceptStaffId !== null) q.whereNot({ staffid: exceptStaffId });
  const [{ n }] = await q.count('* as n');
  return Number(n);
}

/** Add a person with a unique email address. */
async function grantAccess(db, { email, role, firstName = '', lastName = '' }, req = null) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(cleanEmail)) throw new AccessError('Enter a valid email address.');
  if (!ROLES.includes(role)) throw new AccessError('Choose a role.');
  if (String(firstName).trim().length > 25 || String(lastName).trim().length > 25) {
    throw new AccessError('First and last names must each be 25 characters or fewer.');
  }

  try {
    return await db.transaction(async (trx) => {
      await lockAccessChanges(trx);
      const existing = await trx('staffaccount').whereRaw('lower(loginemail) = ?', [cleanEmail]).first();
      if (existing) throw new AccessError('That email already has a staff account.');
      await trx('staff_access_revocation').where({ email: cleanEmail }).del();

      const [staff] = await trx('staff')
        .insert({
          staffemail: cleanEmail,
          stafffirstname: String(firstName).trim() || null,
          stafflastname: String(lastName).trim() || null,
          staffrole: role,
        })
        .returning('staffid');
      const staffId = staff.staffid ?? staff;
      await trx('staffaccount').insert({ staffid: staffId, loginemail: cleanEmail, accessrole: role });
      await logChange(trx, req, 'staff.added', staffId, `Added ${cleanEmail} as ${role}`);
      return { staffId };
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'staffaccount_loginemail_uq') {
      throw new AccessError('That email already has a staff account.');
    }
    throw err;
  }
}

// Serialize admin changes before locking individual accounts.
const lockAccessChanges = (trx) => trx.raw("select pg_advisory_xact_lock(hashtext('srca.staff-access'))");

/** Change the role of an existing account. */
async function setRole(db, staffId, role, req = null) {
  if (!ROLES.includes(role)) throw new AccessError('Choose a role.');
  return db.transaction(async (trx) => {
    await lockAccessChanges(trx);
    const account = await trx('staffaccount').where({ staffid: staffId }).forUpdate().first();
    if (!account || account.removedat) throw new AccessError('That account is not available.');
    if (account.accessrole === 'admin' && role !== 'admin' && account.isactive
      && await countActiveAdmins(trx, staffId) === 0) {
      throw new AccessError('There must always be at least one active admin.');
    }
    await trx('staffaccount').where({ staffid: staffId }).update({ accessrole: role });
    if (account.accessrole !== role) await endSessions(trx, staffId);
    await logChange(trx, req, 'staff.role_changed', staffId, `Changed ${account.loginemail} from ${account.accessrole} to ${role}`);
  });
}

/** Turn sign-in on or off. Off also signs the person out everywhere. */
async function setActive(db, staffId, active, req = null) {
  return db.transaction(async (trx) => {
    await lockAccessChanges(trx);
    const account = await trx('staffaccount').where({ staffid: staffId }).forUpdate().first();
    if (!account || account.removedat) throw new AccessError('That account is not available.');
    if (!active && account.accessrole === 'admin' && account.isactive
      && await countActiveAdmins(trx, staffId) === 0) {
      throw new AccessError('There must always be at least one active admin.');
    }
    // Turning access on also settles a sign-up that was waiting for approval.
    await trx('staffaccount').where({ staffid: staffId }).update({ isactive: Boolean(active), ...(active ? { pendingapproval: false } : {}) });
    if (!active) await endSessions(trx, staffId);
    await logChange(trx, req, active ? 'staff.access_on' : 'staff.access_off', staffId, `${active ? 'Turned on' : 'Turned off'} access for ${account.loginemail}`);
  });
}

/** Remove sign-in and revoke access while retaining the person and history. */
async function removeAccount(db, staffId, req = null) {
  return db.transaction(async (trx) => {
    await lockAccessChanges(trx);
    const account = await trx('staffaccount').where({ staffid: staffId }).forUpdate().first();
    if (!account || account.removedat) throw new AccessError('That account is not available.');
    if (account.accessrole === 'admin' && account.isactive
      && await countActiveAdmins(trx, staffId) === 0) {
      throw new AccessError('There must always be at least one active admin.');
    }
    await trx('staff_access_revocation').insert({ email: account.loginemail.toLowerCase() }).onConflict('email').ignore();
    await trx('staffaccount').where({ staffid: staffId }).del();
    await endSessions(trx, staffId);
    await logChange(trx, req, 'staff.removed', staffId, `Removed ${account.loginemail}`);
  });
}

module.exports = { FILTERS, ROLES, ROLE_LABELS, AccessError, listAccounts, grantAccess, setRole, setActive, removeAccount, lockAccessChanges };
