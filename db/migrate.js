// Applies any SQL files in db/migrations that this database hasn't had yet.
//   npm run db:migrate           (uses the same connection settings as the app)
//
// On AWS it runs automatically after each deploy (.platform/hooks/postdeploy),
// so a schema change ships with the code that needs it. It connects exactly
// like the app does (lib/db.js), so no person or laptop ever handles the
// database password, and the database never needs to be reachable from outside
// the VPC.
//
// Applied files are recorded in schema_migrations, and each file runs in its
// own transaction: if one fails, it is rolled back and not recorded, and later
// files are not run.
const fs = require('fs');
const path = require('path');

// On Beanstalk the postdeploy hook passes the environment properties as a
// JSON file (from get-config). Load them before lib/db.js reads process.env.
const ebEnv = process.argv.indexOf('--eb-env');
if (ebEnv !== -1) {
  const props = JSON.parse(fs.readFileSync(process.argv[ebEnv + 1], 'utf8'));
  Object.entries(props).forEach(([k, v]) => { if (process.env[k] === undefined) process.env[k] = String(v); });
}
const { getDb } = require('../lib/db');

const DIR = path.join(__dirname, 'migrations');
// Any fixed number works; every app server uses the same one so only one of
// them migrates at a time when two instances deploy together.
const LOCK_ID = 403404;

// 002 was applied by hand before this runner existed, and it isn't safe to run
// twice (it renames columns). If its tables are already there, record it as done.
const BASELINE = [{ file: '002_messenger_and_signin.sql', table: 'staffaccount' }];

async function main() {
  const dbp = getDb();
  if (!dbp) {
    console.log('db:migrate: no database configured, nothing to do.');
    return;
  }
  const db = await dbp;
  try {
    await db.raw('SELECT pg_advisory_lock(?)', [LOCK_ID]);
    await db.raw(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

    for (const b of BASELINE) {
      const has = await db.raw('SELECT to_regclass(?) AS t', [b.table]);
      if (has.rows[0].t) await db('schema_migrations').insert({ filename: b.file }).onConflict('filename').ignore();
    }

    const done = new Set((await db('schema_migrations').select('filename')).map((r) => r.filename));
    const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(DIR, file), 'utf8');
      console.log(`db:migrate: applying ${file}`);
      // Use the pg driver directly on one connection: knex.raw treats "?" as
      // a placeholder, which could mangle a migration's text.
      const conn = await db.client.acquireConnection();
      try {
        await conn.query('BEGIN');
        await conn.query(sql);
        await conn.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await conn.query('COMMIT');
      } catch (err) {
        await conn.query('ROLLBACK').catch(() => {});
        throw new Error(`${file}: ${err.message}`);
      } finally {
        await db.client.releaseConnection(conn);
      }
    }
    console.log('db:migrate: up to date.');
  } finally {
    await db.raw('SELECT pg_advisory_unlock(?)', [LOCK_ID]).catch(() => {});
    await db.destroy();
  }
}

main().catch((err) => {
  console.error('db:migrate failed:', err.message);
  process.exitCode = 1;
});
