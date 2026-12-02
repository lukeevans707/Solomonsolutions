// SRCA Field app: a separate module from the public website and admin portal.
// It has its own views, stylesheet, script and web app manifest, and nothing on
// the website links here. It's mounted at /field by server.js, and can be moved
// to its own deployment later without changing the website.
//
// Field agents: sign in → Contacts → a contact's events → add an event.
const path = require('path');
const express = require('express');
const display = require('../lib/display');
const { getDb } = require('../lib/db');
const auth = require('../lib/auth');
const { putFile } = require('../lib/storage');
const visits = require('./visits');
const audit = require('../lib/audit');

// Audit a stored visit. IDs only: never the notes, names or GPS (AGENTS.md:
// beneficiary details stay in the FieldEntry row, behind staff permissions).
// Duplicates from phone retries are skipped, so one visit is one event.
function auditVisit(req, result, via) {
  if (result.duplicate) return;
  audit.log(req, {
    action: 'field.visit_saved', targetType: 'fieldentry', targetId: result.fieldEntryId,
    message: `Field visit uploaded (${via}), pending review`,
  });
}

const router = express.Router();
const view = (name) => path.join(__dirname, 'views', `${name}.ejs`);

router.use('/static', express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));
// The service worker is served from /field/ (not /field/static/) because a
// worker can only control pages at or below its own URL. no-cache makes the
// phone check for a new version on every visit; the worker itself decides
// what to cache.
router.get('/sw.js', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.type('application/javascript').sendFile(path.join(__dirname, 'public', 'sw.js'));
});
router.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json').sendFile(path.join(__dirname, 'public', 'manifest.webmanifest'));
});

router.use((req, res, next) => {
  res.locals.display = display;
  res.locals.agent = (req.session && req.session.user) || null;
  res.locals.tab = null;
  next();
});

// TODO(database): replace with Knex queries once the ERD is final.
const store = {
  contacts: [],
  events: [], // each event belongs to one contact (contactId)
  projects: [], // projects and businesses for the event form dropdown
};

// Field entry options from the INTEX brief's draft "Field entries" table.
const PILLARS = ['Education', 'Basic needs', 'Job creation'];
const ENTRY_TYPES = [
  { value: 'visit', label: 'Project visit' },
  { value: 'people', label: 'People served' },
  { value: 'business', label: 'Business metrics' },
  { value: 'story', label: 'Story' },
];

router.get('/', (req, res) => res.redirect(req.session && req.session.user ? '/field/contacts' : '/field/login'));

// ---------- Login (Google; see lib/auth.js) ----------
// Agents sign in once with signal and get a 30-day session, so they can keep
// working offline in the provinces.
router.get('/login', (req, res) => {
  const user = req.session && req.session.user;
  if (user && auth.AREAS.field.roles.includes(user.role)) return res.redirect('/field/contacts');
  res.render(view('login'), {
    title: 'Sign in',
    message: auth.takeLoginMessage(req),
    next: auth.safeNext(req.query.next, 'field'),
    configured: auth.config().ready,
  });
});

// Everything below needs a signed-in field agent (or admin). The static files,
// service worker, manifest and login page above stay public so the app can
// install and show the sign-in screen.
router.use(auth.requireArea('field'));

// ---------- Contacts ----------
router.get('/contacts', (req, res) => {
  res.render(view('contacts'), {
    title: 'Contacts',
    tab: 'contacts',
    contacts: store.contacts,
    q: (req.query.q || '').trim(),
  });
});

router.get('/contacts/:id', (req, res) => {
  const contact = store.contacts.find((c) => String(c.id) === req.params.id) || null;
  const events = contact ? store.events.filter((e) => String(e.contactId) === String(contact.id)) : [];
  res.status(contact ? 200 : 404).render(view('contact'), {
    title: 'Contact', tab: 'contacts', contact, contactId: req.params.id, events,
  });
});

// ---------- Events ----------
function eventFormLocals(values, errors, notice) {
  return {
    title: 'Add event',
    tab: 'add',
    contacts: store.contacts,
    projects: store.projects,
    pillars: PILLARS,
    entryTypes: ENTRY_TYPES,
    values,
    errors,
    notice,
  };
}

router.get('/events/new', (req, res) => {
  // The date is filled in on the phone (field.js) so it uses Solomon Islands time.
  res.render(view('event-new'), eventFormLocals({ contactId: req.query.contact || '', date: '' }, [], null));
});

router.post('/events', (req, res) => {
  const b = req.body;
  const values = {
    contactId: b.contactId || '',
    projectId: b.projectId || '',
    pillar: b.pillar || '',
    entryType: b.entryType || '',
    date: b.date || '',
    lat: b.lat || '',
    lng: b.lng || '',
    peopleServed: b.peopleServed || '',
    employees: b.employees || '',
    hours: b.hours || '',
    monthlyRevenue: b.monthlyRevenue || '',
    consentNames: (b.consentNames || '').trim(),
    note: (b.note || '').trim(),
  };

  const errors = [];
  if (!PILLARS.includes(values.pillar)) errors.push('Choose a pillar.');
  if (!ENTRY_TYPES.some((t) => t.value === values.entryType)) errors.push('Choose what kind of event this is.');
  if (!values.date) errors.push('Enter the date.');
  ['peopleServed', 'employees', 'hours', 'monthlyRevenue'].forEach((k) => {
    if (values[k] !== '' && !(Number(values[k]) >= 0)) errors.push('Numbers must be zero or more.');
  });
  if (errors.length) {
    return res.status(400).render(view('event-new'), eventFormLocals(values, [...new Set(errors)], null));
  }

  // TODO(database): save as a pending field entry (review status "pending"),
  // with the recorded-by agent, so staff can approve it in the admin portal.
  res.render(view('event-new'), eventFormLocals(values, [], 'Development note: the event form works, but saving to the database isn\'t connected yet, so this event wasn\'t stored.'));
});

// ---------- Field visits (WASH + schooling checklists) ----------
// Projects for the dropdown. A missing or unreachable database just means an
// empty list; the visit can still be recorded and queued on the phone.
async function loadProjects() {
  const dbp = getDb();
  if (!dbp) return [];
  try {
    const db = await dbp;
    const rows = await db('project').select('projectid', 'projectname').orderBy('projectname');
    return rows.map((r) => ({ id: r.projectid, name: r.projectname }));
  } catch (err) {
    console.error('Could not load projects for the visit form:', err.message);
    return [];
  }
}

function visitFormLocals(values, errors, notice, projects) {
  return {
    title: 'New visit',
    tab: 'visit',
    pageScript: 'visit.js',
    checklists: visits.CHECKLISTS,
    answerOptions: visits.ANSWERS,
    maxPhotos: visits.MAX_PHOTOS,
    projects,
    values,
    errors,
    notice,
    savedOk: false,
  };
}

// A fresh form. The client ID here is only used when the phone has no
// JavaScript (the plain form post). With JavaScript, visit.js replaces it
// with a new ID every time the form is opened or saved, because the service
// worker may show this same cached HTML many times.
function blankVisit() {
  return { clientId: visits.newClientId(), date: '', checks: [], answers: {} };
}

router.get('/visits/new', async (req, res) => {
  const locals = visitFormLocals(blankVisit(), [], null, await loadProjects());
  locals.savedOk = req.query.saved === '1' && req.session.visitReceived === true;
  if (locals.savedOk) delete req.session.visitReceived;
  res.render(view('visit-new'), locals);
});

// The urlencoded form sends each answer as its own field (a_<code>); gather
// them into the same shape the JSON API uses before validating.
function visitFromForm(body) {
  const answers = {};
  visits.CHECKLISTS.forEach((c) => c.items.forEach((item) => { answers[item.code] = body[`a_${item.code}`]; }));
  return { ...body, answers, recordedAt: new Date().toISOString() };
}

// No-JavaScript path: post the form, save straight to the database.
router.post('/visits', async (req, res) => {
  const projects = await loadProjects();
  const { values, errors } = visits.validateVisit(visitFromForm(req.body));
  if (errors.length) return res.status(400).render(view('visit-new'), visitFormLocals(values, errors, null, projects));

  const dbp = getDb();
  if (!dbp) {
    return res.status(503).render(view('visit-new'), visitFormLocals(values, [], 'Development note: the database isn\'t connected here, so this visit wasn\'t stored.', projects));
  }
  try {
    auditVisit(req, await visits.saveVisit(await dbp, values, { staffId: req.session.user.staffId }), 'form');
  } catch (err) {
    console.error('Saving a field visit failed:', err);
    return res.status(500).render(view('visit-new'), visitFormLocals(values, ['The visit couldn\'t be saved. Please try again.'], null, projects));
  }
  // Post/redirect/get, so refreshing the page can't post the visit again.
  req.session.visitReceived = true;
  res.redirect(303, '/field/visits/new?saved=1');
});

// ---------- Sync API used by the offline queue (field/public/outbox.js) ----------
const api = express.Router();
api.use(express.json({ limit: '64kb' }));

// Status codes are chosen for the phone's retry logic:
//   201/200 = stored (200 means it was already stored: a safe duplicate),
//   400     = the entry itself is wrong; retrying won't help, show the agent,
//   503/500 = server or database problem; keep it queued and retry later.
api.post('/visits', async (req, res) => {
  const { values, errors } = visits.validateVisit(req.body);
  if (errors.length) return res.status(400).json({ errors });
  const dbp = getDb();
  if (!dbp) return res.status(503).json({ error: 'Database not connected' });
  try {
    const result = await visits.saveVisit(await dbp, values, { staffId: req.session.user.staffId });
    auditVisit(req, result, 'offline sync');
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err) {
    console.error('Sync of a field visit failed:', err);
    res.status(500).json({ error: 'Could not save' });
  }
});

// One photo per request: on slow 3G a failed upload only re-sends that photo.
// PUT with the photo's own client ID makes the upload idempotent too.
api.put('/visits/:clientId/photos/:photoId',
  express.raw({ type: ['image/jpeg', 'image/webp'], limit: '3mb' }),
  async (req, res) => {
    const { clientId, photoId } = req.params;
    if (!visits.UUID_RE.test(photoId)) return res.status(400).json({ error: 'Bad photo ID' });
    const image = visits.sniffImage(req.body);
    if (!image) return res.status(400).json({ error: 'Photos must be JPEG or WebP' });

    const dbp = getDb();
    if (!dbp) return res.status(503).json({ error: 'Database not connected' });
    try {
      const db = await dbp;
      const entry = await visits.findPendingByClientId(db, clientId);
      // 404 = the visit itself hasn't arrived yet; the phone tries again later.
      if (!entry) return res.status(404).json({ error: 'Visit not found' });
      const key = `field-entries/${entry.fieldentryid}/${photoId.toLowerCase()}.${image.ext}`;
      await putFile(key, req.body, image.type);
      if (await visits.savePhotoRecord(db, entry.fieldentryid, key)) {
        audit.log(req, {
          action: 'field.photo_uploaded', targetType: 'fieldentry', targetId: entry.fieldentryid,
          message: `Photo ${photoId.toLowerCase()}.${image.ext} stored`,
        });
      }
      res.status(201).json({ ok: true });
    } catch (err) {
      console.error('Photo upload failed:', err);
      res.status(500).json({ error: 'Could not save photo' });
    }
  });

// Signed-in field agents only (the guard above returns 401 JSON here, so the
// phone keeps the visit queued until the agent signs in again). Entries are
// still held as "pending" until staff review them.
router.use('/api', api);

module.exports = router;
