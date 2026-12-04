// Businesses: profile editing and the public image.
//
//   admin  /admin/businesses        Site Editor > Businesses (admin and editor):
//                                   add and edit a title, description, photo
//                                   (chosen from the photo library) and whether
//                                   it shows on the site and field app
//   media  /business-image/:id      an older uploaded profile image (businesses
//                                   saved before photos came from the library)
//
// Labor days are recorded in the field app (field/router.js) and reviewed on
// Admin > Business reports (routes/business-reports.js).
const crypto = require('crypto');
const express = require('express');
const { getDb } = require('../lib/db');
const { requirePermission } = require('../lib/admin-access');
const { UUID_RE } = require('../field/events');
const photos = require('../lib/photos');
const businesses = require('../lib/businesses');
const storage = require('../lib/storage');
const audit = require('../lib/audit');

const admin = express.Router();
const media = express.Router();
const ID = /^[1-9][0-9]{0,9}$/;

function token(req) {
  if (!req.session.businessToken) req.session.businessToken = crypto.randomBytes(32).toString('hex');
  return req.session.businessToken;
}
function validToken(req, supplied) {
  const expected = req.session.businessToken;
  if (typeof expected !== 'string' || typeof supplied !== 'string' || !/^[0-9a-f]{64}$/.test(supplied)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'));
}

async function sendImage(res, key) {
  const ext = key.split('.').pop();
  res.set('X-Content-Type-Options', 'nosniff');
  return res.type(ext === 'jpg' ? 'image/jpeg' : `image/${ext}`).send(await storage.getFile(key));
}

admin.use(requirePermission('stories:write'));
admin.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

const blank = () => ({ id: null, name: '', description: '', active: true, imageKey: null, photoId: null });

function renderForm(res, status, business, errors) {
  return res.status(status).render('admin/business-form', { title: business.id ? 'Edit business' : 'Add business', active: 'businesses', business, errors, csrfToken: res.locals.businessToken });
}

admin.use((req, res, next) => { res.locals.businessToken = token(req); next(); });

admin.get('/', async (req, res, next) => {
  try {
    const dbp = getDb();
    const rows = dbp ? await businesses.listProfiles(await dbp) : [];
    const saved = req.query.saved === '1';
    res.render('admin/businesses', { title: 'Businesses', active: 'businesses', rows, saved, unavailable: !dbp, csrfToken: res.locals.businessToken });
  } catch (err) { next(err); }
});

admin.get('/new', (req, res) => renderForm(res, 200, blank(), []));

// Order and visibility from the two lists on the Businesses page
// (public/js/business-order.js). shown / hidden: comma-separated ids, top first.
const idList = (value) => (typeof value === 'string' && value ? value.split(',') : []);
admin.post('/order', async (req, res, next) => {
  try {
    const form = req.body || {};
    if (!validToken(req, form.csrfToken)) return res.status(403).json({ error: 'Reload the page and try again.' });
    const shown = idList(form.shown); const hidden = idList(form.hidden);
    if (![...shown, ...hidden].every((id) => ID.test(id))) return res.status(400).json({ error: 'Invalid order.' });
    const dbp = getDb();
    if (!dbp) return res.status(503).json({ error: 'Database unavailable.' });
    const db = await dbp;
    const ok = await db.transaction(async (trx) => {
      const saved = await businesses.saveOrder(trx, shown.map(Number), hidden.map(Number));
      if (saved) await audit.record(trx, req, { action: 'business.reordered', targetType: 'business', message: `Shown: ${shown.join(',') || 'none'}; hidden: ${hidden.join(',') || 'none'}` });
      return saved;
    });
    if (!ok) return res.status(409).json({ error: 'The list changed. Reload the page.' });
    return res.json({ ok: true });
  } catch (err) { return next(err); }
});

// Staff preview, including hidden businesses.
admin.get('/:id/image', async (req, res, next) => {
  try {
    if (!ID.test(req.params.id)) return res.sendStatus(404);
    const dbp = getDb();
    if (!dbp) return res.sendStatus(503);
    const business = await businesses.getProfile(await dbp, Number(req.params.id));
    if (!business || !business.imageKey) return res.sendStatus(404);
    return sendImage(res, business.imageKey);
  } catch (err) { return next(err); }
});

admin.get('/:id', async (req, res, next) => {
  try {
    if (!ID.test(req.params.id)) return res.sendStatus(404);
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const business = await businesses.getProfile(await dbp, Number(req.params.id));
    if (!business) return res.sendStatus(404);
    return renderForm(res, 200, business, []);
  } catch (err) { return next(err); }
});

// One handler for add (POST /) and edit (POST /:id). The photo is chosen from
// the photo library (Select photo opens the picker); photoId is that photo, ''
// removes it, and leaving it out keeps the current one. Only a photo with
// consent can be chosen, and the public site shows it through /media/:id,
// which checks consent again on every request.
admin.post(['/', '/:id'], async (req, res, next) => {
  try {
    const id = req.params.id ? (ID.test(req.params.id) ? Number(req.params.id) : null) : 0;
    if (id === null) return res.sendStatus(404);
    const form = req.body || {};
    if (!validToken(req, form.csrfToken)) return res.status(403).send('Your session expired or the form was invalid. Reload the page and try again.');
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const db = await dbp;
    const current = id ? await businesses.getProfile(db, id) : blank();
    if (!current) return res.sendStatus(404);

    const { values, errors } = businesses.validateProfile(form);
    let photoId;
    if (typeof form.photoId === 'string' && form.photoId !== (current.photoId || '')) {
      if (form.photoId === '') photoId = null;
      else if (UUID_RE.test(form.photoId) && await photos.isUsable(db, form.photoId)) photoId = form.photoId;
      else errors.push('Choose a photo from the library that has consent.');
    }
    if (errors.length) return renderForm(res, 400, { ...current, ...values, photoId: photoId === undefined ? current.photoId : photoId }, errors);

    let savedId;
    try {
      savedId = await db.transaction(async (trx) => {
        const newId = await businesses.saveProfile(trx, id, values, photoId);
        await audit.record(trx, req, { action: id ? 'business.updated' : 'business.created', targetType: 'business', targetId: String(newId) });
        return newId;
      });
    } catch (err) {
      if (err.code === '23505') return renderForm(res, 400, { ...current, ...values }, ['A business with this title already exists.']);
      throw err;
    }
    // An older uploaded image is no longer used once a library photo replaces it.
    if (photoId !== undefined && current.imageKey) await storage.deleteFile(current.imageKey).catch(() => {});
    return res.redirect(303, `/admin/businesses?saved=1#b${savedId}`);
  } catch (err) { return next(err); }
});

// Public: the image of a business shown on the site. Hidden businesses' images are not served.
media.get('/business-image/:id', async (req, res, next) => {
  try {
    if (!ID.test(req.params.id)) return res.sendStatus(404);
    const dbp = getDb();
    if (!dbp) return res.sendStatus(404);
    const business = await businesses.getProfile(await dbp, Number(req.params.id), { activeOnly: true });
    if (!business || !business.imageKey) return res.sendStatus(404);
    res.set('Cache-Control', 'public, max-age=300');
    return sendImage(res, business.imageKey);
  } catch (err) { return next(err); }
});

module.exports = { admin, media };
