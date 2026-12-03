// Gives an account a password for the username/password sign-in on /staff/login
// (for example the first admin, a TA, or a staff member who forgot theirs), or
// takes it away. Run on the server or against a
// development database. The password is printed once and never stored; only a
// salted hash goes in the database (lib/password.js).
//
//   npm run staff:password -- <email> [role] ["First Last"]   set a new password
//   npm run staff:password -- <email> --clear                 remove the password
//
// If the email has no account yet, give a role (admin | editor | viewer) and
// the account is created first. Running it again for the same email replaces
// the password and clears any lockout. Google sign-in keeps working for the
// same email. Turn the whole feature off with PASSWORD_LOGIN=off.
const { getDb } = require('../lib/db');
const access = require('../lib/staff-access');
const audit = require('../lib/audit');
const password = require('../lib/password');
const { ROLES } = require('../lib/password-login');

const ACTOR = { staffId: null, email: 'command line' };

async function main() {
  const args = process.argv.slice(2);
  const clear = args.includes('--clear');
  const [emailArg, roleArg, nameArg = ''] = args.filter((a) => a !== '--clear');
  const email = String(emailArg || '').trim().toLowerCase();
  const role = String(roleArg || '').trim().toLowerCase();
  if (!email || (role && !ROLES.includes(role))) {
    console.error('Usage: npm run staff:password -- <email> [admin|editor|viewer] ["First Last"]\n       npm run staff:password -- <email> --clear');
    process.exitCode = 1;
    return;
  }
  const dbp = getDb();
  if (!dbp) {
    console.error('No database configured (set DATABASE_URL, or run on the app server).');
    process.exitCode = 1;
    return;
  }
  const db = await dbp;
  try {
    let account = await db('staffaccount').whereRaw('lower(loginemail) = ?', [email]).first();
    if (clear) {
      if (!account) throw new Error(`No account for ${email}.`);
      await db.transaction(async (trx) => {
        await trx('staffaccount').where({ staffid: account.staffid }).update({ passwordhash: null, passwordsetat: null, failedlogins: 0, lockeduntil: null });
        await audit.record(trx, null, { action: 'staff.password_removed', targetType: 'staffaccount', targetId: account.staffid, message: `Removed the password for ${email}`, actor: ACTOR });
      });
      console.log(`Password removed for ${email}. They can still sign in with Google if they have access.`);
      return;
    }
    if (!account) {
      if (!role) throw new Error(`No account for ${email}. Add a role to create one, for example: ${email} viewer "TA Grader"`);
      const [first, ...rest] = nameArg.trim().split(/\s+/).filter(Boolean);
      await access.grantAccess(db, { email, role, firstName: first, lastName: rest.join(' ') }, null);
      account = await db('staffaccount').whereRaw('lower(loginemail) = ?', [email]).first();
    } else if (account.removedat || !account.isactive) {
      throw new Error(`${email} has been turned off. Turn access back on in the staff access page first.`);
    } else if (role && role !== account.accessrole) {
      throw new Error(`${email} already exists as ${account.accessrole}. Change the role on the staff access page, then run this again without a role.`);
    }
    if (!ROLES.includes(account.accessrole)) throw new Error(`${account.accessrole} accounts can't use password sign-in (staff area roles only).`);

    const secret = password.generate();
    const hashed = await password.hash(secret);
    await db.transaction(async (trx) => {
      await trx('staffaccount').where({ staffid: account.staffid }).update({ passwordhash: hashed, passwordsetat: trx.fn.now(), failedlogins: 0, lockeduntil: null });
      await audit.record(trx, null, { action: 'staff.password_set', targetType: 'staffaccount', targetId: account.staffid, message: `Set a password for ${email} (${account.accessrole})`, actor: ACTOR });
    });
    console.log(`Password sign-in is ready for ${email} (${account.accessrole}).\n\n  Username: ${email}\n  Password: ${secret}\n\nThis is the only time the password is shown. Sign in at /staff/login.`);
  } catch (err) {
    console.error('Could not set the password:', err.message);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}

main();
