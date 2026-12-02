// Shared Knex connection to PostgreSQL.
//
// Where the connection details come from:
//   * Local development: DATABASE_URL (see .env.example).
//   * AWS: DB_HOST, DB_PORT and DB_NAME are Beanstalk environment properties,
//     and the username and password are read from Secrets Manager using
//     DB_SECRET_ARN, so no password ever sits in an environment variable,
//     the repo or the Beanstalk console.
//
// The connection is created lazily on first use and shared after that. If no
// database is configured, getDb() returns null and each page decides what to
// do (the field app keeps entries queued on the phone instead of losing them).
const fs = require('fs');
const path = require('path');
const knex = require('knex');

let dbPromise = null;

function isConfigured() {
  return Boolean(process.env.DATABASE_URL || process.env.DB_HOST);
}

async function readSecret(arn) {
  // Required here, not at the top, so local development without AWS doesn't
  // pay to load the SDK.
  const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
  const client = new SecretsManagerClient({ region: process.env.AWS_REGION });
  const out = await client.send(new GetSecretValueCommand({ SecretId: arn }));
  return JSON.parse(out.SecretString);
}

async function connectionConfig() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

  let user = process.env.DB_USER;
  let password = process.env.DB_PASSWORD;
  if (process.env.DB_SECRET_ARN) {
    const secret = await readSecret(process.env.DB_SECRET_ARN);
    user = secret.username;
    password = secret.password;
  }

  return {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 5432,
    database: process.env.DB_NAME || 'srca',
    user,
    password,
    // RDS for PostgreSQL 15+ requires SSL. We verify the server against
    // Amazon's published RDS certificate bundle (db/certs) rather than turning
    // verification off, so traffic can't be silently intercepted.
    ssl: process.env.DB_SSL === 'false'
      ? false
      : { ca: fs.readFileSync(path.join(__dirname, '..', 'db', 'certs', 'rds-global-bundle.pem'), 'utf8') },
  };
}

/** Returns a Promise for the shared Knex instance, or null if no database is set up. */
function getDb() {
  if (!isConfigured()) return null;
  if (!dbPromise) {
    dbPromise = connectionConfig()
      // Keep one connection open. Opening a new one to RDS (TCP, TLS and the
      // password exchange) took long enough that admin pages felt slow
      // whenever the pool had gone idle. Others close after 5 idle minutes,
      // which is still gentle on the small RDS instance.
      .then((connection) => knex({ client: 'pg', connection, pool: { min: 1, max: 5, idleTimeoutMillis: 300000 } }))
      .catch((err) => {
        dbPromise = null; // try again on the next request instead of caching the failure
        throw err;
      });
  }
  return dbPromise;
}

module.exports = { getDb, isConfigured };
