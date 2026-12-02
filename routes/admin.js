// Staff admin portal: Contacts CRM, Donors (follow-up CRM) and Editor
// (success stories; formerly "Blog (Edit)").
// The ERD isn't final, so CRM tables have no columns yet and nothing is
// stored. Routes and pages are in place so the database can be wired in.
//
// Audit: these CRM and story routes don't save anything yet, so they write
// no audit events (a log entry for a save that never happened would be a
// false record). TODO(database): when they persist, record contact/donor
// edits and story publish/unpublish with lib/audit.js, inside the same
// transaction as the change, as lib/staff-access.js does. The same goes for
// approving or rejecting field visits (approval makes data public) and the
// admin CSV export (donor personal data): log who did it and when.
//
// Rule from the team: CRM records can be added and edited, never deleted.
// There is deliberately no delete route here; retire a record by changing its
// status once the ERD defines one.
const express = require('express');
const { getDb } = require('../lib/db');
const { averageReportsReceivedPerDay } = require('../lib/field-reports');
const { requirePermission, requireStaff } = require('../lib/admin-access');

const router = express.Router();

router.use((req, res, next) => {
  res.locals.saved = req.query.saved; // "0" after a form post that couldn't be stored
  next();
});
router.use(requireStaff);

// TODO(database): replace with Knex queries.
const store = {
  contacts: [],
  donors: [],
  posts: [],
};

const PILLARS = ['Education', 'Basic needs', 'Job creation'];

router.get('/', (req, res) => res.redirect('/admin/contacts'));

// Admins manage staff access; the mounted route checks that role.
router.use('/staff', require('./staff-access'));
// Admins read the audit log; the mounted route checks that role.
router.use('/audit', require('./audit'));

// ---------- Contacts CRM ----------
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

router.get('/contacts', requirePermission('contacts:read'), async (req, res) => {
  res.render('admin/contacts', {
    reportAverage: await loadReportAverage(),
    title: 'Contacts',
    active: 'contacts',
    contacts: store.contacts,
    q: (req.query.q || '').trim(),
  });
});

router.get('/contacts/new', requirePermission('contacts:write'), (req, res) => {
  res.render('admin/record-form', {
    title: 'Add contact', active: 'contacts', mode: 'add', kind: 'contact', backHref: '/admin/contacts', record: null,
  });
});

router.get('/contacts/:id/edit', requirePermission('contacts:write'), (req, res) => {
  const record = store.contacts.find((c) => String(c.id) === req.params.id) || null;
  res.status(record ? 200 : 404).render('admin/record-form', {
    title: 'Edit contact', active: 'contacts', mode: 'edit', kind: 'contact', backHref: '/admin/contacts', record,
  });
});

// TODO(database): insert / update once the contact columns are defined.
router.post(['/contacts', '/contacts/:id'], requirePermission('contacts:write'), (req, res) => res.redirect('/admin/contacts?saved=0'));

// ---------- Donors (follow-up CRM) ----------
router.get('/donors', requirePermission('donors:read'), (req, res) => {
  const view = req.query.view === 'follow-up' ? 'follow-up' : 'all';
  const donors = store.donors;
  // "Needs follow-up" will use the ERD's status/last-contact fields; until
  // then nothing can be flagged.
  const followUp = donors.filter((d) => d.needsFollowUp === true);
  res.render('admin/donors', {
    title: 'Donors',
    active: 'donors',
    view,
    donors: view === 'follow-up' ? followUp : donors,
    counts: { all: donors.length, followUp: followUp.length },
  });
});

router.get('/donors/new', requirePermission('donors:write'), (req, res) => {
  res.render('admin/record-form', {
    title: 'Add donor', active: 'donors', mode: 'add', kind: 'donor', backHref: '/admin/donors', record: null,
  });
});

router.get('/donors/:id/edit', requirePermission('donors:write'), (req, res) => {
  const record = store.donors.find((d) => String(d.id) === req.params.id) || null;
  res.status(record ? 200 : 404).render('admin/record-form', {
    title: 'Edit donor', active: 'donors', mode: 'edit', kind: 'donor', backHref: '/admin/donors', record,
  });
});

router.post(['/donors', '/donors/:id'], requirePermission('donors:write'), (req, res) => res.redirect('/admin/donors?saved=0'));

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
