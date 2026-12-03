// Emails staff when a new inquiry arrives, so nobody has to keep refreshing
// the admin inbox (the brief asks for a staff notification on every inquiry).
//
// Design choices:
//   * Best effort. The inquiry is already saved and the visitor already thanked
//     before this runs, so a mail failure is logged and never reaches them.
//   * Off until configured: with no SES_FROM_EMAIL nothing is sent, so local
//     development and the app before SES is set up behave exactly as before.
//   * Privacy: the email names the inquiry type and links to the admin page. It
//     never contains the visitor's name, email, phone or message, because email
//     is the least protected place that data could end up.
//   * Who gets it: active admins and editors. Inquiries have no assigned owner
//     when they arrive (staff confirm one later), so everyone who can act on
//     them is told. Viewers can't reply, so they aren't emailed.
const { INTEREST_LABELS } = require('./inquiries');

const NOTIFY_ROLES = ['admin', 'editor'];

let sesClient;
/** Sends one plain-text email through Amazon SES (credentials come from the server's AWS role). */
async function sendWithSes({ from, to, subject, text }) {
  // Loaded on first use so the app starts (and tests run) without touching AWS.
  const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');
  if (!sesClient) sesClient = new SESv2Client({ region: process.env.AWS_REGION });
  await sesClient.send(new SendEmailCommand({
    FromEmailAddress: from,
    Destination: { ToAddresses: [to] },
    Content: { Simple: { Subject: { Data: subject }, Body: { Text: { Data: text } } } },
  }));
}

/** Subject and body for one new inquiry. Exported so the wording is testable. */
function buildMessage(inquiry, baseUrl) {
  const label = INTEREST_LABELS[inquiry.inquiryinterest] || 'General';
  const link = baseUrl ? `${baseUrl.replace(/\/+$/, '')}/admin/inquiries/${inquiry.inquiryid}` : null;
  return {
    subject: `New inquiry (${label}) on the SRCA website`,
    text: [
      `A new ${label.toLowerCase()} inquiry arrived on the SRCA website.`,
      '',
      link ? `Open it: ${link}` : 'Open the Inquiries page in the admin site to read and reply.',
      '',
      'Please reply within 5 business days. Inquiries still unanswered after that are flagged Overdue.',
    ].join('\n'),
  };
}

/** Email addresses of the active staff who should hear about new inquiries. */
async function recipients(db) {
  const rows = await db('staffaccount')
    .where({ isactive: true }).whereNull('removedat').whereIn('accessrole', NOTIFY_ROLES)
    .select('loginemail');
  const seen = new Set();
  return rows.map((r) => String(r.loginemail || '').trim()).filter((email) => {
    const key = email.toLowerCase();
    if (!email || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Tell staff about inquiry `id`. `send` is injectable for tests. Never throws.
 * Returns how many emails were sent (0 when not configured).
 */
async function notifyNewInquiry(db, id, { send = sendWithSes, env = process.env } = {}) {
  try {
    const from = env.SES_FROM_EMAIL;
    if (!from) return 0;
    const inquiry = await db('inquiry').where({ inquiryid: id }).first();
    if (!inquiry) return 0;
    const to = await recipients(db);
    const { subject, text } = buildMessage(inquiry, env.APP_BASE_URL);
    const results = await Promise.allSettled(to.map((address) => send({ from, to: address, subject, text })));
    const failed = results.filter((r) => r.status === 'rejected');
    // Log the reason only, never an address or anything about the visitor.
    failed.forEach((r) => console.error('[notify] email failed:', r.reason && r.reason.message));
    return results.length - failed.length;
  } catch (err) {
    console.error('[notify] could not notify staff:', err.message);
    return 0;
  }
}

/** Run after the visitor has been thanked, like AI triage (lib/triage.js). */
function notifyInBackground(getDb, id) {
  setImmediate(async () => {
    try {
      const dbp = getDb();
      if (dbp) await notifyNewInquiry(await dbp, id);
    } catch (err) {
      // An unhandled rejection here could take the whole server down.
      console.error('[notify] background notification failed:', err.message);
    }
  });
}

module.exports = { NOTIFY_ROLES, buildMessage, recipients, notifyNewInquiry, notifyInBackground };
