// Loads the app's API keys from AWS Secrets Manager into process.env at startup.
//
// On AWS, Beanstalk gives the app only APP_SECRET_ARN (see infra/srca-stack.yaml).
// That secret holds GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET,
// ANTHROPIC_API_KEY, TURNSTILE_SECRET_KEY and optionally ADMIN_EMAILS. Reading it
// once at startup means the rest of the code just uses process.env, the same
// way it does locally with a .env file.
//
// Rules:
//   * A value already in process.env wins, so a local .env or a Beanstalk
//     environment property can override the secret.
//   * "replace-me" placeholders from the stack template are skipped, so a key
//     nobody has filled in yet reads as missing instead of as a bogus value.

const PLACEHOLDER = 'replace-me';

async function loadAppSecrets() {
  const arn = process.env.APP_SECRET_ARN;
  if (!arn) return { loaded: false, reason: 'APP_SECRET_ARN not set' };

  // Required here, not at the top, so local development doesn't load the SDK.
  const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
  const client = new SecretsManagerClient({ region: process.env.AWS_REGION });
  const out = await client.send(new GetSecretValueCommand({ SecretId: arn }));
  const values = JSON.parse(out.SecretString || '{}');

  const applied = [];
  for (const [key, value] of Object.entries(values)) {
    if (process.env[key] !== undefined) continue;
    if (value === null || value === '' || value === PLACEHOLDER) continue;
    process.env[key] = String(value);
    applied.push(key);
  }
  // Log key names only, never values.
  console.log(`Loaded app secrets: ${applied.length ? applied.join(', ') : '(none)'}`);
  return { loaded: true, applied };
}

module.exports = { loadAppSecrets, PLACEHOLDER };
