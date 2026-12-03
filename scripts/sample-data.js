// Loads or removes the clearly tagged SAMPLE data (db/seed/).
//   node scripts/sample-data.js load      remove old sample rows, then add them fresh
//   node scripts/sample-data.js remove    remove all sample rows (before real data goes in)
// On AWS it runs on the app server (README "Sample data"): pass --eb-env <file>
// to load the Beanstalk environment, exactly like db/migrate.js.
//
// Everything runs in one transaction: if any statement fails, nothing changes.
const fs = require('fs');
const path = require('path');

const ebEnv = process.argv.indexOf('--eb-env');
if (ebEnv !== -1) {
  const props = JSON.parse(fs.readFileSync(process.argv[ebEnv + 1], 'utf8'));
  Object.entries(props).forEach(([k, v]) => { if (process.env[k] === undefined) process.env[k] = String(v); });
}
const { getDb } = require('../lib/db');

const DIR = path.join(__dirname, '..', 'db', 'seed');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

async function counts(conn) {
  const q = `select
    (select count(*) from project   where projectdescription like '%[sample]')                      as projects,
    (select count(*) from staff     where staffemail like '%@sample.srca.test')                      as field_agents,
    (select count(*) from beneficiary where beneficiaryaddress like '%[sample]')                    as beneficiaries,
    (select count(*) from fieldentry where fieldentryclientid::text like '5a3e0000-0000-4000-8000-%') as field_entries,
    (select count(*) from fieldentry where fieldentryclientid::text like '5a3e0000-0000-4000-8000-%' and fieldentryreviewstatus = 'approved') as approved_field_entries,
    (select count(*) from donor     where donoremail like '%@sample.srca.test')                      as donors,
    (select count(*) from donation  where donationnote = 'Sample data')                              as donations,
    (select coalesce(sum(donationamount), 0) from donation where donationnote = 'Sample data')       as donations_total_usd,
    (select count(*) from budget    where (budgetfiscalyear, budgettotalamount) in ((2025, 52000.00), (2026, 85000.00))) as budgets,
    (select count(*) from inquiry   where inquiryemail like '%@sample.srca.test')                    as inquiries,
    (select count(*) from blogpost  where blogpostpicturepath like '%#sample')                       as stories,
    (select count(*) from businesslaborday where clientid::text like '5a3e0000-0000-4000-8000-2%')    as business_days`;
  return (await conn.query(q)).rows[0];
}

async function main() {
  const mode = process.argv[2];
  if (!['load', 'remove'].includes(mode)) {
    console.error('Usage: node scripts/sample-data.js <load|remove> [--eb-env file]');
    process.exitCode = 1;
    return;
  }
  const dbp = getDb();
  if (!dbp) { console.error('No database configured.'); process.exitCode = 1; return; }
  const db = await dbp;
  // Use the pg driver directly: knex.raw would treat "?" in the SQL as placeholders.
  const conn = await db.client.acquireConnection();
  try {
    await conn.query('BEGIN');
    await conn.query(read('remove-sample-data.sql'));
    if (mode === 'load') await conn.query(read('sample-data.sql'));
    await conn.query('COMMIT');
    console.log(mode === 'load' ? 'Sample data loaded.' : 'Sample data removed.');
    console.table([await counts(conn)]);
  } catch (err) {
    await conn.query('ROLLBACK').catch(() => {});
    console.error('Failed, nothing was changed:', err.message);
    process.exitCode = 1;
  } finally {
    await db.client.releaseConnection(conn);
    await db.destroy();
  }
}

main();
