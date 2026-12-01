// Staff admin portal: Contacts CRM, Donors (follow-up CRM) and Editor
// (success stories; formerly "Blog (Edit)").
// The ERD isn't final, so CRM tables have no columns yet and nothing is
// stored. Routes and pages are in place so the database can be wired in.
//
// Rule from the team: CRM records can be added and edited, never deleted.
// There is deliberately no delete route here; retire a record by changing its
// status once the ERD defines one.
const express = require('express');

const router = express.Router();

// Sign-in is checked in server.js (auth.requireArea('staff')) before any of
// these routes run, so res.locals.currentUser is always the signed-in staff member.
router.use((req, res, next) => {
  res.locals.saved = req.query.saved; // "0" after a form post that couldn't be stored
  next();
});

// TODO(database): replace with Knex queries.
const store = {
  contacts: [],
  donors: [],
  posts: [],
};

const PILLARS = ['Education', 'Basic needs', 'Job creation'];

router.get('/', (req, res) => res.redirect('/admin/contacts'));

// Staff access (admins only): add people, change roles, turn sign-in on/off.
router.use('/staff', require('./staff-access'));

// ---------- Contacts CRM ----------
router.get('/contacts', (req, res) => {
  res.render('admin/contacts', {
    title: 'Contacts',
    active: 'contacts',
    contacts: store.contacts,
    q: (req.query.q || '').trim(),
  });
});

router.get('/contacts/new', (req, res) => {
  res.render('admin/record-form', {
    title: 'Add contact', active: 'contacts', mode: 'add', kind: 'contact', backHref: '/admin/contacts', record: null,
  });
});

router.get('/contacts/:id/edit', (req, res) => {
  const record = store.contacts.find((c) => String(c.id) === req.params.id) || null;
  res.status(record ? 200 : 404).render('admin/record-form', {
    title: 'Edit contact', active: 'contacts', mode: 'edit', kind: 'contact', backHref: '/admin/contacts', record,
  });
});

// TODO(database): insert / update once the contact columns are defined.
router.post(['/contacts', '/contacts/:id'], (req, res) => res.redirect('/admin/contacts?saved=0'));

// ---------- Donors (follow-up CRM) ----------
router.get('/donors', (req, res) => {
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

router.get('/donors/new', (req, res) => {
  res.render('admin/record-form', {
    title: 'Add donor', active: 'donors', mode: 'add', kind: 'donor', backHref: '/admin/donors', record: null,
  });
});

router.get('/donors/:id/edit', (req, res) => {
  const record = store.donors.find((d) => String(d.id) === req.params.id) || null;
  res.status(record ? 200 : 404).render('admin/record-form', {
    title: 'Edit donor', active: 'donors', mode: 'edit', kind: 'donor', backHref: '/admin/donors', record,
  });
});

router.post(['/donors', '/donors/:id'], (req, res) => res.redirect('/admin/donors?saved=0'));

// ---------- Editor: success stories for the home page ----------
// Old /admin/blog links keep working.
router.get(/^\/blog(\/.*)?$/, (req, res) => res.redirect(301, '/admin/editor' + (req.params[0] || '')));

router.get('/editor', (req, res) => {
  res.render('admin/editor', { title: 'Editor', active: 'editor', posts: store.posts });
});

router.get('/editor/new', (req, res) => {
  res.render('admin/editor-story', { title: 'New story', active: 'editor', post: null, pillars: PILLARS, notice: null });
});

router.get('/editor/:id/edit', (req, res) => {
  const post = store.posts.find((p) => String(p.id) === req.params.id) || null;
  res.status(post ? 200 : 404).render('admin/editor-story', {
    title: 'Edit story', active: 'editor', post, pillars: PILLARS, notice: post ? null : 'That story could not be found.',
  });
});

// TODO(database): save as draft, or publish when an editor/admin chooses Publish.
router.post(['/editor', '/editor/:id'], (req, res) => {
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

module.exports = router;
