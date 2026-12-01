const knex = require('knex');
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');

let connection;

async function database() {
  if (!process.env.DATABASE_URL && !process.env.DB_SECRET_ARN) return null;
  if (!connection) {
    connection = (async () => {
      let config = process.env.DATABASE_URL;
      if (!config) {
        const client = new SecretsManagerClient({});
        const response = await client.send(new GetSecretValueCommand({ SecretId: process.env.DB_SECRET_ARN }));
        const secret = JSON.parse(response.SecretString);
        config = {
          host: process.env.DB_HOST || secret.host,
          port: Number(process.env.DB_PORT || secret.port),
          database: process.env.DB_NAME || secret.dbname,
          user: secret.username,
          password: secret.password,
        };
      }
      return knex({ client: 'pg', connection: config });
    })();
  }
  return connection;
}

async function mapLocations() {
  const db = await database();
  if (!db) return null;
  return db({ entry: 'FieldEntry' })
    .leftJoin({ project: 'Project' }, 'entry.ProjectID', 'project.ProjectID')
    .where('entry.FieldEntryReviewStatus', 'approved')
    .whereNotNull('entry.FieldEntryLatitude')
    .whereNotNull('entry.FieldEntryLongitude')
    .select({
      lat: 'entry.FieldEntryLatitude',
      lng: 'entry.FieldEntryLongitude',
      title: 'project.ProjectName',
      type: 'entry.FieldEntryType',
    });
}

module.exports = { mapLocations };
