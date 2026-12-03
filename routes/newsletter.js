// Admin Newsletter page (mounted at /admin/newsletter). Admins only.
//
// Shows who will get the weekly newsletter, the stories it will carry and the
// issues already sent (lib/outreach.js). Two buttons:
//   * Send a test to me: one copy to the signed-in admin only.
//   * Send this week's issue now: sends to every subscriber and counts as this
//     week's issue, so Monday's scheduled send is skipped.
const crypto = require('crypto');
const express = require('express');
const { getDb } = require('../lib/db');
const audit = require('../lib/audit');
const outreach = require('../lib/outreach');

const router = express.Router();

router.use((req, res, next) => {
  const user = req.session && req.session.user;
  res.set('Cache-Control', 'no-store');
  if (user && user.role === 'admin') return next();
  audit.log(req, { action: 'access.denied', outcome: 'denied', message: `${user ? user.role : 'No role'} tried to open the newsletter page` });
  return res.status(403).render('admin/access-denied', { title: 'Access denied', active: null });
});

// CSRF protection, as in routes/donor-corrections.js.
function token(req) {
  if (!req.session.newsletterToken) req.session.newsletterToken = crypto.randomBytes(32).toString('hex');
  return req.session.newsletterToken;
}
function validToken(req) {
  const value = req.body && req.body.csrfToken;
  return req.get('origin') === `${req.protocol}://${req.get('host')}` &&
    typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) &&
    typeof req.session.newsletterToken === 'string' &&
    crypto.timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(req.session.newsletterToken, 'hex'));
}

function flash(req, text) { req.session.newsletterFlash = text; }
function takeFlash(req) {
  const text = req.session.newsletterFlash;
  delete req.session.newsletterFlash;
  return text || null;
}

router.get('/', async (req, res, next) => {
  try {
    const dbp = getDb();
    const status = dbp ? await outreach.newsletterStatus(await dbp) : null;
    res.render('admin/newsletter', {
      title: 'Newsletter', active: 'newsletter', status, dbReady: Boolean(dbp),
      emailOn: Boolean(process.env.SES_FROM_EMAIL), schedule: outreach.NEWSLETTER,
      csrfToken: token(req), flash: takeFlash(req), myEmail: req.session.user.email,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/test', async (req, res) => {
  if (!validToken(req)) return res.status(403).render('admin/access-denied', { title: 'Access denied', active: null });
  try {
    const dbp = getDb();
    if (!dbp) throw new Error('No database connected.');
    await outreach.sendNewsletterTest(await dbp, req.session.user.email);
    flash(req, `A test copy was sent to ${req.session.user.email}. While email is in the AWS sandbox, it only arrives if that address is verified.`);
  } catch (err) {
    console.error('[newsletter] test send failed:', err.message);
    flash(req, `The test couldn't be sent: ${err.message}`);
  }
  res.redirect('/admin/newsletter');
});

router.post('/send', async (req, res) => {
  if (!validToken(req)) return res.status(403).render('admin/access-denied', { title: 'Access denied', active: null });
  const dbp = getDb();
  const result = dbp ? await outreach.sendNewsletter(await dbp, { trigger: 'manual' }) : { status: 'error' };
  audit.log(req, { action: 'newsletter.send', outcome: result.status === 'sent' ? 'success' : 'failed', message: `Newsletter send now: ${result.status}${result.status === 'sent' ? ` (${result.sent} of ${result.recipients} sent)` : ''}` });
  const messages = {
    sent: `This week's newsletter went to ${result.sent} of ${result.recipients} subscribers.`,
    'already-sent': "This week's newsletter has already been sent.",
    off: 'Email is not turned on (SES_FROM_EMAIL is not set).',
    error: "The newsletter couldn't be sent. Check the server log.",
  };
  flash(req, messages[result.status] || messages.error);
  res.redirect('/admin/newsletter');
});

module.exports = router;
