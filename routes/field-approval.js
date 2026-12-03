// Admin > Field approval (mounted at /admin/field-approval).
//
// Field reports synced from the field app arrive as 'pending'. An admin opens
// each one, checks it, and approves or rejects it. Only approved reports count
// on the public Impact page and feed the photo library. Rejected reports are
// kept (status 'rejected'), never deleted, and every decision is audited.
//
// Sync problems (two versions of one event, possible duplicates) are listed
// here too and still open the comparison pages in routes/field-conflicts.js.
const crypto = require('crypto');
const express = require('express');
const { getDb } = require('../lib/db');
const { requirePermission } = require('../lib/admin-access');
const audit = require('../lib/audit');
const { eventTypeLabel } = require('../lib/crm');
const { addEntryDetails, readPhoto, validPhotoParams } = require('./field-conflicts');

const router = express.Router();
const ID = /^[1-9][0-9]{0,9}$/;

router.use(requirePermission('field-conflicts:review'));
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

function tokenFor(req) {
  if (!req.session.fieldApprovalToken) req.session.fieldApprovalToken = crypto.randomBytes(32).toString('hex');
  return req.session.fieldApprovalToken;
}
function validToken(req) {
  const expected = req.session.fieldApprovalToken, supplied = req.body && req.body.csrfToken;
  if (typeof expected !== 'string' || typeof supplied !== 'string' || !/^[0-9a-f]{64}$/.test(supplied)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'));
}

// The current version of a non-conflicted event, still waiting for a decision.
const pendingHeads = (db) => db('fieldentry as f')
  .join('field_event as e', 'e.head_entry_id', 'f.fieldentryid')
  .where({ 'f.fieldentryreviewstatus': 'pending', 'e.conflicted': false });

router.get('/', async (req, res, next) => {
  try {
    const dbp = getDb();
    if (!dbp) return res.status(503).render('admin/field-approval', { title: 'Field approval', active: 'field-approval', reports: [], problems: [], done: null, csrfToken: tokenFor(req), eventTypeLabel, unavailable: true });
    const db = await dbp;
    const reports = await pendingHeads(db)
      .leftJoin('staff as s', 's.staffid', 'f.staffid')
      .orderBy('f.fieldentryreceivedat', 'desc').limit(100)
      .select('f.*', 's.stafffirstname', 's.stafflastname', 's.staffemail');
    await addEntryDetails(db, reports);
    const [conflicts, duplicates] = await Promise.all([
      db('field_event as e').leftJoin('fieldentry as h', 'h.fieldentryid', 'e.head_entry_id').leftJoin('staff as s', 's.staffid', 'h.staffid')
        .where('e.conflicted', true).orderBy('h.fieldentryreceivedat', 'desc')
        .select('e.event_id', 'h.fieldentryreceivedat', 's.stafffirstname', 's.stafflastname', 's.staffemail'),
      db('field_event_duplicate as d').join('field_event as e', 'e.event_id', 'd.event_a').join('fieldentry as h', 'h.fieldentryid', 'e.head_entry_id').leftJoin('staff as s', 's.staffid', 'h.staffid')
        .whereNull('d.decision').orderBy('h.fieldentryreceivedat', 'desc')
        .select('d.duplicate_id', 'h.fieldentryreceivedat', 's.stafffirstname', 's.stafflastname', 's.staffemail'),
    ]);
    const problems = [
      ...conflicts.map((row) => ({ ...row, href: `/admin/field-conflicts/${row.event_id}`, kind: 'Two versions' })),
      ...duplicates.map((row) => ({ ...row, href: `/admin/field-conflicts/duplicates/${row.duplicate_id}`, kind: 'Possible duplicate' })),
    ];
    const done = ['approved', 'rejected'].includes(req.query.done) ? req.query.done : null;
    return res.render('admin/field-approval', { title: 'Field approval', active: 'field-approval', reports, problems, done, csrfToken: tokenFor(req), eventTypeLabel, unavailable: false });
  } catch (err) { return next(err); }
});

// A photo from a report that is still waiting for review.
router.get('/:entryId/photos/:photoKey', async (req, res, next) => {
  try {
    const key = validPhotoParams(req.params.entryId, req.params.photoKey);
    if (!key) return res.sendStatus(404);
    const dbp = getDb();
    if (!dbp) return res.sendStatus(503);
    const found = await pendingHeads(await dbp).join('photo as p', 'p.fieldentryid', 'f.fieldentryid')
      .where({ 'f.fieldentryid': Number(req.params.entryId), 'p.fieldentryphotospath': key }).first('p.fieldentryphotospath');
    if (!found) return res.sendStatus(404);
    res.set('X-Content-Type-Options', 'nosniff');
    return res.type(key.endsWith('.jpg') ? 'image/jpeg' : 'image/webp').send(await readPhoto(key));
  } catch (err) { return next(err); }
});

router.post('/:entryId/:decision(approve|reject)', async (req, res, next) => {
  try {
    if (!validToken(req)) return res.status(403).send('Your session expired. Reload the page and try again.');
    if (!ID.test(req.params.entryId)) return res.sendStatus(404);
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const status = req.params.decision === 'approve' ? 'approved' : 'rejected';
    const changed = await (await dbp).transaction(async (trx) => {
      const entry = await trx('fieldentry').where({ fieldentryid: Number(req.params.entryId) }).forUpdate().first('fieldentryid', 'event_id', 'fieldentryreviewstatus');
      if (!entry || entry.fieldentryreviewstatus !== 'pending') return false;
      const event = await trx('field_event').where({ event_id: entry.event_id }).forUpdate().first();
      if (!event || event.conflicted || event.head_entry_id !== entry.fieldentryid) return false;
      await trx('fieldentry').where({ fieldentryid: entry.fieldentryid }).update({ fieldentryreviewstatus: status });
      await audit.record(trx, req, { action: `field.report.${status}`, targetType: 'fieldentry', targetId: String(entry.fieldentryid) });
      return true;
    });
    if (!changed) return res.status(409).send('This report changed or was already reviewed. Go back and reload the page.');
    return res.redirect(`/admin/field-approval?done=${status}`);
  } catch (err) { return next(err); }
});

module.exports = router;
