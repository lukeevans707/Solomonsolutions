// Admin review of field app sync problems (mounted at /admin/field-conflicts).
//
// Field agents work offline and sync later, so two things can go wrong:
//   * CONFLICT: two versions of the same event (same client-made event ID)
//     were edited on different phones. An admin picks which version is right.
//   * POSSIBLE DUPLICATE: two different events look like the same visit (for
//     example two agents recorded one family on one day). An admin says
//     "same visit" (keep one) or "different visits".
// Nothing is deleted: the losing versions are kept with status 'superseded'
// or 'duplicate', and every decision goes to the audit log.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const express = require('express');
const { getDb } = require('../lib/db');
const { requirePermission } = require('../lib/admin-access');
const audit = require('../lib/audit');
const { eventTypeLabel } = require('../lib/crm');

const router = express.Router();
// Event IDs are UUIDs made on the phone; entry and duplicate IDs are numbers.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[1-9][0-9]*$/;

// Admins only (lib/admin-access.js); pages hold family details, so no caching.
router.use(requirePermission('field-conflicts:review'));
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// CSRF token for the decision forms (same pattern as routes/donor-corrections.js).
function tokenFor(req) {
  if (!req.session.fieldConflictToken) req.session.fieldConflictToken = crypto.randomBytes(32).toString('hex');
  return req.session.fieldConflictToken;
}

function validToken(req) {
  const expected = req.session.fieldConflictToken;
  const supplied = req.body && req.body.csrfToken;
  if (typeof expected !== 'string' || typeof supplied !== 'string' || !/^[0-9a-f]{64}$/.test(supplied)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'));
}

// Makes chosenId the current version of the event. Returns false (the page
// then shows "this changed, review again") if the event's revision moved on,
// or if the set of versions isn't exactly the one the admin was looking at.
// That stops a decision made on an out-of-date screen.
async function resolveConflict(db, req, eventId, revision, visibleIds, chosenId) {
  return db.transaction(async (trx) => {
    const group = await trx('field_event').where({ event_id: eventId }).forUpdate().first();
    if (!group || !group.conflicted || group.revision !== revision) return false;
    const entries = await trx('fieldentry').where({ event_id: eventId, fieldentryreviewstatus: 'conflict' }).select('fieldentryid');
    const currentIds = entries.map((entry) => String(entry.fieldentryid)).sort();
    if (!currentIds.includes(chosenId) || currentIds.length !== visibleIds.length || currentIds.some((id, i) => id !== visibleIds[i])) return false;

    await trx('fieldentry').where({ event_id: eventId, fieldentryreviewstatus: 'conflict' }).update({ fieldentryreviewstatus: 'superseded' });
    await trx('fieldentry').where({ event_id: eventId, fieldentryid: Number(chosenId) }).update({
      fieldentryreviewstatus: group.duplicate_of ? 'duplicate' : group.duplicate_review ? 'duplicate_review' : 'approved',
    });
    const nextRevision = group.revision + 1;
    await trx('field_event').where({ event_id: eventId }).update({ revision: nextRevision, head_entry_id: Number(chosenId), conflicted: false });
    await trx('field_event_revision').insert({ event_id: eventId, revision: nextRevision, fieldentryid: Number(chosenId) });
    await audit.record(trx, req, { action: 'field.conflict.resolved', targetType: 'fieldentry', targetId: chosenId });
    return true;
  });
}

// Adds people, checklist answers and photos to each entry so the admin can
// compare versions side by side. Three queries in parallel, not one per entry.
async function addEntryDetails(db, entries) {
  const ids = entries.map((entry) => entry.fieldentryid);
  if (!ids.length) return entries;
  const [contacts, answers, photos] = await Promise.all([
    db('fieldentrybeneficiary as eb').join('beneficiary as b', 'b.beneficiaryid', 'eb.beneficiaryid').whereIn('eb.fieldentryid', ids)
      .select('eb.fieldentryid', 'b.beneficiaryid', 'b.beneficiaryfirstname', 'b.beneficiarylastname'),
    db('fieldentrychecklistanswer as a').join('checklistitem as c', 'c.checklistitemcode', 'a.checklistitemcode').whereIn('a.fieldentryid', ids)
      .orderBy('c.checklistitemsortorder').select('a.fieldentryid', 'c.checklistitemprompt', 'a.checklistanswer'),
    db('photo').whereIn('fieldentryid', ids).select('fieldentryid', 'fieldentryphotospath').orderBy('fieldentryphotospath'),
  ]);
  for (const entry of entries) {
    entry.contacts = contacts.filter((row) => row.fieldentryid === entry.fieldentryid);
    entry.answers = answers.filter((row) => row.fieldentryid === entry.fieldentryid);
    entry.photos = photos.filter((row) => row.fieldentryid === entry.fieldentryid).map((row) => ({
      key: Buffer.from(row.fieldentryphotospath).toString('base64url'),
    }));
  }
  return entries;
}

// One conflicted event and all of its competing versions.
async function loadConflict(db, eventId) {
  const group = await db('field_event').where({ event_id: eventId, conflicted: true }).first();
  if (!group) return null;
  const entries = await db('fieldentry').where({ event_id: eventId, fieldentryreviewstatus: 'conflict' }).orderBy('fieldentryid');
  await addEntryDetails(db, entries);
  return { group, entries };
}

// One unresolved duplicate pair and the current version of each event.
async function loadDuplicate(db, duplicateId) {
  const duplicate = await db('field_event_duplicate').where({ duplicate_id: duplicateId }).whereNull('decision').first();
  if (!duplicate) return null;
  const groups = await db('field_event').whereIn('event_id', [duplicate.event_a, duplicate.event_b]).orderBy('event_id');
  const entries = await db('fieldentry').whereIn('fieldentryid', groups.map((group) => group.head_entry_id)).orderBy('fieldentryid');
  await addEntryDetails(db, entries);
  return { duplicate, groups, entries };
}

// Records the admin's decision on a possible duplicate. 'duplicate' marks the
// other event as a copy of keepId; 'distinct' keeps both. Then each event's
// status is recalculated, because one event can be in several duplicate pairs.
async function resolveDuplicate(db, req, duplicateId, visibleIds, decision, keepId) {
  return db.transaction(async (trx) => {
    const pair = await trx('field_event_duplicate').where({ duplicate_id: duplicateId }).forUpdate().first();
    if (!pair || pair.decision) return false;
    const groups = await trx('field_event').whereIn('event_id', [pair.event_a, pair.event_b]).orderBy('event_id').forUpdate();
    const ids = groups.map((group) => String(group.head_entry_id)).sort();
    if (groups.length !== 2 || groups.some((group) => group.conflicted) ||
        ids.length !== visibleIds.length || ids.some((id, i) => id !== visibleIds[i])) return false;
    if (decision === 'duplicate') {
      const keep = groups.find((group) => group.event_id === keepId);
      if (!keep || keep.duplicate_of) return false;
      const other = groups.find((group) => group.event_id !== keepId);
      await trx('field_event').where('event_id', other.event_id).update({ duplicate_of: keepId });
      other.duplicate_of = keepId;
    } else if (decision !== 'distinct') return false;

    await trx('field_event_duplicate').where('duplicate_id', duplicateId).update({ decision });
    for (const group of groups) {
      const pending = await trx('field_event_duplicate').whereNull('decision')
        .where((query) => query.where('event_a', group.event_id).orWhere('event_b', group.event_id)).first('duplicate_id');
      await trx('field_event').where('event_id', group.event_id).update({ duplicate_review: !!pending });
      await trx('fieldentry').where('fieldentryid', group.head_entry_id).update({
        fieldentryreviewstatus: group.duplicate_of ? 'duplicate' : pending ? 'duplicate_review' : 'approved',
      });
    }
    await audit.record(trx, req, {
      action: `field.duplicate.${decision}`, targetType: 'field_event_duplicate', targetId: duplicateId,
      message: decision === 'duplicate' ? `Approved event ${keepId}` : null,
    });
    return true;
  });
}

// Shared by the GET page and a failed POST (status 409 with an error message).
async function renderDuplicate(req, res, status = 200, error = null) {
  if (!ID.test(req.params.duplicateId) || !Number.isSafeInteger(Number(req.params.duplicateId))) return res.sendStatus(404);
  const dbp = getDb();
  if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
  const match = await loadDuplicate(await dbp, req.params.duplicateId);
  if (!match) return res.status(status === 409 ? 409 : 404).send('This duplicate review is no longer available.');
  return res.status(status).render('admin/field-conflict', {
    title: 'Review possible duplicate', active: 'field-conflicts', conflict: null, match, error, csrfToken: tokenFor(req), eventTypeLabel,
  });
}

// Photos live in S3 on AWS and in .local-uploads/ on a developer's machine.
async function readPhoto(key) {
  if (process.env.S3_BUCKET) {
    const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
    const object = await new S3Client({ region: process.env.AWS_REGION }).send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
    return Buffer.from(await object.Body.transformToByteArray());
  }
  return fs.readFile(path.join(__dirname, '..', '.local-uploads', key));
}

// The photo key travels in the URL base64url-encoded. Decode it and allow only
// the exact field photo path format, so a crafted URL can't read other files
// (path traversal like ../../).
function validPhotoParams(entryId, photoKey) {
  if (!ID.test(entryId) || !Number.isSafeInteger(Number(entryId)) || !/^[A-Za-z0-9_-]+$/.test(photoKey)) return null;
  const key = Buffer.from(photoKey, 'base64url').toString('utf8');
  return /^field-entries\/[1-9][0-9]*\/[0-9a-f-]{36}\.(jpg|webp)$/.test(key) ? key : null;
}

router.get('/duplicates/:duplicateId', async (req, res, next) => {
  try { return await renderDuplicate(req, res); } catch (err) { return next(err); }
});

// Photo for a duplicate review, served only if it belongs to an entry in that pair.
router.get('/duplicates/:duplicateId/photos/:entryId/:photoKey', async (req, res, next) => {
  try {
    const { duplicateId, entryId, photoKey } = req.params;
    const key = validPhotoParams(entryId, photoKey);
    if (!ID.test(duplicateId) || !Number.isSafeInteger(Number(duplicateId)) || !key) return res.sendStatus(404);
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const db = await dbp;
    const match = await loadDuplicate(db, duplicateId);
    if (!match || !match.entries.some((entry) => String(entry.fieldentryid) === entryId && entry.photos.some((photo) => photo.key === photoKey))) return res.sendStatus(404);
    res.set('X-Content-Type-Options', 'nosniff');
    return res.type(key.endsWith('.jpg') ? 'image/jpeg' : 'image/webp').send(await readPhoto(key));
  } catch (err) { return next(err); }
});

// Validate every field strictly before touching the database.
router.post('/duplicates/:duplicateId/resolve', async (req, res, next) => {
  try {
    if (!validToken(req)) return res.status(403).send('Invalid or expired form. Reload the page and try again.');
    const { decision, keepId, visibleIds } = req.body;
    if (!ID.test(req.params.duplicateId) || !Number.isSafeInteger(Number(req.params.duplicateId)) ||
        !['duplicate', 'distinct'].includes(decision) || (decision === 'duplicate' && (typeof keepId !== 'string' || !UUID.test(keepId))) ||
        typeof visibleIds !== 'string' || !visibleIds.split(',').every((id) => ID.test(id) && Number.isSafeInteger(Number(id)))) {
      return res.status(400).send('Choose a valid decision and reload the page if needed.');
    }
    const ids = visibleIds.split(',').sort();
    if (ids.length !== 2 || new Set(ids).size !== ids.length) return res.status(400).send('Review both records.');
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    if (!await resolveDuplicate(await dbp, req, req.params.duplicateId, ids, decision, keepId)) {
      return renderDuplicate(req, res, 409, 'These records changed or have unresolved versions. Review them again.');
    }
    return res.redirect('/admin/field-conflicts?resolved=1');
  } catch (err) { return next(err); }
});

// Shared by the conflict GET page and a failed POST.
async function renderDetail(req, res, status = 200, error = null) {
  if (!UUID.test(req.params.eventId)) return res.status(404).render('admin/not-found', { title: 'Page not found', active: 'field-conflicts' });
  const dbp = getDb();
  if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
  const conflict = await loadConflict(await dbp, req.params.eventId);
  if (!conflict) {
    if (status === 409) return res.status(409).send('This conflict was already resolved. Return to the conflict queue.');
    return res.status(404).render('admin/not-found', { title: 'Conflict not found', active: 'field-conflicts' });
  }
  return res.status(status).render('admin/field-conflict', {
    title: 'Review field conflict', active: 'field-conflicts', conflict, match: null, error, csrfToken: tokenFor(req), eventTypeLabel,
  });
}

// Queue: all open conflicts and possible duplicates, newest first.
router.get('/', async (req, res, next) => {
  try {
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const events = await (await dbp)('field_event as e').leftJoin('fieldentry as h', 'h.fieldentryid', 'e.head_entry_id')
      .where('e.conflicted', true).orderBy('h.fieldentryreceivedat', 'desc')
      .select('e.event_id', 'e.revision', 'h.fieldentrydate', 'h.fieldentrylocation', 'h.fieldentrytype');
    const duplicates = await (await dbp)('field_event_duplicate as d')
      .join('field_event as e', 'e.event_id', 'd.event_a').join('fieldentry as h', 'h.fieldentryid', 'e.head_entry_id')
      .whereNull('d.decision').orderBy('h.fieldentryreceivedat', 'desc')
      .select('d.duplicate_id', 'h.fieldentrydate', 'h.fieldentrylocation', 'h.fieldentrytype');
    return res.render('admin/field-conflicts', { title: 'Field conflicts', active: 'field-conflicts', events, duplicates, resolved: req.query.resolved === '1', eventTypeLabel });
  } catch (err) { return next(err); }
});

router.get('/:eventId', async (req, res, next) => {
  try { return await renderDetail(req, res); } catch (err) { return next(err); }
});

// Photo for a conflict review, served only if it belongs to a version under review.
router.get('/:eventId/photos/:entryId/:photoKey', async (req, res, next) => {
  try {
    const { eventId, entryId, photoKey } = req.params;
    const key = validPhotoParams(entryId, photoKey);
    if (!UUID.test(eventId) || !key) return res.sendStatus(404);
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const photo = await (await dbp)('photo as p')
      .join('fieldentry as f', 'f.fieldentryid', 'p.fieldentryid')
      .join('field_event as e', 'e.event_id', 'f.event_id')
      .where({ 'e.event_id': eventId, 'e.conflicted': true, 'f.fieldentryid': Number(entryId), 'f.fieldentryreviewstatus': 'conflict', 'p.fieldentryphotospath': key })
      .first('p.fieldentryphotospath');
    if (!photo) return res.sendStatus(404);
    const body = await readPhoto(key);
    res.set('X-Content-Type-Options', 'nosniff');
    return res.type(key.endsWith('.jpg') ? 'image/jpeg' : 'image/webp').send(body);
  } catch (err) { return next(err); }
});

// Admin picks one version; revision + visibleIds make the decision safe to retry.
router.post('/:eventId/resolve', async (req, res, next) => {
  try {
    if (!validToken(req)) return res.status(403).send('Invalid or expired form. Reload the page and try again.');
    const { revision, entryId, visibleIds } = req.body;
    if (!UUID.test(req.params.eventId) || typeof revision !== 'string' || !ID.test(revision) || !Number.isSafeInteger(Number(revision)) ||
        typeof entryId !== 'string' || !ID.test(entryId) || !Number.isSafeInteger(Number(entryId)) ||
        typeof visibleIds !== 'string' || !visibleIds.split(',').every((id) => ID.test(id) && Number.isSafeInteger(Number(id)))) {
      return res.status(400).send('Choose one valid version and reload the page if needed.');
    }
    const ids = visibleIds.split(',').sort();
    if (new Set(ids).size !== ids.length || !ids.includes(entryId)) return res.status(400).send('Choose one valid version.');
    const dbp = getDb();
    if (!dbp) return res.status(503).send('Database unavailable. Please try again.');
    const resolved = await resolveConflict(await dbp, req, req.params.eventId, Number(revision), ids, entryId);
    if (!resolved) {
      return await renderDetail(req, res, 409, 'This conflict changed while you were reviewing it. Review all versions again before choosing.');
    }
    return res.redirect('/admin/field-conflicts?resolved=1');
  } catch (err) { return next(err); }
});

module.exports = router;
module.exports.resolveConflict = resolveConflict;
module.exports.resolveDuplicate = resolveDuplicate;
