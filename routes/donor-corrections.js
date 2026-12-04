// Gift corrections (mounted under /admin/donor-corrections).
//
// Donation records are financial history, so nobody edits a gift directly. A
// staff member REQUESTS a correction with a reason; an editor or admin APPROVES or
// REJECTS it; the person who asked can't approve their own request (editors
// and admins both review, so this keeps a second pair of eyes). This "maker-checker" split means one person can't quietly change
// the numbers on their own, and every step is written to the audit log in the
// same transaction as the change.
const crypto = require('crypto');
const express = require('express');
const { getDb } = require('../lib/db');
const { requirePermission } = require('../lib/admin-access');
const crm = require('../lib/crm');
const audit = require('../lib/audit');

const router = express.Router();
// Positive whole numbers only (max 9 digits), checked before any database call.
const idValid = (id) => /^[1-9]\d{0,8}$/.test(String(id));
// Who may request a correction; approving needs 'donors:approve' (routes below).
router.use(requirePermission('donors:correct'));
// Pages show donor money details: never let a shared computer's cache keep them.
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// CSRF protection: a random token kept in the session and put in each form.
// A form posted from another website won't have it.
function token(req) {
  if (!req.session.donorCorrectionToken) req.session.donorCorrectionToken = crypto.randomBytes(32).toString('hex');
  return req.session.donorCorrectionToken;
}
// Accepts a post only from our own site (Origin header) with the session's token.
// timingSafeEqual compares without leaking how many characters matched.
function validToken(req) {
  const value = req.body && req.body.csrfToken;
  return req.get('origin') === `${req.protocol}://${req.get('host')}` &&
    typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) &&
    typeof req.session.donorCorrectionToken === 'string' &&
    crypto.timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(req.session.donorCorrectionToken, 'hex'));
}
// The gift as the person saw it when they opened the form. If it has changed
// by the time they submit or an admin approves (someone else edited it), we
// refuse instead of overwriting the other change ("optimistic locking").
function snapshot(gift) {
  return JSON.stringify([gift.date, gift.amount, gift.note]);
}
function giftQuery(db, donorId, giftId) {
  return db('donation').where({ donorid: donorId, donationid: giftId })
    .select('donationid as id', 'donorid', db.raw('donationdate::text as date'), 'donationamount as amount', 'donationnote as note');
}
// Open requests with the requester's name, oldest first, for the admin queue.
const pendingRequests = (db) => db('donation_correction as c').leftJoin('staff as s', 's.staffid', 'c.requested_by')
  .where('c.status', 'pending').select('c.*', 's.stafffirstname', 's.stafflastname').orderBy('c.requested_at');

// Saves a correction request. Returns 'saved', 'missing' or 'stale'.
// forUpdate() locks the gift row so two requests can't race each other.
async function requestCorrection(db, req, donorId, giftId, original, values, reason) {
  return db.transaction(async (trx) => {
    const gift = await giftQuery(trx, donorId, giftId).forUpdate().first();
    if (!gift) return 'missing';
    if (snapshot(gift) !== original) return 'stale';
    const revision = await trx('donation_correction').where({ donationid: giftId, status: 'approved' }).max({ id: 'id' }).first();
    const [row] = await trx('donation_correction').insert({
      donationid: giftId, donorid: donorId, original_date: gift.date, original_amount: gift.amount, original_note: gift.note, original_revision: revision.id || 0,
      proposed_date: values.date, proposed_amount: values.amount, proposed_note: values.note || null,
      reason, requested_by: req.session.user.staffId || null,
    }).returning('id');
    await audit.record(trx, req, { action: 'donation.correction_requested', targetType: 'donor', targetId: donorId, message: `Gift correction ${row.id} requested (donation ${giftId})` });
    return 'saved';
  });
}

// Approves or rejects a request. On approve, the UPDATE only matches if the gift
// still has its original values and no other correction was approved since, so
// an approval based on old numbers can never overwrite newer ones.
async function reviewCorrection(db, req, id, decision) {
  return db.transaction(async (trx) => {
    const correction = await trx('donation_correction').where({ id }).forUpdate().first();
    if (!correction) return 'missing';
    if (correction.status !== 'pending') return 'reviewed';
    if (decision === 'approved' && correction.requested_by && correction.requested_by === req.session.user.staffId) return 'own';
    if (decision === 'approved') {
      const gift = await trx('donation').where({ donationid: correction.donationid, donorid: correction.donorid }).forUpdate().first();
      if (!gift) return 'stale';
      const revision = await trx('donation_correction').where({ donationid: correction.donationid, status: 'approved' }).max({ id: 'id' }).first();
      if ((revision.id || 0) !== correction.original_revision) return 'stale';
      const changed = await trx('donation').where({ donationid: correction.donationid, donorid: correction.donorid })
        .whereRaw('donationdate IS NOT DISTINCT FROM ?::date AND donationamount IS NOT DISTINCT FROM ?::numeric AND donationnote IS NOT DISTINCT FROM ?::text',
          [correction.original_date, correction.original_amount, correction.original_note])
        .update({ donationdate: correction.proposed_date, donationamount: correction.proposed_amount, donationnote: correction.proposed_note });
      if (!changed) return 'stale';
    }
    await trx('donation_correction').where({ id }).update({ status: decision, reviewed_by: req.session.user.staffId || null, reviewed_at: trx.fn.now() });
    await audit.record(trx, req, { action: `donation.correction_${decision}`, targetType: 'donor', targetId: correction.donorid, message: `Gift correction ${id} ${decision} (donation ${correction.donationid})` });
    return decision;
  });
}

// Sends a clear 503 page when the database isn't configured; returns null then.
async function dbOrUnavailable(res) {
  const db = getDb();
  if (!db) { res.status(503).send('Database unavailable. Please try again when it is connected.'); return null; }
  return db;
}

// Form to request a correction for one gift.
router.get('/new/:donorId/:giftId', async (req, res, next) => {
  try {
    if (!idValid(req.params.donorId) || !idValid(req.params.giftId)) return res.sendStatus(404);
    const db = await dbOrUnavailable(res); if (!db) return;
    const gift = await giftQuery(db, req.params.donorId, req.params.giftId).first();
    if (!gift) return res.sendStatus(404);
    return res.render('admin/donor-correction-form', { title: 'Request gift correction', active: 'donors', gift, original: snapshot(gift), values: { date: gift.date || '', amount: gift.amount || '', note: gift.note || '', reason: '' }, errors: [], csrfToken: token(req), today: crm.honiaraToday() });
  } catch (err) { return next(err); }
});

// Submit a request: validate on the server, re-show the form with errors if needed.
router.post('/new/:donorId/:giftId', async (req, res, next) => {
  try {
    if (!validToken(req)) return res.status(403).send('Your session expired. Reload and try again.');
    if (!idValid(req.params.donorId) || !idValid(req.params.giftId)) return res.sendStatus(404);
    const db = await dbOrUnavailable(res); if (!db) return;
    const body = req.body || {};
    const { values, errors } = crm.validateGift(body);
    values.reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (body.reason !== undefined && typeof body.reason !== 'string') errors.push('Explain the correction reason using text.');
    if (!values.reason) errors.push('Explain why this gift needs a correction.');
    if (values.reason.length > 500) errors.push('The correction reason must be 500 characters or fewer.');
    const gift = await giftQuery(db, req.params.donorId, req.params.giftId).first();
    if (!gift) return res.sendStatus(404);
    const original = typeof body.original === 'string' ? body.original : '';
    if (snapshot(gift) !== original) errors.push('This gift changed while you were editing. Go back and start a new request.');
    if (errors.length) return res.status(400).render('admin/donor-correction-form', { title: 'Request gift correction', active: 'donors', gift, original, values, errors, csrfToken: token(req), today: crm.honiaraToday() });
    const result = await requestCorrection(db, req, Number(req.params.donorId), Number(req.params.giftId), original, values, values.reason);
    if (result === 'missing') return res.sendStatus(404);
    if (result === 'stale') return res.status(409).send('This gift changed while you were editing. Go back and start a new request.');
    req.session.flash = 'Gift correction requested. Another editor or admin must review it.';
    return res.redirect(303, `/admin/donors/${req.params.donorId}`);
  } catch (err) { return next(err); }
});

// Review queue of pending requests (editors and admins).
router.get('/', requirePermission('donors:approve'), async (req, res, next) => {
  try {
    const db = await dbOrUnavailable(res); if (!db) return;
    const rows = await pendingRequests(db);
    return res.render('admin/donor-corrections', { title: 'Gift correction requests', active: 'donors', rows, csrfToken: token(req), message: null });
  } catch (err) { return next(err); }
});

// Review decision: /:id/approve or /:id/reject. 409 if the gift changed meanwhile.
router.post('/:id/:decision', requirePermission('donors:approve'), async (req, res, next) => {
  try {
    if (!validToken(req)) return res.status(403).send('Your session expired. Reload and try again.');
    if (!idValid(req.params.id) || !['approve', 'reject'].includes(req.params.decision)) return res.sendStatus(404);
    const db = await dbOrUnavailable(res); if (!db) return;
    const result = await reviewCorrection(db, req, Number(req.params.id), req.params.decision === 'approve' ? 'approved' : 'rejected');
    if (result === 'missing') return res.sendStatus(404);
    if (result === 'stale' || result === 'reviewed' || result === 'own') {
      const rows = await pendingRequests(db);
      const message = { stale: 'The gift has changed since this request. Reject it and ask for a new request.', reviewed: 'This request has already been reviewed.', own: 'You asked for this correction, so someone else needs to approve it.' }[result];
      return res.status(409).render('admin/donor-corrections', { title: 'Gift correction requests', active: 'donors', rows, csrfToken: token(req), message });
    }
    return res.redirect(303, '/admin/donor-corrections');
  } catch (err) { return next(err); }
});

module.exports = router;
module.exports.requestCorrection = requestCorrection;
module.exports.reviewCorrection = reviewCorrection;
