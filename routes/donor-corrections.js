const crypto = require('crypto');
const express = require('express');
const { getDb } = require('../lib/db');
const { requirePermission } = require('../lib/admin-access');
const crm = require('../lib/crm');
const audit = require('../lib/audit');

const router = express.Router();
const idValid = (id) => /^[1-9]\d{0,8}$/.test(String(id));
router.use(requirePermission('donors:correct'));
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

function token(req) {
  if (!req.session.donorCorrectionToken) req.session.donorCorrectionToken = crypto.randomBytes(32).toString('hex');
  return req.session.donorCorrectionToken;
}
function validToken(req) {
  const value = req.body && req.body.csrfToken;
  return req.get('origin') === `${req.protocol}://${req.get('host')}` &&
    typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) &&
    typeof req.session.donorCorrectionToken === 'string' &&
    crypto.timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(req.session.donorCorrectionToken, 'hex'));
}
function snapshot(gift) {
  return JSON.stringify([gift.date, gift.amount, gift.note]);
}
function giftQuery(db, donorId, giftId) {
  return db('donation').where({ donorid: donorId, donationid: giftId })
    .select('donationid as id', 'donorid', db.raw('donationdate::text as date'), 'donationamount as amount', 'donationnote as note');
}
const pendingRequests = (db) => db('donation_correction as c').leftJoin('staff as s', 's.staffid', 'c.requested_by')
  .where('c.status', 'pending').select('c.*', 's.stafffirstname', 's.stafflastname').orderBy('c.requested_at');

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

async function reviewCorrection(db, req, id, decision) {
  return db.transaction(async (trx) => {
    const correction = await trx('donation_correction').where({ id }).forUpdate().first();
    if (!correction) return 'missing';
    if (correction.status !== 'pending') return 'reviewed';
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

async function dbOrUnavailable(res) {
  const db = getDb();
  if (!db) { res.status(503).send('Database unavailable. Please try again when it is connected.'); return null; }
  return db;
}

router.get('/new/:donorId/:giftId', async (req, res, next) => {
  try {
    if (!idValid(req.params.donorId) || !idValid(req.params.giftId)) return res.sendStatus(404);
    const db = await dbOrUnavailable(res); if (!db) return;
    const gift = await giftQuery(db, req.params.donorId, req.params.giftId).first();
    if (!gift) return res.sendStatus(404);
    return res.render('admin/donor-correction-form', { title: 'Request gift correction', active: 'donors', gift, original: snapshot(gift), values: { date: gift.date || '', amount: gift.amount || '', note: gift.note || '', reason: '' }, errors: [], csrfToken: token(req), today: crm.honiaraToday() });
  } catch (err) { return next(err); }
});

router.post('/new/:donorId/:giftId', async (req, res, next) => {
  try {
    if (!validToken(req)) return res.status(403).send('Your session expired. Reload and try again.');
    if (!idValid(req.params.donorId) || !idValid(req.params.giftId)) return res.sendStatus(404);
    const db = await dbOrUnavailable(res); if (!db) return;
    const { values, errors } = crm.validateGift(req.body);
    values.reason = String(req.body.reason || '').trim().slice(0, 500);
    if (!values.reason) errors.push('Explain why this gift needs a correction.');
    const gift = await giftQuery(db, req.params.donorId, req.params.giftId).first();
    if (!gift) return res.sendStatus(404);
    const original = typeof req.body.original === 'string' ? req.body.original : '';
    if (snapshot(gift) !== original) errors.push('This gift changed while you were editing. Go back and start a new request.');
    if (errors.length) return res.status(400).render('admin/donor-correction-form', { title: 'Request gift correction', active: 'donors', gift, original, values, errors, csrfToken: token(req), today: crm.honiaraToday() });
    const result = await requestCorrection(db, req, Number(req.params.donorId), Number(req.params.giftId), original, values, values.reason);
    if (result === 'missing') return res.sendStatus(404);
    if (result === 'stale') return res.status(409).send('This gift changed while you were editing. Go back and start a new request.');
    req.session.flash = 'Gift correction requested. An administrator must review it.';
    return res.redirect(303, `/admin/donors/${req.params.donorId}`);
  } catch (err) { return next(err); }
});

router.get('/', requirePermission('donors:approve'), async (req, res, next) => {
  try {
    const db = await dbOrUnavailable(res); if (!db) return;
    const rows = await pendingRequests(db);
    return res.render('admin/donor-corrections', { title: 'Gift correction requests', active: 'donors', rows, csrfToken: token(req), message: null });
  } catch (err) { return next(err); }
});

router.post('/:id/:decision', requirePermission('donors:approve'), async (req, res, next) => {
  try {
    if (!validToken(req)) return res.status(403).send('Your session expired. Reload and try again.');
    if (!idValid(req.params.id) || !['approve', 'reject'].includes(req.params.decision)) return res.sendStatus(404);
    const db = await dbOrUnavailable(res); if (!db) return;
    const result = await reviewCorrection(db, req, Number(req.params.id), req.params.decision === 'approve' ? 'approved' : 'rejected');
    if (result === 'missing') return res.sendStatus(404);
    if (result === 'stale' || result === 'reviewed') {
      const rows = await pendingRequests(db);
      return res.status(409).render('admin/donor-corrections', { title: 'Gift correction requests', active: 'donors', rows, csrfToken: token(req), message: result === 'stale' ? 'The gift has changed since this request. Reject it and ask for a new request.' : 'This request has already been reviewed.' });
    }
    return res.redirect(303, '/admin/donor-corrections');
  } catch (err) { return next(err); }
});

module.exports = router;
module.exports.requestCorrection = requestCorrection;
module.exports.reviewCorrection = reviewCorrection;
