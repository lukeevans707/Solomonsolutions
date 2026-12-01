// Gives a person access to SRCA's staff or field tools (until there's an admin screen for it).
//
//   node --env-file-if-exists=.env scripts/add-staff.js <email> <role> "<First Last>"
//   roles: admin | editor | viewer | field
//
// Adds a Staff row and a StaffAccount row (the sign-in allow-list). If the
// email already has an account, it updates the role and turns access back on.
// The person then signs in with the Google account for that email; their
// Google ID is linked on that first sign-in.
//
// To turn access off without deleting anything:
//   node --env-file-if-exists=.env scripts/add-staff.js <email> off
const { getDb } = require('../lib/db');

const ROLES = ['admin', 'editor', 'viewer', 'field'];

async function main() {
  const [emailArg, roleArg, nameArg = ''] = process.argv.slice(2);
  const email = String(emailArg || '').trim().toLowerCase();
  const role = String(roleArg || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !(ROLES.includes(role) || role === 'off')) {
    console.error('Usage: node scripts/add-staff.js <email> <admin|editor|viewer|field|off> "<First Last>"');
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
    await db.transaction(async (trx) => {
      const existing = await trx('staffaccount').whereRaw('lower(loginemail) = ?', [email]).first();

      if (role === 'off') {
        if (!existing) throw new Error(`No account for ${email}.`);
        await trx('staffaccount').where({ staffid: existing.staffid }).update({ isactive: false });
        console.log(`Access turned off for ${email}.`);
        return;
      }

      if (existing) {
        await trx('staffaccount').where({ staffid: existing.staffid }).update({ accessrole: role, isactive: true });
        console.log(`Updated ${email}: role ${role}, access on.`);
        return;
      }

      const [first, ...rest] = nameArg.trim().split(/\s+/).filter(Boolean);
      const [staff] = await trx('staff')
        .insert({ staffemail: email, stafffirstname: first || null, stafflastname: rest.join(' ') || null, staffrole: role })
        .returning('staffid');
      const staffId = staff.staffid ?? staff;
      await trx('staffaccount').insert({ staffid: staffId, loginemail: email, accessrole: role });
      console.log(`Added ${email} as ${role} (staff ID ${staffId}). They can now sign in with Google.`);
    });
  } catch (err) {
    console.error('Could not update staff access:', err.message);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}

main();
