// Who can sign in, and with which role. Used by the admin portal's Staff
// access page (routes/staff-access.js) and the command line
// (scripts/add-staff.js), so both follow the same rules.
//
// Rules:
//   * Access is never deleted, only turned off (IsActive = false), so the
//     history of who recorded what stays intact.
//   * There must always be at least one active admin; otherwise nobody could
//     manage access any more.
//   * Each change is logged with who made it (server log / CloudWatch).
const ROLES = ['admin', 'editor', 'viewer', 'field'];
const ROLE_LABELS = {
  admin: 'Admin: everything, including staff access',
  editor: 'Editor: staff portal, can make changes',
  viewer: 'Viewer: staff portal, read-only',
  field: 'Field agent: field app only',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class AccessError extends Error {}

function logChange(actor, message) {
  // Email of the person who made the change, not of the person changed.
  console.log(`[staff-access] ${actor || 'command line'}: ${message}`);
}

async function listAccounts(db) {
  return db('staffaccount as a')
    .leftJoin('staff as s', 's.staffid', 'a.staffid')
    .select(
      'a.staffid', 'a.loginemail', 'a.accessrole', 'a.isactive', 'a.lastloginat',
      db.raw('a.googlesub is not null as linked'),
      's.stafffirstname', 's.stafflastname',
    )
    .orderByRaw('a.isactive desc, a.accessrole, lower(a.loginemail)');
}

// Sign the person out everywhere, so a new role or turned-off access takes
// effect now instead of when their cookie expires. Sessions store the user as
// JSON (see lib/auth.js), so match on its staffId.
async function endSessions(trx, staffId) {
  await trx('session').whereRaw("(sess::jsonb -> 'user' ->> 'staffId') = ?", [String(staffId)]).del();
}

async function countActiveAdmins(trx, exceptStaffId = null) {
  const q = trx('staffaccount').where({ accessrole: 'admin', isactive: true });
  if (exceptStaffId !== null) q.whereNot({ staffid: exceptStaffId });
  const [{ n }] = await q.count('* as n');
  return Number(n);
}

/** Add a person, or (if the email already exists) update their role and turn access on. */
async function grantAccess(db, { email, role, firstName = '', lastName = '' }, actor) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(cleanEmail)) throw new AccessError('Enter a valid email address.');
  if (!ROLES.includes(role)) throw new AccessError('Choose a role.');

  return db.transaction(async (trx) => {
    const existing = await trx('staffaccount').whereRaw('lower(loginemail) = ?', [cleanEmail]).first();
    if (existing) {
      if (existing.accessrole === 'admin' && role !== 'admin' && existing.isactive
        && await countActiveAdmins(trx, existing.staffid) === 0) {
        throw new AccessError('There must always be at least one active admin.');
      }
      await trx('staffaccount').where({ staffid: existing.staffid }).update({ accessrole: role, isactive: true });
      if (existing.accessrole !== role) await endSessions(trx, existing.staffid);
      logChange(actor, `set ${cleanEmail} to ${role} (access on)`);
      return { created: false, staffId: existing.staffid };
    }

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
    logChange(actor, `added ${cleanEmail} as ${role}`);
    return { created: true, staffId };
  });
}

/** Change the role of an existing account. */
async function setRole(db, staffId, role, actor) {
  if (!ROLES.includes(role)) throw new AccessError('Choose a role.');
  return db.transaction(async (trx) => {
    const account = await trx('staffaccount').where({ staffid: staffId }).first();
    if (!account) throw new AccessError('That account no longer exists.');
    if (account.accessrole === 'admin' && role !== 'admin' && account.isactive
      && await countActiveAdmins(trx, staffId) === 0) {
      throw new AccessError('There must always be at least one active admin.');
    }
    await trx('staffaccount').where({ staffid: staffId }).update({ accessrole: role });
    if (account.accessrole !== role) await endSessions(trx, staffId);
    logChange(actor, `changed ${account.loginemail} from ${account.accessrole} to ${role}`);
  });
}

/** Turn sign-in on or off. Off also signs the person out everywhere. */
async function setActive(db, staffId, active, actor) {
  return db.transaction(async (trx) => {
    const account = await trx('staffaccount').where({ staffid: staffId }).first();
    if (!account) throw new AccessError('That account no longer exists.');
    if (!active && account.accessrole === 'admin' && account.isactive
      && await countActiveAdmins(trx, staffId) === 0) {
      throw new AccessError('There must always be at least one active admin.');
    }
    await trx('staffaccount').where({ staffid: staffId }).update({ isactive: Boolean(active) });
    if (!active) await endSessions(trx, staffId);
    logChange(actor, `${active ? 'turned on' : 'turned off'} access for ${account.loginemail}`);
  });
}

module.exports = { ROLES, ROLE_LABELS, AccessError, listAccounts, grantAccess, setRole, setActive };
