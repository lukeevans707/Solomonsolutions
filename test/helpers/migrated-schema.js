// Builds a database schema the way db/migrate.js does on a fresh database:
// db/schema.sql, then every migration after the 002 baseline.
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');

const DB_DIR = join(__dirname, '../../db');

async function migrate(db) {
  const conn = await db.client.acquireConnection();
  try {
    // The pg driver directly: knex.raw would treat "?" in the SQL as placeholders.
    await conn.query(readFileSync(join(DB_DIR, 'schema.sql'), 'utf8'));
    const files = readdirSync(join(DB_DIR, 'migrations')).filter((f) => f.endsWith('.sql') && f !== '002_messenger_and_signin.sql').sort();
    for (const file of files) {
      try { await conn.query(readFileSync(join(DB_DIR, 'migrations', file), 'utf8')); } catch (err) { throw new Error(`${file}: ${err.message}`); }
    }
  } finally {
    await db.client.releaseConnection(conn);
  }
}

module.exports = { migrate };
