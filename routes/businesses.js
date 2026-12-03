// Businesses: profile editing and the public image.
//
//   admin  /admin/businesses        Site Editor > Businesses (admin and editor):
//                                   add and edit a title, description, image and
//                                   whether it shows on the site and field app
//   media  /business-image/:id      the profile image for the About page
//
// Labor days are recorded in the field app (field/router.js) and reviewed on
// Admin > Business reports (routes/business-reports.js).
const crypto = require('crypto');
const express = require('express');
const { getDb } = require('../lib/db');
const { requirePermission } = require('../lib/admin-access');
const { sniffImage } = require('../field/events');
const { multipart } = require('./photos');
const businesses = require('../lib/businesses');
const storage = require('../lib/storage');
const audit = require('../lib/audit');

const admin = express.Router();
const media = express.Router();
const ID = /^[1-9][0-9]{0,9}$/;
const MAX = 3 * 1024 * 1024;
const FIELDS = ['csrfToken', 'name', 'description', 'sortOrder', 'active', 'removeImage', 'image'];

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

const blank = () => ({ id: null, name: '', description: '', active: true, sortOrder: 0, imageKey: null });

function renderForm(res, status, business, errors) {
  return res.status(status).render('admin/business-form', { title: business.id ? 'Edit business' : 'Add business', active: 'businesses', business, errors, csrfToken: res.locals.businessToken });
}

admin.use((req, res, next) => { res.locals.businessToken = token(req); next(); });

admin.get('/', async (req, res, next) => {
  try {
    const dbp = getDb();
    const rows = dbp ? await businesses.listProfiles(await dbp) : [];
    const saved = req.query.saved === '1';
    res.render('admin/businesses', { title: 'Businesses', active: 'businesses', rows, saved, unavailable: !dbp });
  } catch (err) { next(err); }
});

admin.get('/new', (req, res) => renderForm(res, 200, blank(), []));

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

// One handler for add (POST /) and edit (POST /:id). The image is optional:
// left empty it keeps the current one. It's checked by its first bytes
// (sniffImage), not its name, and stored under businesses/ in the app's
// private bucket; the public site reads it through /business-image/:id.
admin.post(['/', '/:id'], express.raw({ type: 'multipart/form-data', limit: '3300kb' }), async (req, res, next) => {
  try {
    const id = req.params.id ? (ID.test(req.params.id) ? Number(req.params.id) : null) : 0;
    if (id === null) return res.sendStatus(404);
    const form = multipart(req, FIELDS);
    if (!form || !validToken(req, form.csrfToken)) return res.status(403).send('Your session expired or the form was invalid. Reload the page and try again.');
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const db = await dbp;
    const current = id ? await businesses.getProfile(db, id) : blank();
    if (!current) return res.sendStatus(404);

    const { values, errors } = businesses.validateProfile(form);
    const file = form.image && form.image.length ? form.image : null;
    const image = file ? sniffImage(file) : null;
    if (file && (!image || file.length > MAX)) errors.push('Choose a JPEG, PNG or WebP image no larger than 3 MB.');
    if (errors.length) return renderForm(res, 400, { ...current, ...values }, errors);

    let imageKey;
    if (image) imageKey = `businesses/${crypto.randomUUID()}.${image.ext}`;
    else if (form.removeImage === 'on') imageKey = null;
    if (image) await storage.putFile(imageKey, file, image.type);
    let savedId;
    try {
      savedId = await db.transaction(async (trx) => {
        const newId = await businesses.saveProfile(trx, id, values, imageKey);
        await audit.record(trx, req, { action: id ? 'business.updated' : 'business.created', targetType: 'business', targetId: String(newId) });
        return newId;
      });
    } catch (err) {
      if (image) await storage.deleteFile(imageKey).catch(() => {});
      if (err.code === '23505') return renderForm(res, 400, { ...current, ...values }, ['A business with this title already exists.']);
      throw err;
    }
    // The old image is no longer used anywhere once replaced or removed.
    if (imageKey !== undefined && current.imageKey) await storage.deleteFile(current.imageKey).catch(() => {});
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
