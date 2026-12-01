// SRCA Field app: a separate module from the public website and admin portal.
// It has its own views, stylesheet, script and web app manifest, and nothing on
// the website links here. It's mounted at /field by server.js, and can be moved
// to its own deployment later without changing the website.
//
// Field agents: sign in → Contacts → a contact's events → add an event.
const path = require('path');
const express = require('express');
const display = require('../lib/display');

const router = express.Router();
const view = (name) => path.join(__dirname, 'views', `${name}.ejs`);

router.use('/static', express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));
router.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json').sendFile(path.join(__dirname, 'public', 'manifest.webmanifest'));
});

router.use((req, res, next) => {
  res.locals.display = display;
  res.locals.agent = null; // TODO(auth): signed-in field agent from the session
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

router.get('/', (req, res) => res.redirect('/field/login'));

// ---------- Login ----------
router.get('/login', (req, res) => {
  res.render(view('login'), { title: 'Sign in' });
});

// TODO(auth): Google OAuth with a long-lived session so agents can work offline.
// The login slice isn't built yet, so sign-in goes straight to Contacts.
router.post('/login', (req, res) => res.redirect('/field/contacts'));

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

module.exports = router;
