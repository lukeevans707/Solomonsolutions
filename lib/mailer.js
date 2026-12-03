// One place that sends email through Amazon SES, shared by staff alerts
// (lib/notify.js) and visitor email (lib/outreach.js).
//
// Email is off until SES_FROM_EMAIL is set (infra/srca-stack.yaml,
// SesFromEmail). While the AWS account is in the SES sandbox, only verified
// addresses receive mail; a refused send is logged by the caller, never shown
// to a visitor.
let sesClient;

/** Sends one plain-text email. Credentials come from the server's AWS role. */
async function sendWithSes({ from, to, subject, text, headers }) {
  // Loaded on first use so the app starts (and tests run) without touching AWS.
  const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');
  if (!sesClient) sesClient = new SESv2Client({ region: process.env.AWS_REGION });
  await sesClient.send(new SendEmailCommand({
    FromEmailAddress: from,
    Destination: { ToAddresses: [to] },
    Content: {
      Simple: {
        Subject: { Data: subject },
        Body: { Text: { Data: text } },
        ...(headers && headers.length ? { Headers: headers } : {}),
      },
    },
  }));
}

/** The public address links in emails point at (no trailing slash). */
function baseUrl(env = process.env) {
  const host = env.CANONICAL_HOST || 'solomonrise.2-03.is404.net';
  return String(env.APP_BASE_URL || `https://${host}`).replace(/\/+$/, '');
}

/** A plausible single address (the form already checks this; this guards old rows). */
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const isEmail = (value) => typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value.trim());

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = { sendWithSes, baseUrl, isEmail, pause };
