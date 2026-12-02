// Staff admin portal: Contacts CRM, Donors (follow-up CRM), Inquiries (from
// the website's Get involved form) and Editor (success stories).
//
// Contacts, donors and inquiries are stored in PostgreSQL (lib/crm.js,
// lib/inquiries.js). Every add, edit and status change is written to the
// audit log in the same transaction as the change.
// TODO(database): stories (Editor), approving field events, and the donor
// CSV export still need to be connected, with audit events.
//
// Rule from the team: CRM records can be added and edited, never deleted.
// There is deliberately no delete route here.
const express = require('express');
const { getDb } = require('../lib/db');
const { averageReportsReceivedPerDay } = require('../lib/field-reports');
const { requirePermission, requireStaff } = require('../lib/admin-access');
const crm = require('../lib/crm');
const inquiries = require('../lib/inquiries');

const router = express.Router();

router.use((req, res, next) => {
  res.locals.saved = req.query.saved; // "0" after a form post that couldn't be stored
  res.locals.dbReady = Boolean(getDb());
  next();
});
router.use(requireStaff);

// TODO(database): replace with Knex queries.
const store = {
  posts: [],
};

const PILLARS = ['Education', 'Basic needs', 'Job creation'];

router.get('/', (req, res) => res.redirect('/admin/contacts'));

// Admins manage staff access; the mounted route checks that role.
router.use('/staff', require('./staff-access'));
// Admins read the audit log; the mounted route checks that role.
router.use('/audit', require('./audit'));

// Runs a database read for a page. Without a database (local development)
// the page still renders, empty, with a note.
async function withDb(fn, fallback) {
  const dbp = getDb();
  if (!dbp) return fallback;
  return fn(await dbp);
}

// Short confirmation after a save, carried across the redirect.
function flash(req, text) { req.session.flash = text; }
function takeFlash(req) {
  const text = req.session && req.session.flash;
  if (text) delete req.session.flash;
  return text || null;
}

// ---------- Contacts CRM (Beneficiary) ----------
async function loadReportAverage() {
  const dbp = getDb();
  if (!dbp) return null;
  try {
    return await averageReportsReceivedPerDay(await dbp);
  } catch (err) {
    console.error('Could not load the daily field report average:', err.message);
    return null;
  }
}

router.get('/contacts', requirePermission('contacts:read'), async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const [data, reportAverage] = await Promise.all([
      withDb((db) => crm.listContacts(db, q), { contacts: [], more: false, total: 0 }),
      loadReportAverage(),
    ]);
    res.render('admin/contacts', {
      reportAverage,
      title: 'Contacts',
      active: 'contacts',
      ...data,
      q,
      flash: takeFlash(req),
    });
  } catch (err) { next(err); }
});

function contactFormLocals(mode, record, errors) {
  return {
    title: mode === 'add' ? 'Add contact' : 'Edit contact',
    active: 'contacts', mode, record, errors, eventTypeLabel: crm.eventTypeLabel,
  };
}

router.get('/contacts/new', requirePermission('contacts:write'), (req, res) => {
  res.render('admin/contact-form', contactFormLocals('add', crm.contactForm(null), []));
});

router.get('/contacts/:id/edit', requirePermission('contacts:write'), async (req, res, next) => {
  try {
    const record = await withDb((db) => crm.getContact(db, req.params.id), null);
    res.status(record ? 200 : 404).render('admin/contact-form', contactFormLocals('edit', record, []));
  } catch (err) { next(err); }
});

router.post(['/contacts', '/contacts/:id'], requirePermission('contacts:write'), async (req, res, next) => {
  const editing = Boolean(req.params.id);
  const { values, errors } = crm.validateContact(req.body);
  const dbp = getDb();
  if (!dbp) errors.push('No database is connected, so this contact can\'t be saved.');
  if (errors.length) {
    const record = { ...values, id: editing ? req.params.id : null, events: [] };
    return res.status(400).render('admin/contact-form', contactFormLocals(editing ? 'edit' : 'add', record, errors));
  }
  try {
    const db = await dbp;
    if (editing) {
      if (!/^\d{1,9}$/.test(req.params.id) || !(await crm.updateContact(db, req, Number(req.params.id), values))) {
        return res.status(404).render('admin/contact-form', contactFormLocals('edit', null, []));
      }
    } else {
      await crm.createContact(db, req, values);
    }
    flash(req, `${editing ? 'Saved' : 'Added'} ${[values.firstName, values.lastName].filter(Boolean).join(' ')}.`);
    res.redirect(303, '/admin/contacts');
  } catch (err) { next(err); }
});

// ---------- Donors (follow-up CRM) ----------
router.get('/donors', requirePermission('donors:read'), async (req, res, next) => {
  try {
    const view = req.query.view === 'follow-up' ? 'follow-up' : 'all';
    const q = String(req.query.q || '').trim().slice(0, 100);
    const data = await withDb((db) => crm.listDonors(db, { view, q }), { donors: [], more: false, counts: { all: 0, followUp: 0 } });
    res.render('admin/donors', {
      title: 'Donors', active: 'donors', view, q, followUpDays: crm.FOLLOW_UP_DAYS, ...data, flash: takeFlash(req),
    });
  } catch (err) { next(err); }
});

function donorFormLocals(mode, record, errors) {
  return {
    title: mode === 'add' ? 'Add donor' : 'Edit donor',
    active: 'donors', mode, record, errors, donorTypes: crm.DONOR_TYPES, followUpDays: crm.FOLLOW_UP_DAYS,
  };
}

router.get('/donors/new', requirePermission('donors:write'), (req, res) => {
  res.render('admin/donor-form', donorFormLocals('add', crm.donorForm(null), []));
});

router.get('/donors/:id/edit', requirePermission('donors:write'), async (req, res, next) => {
  try {
    const record = await withDb((db) => crm.getDonor(db, req.params.id), null);
    res.status(record ? 200 : 404).render('admin/donor-form', donorFormLocals('edit', record, []));
  } catch (err) { next(err); }
});

router.post(['/donors', '/donors/:id'], requirePermission('donors:write'), async (req, res, next) => {
  const editing = Boolean(req.params.id);
  const { values, errors } = crm.validateDonor(req.body);
  const dbp = getDb();
  if (!dbp) errors.push('No database is connected, so this donor can\'t be saved.');
  if (errors.length) {
    let record = { ...values, id: editing ? req.params.id : null };
    // Keep the giving history on screen while they fix the form.
    if (editing && dbp) {
      const saved = await crm.getDonor(await dbp, req.params.id).catch(() => null);
      if (saved) record = { ...saved, ...values, id: saved.id };
    }
    return res.status(400).render('admin/donor-form', donorFormLocals(editing ? 'edit' : 'add', record, errors));
  }
  try {
    const db = await dbp;
    if (editing) {
      if (!/^\d{1,9}$/.test(req.params.id) || !(await crm.updateDonor(db, req, Number(req.params.id), values))) {
        return res.status(404).render('admin/donor-form', donorFormLocals('edit', null, []));
      }
    } else {
      await crm.createDonor(db, req, values);
    }
    flash(req, `${editing ? 'Saved' : 'Added'} ${[values.firstName, values.lastName].filter(Boolean).join(' ') || values.organization}.`);
    res.redirect(303, '/admin/donors');
  } catch (err) { next(err); }
});

// ---------- Inquiries (from the Get involved form) ----------
const INQUIRY_VIEWS = ['new', 'replied', 'closed', 'all'];

router.get('/inquiries', requirePermission('inquiries:read'), async (req, res, next) => {
  try {
    const view = INQUIRY_VIEWS.includes(req.query.view) ? req.query.view : 'new';
    const q = String(req.query.q || '').trim().slice(0, 100);
    const data = await withDb((db) => inquiries.listInquiries(db, { view, q }),
      { inquiries: [], more: false, counts: { new: 0, replied: 0, closed: 0, all: 0 } });
    res.render('admin/inquiries', { title: 'Inquiries', active: 'inquiries', view, q, ...data, flash: takeFlash(req) });
  } catch (err) { next(err); }
});

router.get('/inquiries/:id', requirePermission('inquiries:read'), async (req, res, next) => {
  try {
    const inquiry = await withDb((db) => inquiries.getInquiry(db, req.params.id), null);
    res.status(inquiry ? 200 : 404).render('admin/inquiry', {
      title: 'Inquiry', active: 'inquiries', inquiry, statuses: inquiries.STATUSES, flash: takeFlash(req),
    });
  } catch (err) { next(err); }
});

router.post('/inquiries/:id/status', requirePermission('inquiries:write'), async (req, res, next) => {
  try {
    const dbp = getDb();
    const id = req.params.id;
    if (!dbp || !/^\d{1,9}$/.test(id)) return res.redirect(303, '/admin/inquiries');
    const ok = await inquiries.setStatus(await dbp, req, Number(id), String(req.body.status || ''));
    if (ok) flash(req, `Marked ${req.body.status}.`);
    res.redirect(303, `/admin/inquiries/${id}`);
  } catch (err) { next(err); }
});

// ---------- Editor: success stories for the home page ----------
// Old /admin/blog links keep working.
router.get(/^\/blog(\/.*)?$/, requirePermission('stories:read'), (req, res) => res.redirect(301, '/admin/editor' + (req.params[0] || '')));

router.get('/editor', requirePermission('stories:read'), (req, res) => {
  res.render('admin/editor', { title: 'Editor', active: 'editor', posts: store.posts });
});

router.get('/editor/new', requirePermission('stories:write'), (req, res) => {
  res.render('admin/editor-story', { title: 'New story', active: 'editor', post: null, pillars: PILLARS, notice: null });
});

router.get('/editor/:id/edit', requirePermission('stories:write'), (req, res) => {
  const post = store.posts.find((p) => String(p.id) === req.params.id) || null;
  res.status(post ? 200 : 404).render('admin/editor-story', {
    title: 'Edit story', active: 'editor', post, pillars: PILLARS, notice: post ? null : 'That story could not be found.',
  });
});

// TODO(database): save as draft, or publish when an editor/admin chooses Publish.
// TODO(database): require photo consent when photo uploads are connected, including guardian consent for photos of children.
router.post(['/editor', '/editor/:id'], requirePermission('stories:write'), (req, res) => {
  const post = {
    title: (req.body.title || '').trim(),
    pillar: req.body.pillar || '',
    summary: (req.body.summary || '').trim(),
    body: (req.body.body || '').trim(),
    consentName: (req.body.consentName || '').trim(),
    consentDate: req.body.consentDate || '',
    guardianConsent: req.body.guardianConsent === 'yes',
  };
  const action = req.body.action === 'publish' ? 'publish' : 'draft';
  res.render('admin/editor-story', {
    title: 'New story',
    active: 'editor',
    post,
    pillars: PILLARS,
    notice: `Development note: "${action === 'publish' ? 'Publish' : 'Save draft'}" isn't connected to the database yet, so this story wasn't saved.`,
  });
});

// Unknown /admin/... addresses. Without this they fall through to the public
// 404 page, which has no admin menu, so the tabs (including the admin-only
// ones) seemed to vanish. Only signed-in staff reach this router, so nothing
// about the portal is revealed to anonymous visitors.
router.use((req, res) => {
  res.status(404).render('admin/not-found', { title: 'Page not found', active: null });
});

module.exports = router;
