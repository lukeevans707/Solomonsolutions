const express = require('express');
const { getDb } = require('../lib/db');
const audit = require('../lib/audit');
const { defaults } = require('../lib/site-text');
const crypto = require('crypto');
const history = require('../lib/site-text-history');
const images = require('../lib/site-images');

function isAdmin(req) {
  return req.session && req.session.user && req.session.user.role === 'admin';
}

function sameOrigin(req, token) {
  return req.get('origin') === `${req.protocol}://${req.get('host')}` &&
    req.session.siteTextToken && token === req.session.siteTextToken;
}


const router = express.Router();

// The bucket is private. Public requests can only retrieve a currently
// selected, approved image; preview access is limited to administrators.
async function sendImage(res, key, etag) {
  const object = await images.get(key, etag);
  res.set({ 'Content-Type': images.mime(key), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  object.Body.on('error', () => res.destroy());
  object.Body.pipe(res);
}
router.get('/site-image/:slot', async (req, res) => {
  if (!Object.hasOwn(images.slots, req.params.slot)) return res.sendStatus(404);
  try {
    const dbp = getDb();
    const row = dbp && await (await dbp)('siteimage as s').join('siteimageasset as a', 's.objectkey', 'a.objectkey')
      .where({ 's.imagekey': req.params.slot, 'a.withdrawn': false }).select('a.objectkey', 'a.objectetag').first();
    if (!row) return res.sendStatus(404);
    await sendImage(res, row.objectkey, row.objectetag);
  } catch (err) { console.error('site image: unavailable:', err.message); res.sendStatus(503); }
});
router.get('/site-images/catalog', async (req, res) => {
  if (!isAdmin(req)) return res.sendStatus(403);
  res.set('Cache-Control', 'private, no-store');
  try {
    const dbp = getDb();
    if (!dbp) return res.status(503).json({ error: 'The database is unavailable.' });
    const [bucket, approved] = await Promise.all([images.list(), (await dbp)('siteimageasset').where({ withdrawn: false }).select('objectkey', 'objectetag', 'alttext')]);
    res.json({ bucket, approved });
  } catch (err) { console.error('site image catalog:', err.message); res.status(503).json({ error: 'The photo library is unavailable.' }); }
});
router.get('/site-images/preview', async (req, res) => {
  if (!isAdmin(req)) return res.sendStatus(403);
  if (!images.isImageKey(req.query.key)) return res.sendStatus(400);
  if (typeof req.query.etag !== 'string' || !req.query.etag || req.query.etag.length > 256) return res.sendStatus(400);
  try { await sendImage(res, req.query.key, req.query.etag); } catch (err) { res.sendStatus(404); }
});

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
router.post('/site-text/batch', express.json({ limit: '256kb' }), async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Admin access required.' });
  if (!sameOrigin(req, req.get('x-site-text-token'))) return res.status(403).json({ error: 'Your editing session expired. Reload the page and try again.' });
  const changes = req.body && req.body.changes;
  const approvals = req.body && req.body.approvals;
  const selections = req.body && req.body.selections;
  const withdrawals = req.body && req.body.withdrawals;
  const validObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const validDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v && v <= new Date().toISOString().slice(0, 10);
  if (!validObject(changes) || !validObject(approvals) || !validObject(selections) || !Array.isArray(withdrawals) || withdrawals.length > 100 || withdrawals.some((key) => !images.isImageKey(key)) || Object.keys(changes).length > Object.keys(defaults).length || Object.keys(selections).length > Object.keys(images.slots).length || Object.keys(approvals).length > 100 ||
      Object.entries(changes).some(([key, text]) => !Object.hasOwn(defaults, key) || typeof text !== 'string' || !text.trim() || text.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))) {
    return res.status(400).json({ error: 'Each change must contain between 1 and 2000 valid characters.' });
  }
  const validText = (v) => typeof v === 'string' && !!v.trim() && v.length <= 500 && !/[\u0000-\u001f\u007f]/.test(v);
  if (Object.entries(approvals).some(([key, a]) => !images.isImageKey(key) || !validObject(a) || a.confirmed !== true || typeof a.objectetag !== 'string' || !a.objectetag || a.objectetag.length > 256 || !validText(a.alttext) || !validText(a.consentby) || !validDate(a.consentdate) || typeof a.includeschild !== 'boolean' || (a.includeschild && (!validText(a.guardianby) || !validDate(a.guardiandate)))) ||
      Object.entries(selections).some(([slot, key]) => !Object.hasOwn(images.slots, slot) || (key !== null && !images.isImageKey(key)))) {
    return res.status(400).json({ error: 'Check the photo description and consent details.' });
  }
  try {
    const dbp = getDb();
    if (!dbp) return res.status(503).json({ error: 'The database is unavailable. Your changes were not saved.' });
    const db = await dbp;
    const heads = new Map();
    for (const key of new Set([...Object.keys(approvals), ...Object.values(selections).filter(Boolean)])) {
      const object = await images.head(key);
      if (!object.ETag) throw new Error('Photo version unavailable');
      heads.set(key, object.ETag);
    }
    if (Object.entries(approvals).some(([key, a]) => heads.get(key) !== a.objectetag)) throw new Error('A reviewed photo has changed');
    const changed = await db.transaction(async (trx) => {
      const edited = await history.saveMany(trx, changes, req.session.user.email);
      // Lock photo keys in the same order for concurrent approvals, withdrawals and selections.
      const photoKeys = [...new Set([...Object.keys(approvals), ...withdrawals, ...Object.values(selections).filter(Boolean)])].sort();
      for (const key of photoKeys) await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`site-image:${key}`]);
      for (const [key, a] of Object.entries(approvals)) {
        const previous = await trx('siteimageasset').where({ objectkey: key }).forUpdate().first();
        if (previous && (previous.withdrawn || previous.objectetag !== heads.get(key))) {
          // A new file or renewed permission needs an explicit new placement.
          await trx('siteimage').where({ objectkey: key }).delete();
        }
        await trx('siteimageasset').insert({ objectkey: key, objectetag: heads.get(key), alttext: a.alttext.trim(), consentby: a.consentby.trim(), consentdate: a.consentdate, includeschild: a.includeschild, guardianby: a.includeschild ? a.guardianby.trim() : null, guardiandate: a.includeschild ? a.guardiandate : null, withdrawn: false, updatedat: trx.fn.now() }).onConflict('objectkey').merge();
      }
      for (const key of withdrawals) {
        await trx('siteimageasset').where({ objectkey: key }).update({ withdrawn: true, updatedat: trx.fn.now() });
        await trx('siteimage').where({ objectkey: key }).delete();
      }
      for (const [slot, key] of Object.entries(selections)) {
        if (key === null) { await trx('siteimage').where({ imagekey: slot }).delete(); continue; }
        const approved = await trx('siteimageasset').where({ objectkey: key, withdrawn: false }).forUpdate().first();
        if (!approved || approved.objectetag !== heads.get(key)) throw new Error('Photo is not approved or has changed');
        await trx('siteimage').insert({ imagekey: slot, objectkey: key, updatedat: trx.fn.now() }).onConflict('imagekey').merge();
      }
      return edited;
    });
    changed.forEach((key) => audit.log(req, { action: 'site_text.update', targetType: 'sitetext', targetId: key }));
    Object.keys(approvals).forEach((key) => audit.log(req, { action: 'site_image.approve', targetType: 'siteimageasset', targetId: key }));
    withdrawals.forEach((key) => audit.log(req, { action: 'site_image.withdraw', targetType: 'siteimageasset', targetId: key }));
    Object.keys(selections).forEach((slot) => audit.log(req, { action: 'site_image.select', targetType: 'siteimage', targetId: slot }));
    return res.json({ ok: true });
  } catch (err) {
    console.error('site text: could not save changes:', err.message);
    if (err.message === 'Photo exceeds the 500 KB limit') return res.status(400).json({ error: 'A photo is larger than 500 KB. Choose a smaller photo before saving.' });
    if (err.message === 'A reviewed photo has changed' || err.message === 'Photo is not approved or has changed') return res.status(400).json({ error: 'A photo changed or is no longer approved. Review it again before saving.' });
    return res.status(503).json({ error: 'Your changes could not be saved. Please try again.' });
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
