// Photo library for the website and stories.
//
// Two routers:
//   admin  /admin/photos   staff upload, review consent and withdraw photos
//   media  /media/:id      the public URL for a photo; it serves the image only
//                          while lib/photos.js isUsable() says consent is valid
// Consent is checked again on every public request, so withdrawing a photo
// takes it off the site at once, without waiting for a cache to expire.
const crypto = require('crypto');
const express = require('express');
const { getDb } = require('../lib/db');
const { requireStaff, requirePermission } = require('../lib/admin-access');
const { UUID_RE, sniffImage } = require('../field/events');
const photos = require('../lib/photos');
const storage = require('../lib/storage');
const audit = require('../lib/audit');

const admin = express.Router();
const media = express.Router();
// 3 MB: big enough for a phone photo, small enough for slow connections.
const MAX = 3 * 1024 * 1024;

// CSRF token for the photo forms (see routes/donor-corrections.js).
function token(req) {
  if (!req.session.photoToken) req.session.photoToken = crypto.randomBytes(32).toString('hex');
  return req.session.photoToken;
}
function csrf(req, value) {
  return req.get('origin') === `${req.protocol}://${req.get('host')}` && typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && typeof req.session.photoToken === 'string' && crypto.timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(req.session.photoToken, 'hex'));
}
// Throws a 503 error (handled by the error handlers below) if there's no database.
async function database() {
  const db = getDb();
  if (!db) { const err = new Error('Database unavailable. Please try again.'); err.status = 503; throw err; }
  return db;
}
function validId(id) { return typeof id === 'string' && UUID_RE.test(id); }

// Multipart data is bounded before parsing; only the expected named fields are
// accepted. `names` lists them (letters only); `fileField` is kept as a Buffer.
const PHOTO_FIELDS = ['csrfToken', 'picker', 'image', 'people', 'consent', 'consentBy'];
function multipart(req, names = PHOTO_FIELDS, fileField = 'image') {
  if (!names.every((n) => /^[A-Za-z]+$/.test(n))) throw new Error('multipart: field names must be letters only');
  const namePattern = new RegExp(`(?:^|\\r\\n)content-disposition:\\s*form-data;\\s*name="(${names.join('|')})"(?:;[^\\r\\n]*)?\\r?$`, 'im');
  const match = /^multipart\/form-data;\s*boundary=(?:"([^"\r\n]+)"|([^;\s]+))$/i.exec(req.get('content-type') || '');
  if (!match || !Buffer.isBuffer(req.body)) return null;
  const boundary = match[1] || match[2];
  if (boundary.length > 70) return null;
  const marker = Buffer.from(`--${boundary}`), separator = Buffer.from(`\r\n--${boundary}`);
  if (!req.body.subarray(0, marker.length).equals(marker)) return null;
  const fields = {};
  let pos = marker.length;
  while (req.body.subarray(pos, pos + 2).toString() === '\r\n') {
    pos += 2;
    const headerEnd = req.body.indexOf('\r\n\r\n', pos);
    if (headerEnd < 0 || headerEnd - pos > 2048) return null;
    const header = req.body.subarray(pos, headerEnd).toString('utf8');
    const name = namePattern.exec(header);
    const end = req.body.indexOf(separator, headerEnd + 4);
    if (!name || end < 0 || Object.hasOwn(fields, name[1])) return null;
    const value = req.body.subarray(headerEnd + 4, end);
    fields[name[1]] = name[1] === fileField ? value : value.toString('utf8');
    pos = end + separator.length;
  }
  if (req.body.subarray(pos, pos + 2).toString() !== '--') return null;
  return fields;
}

// The short upload form on Site Dev > Photos: "People in image?", "Consent
// provided?" and "Who gave consent?". A photo with no people, or with consent
// and a name, is ready for public use (consent dated today); a photo of people
// without consent is stored but stays unusable. The description defaults to a
// generic one and can be changed on the photo's own page.
function simpleConsent(form) {
  const people = form.people, consent = form.consent, by = typeof form.consentBy === 'string' ? form.consentBy.trim() : '';
  if (!['yes', 'no'].includes(people)) return { error: 'Say whether there are people in the image.' };
  const base = { alt_text: 'Photo from Solomon Rise & Care', consent_date: photos.today(), includes_child: false };
  if (people === 'no') return { values: { ...base, consent_name: 'No people in image', status: 'approved' } };
  if (!['yes', 'no'].includes(consent)) return { error: 'Say whether consent was provided.' };
  if (consent === 'no') return { values: {} };
  if (!by || by.length > 200) return { error: 'Enter who gave consent.' };
  return { values: { ...base, consent_name: by, status: 'approved' } };
}

// Admins and editors only. frame-ancestors / X-Frame-Options stop another site
// loading these pages in a hidden frame (clickjacking).
admin.use(requireStaff, requirePermission('stories:write'));
admin.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  res.set('Content-Security-Policy', "frame-ancestors 'self'");
  res.set('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// Library list. importCandidates() first pulls in photos from approved field
// visits. The picker (a popup on the website editor, business profiles and
// stories) shows only usable photos.
async function listing(req, res, next) {
  try {
    const db = await database();
    await photos.importCandidates(db);
    let rows = await db('photo_library').whereNot({ status: 'archived' }).orderBy('created_at', 'desc').select('id', 'alt_text', 'status', 'field_entry_id');
    for (const row of rows) row.usable = await photos.isUsable(db, row.id);
    const picker = req.path === '/picker';
    if (picker) rows = rows.filter((row) => row.usable);
    const selected = picker && validId(req.query.selected) ? req.query.selected : null;
    res.render(picker ? 'admin/photos' : 'admin/photos-library', { title: picker ? 'Choose a photo' : 'Photos', active: 'photos', rows, picker, selected, original: picker && req.query.original === '1', csrfToken: token(req), unavailable: false });
  } catch (err) { next(err); }
}
admin.get(['/', '/picker'], listing);

// Upload. The file is checked by its first bytes (sniffImage), not by its name
// or the browser's claimed type, so a renamed script can't get in. If saving the
// database row fails, the stored file is deleted again so nothing is orphaned.
admin.post('/upload', express.raw({ type: 'multipart/form-data', limit: '3200kb' }), async (req, res, next) => {
  try {
    const form = multipart(req);
    if (!form || !csrf(req, form.csrfToken)) return res.status(403).send('Your session expired or the upload was invalid. Reload and try again.');
    const image = sniffImage(form.image);
    if (!image || form.image.length > MAX) return res.status(400).send('Choose a JPEG, PNG or WebP image no larger than 3 MB.');
    // The upload popup sends three short answers (see simpleConsent above).
    const simple = form.people !== undefined;
    const consent = simple ? simpleConsent(form) : null;
    if (consent && consent.error) return res.status(400).send(consent.error);
    const db = await database();
    const id = crypto.randomUUID(), key = `library/${id}.${image.ext}`;
    await storage.putFile(key, form.image, image.type);
    try {
      await db.transaction(async (trx) => {
        await trx('photo_library').insert({ id, object_key: key, ...(consent ? consent.values : {}) });
        await audit.record(trx, req, { action: 'photo.uploaded', targetType: 'photo', targetId: id });
        if (consent && consent.values.status === 'approved') await audit.record(trx, req, { action: 'photo.approved', targetType: 'photo', targetId: id });
      });
    } catch (err) {
      await storage.deleteFile(key).catch((cleanupErr) => console.error('Photo upload cleanup failed:', key, cleanupErr.message));
      throw err;
    }
    if (form.picker === '1') return res.redirect(`/admin/photos/picker?selected=${id}`);
    if (simple) return res.redirect('/admin/photos');
    return res.redirect(`/admin/photos/${id}${form.picker === '1' ? '?picker=1' : ''}`);
  } catch (err) { next(err); }
});

// Staff-only preview, including photos not yet approved for public use.
admin.get('/:id/preview', async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return res.sendStatus(404);
    const db = await database();
    const photo = await db('photo_library').where({ id: req.params.id }).first('object_key', 'object_etag');
    if (!photo || !(photos.safeKey(photo.object_key) || photo.object_etag)) return res.sendStatus(404);
    const data = await photos.getFile(photo), image = sniffImage(data);
    res.set('X-Content-Type-Options', 'nosniff');
    if (!image || data.length > MAX) return res.sendStatus(404);
    return res.type(image.type).send(data);
  } catch (err) { next(err); }
});

// Review page: shows the photo with any consent recorded on its field visit.
async function detail(req, res, next, errors = [], values = null, status = 200) {
  try {
    if (!validId(req.params.id)) return res.sendStatus(404);
    const db = await database();
    const photo = await db('photo_library').where({ id: req.params.id }).first();
    if (!photo) return res.sendStatus(404);
    const field = photo.field_entry_id ? await db('fieldentry').where({ fieldentryid: photo.field_entry_id }).first('fieldentrydate', 'fieldentrylocation', 'fieldentrytype', 'fieldentryphotoconsent', 'fieldentryphotoconsentsignature', 'fieldentryconsentdate', 'fieldentryincludeschild', 'fieldentryguardianconsent', 'fieldentryreviewstatus') : null;
    return res.status(status).render('admin/photo-detail', { title: 'Review photo', active: 'photos', photo, field, errors, values: values || photo, csrfToken: token(req), picker: req.query.picker === '1' || req.body && req.body.picker === '1', usable: await photos.isUsable(db, photo.id), today: photos.today(), dateValue: photos.dateValue });
  } catch (err) { return next(err); }
}
admin.get('/:id', detail);
// Approve a photo for public use. A photo from a field visit also needs that
// visit to be the current, approved, conflict-free version with photo consent
// (and guardian consent if a child is shown).
admin.post('/:id/review', async (req, res, next) => {
  try {
    if (!csrf(req, req.body.csrfToken)) return res.status(403).send('Your session expired. Reload and try again.');
    if (!validId(req.params.id)) return res.sendStatus(404);
    const { errors, values } = photos.reviewValues(req.body);
    if (errors.length) return detail(req, res, next, errors, req.body, 400);
    const db = await database();
    const result = await db.transaction(async (trx) => {
      const row = await trx('photo_library').where({ id: req.params.id }).forUpdate().first();
      if (!row) return 'missing';
      if (row.status === 'archived') return 'archived';
      if (row.field_entry_id) {
        const entry = await trx('fieldentry').where({ fieldentryid: row.field_entry_id }).first();
        const event = entry && await trx('field_event').where({ event_id: entry.event_id }).forUpdate().first();
        if (!event || event.conflicted || event.head_entry_id !== row.field_entry_id || entry.fieldentryreviewstatus !== 'approved' || !entry.fieldentryphotoconsent || (values.includes_child && !entry.fieldentryguardianconsent)) return 'field';
      }
      await trx('photo_library').where({ id: row.id }).update({ ...values, status: 'approved' });
      await audit.record(trx, req, { action: 'photo.approved', targetType: 'photo', targetId: row.id });
      return 'ok';
    });
    if (result === 'missing') return res.sendStatus(404);
    if (result === 'archived') return detail(req, res, next, ['Archived photos cannot be approved again.'], req.body, 409);
    if (result === 'field') return detail(req, res, next, ['The current field record must be conflict-free and record photo consent and, for children, guardian consent.'], req.body, 409);
    return res.redirect(`/admin/photos/${req.params.id}${req.body.picker === '1' ? '?picker=1' : ''}`);
  } catch (err) { next(err); }
});
// Withdraw consent: every library row for the same file is withdrawn too.
admin.post('/:id/withdraw', async (req, res, next) => {
  try {
    if (!csrf(req, req.body.csrfToken)) return res.status(403).send('Your session expired. Reload and try again.');
    if (!validId(req.params.id)) return res.sendStatus(404);
    const db = await database();
    const found = await db.transaction(async (trx) => {
      const row = await trx('photo_library').where({ id: req.params.id }).forUpdate().first();
      if (!row) return false;
      if (row.status === 'archived') return 'archived';
      await trx('photo_library').where({ object_key: row.object_key }).update({ status: 'withdrawn' });
      await audit.record(trx, req, { action: 'photo.withdrawn', targetType: 'photo', targetId: row.id });
      return true;
    });
    if (found === 'archived') return res.status(409).send('Archived photos cannot be withdrawn or restored.');
    if (!found) return res.sendStatus(404);
    return res.redirect(`/admin/photos/${req.params.id}${req.body.picker === '1' ? '?picker=1' : ''}`);
  } catch (err) { next(err); }
});
// Archive a photo without deleting its stored file or field-event evidence.
admin.post('/:id/archive', async (req, res, next) => {
  try {
    if (!csrf(req, req.body.csrfToken)) return res.status(403).send('Your session expired. Reload and try again.');
    if (!validId(req.params.id)) return res.sendStatus(404);
    if (req.body.confirmArchive !== 'yes') return detail(req, res, next, ['Confirm that public use will stop and the photo file, consent evidence, and field record will remain stored.'], req.body, 400);
    const db = await database();
    const result = await db.transaction(async (trx) => {
      const row = await trx('photo_library').where({ id: req.params.id }).forUpdate().first();
      if (!row) return 'missing';
      if (row.status === 'archived') return 'archived';
      await trx('photo_library').where({ object_key: row.object_key }).update({ status: 'archived' });
      await audit.record(trx, req, { action: 'photo.archived', targetType: 'photo', targetId: row.id });
      return 'ok';
    });
    if (result === 'missing') return res.sendStatus(404);
    if (result === 'archived') return res.status(409).send('This photo is already archived.');
    return res.redirect(`/admin/photos${req.body.picker === '1' ? '?picker=1' : ''}`);
  } catch (err) { next(err); }
});
// Error handler: friendly messages instead of a stack trace.
admin.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.status === 413) return res.status(413).send('Choose a JPEG, PNG or WebP image no larger than 3 MB.');
  console.error('Photo library unavailable:', err.message);
  if (req.path === '/upload' && err.code === 'S3_BUCKET_REQUIRED') return res.status(503).send('Photo storage is not configured. Contact an administrator.');
  if (req.path === '/upload') return res.status(503).send('Photo upload failed. Check your connection and try again; contact an administrator if the problem continues.');
  if (req.path.endsWith('/preview')) return res.status(503).send('Photo unavailable. Please try again.');
  const picker = req.path === '/picker';
  return res.status(503).render(picker ? 'admin/photos' : 'admin/photos-library', {
    title: picker ? 'Choose a photo' : 'Photos', active: 'photos', rows: [], csrfToken: token(req), unavailable: true, picker, selected: null, original: false,
  });
});

// Public photo URL. isUsable() is checked again after reading the file, in case
// consent was withdrawn while the file was loading.
media.get('/media/:id', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    if (!validId(req.params.id)) return res.sendStatus(404);
    const db = await database();
    if (!await photos.isUsable(db, req.params.id)) return res.sendStatus(404);
    const photo = await db('photo_library').where({ id: req.params.id }).first('object_key', 'object_etag');
    const data = await photos.getFile(photo), image = sniffImage(data);
    if (!image || data.length > MAX || !await photos.isUsable(db, req.params.id)) return res.sendStatus(404);
    res.set('X-Content-Type-Options', 'nosniff');
    return res.type(image.type).send(data);
  } catch (err) { next(err); }
});
media.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error('Photo delivery unavailable:', err.message);
  return res.status(503).send('Photo unavailable. Please try again.');
});

module.exports = { admin, media, multipart };
