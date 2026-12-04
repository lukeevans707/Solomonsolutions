// Admin > Business reports (mounted at /admin/business-reports). Admins and editors.
//
// Labor days recorded in the field app (Businesses) arrive as 'pending'. An
// admin opens each one and approves or rejects it, like Field approval. Only
// approved days count on the public business profiles; rejected days are
// kept (status 'rejected'), never deleted, and every decision is audited.
const crypto = require('crypto');
const express = require('express');
const { getDb } = require('../lib/db');
const { requirePermission } = require('../lib/admin-access');
const audit = require('../lib/audit');
const businesses = require('../lib/businesses');

const router = express.Router();
const ID = /^[1-9][0-9]{0,9}$/;

router.use(requirePermission('field-conflicts:review'));
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

function tokenFor(req) {
  if (!req.session.businessReportToken) req.session.businessReportToken = crypto.randomBytes(32).toString('hex');
  return req.session.businessReportToken;
}
function validToken(req) {
  const expected = req.session.businessReportToken, supplied = req.body && req.body.csrfToken;
  if (typeof expected !== 'string' || typeof supplied !== 'string' || !/^[0-9a-f]{64}$/.test(supplied)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'));
}

router.get('/', async (req, res, next) => {
  try {
    const dbp = getDb();
    const reports = dbp ? await businesses.pendingReports(await dbp) : [];
    const done = ['approved', 'rejected'].includes(req.query.done) ? req.query.done : null;
    res.status(dbp ? 200 : 503).render('admin/business-reports', {
      title: 'Business reports', active: 'business-reports', reports, done, csrfToken: tokenFor(req), money: businesses.money, unavailable: !dbp,
    });
  } catch (err) { next(err); }
});

router.post('/:id/:decision(approve|reject)', async (req, res, next) => {
  try {
    if (!validToken(req)) return res.status(403).send('Your session expired. Reload the page and try again.');
    if (!ID.test(req.params.id)) return res.sendStatus(404);
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const status = req.params.decision === 'approve' ? 'approved' : 'rejected';
    const changed = await (await dbp).transaction(async (trx) => {
      const ok = await businesses.decide(trx, Number(req.params.id), status, req.session.user.staffId);
      if (ok) await audit.record(trx, req, { action: `business.report.${status}`, targetType: 'businesslaborday', targetId: req.params.id });
      return ok;
    });
    if (!changed) return res.status(409).send('This report was already reviewed. Go back and reload the page.');
    return res.redirect(`/admin/business-reports?done=${status}`);
  } catch (err) { return next(err); }
});

module.exports = router;
