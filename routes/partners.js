// People > Partners (mounted at /admin/partners). Admins only.
//
// A simple list of partner organizations. A row opens its edit popup (Save or
// Delete); Add partner opens an empty one. The list feeds the Partners section
// of the home page (lib/partners.js publicList). Every change is audited.
const crypto = require('crypto');
const express = require('express');
const { getDb } = require('../lib/db');
const { requirePermission } = require('../lib/admin-access');
const audit = require('../lib/audit');
const partners = require('../lib/partners');

const router = express.Router();
const ID = /^[1-9][0-9]{0,9}$/;

router.use(requirePermission('partners:manage'));
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

function tokenFor(req) {
  if (!req.session.partnerToken) req.session.partnerToken = crypto.randomBytes(32).toString('hex');
  return req.session.partnerToken;
}
function validToken(req) {
  const expected = req.session.partnerToken, supplied = req.body && req.body.csrfToken;
  if (typeof expected !== 'string' || typeof supplied !== 'string' || !/^[0-9a-f]{64}$/.test(supplied)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'));
}

// The list page. `open` re-opens a popup with its errors after a failed save.
async function page(req, res, status = 200, open = null) {
  const dbp = getDb();
  const rows = dbp ? await partners.list(await dbp) : [];
  const done = ['added', 'saved', 'deleted'].includes(req.query.done) ? req.query.done : null;
  return res.status(dbp ? status : 503).render('admin/partners', { title: 'Partners', active: 'partners', rows, done, open, csrfToken: tokenFor(req), unavailable: !dbp });
}

router.get('/', async (req, res, next) => { try { await page(req, res); } catch (err) { next(err); } });

router.post(['/', '/:id'], async (req, res, next) => {
  try {
    const id = req.params.id ? (ID.test(req.params.id) ? Number(req.params.id) : null) : 0;
    if (id === null) return res.sendStatus(404);
    if (!validToken(req)) return res.status(403).send('Your session expired. Reload the page and try again.');
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const db = await dbp;
    if (id && !await partners.get(db, id)) return res.sendStatus(404);
    const { values, errors } = partners.validate(req.body);
    if (errors.length) return page(req, res, 400, { id, values, errors });
    try {
      await db.transaction(async (trx) => {
        const savedId = id ? (await partners.update(trx, id, values), id) : await partners.create(trx, values);
        await audit.record(trx, req, { action: id ? 'partner.updated' : 'partner.created', targetType: 'partner', targetId: String(savedId) });
      });
    } catch (err) {
      if (err.code === '23505') return page(req, res, 400, { id, values, errors: ['A partner with this name already exists.'] });
      throw err;
    }
    return res.redirect(303, `/admin/partners?done=${id ? 'saved' : 'added'}`);
  } catch (err) { return next(err); }
});

router.post('/:id/delete', async (req, res, next) => {
  try {
    if (!ID.test(req.params.id)) return res.sendStatus(404);
    if (!validToken(req)) return res.status(403).send('Your session expired. Reload the page and try again.');
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const db = await dbp;
    const partner = await partners.get(db, Number(req.params.id));
    if (!partner) return res.sendStatus(404);
    await db.transaction(async (trx) => {
      await partners.remove(trx, partner.id);
      await audit.record(trx, req, { action: 'partner.deleted', targetType: 'partner', targetId: String(partner.id), message: `Deleted partner ${partner.name}` });
    });
    return res.redirect(303, '/admin/partners?done=deleted');
  } catch (err) { return next(err); }
});

module.exports = router;
