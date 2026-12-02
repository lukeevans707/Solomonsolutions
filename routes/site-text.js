const express = require('express');
const { getDb } = require('../lib/db');
const audit = require('../lib/audit');
const { defaults } = require('../lib/site-text');
const crypto = require('crypto');
const history = require('../lib/site-text-history');

function isAdmin(req) {
  return req.session && req.session.user && req.session.user.role === 'admin';
}

function sameOrigin(req, token) {
  return req.get('origin') === `${req.protocol}://${req.get('host')}` &&
    req.session.siteTextToken && token === req.session.siteTextToken;
}


const router = express.Router();

router.get('/site-history', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).send('Admin access required.');
  res.set('Cache-Control', 'private, no-store');
  if (!req.session.siteTextToken) req.session.siteTextToken = crypto.randomBytes(32).toString('hex');
  const page = /^\d{1,6}$/.test(req.query.page || '') ? Number(req.query.page) : 0;
  const dbp = getDb();
  let entries = [];
  let error = '';
  if (dbp) {
    try {
      entries = await (await dbp)('sitetextrevision').orderBy('revisionid', 'desc').limit(51).offset(page * 50);
    } catch (err) {
      console.error('site history: could not load:', err.message);
      error = 'Could not load website history. Please try again.';
    }
  }
  return res.status(error ? 503 : 200).render('admin/site-history', {
    title: 'Website history', active: 'history', entries: entries.slice(0, 50),
    hasMore: entries.length > 50, page, dbReady: Boolean(dbp), error,
    saved: req.query.restored === '1', token: req.session.siteTextToken,
  });
});

router.post('/site-history/:id/restore', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).send('Admin access required.');
  if (!sameOrigin(req, req.body && req.body.token)) return res.status(403).send('Your editing session expired. Reload the page and try again.');
  if (!/^[1-9]\d{0,18}$/.test(req.params.id)) return res.status(400).send('Invalid revision.');
  try {
    const dbp = getDb();
    if (!dbp) return res.status(503).send('The database is unavailable. Your change was not saved.');
    const db = await dbp;
    const revision = await db('sitetextrevision').where({ revisionid: req.params.id }).first();
    if (!revision || !Object.hasOwn(defaults, revision.textkey)) return res.status(404).send('Revision not found.');
    const changed = await history.save(db, revision.textkey, revision.previousvalue, req.session.user.email);
    if (changed) audit.log(req, { action: 'site_text.restore', targetType: 'sitetext', targetId: revision.textkey });
    return res.redirect('/site-history?restored=1');
  } catch (err) {
    console.error('site history: could not restore:', err.message);
    return res.status(503).send('The database is unavailable. Your change was not saved.');
  }
});
router.post('/site-text', express.json({ limit: '12kb' }), async (req, res) => {
  const user = req.session && req.session.user;
  if (!isAdmin(req)) {
    if (user) audit.log(req, { action: 'access.denied', outcome: 'denied', message: 'Admin role required for site text' });
    return res.status(403).json({ error: 'Admin access required.' });
  }
  if (!sameOrigin(req, req.get('x-site-text-token'))) {
    return res.status(403).json({ error: 'Your editing session expired. Reload the page and try again.' });
  }
  const { key, text } = req.body || {};
  if (typeof key !== 'string' || !Object.hasOwn(defaults, key) || typeof text !== 'string' || !text.trim() || text.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
    return res.status(400).json({ error: 'Enter text between 1 and 2000 characters.' });
  }
  try {
    const dbp = getDb();
    if (!dbp) return res.status(503).json({ error: 'The database is unavailable. Your change was not saved.' });
    const db = await dbp;
    const changed = await history.save(db, key, text, user.email);
    if (changed) audit.log(req, { action: 'site_text.update', targetType: 'sitetext', targetId: key });
    return res.json({ ok: true });
  } catch (err) {
    console.error('site text: could not save:', err.message);
    return res.status(503).json({ error: 'The database is unavailable. Your change was not saved.' });
  }
});
module.exports = router;
