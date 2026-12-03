// Email to visitors and supporters, on top of the staff alert in lib/notify.js:
//
//   1. Confirmation: a visitor who sends the Get involved form is emailed at the
//      address they gave, saying the message arrived and when to expect a reply.
//   2. Follow-up: an inquiry still marked New 7 days after it arrived is chased
//      once, with a reminder to the admins (one email listing every inquiry
//      that has just passed 7 days).
//   3. Newsletter: every Monday at 9 AM (Utah time) the people who ticked the
//      newsletter box on the form, and donors opted in to email, get a short
//      issue with SRCA's latest published stories. Every issue carries a
//      personal unsubscribe link.
//
// Shared rules:
//   * Off until SES_FROM_EMAIL is set, like lib/notify.js.
//   * Best effort: a failed send is logged (reason only, never an address)
//     and never reaches a visitor or slows a page.
//   * Each email is "claimed" in the database before it is sent (a timestamp
//     or a row keyed by the week), so two app servers never send the same one.
//   * Privacy: staff reminders never contain a visitor's name, email or
//     message. The visitor's confirmation doesn't repeat their message either.
//   * While the AWS account is in the SES sandbox, only verified addresses
//     receive mail.
const crypto = require('crypto');
const mailer = require('./mailer');
const { NOTIFY_ROLES, recipients: adminRecipients } = require('./notify');

const FOLLOW_UP_DAYS = 7;
const NEWSLETTER = { timeZone: 'America/Denver', weekday: 1 /* Monday */, hour: 9 };
const NEWSLETTER_STORIES = 3;
// SES sandbox accounts may send 1 email a second; stay just under it.
const SEND_GAP_MS = 1100;
const CHECK_EVERY_MS = 15 * 60 * 1000;

const SIGN_OFF = ['Warm regards,', 'The Solomon Rise & Care team'];

// ---------------------------------------------------------------- confirmation

/** Subject and body of the visitor's confirmation. Exported so the wording is testable. */
function buildConfirmation({ firstName }, base) {
  return {
    subject: 'We received your message - Solomon Rise & Care',
    text: [
      `${firstName ? `Dear ${firstName}` : 'Hello'},`,
      '',
      'Thank you for contacting Solomon Rise & Care. This email confirms that your message reached our team.',
      '',
      'A member of the team will reply within 5 business days. There is no need to send it again.',
      '',
      `Learn more about our work while you wait: ${base}/stories`,
      '',
      ...SIGN_OFF,
      '',
      "You're getting this one-time email because this address was entered on our Get involved form. If that wasn't you, you can ignore it.",
    ].join('\n'),
  };
}

/** Email the visitor who sent inquiry `id`. Never throws; returns true when sent. */
async function confirmInquiry(db, id, { send = mailer.sendWithSes, env = process.env } = {}) {
  try {
    const from = env.SES_FROM_EMAIL;
    if (!from) return false;
    // Claim first: only the server that sets the timestamp sends.
    const rows = await db('inquiry')
      .where({ inquiryid: id }).whereNull('inquiryconfirmationsentat')
      .update({ inquiryconfirmationsentat: db.fn.now() })
      .returning(['inquiryemail', 'inquiryfirstname']);
    const row = rows[0];
    if (!row || !mailer.isEmail(row.inquiryemail)) return false;
    const message = buildConfirmation({ firstName: row.inquiryfirstname }, mailer.baseUrl(env));
    await send({ from, to: row.inquiryemail.trim(), ...message });
    return true;
  } catch (err) {
    console.error('[outreach] confirmation email failed:', err.message);
    return false;
  }
}

/** Run after the visitor has been thanked, like the staff alert. */
function confirmInBackground(getDb, id) {
  setImmediate(async () => {
    try {
      const dbp = getDb();
      if (dbp) await confirmInquiry(await dbp, id);
    } catch (err) {
      console.error('[outreach] background confirmation failed:', err.message);
    }
  });
}

// ------------------------------------------------------------------ follow-up

/** The admins' reminder about inquiries that waited 7 days. No visitor details. */
function buildFollowUp(ids, base) {
  const n = ids.length;
  return {
    subject: `${n} ${n === 1 ? 'inquiry has' : 'inquiries have'} waited ${FOLLOW_UP_DAYS} days for a reply`,
    text: [
      `${n === 1 ? 'This website inquiry is' : `These ${n} website inquiries are`} still marked New ${FOLLOW_UP_DAYS} days after ${n === 1 ? 'it' : 'they'} arrived:`,
      '',
      ...ids.map((id) => `${base}/admin/inquiries/${id}`),
      '',
      'Please reply, or move each one on (Contacted, Closed) so the team knows it has been handled.',
      'You will get this reminder only once for each inquiry.',
    ].join('\n'),
  };
}

/**
 * Find inquiries that have just passed 7 days as New, mark them chased, and
 * email the admins once about all of them. Never throws. Returns the ids.
 */
async function followUpOverdue(db, { send = mailer.sendWithSes, env = process.env } = {}) {
  try {
    const from = env.SES_FROM_EMAIL;
    if (!from) return [];
    // Spam (confirmed by staff, or flagged high by the AI and not yet checked)
    // is left alone. The update claims the rows so no other server chases them.
    const rows = await db('inquiry')
      .whereNull('inquiryfollowupsentat')
      .where('inquirystatus', 'new')
      .whereRaw('coalesce(inquiryreceivedat, inquirydate::timestamptz) <= now() - make_interval(days => ?)', [FOLLOW_UP_DAYS])
      .whereRaw('coalesce(inquiryisspam, false) = false')
      .whereRaw("(inquirytriagedat is not null or coalesce(inquiryaispam, '') <> 'high')")
      .update({ inquiryfollowupsentat: db.fn.now() })
      .returning('inquiryid');
    const ids = rows.map((r) => (typeof r === 'object' ? r.inquiryid : r)).sort((a, b) => a - b);
    if (!ids.length) return [];
    const to = await adminRecipients(db);
    const message = buildFollowUp(ids, mailer.baseUrl(env));
    const results = await Promise.allSettled(to.map((address) => send({ from, to: address, ...message })));
    results.filter((r) => r.status === 'rejected')
      .forEach((r) => console.error('[outreach] follow-up email failed:', r.reason && r.reason.message));
    return ids;
  } catch (err) {
    console.error('[outreach] follow-up check failed:', err.message);
    return [];
  }
}

// ----------------------------------------------------------------- newsletter

function secret(env) {
  // SESSION_SECRET is loaded from Secrets Manager at startup. Without it (local
  // development) links still work until the server restarts.
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  if (!secret.fallback) secret.fallback = crypto.randomBytes(32).toString('hex');
  return secret.fallback;
}

/** A token that proves an unsubscribe link was made by us for this address. */
function unsubscribeToken(email, env = process.env) {
  return crypto.createHmac('sha256', secret(env))
    .update(`newsletter-unsubscribe:${String(email).trim().toLowerCase()}`)
    .digest('base64url').slice(0, 32);
}

function validUnsubscribe(email, token, env = process.env) {
  if (!mailer.isEmail(email) || typeof token !== 'string' || token.length !== 32) return false;
  const expected = Buffer.from(unsubscribeToken(email, env));
  const given = Buffer.from(token);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

function unsubscribeUrl(email, env = process.env) {
  const q = new URLSearchParams({ e: String(email).trim().toLowerCase(), t: unsubscribeToken(email, env) });
  return `${mailer.baseUrl(env)}/newsletter/unsubscribe?${q}`;
}

/** Parts of `date` on the newsletter's clock (Utah). */
function localParts(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: NEWSLETTER.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    weekday: 'short', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((p) => [p.type, p.value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  return { ymd: `${parts.year}-${parts.month}-${parts.day}`, weekday, hour: Number(parts.hour) };
}

/** The Monday (YYYY-MM-DD, Utah) of the week `date` falls in. */
function issueWeek(date = new Date()) {
  const { ymd, weekday } = localParts(date);
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((weekday + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** True from Monday 9 AM (Utah) until the end of that Monday. */
function newsletterDue(date = new Date()) {
  const { weekday, hour } = localParts(date);
  return weekday === NEWSLETTER.weekday && hour >= NEWSLETTER.hour;
}

/** Opted-in addresses from the form and from donors, one each (case-insensitive). */
// Unsubscribing clears every opt-in for the address (see unsubscribe below), so
// a ticked box anywhere means the person currently wants the newsletter.
async function newsletterRecipients(db) {
  const [fromForm, donors] = await Promise.all([
    db('inquiry').where('inquirynewsletteroptin', true).whereNotNull('inquiryemail')
      .whereRaw('coalesce(inquiryisspam, false) = false').select('inquiryemail as email'),
    db('donor').where('donoremailnewsletteroptin', true).whereNotNull('donoremail').whereNull('donorremovedat').select('donoremail as email'),
  ]);
  const seen = new Set();
  const out = [];
  for (const r of [...fromForm, ...donors]) {
    const email = String(r.email || '').trim();
    const key = email.toLowerCase();
    if (!mailer.isEmail(email) || seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

/** The latest published stories (consent not withdrawn), newest first. */
async function latestStories(db, limit = NEWSLETTER_STORIES) {
  return db('stories').where('published', true).whereNull('consentwithdrawnat')
    .orderBy('updatedat', 'desc').orderBy('storyid', 'desc').limit(limit)
    .select('storyid', 'title', 'summary', 'pillar', 'updatedat');
}

/** Subject and body of one issue. `unsubscribe` is the reader's own link. */
function buildNewsletter({ stories, week, base, unsubscribe }) {
  const lines = [
    'Hello,',
    '',
    "Here is this week's news from Solomon Rise & Care.",
    '',
  ];
  if (stories.length) {
    lines.push('LATEST STORIES', '');
    for (const s of stories) {
      lines.push(s.title, s.summary, `Read it: ${base}/stories/${s.storyid}`, '');
    }
  } else {
    lines.push(`Read our stories: ${base}/stories`, '');
  }
  lines.push(
    `See what your support makes possible: ${base}/impact`,
    `Get involved or ask us a question: ${base}/get-involved`,
    '',
    ...SIGN_OFF,
    '',
    '---',
    "You're getting this because you asked for SRCA's newsletter on our website.",
    `Unsubscribe: ${unsubscribe}`,
  );
  return { subject: `SRCA weekly update - week of ${week}`, text: lines.join('\n') };
}

/**
 * Send this week's issue if nobody has yet. `trigger` is 'schedule' (only on
 * Monday from 9 AM) or 'manual' (an admin pressed Send now). Returns
 * { status, recipients, sent } and never throws.
 */
async function sendNewsletter(db, { trigger = 'schedule', now = new Date(), send = mailer.sendWithSes, env = process.env, gapMs = SEND_GAP_MS } = {}) {
  try {
    const from = env.SES_FROM_EMAIL;
    if (!from) return { status: 'off' };
    if (trigger === 'schedule' && !newsletterDue(now)) return { status: 'not-due' };
    const week = issueWeek(now);
    // Claim the week. If the row exists, another server (or an admin) sent it.
    const claimed = await db('newsletterissue')
      .insert({ issueweek: week, issuetrigger: trigger === 'manual' ? 'manual' : 'schedule' })
      .onConflict('issueweek').ignore().returning('issueweek');
    if (!claimed.length) return { status: 'already-sent', week };

    const [to, stories] = await Promise.all([newsletterRecipients(db), latestStories(db)]);
    const base = mailer.baseUrl(env);
    let sent = 0;
    for (const [i, address] of to.entries()) {
      if (i && gapMs) await mailer.pause(gapMs);
      const unsubscribe = unsubscribeUrl(address, env);
      try {
        await send({
          from, to: address, ...buildNewsletter({ stories, week, base, unsubscribe }),
          headers: [{ Name: 'List-Unsubscribe', Value: `<${unsubscribe}>` }],
        });
        sent += 1;
      } catch (err) {
        console.error('[outreach] newsletter email failed:', err.message);
      }
    }
    await db('newsletterissue').where({ issueweek: week }).update({
      issuefinishedat: db.fn.now(), issuerecipients: to.length, issuesent: sent, issuestories: stories.length,
    });
    return { status: 'sent', week, recipients: to.length, sent };
  } catch (err) {
    console.error('[outreach] newsletter failed:', err.message);
    return { status: 'error' };
  }
}

/** One copy of this week's issue to a single address (an admin's test). */
async function sendNewsletterTest(db, to, { send = mailer.sendWithSes, env = process.env, now = new Date() } = {}) {
  const from = env.SES_FROM_EMAIL;
  if (!from) throw new Error('Email is not turned on (SES_FROM_EMAIL is not set).');
  if (!mailer.isEmail(to)) throw new Error('Your sign-in has no email address to send to.');
  const stories = await latestStories(db);
  const message = buildNewsletter({ stories, week: issueWeek(now), base: mailer.baseUrl(env), unsubscribe: unsubscribeUrl(to, env) });
  await send({ from, to, ...message, subject: `[Test] ${message.subject}` });
}

/** Turn the newsletter off for one address: clears the opt-in everywhere it was given. */
async function unsubscribe(db, email) {
  const key = String(email).trim().toLowerCase();
  const [inquiries, donors] = await Promise.all([
    db('inquiry').whereRaw('lower(trim(inquiryemail)) = ?', [key]).where('inquirynewsletteroptin', true)
      .update({ inquirynewsletteroptin: false }),
    db('donor').whereRaw('lower(trim(donoremail)) = ?', [key]).where('donoremailnewsletteroptin', true)
      .update({ donoremailnewsletteroptin: false }),
  ]);
  return Number(inquiries) + Number(donors);
}

/** What the admin Newsletter page shows. */
async function newsletterStatus(db, now = new Date()) {
  const [recipients, issues, stories] = await Promise.all([
    newsletterRecipients(db),
    db('newsletterissue').orderBy('issueweek', 'desc').limit(8),
    latestStories(db),
  ]);
  return { recipientCount: recipients.length, issues, stories, week: issueWeek(now) };
}

// ------------------------------------------------------------------ scheduler

/**
 * Every 15 minutes: chase 7-day-old inquiries and send the newsletter when it
 * is due. Every app server runs this; the database claims above make sure
 * each email goes once.
 */
function startScheduler(getDb, { every = CHECK_EVERY_MS } = {}) {
  const tick = async () => {
    try {
      const dbp = getDb();
      if (!dbp || !process.env.SES_FROM_EMAIL) return;
      const db = await dbp;
      await followUpOverdue(db);
      await sendNewsletter(db);
    } catch (err) {
      console.error('[outreach] scheduled check failed:', err.message);
    }
  };
  const first = setTimeout(tick, 60 * 1000);
  const timer = setInterval(tick, every);
  first.unref();
  timer.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}

module.exports = {
  FOLLOW_UP_DAYS, NEWSLETTER, NOTIFY_ROLES,
  buildConfirmation, confirmInquiry, confirmInBackground,
  buildFollowUp, followUpOverdue,
  unsubscribeToken, validUnsubscribe, unsubscribeUrl, issueWeek, newsletterDue,
  newsletterRecipients, latestStories, buildNewsletter, sendNewsletter, sendNewsletterTest,
  unsubscribe, newsletterStatus, startScheduler,
};
