// Admin > Field events. Edits create a new immutable revision; deletes retain
// the event history and remove its current-head pointer.
const crypto = require('crypto');
const express = require('express');
const { getDb } = require('../lib/db');
const { requirePermission } = require('../lib/admin-access');
const audit = require('../lib/audit');
const events = require('../field/events');
const crm = require('../lib/crm');
const router = express.Router();
router.use(requirePermission('field-events:manage'));
// Pages here are per-user and change often, so browsers and proxies shouldn't cache them.
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// CSRF protection: one random token per session goes into every form and is checked on POST.
function tokenFor(req) {
  if (!req.session.fieldEventsToken) req.session.fieldEventsToken = crypto.randomBytes(32).toString('hex');
  return req.session.fieldEventsToken;
}
// Constant-time comparison; also rejects anything that isn't 64 hex characters before comparing.
function validToken(req) {
  const expected = req.session.fieldEventsToken, supplied = req.body && req.body.csrfToken;
  return typeof expected === 'string' && typeof supplied === 'string' && /^[0-9a-f]{64}$/.test(supplied) &&
    crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'));
}
// Event ids are UUIDs. Reject anything else before it reaches the database.
function eventId(value) { return typeof value === 'string' && events.UUID_RE.test(value); }
// Reshapes the flat form fields for validateEvent: an empty includesChild becomes null,
// and each checklist answer (answer_<code>) is gathered into one `answers` object.
function answerBody(body) {
  return { ...body, includesChild: body.includesChild === '' ? null : body.includesChild, answers: Object.fromEntries(events.CHECKLISTS.flatMap((c) => c.items.map((i) => [i.code, body[`answer_${i.code}`]]))) };
}
function renderForm(res, status, data, errors, csrfToken) {
  return res.status(status).render('admin/field-event-form', {
    title: 'Edit field event', active: 'field-events', data, errors, csrfToken,
    today: crm.honiaraToday(), eventTypes: events.EVENT_TYPES, checklists: events.CHECKLISTS, answers: events.ANSWERS,
  });
}

// Lists the current version (head entry) of every event that hasn't been deleted, newest first.
router.get('/', async (req, res, next) => {
  try {
    const db = await getDb();
    if (!db) return res.status(503).render('admin/field-events', { title: 'Field events', active: 'field-events', events: [], unavailable: true, message: null });
    const rows = await db('field_event as g').join('fieldentry as f', 'f.fieldentryid', 'g.head_entry_id')
      .whereNull('g.deleted_at').whereNotNull('g.head_entry_id').orderBy('f.fieldentryreceivedat', 'desc')
      .select('g.event_id', 'g.revision', 'g.conflicted', 'g.duplicate_review', 'f.fieldentryid', 'f.fieldentrytype', 'f.fieldentrydate', 'f.fieldentrylocation', 'f.fieldentryreviewstatus', 'f.fieldentryreceivedat');
    return res.render('admin/field-events', { title: 'Field events', active: 'field-events', events: rows, unavailable: false, message: null, csrfToken: tokenFor(req) });
  } catch (err) { return next(err); }
});

// Each page load gets a new clientId; saveEvent uses it to recognise a repeat of the same submission.
router.get('/:id/edit', async (req, res, next) => {
  try {
    if (!eventId(req.params.id)) return res.sendStatus(404);
    const db = await getDb();
    if (!db) return res.status(503).render('admin/not-found', { title: 'Field events unavailable', active: 'field-events' });
    const current = await events.getEvent(db, req.params.id, { includeRejected: true });
    if (!current) return res.status(404).render('admin/not-found', { title: 'Field event not found', active: 'field-events' });
    return renderForm(res, 200, { ...current.data, eventId: current.eventId, baseRevision: current.revision, clientId: crypto.randomUUID() }, [], tokenFor(req));
  } catch (err) { return next(err); }
});

router.post('/:id/edit', async (req, res, next) => {
  try {
    if (!eventId(req.params.id)) return res.sendStatus(404);
    if (!validToken(req)) return res.status(403).send('Your session expired. Reload the page and try again.');
    const db = await getDb();
    if (!db) return res.status(503).render('admin/not-found', { title: 'Field events unavailable', active: 'field-events' });
    const current = await events.getEvent(db, req.params.id, { includeRejected: true });
    if (!current) return res.status(404).render('admin/not-found', { title: 'Field event not found', active: 'field-events' });
    const body = { ...req.body, eventId: req.params.id };
    // A single checked box arrives as a string, not an array. Normalise it.
    if (body.checks !== undefined && !Array.isArray(body.checks)) body.checks = [body.checks];
    if (body.contactIds !== undefined && !Array.isArray(body.contactIds)) body.contactIds = [body.contactIds];
    const raw = answerBody(body);
    if (/^[1-9]\d*$/.test(raw.baseRevision)) raw.baseRevision = Number(raw.baseRevision);
    // Optimistic locking: the form carries the revision it was opened at.
    // If someone saved since, refuse with 409 instead of overwriting their change.
    if (raw.baseRevision !== current.revision) return renderForm(res, 409, { ...raw, eventId: req.params.id }, ['This event changed. Reload the page before editing again.'], tokenFor(req));
    const { values, errors } = events.validateEvent(raw);
    const data = { ...raw, eventId: req.params.id, baseRevision: current.revision };
    if (errors.length) return renderForm(res, 400, data, errors, tokenFor(req));
    const saved = await events.saveEvent(db, values, { staffId: req.staffAccount.staffId, req });
    // A newer revision can still arrive between the check above and the save. saveEvent reports that here.
    if (saved.conflict) return res.status(409).render('admin/field-event-form', {
      title: 'Edit field event', active: 'field-events', data, errors: ['This event changed while you were editing it. Resolve the conflict before editing again.'],
      csrfToken: tokenFor(req), eventTypes: events.EVENT_TYPES, checklists: events.CHECKLISTS, answers: events.ANSWERS,
    });
    return res.redirect(303, '/admin/field-events');
  } catch (err) { return next(err); }
});

// Soft delete: the event's history stays; only the head pointer is cleared and deleted_at set.
// The row is locked (forUpdate) so two deletes can't race, and the audit event is written in the same transaction.
// Events flagged conflicted or for duplicate review can't be deleted until staff resolve them.
router.post('/:id/delete', async (req, res, next) => {
  try {
    if (!eventId(req.params.id)) return res.sendStatus(404);
    if (!validToken(req)) return res.status(403).send('Your session expired. Reload the page and try again.');
    if (req.body.confirm !== 'yes') return res.status(400).send('Confirm deletion before continuing.');
    const db = await getDb();
    if (!db) return res.status(503).render('admin/not-found', { title: 'Field events unavailable', active: 'field-events' });
    const removed = await db.transaction(async (trx) => {
      const group = await trx('field_event').where({ event_id: req.params.id }).forUpdate().first('head_entry_id', 'deleted_at', 'conflicted', 'duplicate_review');
      if (!group || !group.head_entry_id || group.deleted_at || group.conflicted || group.duplicate_review) return false;
      await trx('field_event').where({ event_id: req.params.id }).update({ head_entry_id: null, deleted_at: trx.fn.now() });
      await audit.record(trx, req, { action: 'field.event_deleted', targetType: 'field_event', targetId: req.params.id });
      return true;
    });
    if (!removed) return res.status(409).render('admin/not-found', { title: 'Field event not found', active: 'field-events' });
    return res.redirect(303, '/admin/field-events');
  } catch (err) { return next(err); }
});

module.exports = router;
