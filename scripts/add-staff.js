// Gives a person access to SRCA's staff or field tools from the command line.
// Admins can do the same from the admin portal: Staff access (/admin/staff).
//
//   npm run staff:add -- <email> <role> "<First Last>"
//   roles: admin | editor | viewer | field
//
// Existing accounts must be managed on the staff access page. The person
// signs in with Google for that email, linking their Google ID on first sign-in.
//
// To turn access off without deleting anything:
//   npm run staff:add -- <email> off
const { getDb } = require('../lib/db');
const access = require('../lib/staff-access');

async function main() {
  const [emailArg, roleArg, nameArg = ''] = process.argv.slice(2);
  const email = String(emailArg || '').trim().toLowerCase();
  const role = String(roleArg || '').trim().toLowerCase();
  if (!email || !(access.ROLES.includes(role) || role === 'off')) {
    console.error('Usage: npm run staff:add -- <email> <admin|editor|viewer|field|off> "<First Last>"');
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
    if (role === 'off') {
      const account = await db('staffaccount').whereRaw('lower(loginemail) = ?', [email]).first();
      if (!account) throw new access.AccessError(`No account for ${email}.`);
      await access.setActive(db, account.staffid, false, 'command line');
      console.log(`Access turned off for ${email}.`);
    } else {
      const [first, ...rest] = nameArg.trim().split(/\s+/).filter(Boolean);
      const r = await access.grantAccess(db, { email, role, firstName: first, lastName: rest.join(' ') }, 'command line');
      console.log(`Added ${email} as ${role} (staff ID ${r.staffId}). They can now sign in with Google.`);
    }
  } catch (err) {
    console.error('Could not update staff access:', err.message);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}

main();
