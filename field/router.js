// SRCA Field app: a separate module from the public website and admin portal.
// It has its own views, stylesheet, scripts and web app manifest, and nothing
// on the website links here. It's mounted at /field by server.js, and can be
// moved to its own deployment later without changing the website.
//
// It is a progressive web app: installed to the home screen, it opens and
// records events with no signal (field/public/sw.js caches the pages; the
// phone's outbox in field/public/outbox.js holds events until they upload).
//
// Screens, kept deliberately few:
//   Home       one big "Add event" button and how much is waiting to upload
//   Add event  the one form for everything (type, people, checklist, photos,
//              consent, notes, date, GPS)
//   Sync       upload waiting events and download people for offline search
//   Businesses labor days and monthly income for SRCA's businesses (needs signal)
const path = require('path');
const express = require('express');
const display = require('../lib/display');
const { getDb } = require('../lib/db');
const auth = require('../lib/auth');
const { putFileIfAbsent, getFile } = require('../lib/storage');
const events = require('./events');
const audit = require('../lib/audit');
const businesses = require('../lib/businesses');
const { sameOrigin } = require('../lib/password-login');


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

router.get('/', (req, res) => res.redirect(req.session && req.session.user ? '/field/home' : '/field/login'));

// ---------- Login (Google; see lib/auth.js) ----------
// Agents sign in once with signal and get a 30-day session, so they can keep
// working offline in the provinces.
router.get('/login', (req, res) => {
  const user = req.session && req.session.user;
  if (user && auth.AREAS.field.roles.includes(user.role)) return res.redirect('/field/home');
  res.render(view('login'), {
    title: 'Sign in',
    message: auth.takeLoginMessage(req),
    next: auth.safeNext(req.query.next, 'field'),
    configured: auth.config().ready,
    passwordEnabled: require('../lib/password-login').enabled(),
  });
});

// Everything below needs a signed-in field agent (or admin). The static files,
// service worker, manifest and login page above stay public so the app can
// install and show the sign-in screen.
router.use(auth.requireArea('field'));

// "Forgot PIN" for password accounts: type the password again to set a new PIN
// (Google accounts use the Google link instead). Needs a signed-in session, so
// it sits below requireArea.
router.get('/pin-reset', (req, res) => {
  if (req.session.user.mfa !== 'password') return res.redirect('/auth/google?app=field&pin_reset=1');
  res.render(view('pin-reset'), { title: 'Reset PIN', message: auth.takeLoginMessage(req), email: req.session.user.email });
});

router.use((req, res, next) => {
  if (req.method === 'GET' && ['/home', '/events/new', '/sync'].includes(req.path) && req.session.user.email) {
    res.set('X-SRCA-Field-Account', String(req.session.user.email).trim().toLowerCase());
  }
  next();
});

// Old screens from before events and visits were merged. Bookmarks and
// installed apps that still open them land on the new ones.
router.get(['/contacts', '/contacts/:id'], (req, res) => res.redirect(301, '/field/home'));
router.get('/visits/new', (req, res) => res.redirect(301, '/field/events/new'));

// ---------- Home ----------
router.get('/home', (req, res) => {
  const savedOk = req.query.saved === '1' && req.session.eventReceived === true;
  if (savedOk) delete req.session.eventReceived;
  res.render(view('home'), { title: 'Home', tab: 'home', pageScript: 'home.js', savedOk });
});

// ---------- Add event (the one form) ----------
function eventFormLocals(values, errors, notice) {
  return {
    title: 'Add event',
    tab: 'home',
    pageScript: 'event.js',
    eventTypes: events.EVENT_TYPES,
    checklists: events.CHECKLISTS,
    answerOptions: events.ANSWERS,
    maxPhotos: events.MAX_PHOTOS,
    values,
    errors,
    notice,
  };
}

// A fresh form. The client ID here is only used when the phone has no
// JavaScript (the plain form post). With JavaScript, event.js replaces it
// with a new ID every time the form is opened or saved, because the service
// worker may show this same cached HTML many times.
function blankEvent() {
  return { clientId: events.newClientId(), eventType: '', date: '', answers: {}, newContacts: [] };
}

router.get('/events/new', (req, res) => {
  res.render(view('event-new'), eventFormLocals(blankEvent(), [], null));
});

// The urlencoded form sends each answer as its own field (a_<code>) and the
// people as one comma-separated line; gather them into the JSON API's shape.
function eventFromForm(body) {
  const answers = {};
  events.CHECKLISTS.forEach((c) => c.items.forEach((item) => { answers[item.code] = body[`a_${item.code}`]; }));
  const newContacts = String(body.people || '').split(',').map((s) => s.trim()).filter(Boolean);
  return { ...body, answers, newContacts, recordedAt: new Date().toISOString(), form: 2 };
}

// No-JavaScript path: post the form, save straight to the database.
router.post('/events', async (req, res) => {
  const { values, errors } = events.validateEvent(eventFromForm(req.body));
  values.people = req.body.people || '';
  if (errors.length) return res.status(400).render(view('event-new'), eventFormLocals(values, errors, null));

  const dbp = getDb();
  if (!dbp) {
    return res.status(503).render(view('event-new'), eventFormLocals(values, [], 'Development note: the database isn\'t connected here, so this event wasn\'t stored.'));
  }
  try {
    await events.saveEvent(await dbp, values, { staffId: req.session.user.staffId, req });
  } catch (err) {
    console.error('Saving a field event failed:', err);
    return res.status(500).render(view('event-new'), eventFormLocals(values, ['The event couldn\'t be saved. Please try again.'], null));
  }
  // Post/redirect/get, so refreshing the page can't post the event again.
  // Back to Home, ready for the next event.
  req.session.eventReceived = true;
  res.redirect(303, '/field/home?saved=1');
});

// ---------- Businesses ----------
// SRCA's businesses (profiles from Site Editor > Businesses; no images here, to
// keep pages light on mobile data). Each business page records labor days and
// shows a monthly income statement. These pages need signal: they are plain
// server pages, not cached for offline use. Every labor day waits for an admin
// on Admin > Business reports.
const ID = /^[1-9][0-9]{0,9}$/;

async function loadBusiness(req, res) {
  if (!ID.test(req.params.id)) { res.sendStatus(404); return null; }
  const dbp = getDb();
  if (!dbp) { res.status(503).send('Database not connected. Try again with signal.'); return null; }
  const db = await dbp;
  const business = await businesses.getProfile(db, Number(req.params.id), { activeOnly: true });
  if (!business) { res.status(404).render(view('business-missing'), { title: 'Business not found', tab: 'businesses' }); return null; }
  return { db, business };
}

router.get('/businesses', async (req, res, next) => {
  try {
    const dbp = getDb();
    const rows = dbp ? await businesses.listProfiles(await dbp, { activeOnly: true }) : [];
    res.render(view('businesses'), { title: 'Businesses', tab: 'businesses', rows, unavailable: !dbp });
  } catch (err) { next(err); }
});

router.get('/businesses/:id', async (req, res, next) => {
  try {
    const found = await loadBusiness(req, res);
    if (!found) return;
    const days = await businesses.laborDays(found.db, found.business.id);
    const saved = req.query.saved === '1' && req.session.laborDaySaved === found.business.id;
    if (saved) delete req.session.laborDaySaved;
    res.render(view('business'), { title: found.business.name, tab: 'businesses', business: found.business, days, saved, money: businesses.money });
  } catch (err) { next(err); }
});

function laborDayLocals(business, values, errors) {
  return { title: 'Record labor day', tab: 'businesses', pageScript: 'business.js', business, values, errors, expenseTypes: businesses.EXPENSE_TYPES, currency: businesses.CURRENCY };
}

router.get('/businesses/:id/days/new', async (req, res, next) => {
  try {
    const found = await loadBusiness(req, res);
    if (!found) return;
    const today = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const values = { clientId: events.newClientId(), workDate: `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`, hours: '', employees: '', wage: '', revenue: '', expenses: [] };
    res.render(view('labor-day'), laborDayLocals(found.business, values, []));
  } catch (err) { next(err); }
});

router.post('/businesses/:id/days', async (req, res, next) => {
  try {
    if (!sameOrigin(req)) return res.status(403).send('Your session expired. Go back, reload the page and try again.');
    const found = await loadBusiness(req, res);
    if (!found) return;
    const { values, errors } = businesses.validateLaborDay(req.body);
    if (errors.length) {
      if (!values.clientId) values.clientId = events.newClientId();
      return res.status(400).render(view('labor-day'), laborDayLocals(found.business, values, errors));
    }
    await businesses.addLaborDay(found.db, found.business.id, values, req.session.user.staffId);
    req.session.laborDaySaved = found.business.id;
    return res.redirect(303, `/field/businesses/${found.business.id}?saved=1`);
  } catch (err) { return next(err); }
});

router.get('/businesses/:id/months', async (req, res, next) => {
  try {
    const found = await loadBusiness(req, res);
    if (!found) return;
    res.render(view('business-months'), { title: `${found.business.name}: monthly revenue`, tab: 'businesses', business: found.business, months: businesses.recentMonths() });
  } catch (err) { next(err); }
});

router.get('/businesses/:id/months/:month', async (req, res, next) => {
  try {
    if (!businesses.isRecentMonth(req.params.month)) return res.sendStatus(404);
    const found = await loadBusiness(req, res);
    if (!found) return;
    const statement = await businesses.monthStatement(found.db, found.business.id, req.params.month);
    res.render(view('business-month'), { title: `${found.business.name}: ${statement.label}`, tab: 'businesses', business: found.business, statement, money: businesses.money });
  } catch (err) { next(err); }
});

// ---------- Sync ----------
router.get('/sync', (req, res) => {
  res.render(view('sync'), { title: 'Sync', tab: 'sync', pageScript: 'sync.js' });
});

// ---------- API used by the phone (field/public/outbox.js) ----------
const api = express.Router();
api.use(express.json({ limit: '64kb' }));

// Status codes are chosen for the phone's retry logic:
//   201/200 = stored (200 means it was already stored: a safe duplicate),
//   400     = the entry itself is wrong; retrying won't help, show the agent,
//   401     = signed out; keep it queued until the agent signs in again,
//   503/500 = server or database problem; keep it queued and retry later.
// /visits is the pre-merge address: phones that queued events before the
// update still upload to it, so it stays as an alias.
api.post(['/events', '/visits'], async (req, res) => {
  const { values, errors } = events.validateEvent(req.body);
  if (errors.length) return res.status(400).json({ errors });
  const dbp = getDb();
  if (!dbp) return res.status(503).json({ error: 'Database not connected' });
  try {
    const result = await events.saveEvent(await dbp, values, { staffId: req.session.user.staffId, req });
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err) {
    console.error('Sync of a field event failed:', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not save' });
  }
});

api.get('/events', async (req, res) => {
  const dbp = getDb();
  if (!dbp) return res.status(503).json({ error: 'Database not connected' });
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await events.listEvents(await dbp));
  } catch (err) {
    console.error('Loading shared field events failed:', err);
    res.status(500).json({ error: 'Could not load events' });
  }
});

api.get('/events/:eventId', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!events.UUID_RE.test(req.params.eventId)) return res.status(400).json({ error: 'Bad event ID' });
  const dbp = getDb();
  if (!dbp) return res.status(503).json({ error: 'Database not connected' });
  try {
    const event = await events.getEvent(await dbp, req.params.eventId.toLowerCase());
    if (!event) return res.status(404).json({ error: 'Event not found' });
    res.json({ event });
  } catch (err) {
    if (!err.status) console.error('Loading a shared field event failed:', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not load event' });
  }
});

api.post('/conflicts/status', async (req, res) => {
  const ids = req.body && req.body.clientIds;
  if (!Array.isArray(ids) || ids.length > 100 || ids.some((id) => typeof id !== 'string' || !events.UUID_RE.test(id))) {
    return res.status(400).json({ error: 'Invalid event IDs' });
  }
  const dbp = getDb();
  if (!dbp) return res.status(503).json({ error: 'Database not connected' });
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ unresolved: await events.unresolvedClientIds(await dbp, ids) });
  } catch (err) {
    console.error('Loading field review status failed:', err.message);
    res.status(500).json({ error: 'Could not load review status' });
  }
});


// People for the phone's offline search. Downloaded on Sync and kept on the
// phone, so agents can find and add people with no signal.
api.get('/contacts', async (req, res) => {
  const dbp = getDb();
  if (!dbp) return res.status(503).json({ error: 'Database not connected' });
  try {
    res.set('Cache-Control', 'no-store'); // personal names: never cache in shared HTTP caches
    res.json({ contacts: await events.listContacts(await dbp), at: new Date().toISOString() });
  } catch (err) {
    console.error('Loading contacts for the phone failed:', err);
    res.status(500).json({ error: 'Could not load contacts' });
  }
});

// One photo per request: on slow 3G a failed upload only re-sends that photo.
// PUT with the photo's own client ID makes the upload idempotent too.
api.put(['/events/:clientId/photos/:photoId', '/visits/:clientId/photos/:photoId'],
  express.raw({ type: ['image/jpeg', 'image/webp'], limit: '3mb' }),
  async (req, res) => {
    const { clientId, photoId } = req.params;
    if (!events.UUID_RE.test(clientId)) return res.status(400).json({ error: 'Bad event ID' });
    if (!events.UUID_RE.test(photoId)) return res.status(400).json({ error: 'Bad photo ID' });
    const image = events.sniffImage(req.body);
    if (!image) return res.status(400).json({ error: 'Photos must be JPEG or WebP' });

    const dbp = getDb();
    if (!dbp) return res.status(503).json({ error: 'Database not connected' });
    try {
      const db = await dbp;
      const entry = await events.findEntryByClientId(db, clientId);
      // 404 = the event itself hasn't arrived yet; the phone tries again later.
      if (!entry) return res.status(404).json({ error: 'Event not found' });
      const base = `field-entries/${entry.fieldentryid}/${photoId.toLowerCase()}`;
      const legacy = await db('photo').where('fieldentryid', entry.fieldentryid)
        .whereIn('fieldentryphotospath', [`${base}.jpg`, `${base}.webp`]).select('fieldentryphotospath');
      // One key per photo ID, regardless of image format; readers sniff the bytes.
      let key = `${base}.jpg`;
      if (legacy.length) {
        key = null;
        for (const row of legacy) {
          if ((await getFile(row.fieldentryphotospath)).equals(req.body)) { key = row.fieldentryphotospath; break; }
        }
        if (!key) return res.status(409).json({ error: 'Photo ID already contains different data' });
      } else if (!await putFileIfAbsent(key, req.body, image.type)) {
        if (!(await getFile(key)).equals(req.body)) return res.status(409).json({ error: 'Photo ID already contains different data' });
      }
      if (await events.savePhotoRecord(db, entry.fieldentryid, key)) {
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

// All field APIs require a signed-in field agent.
router.use('/api', api);

module.exports = router;
