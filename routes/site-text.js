// In-page website editor for admins (open any page with ?edit=1).
//
// Admins can change selected headings and paragraphs (the list in
// lib/site-text.js) and swap photos in fixed slots. Every save keeps the
// previous value (lib/site-text-history.js), so /site-history can restore it,
// and every change goes to the audit log.
const express = require('express');
const { getDb } = require('../lib/db');
const audit = require('../lib/audit');
const { defaults } = require('../lib/site-text');
const crypto = require('crypto');
const history = require('../lib/site-text-history');
const images = require('../lib/site-images');
const photos = require('../lib/photos');
const { UUID_RE } = require('../field/events');

// Only admins can edit the public website.
function isAdmin(req) {
  return req.session && req.session.user && req.session.user.role === 'admin';
}

// CSRF check for the editor's JSON requests: our own origin plus the session token.
function sameOrigin(req, token) {
  return req.get('origin') === `${req.protocol}://${req.get('host')}` &&
    req.session.siteTextToken && token === req.session.siteTextToken;
}


const router = express.Router();

// Public: the photo an admin chose for a slot. 404 means the page uses its default.
router.get('/site-image/:slot', async (req, res) => {
  if (!Object.hasOwn(images.slots, req.params.slot)) return res.sendStatus(404);
  try {
    const db = await getDb();
    const row = db && await db('siteimage').where({ imagekey: req.params.slot }).first('photoid');
    res.set('Cache-Control', 'no-store');
    if (!row || !row.photoid || !await photos.isUsable(db, row.photoid)) return res.sendStatus(404);
    return res.redirect(`/media/${encodeURIComponent(row.photoid)}`);
  } catch (err) { console.error('site image: unavailable:', err.message); return res.sendStatus(503); }
});
// Admin only: which photo is in each slot, for the editor.
router.get('/site-images/selections', async (req, res) => {
  if (!isAdmin(req)) return res.sendStatus(403);
  res.set('Cache-Control', 'private, no-store');
  try {
    const db = await getDb();
    if (!db) return res.sendStatus(503);
    const rows = await db('siteimage').select('imagekey', 'photoid');
    return res.json(Object.fromEntries(rows.map((row) => [row.imagekey, row.photoid])));
  } catch (err) { return res.sendStatus(503); }
});

// Admin list of past text changes, 50 per page (we fetch 51 to know if there's more).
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

// Restore: saves the revision's previous value as a new change, so the restore
// itself can be undone too.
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
// Save all edits on a page at once. Everything is validated first (known keys,
// 1-2000 characters, no control characters, approved photo IDs), then saved
// in one transaction: either every change is saved or none is.
router.post('/site-text/batch', express.json({ limit: '256kb' }), async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Admin access required.' });
  if (!sameOrigin(req, req.get('x-site-text-token'))) return res.status(403).json({ error: 'Your editing session expired. Reload the page and try again.' });
  const { changes, selections } = req.body || {};
  const validObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!validObject(changes) || !validObject(selections) || Object.keys(changes).length > Object.keys(defaults).length || Object.keys(selections).length > Object.keys(images.slots).length ||
      Object.entries(changes).some(([key, text]) => !Object.hasOwn(defaults, key) || typeof text !== 'string' || !text.trim() || text.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) ||
      Object.entries(selections).some(([slot, id]) => !Object.hasOwn(images.slots, slot) || (id !== null && (typeof id !== 'string' || !UUID_RE.test(id))))) {
    return res.status(400).json({ error: 'Check your text and photo choices.' });
  }
  try {
    const db = await getDb();
    if (!db) return res.status(503).json({ error: 'The database is unavailable. Your changes were not saved.' });
    const changed = await db.transaction(async (trx) => {
      const edited = await history.saveMany(trx, changes, req.session.user.email);
      for (const id of [...new Set(Object.values(selections).filter(Boolean))].sort()) {
        await trx('photo_library').where({ id }).forUpdate().first();
        if (!await photos.isUsable(trx, id)) throw new Error('Photo is not approved');
      }
      for (const [slot, id] of Object.entries(selections)) {
        if (id === null) await trx('siteimage').where({ imagekey: slot }).delete();
        else await trx('siteimage').insert({ imagekey: slot, photoid: id, objectkey: null, updatedat: trx.fn.now() }).onConflict('imagekey').merge();
      }
      return edited;
    });
    changed.forEach((key) => audit.log(req, { action: 'site_text.update', targetType: 'sitetext', targetId: key }));
    Object.keys(selections).forEach((slot) => audit.log(req, { action: 'site_image.select', targetType: 'siteimage', targetId: slot }));
    return res.json({ ok: true });
  } catch (err) {
    console.error('site text: could not save changes:', err.message);
    if (err.message === 'Photo is not approved') return res.status(400).json({ error: 'A photo is no longer approved. Choose another photo before saving.' });
    return res.status(503).json({ error: 'Your changes could not be saved. Please try again.' });
  }
});

// Single-field save with the same rules. The editor page now uses /site-text/batch.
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
