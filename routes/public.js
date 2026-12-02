// Public website routes: donors, funders, partners and the staff login entry.
const express = require('express');
const rateLimit = require('express-rate-limit');
const content = require('../data/site-content');
const database = require('../lib/database');
const { loadAccountability } = require('../lib/accountability');
const { loadImpact } = require('../lib/impact');
const auth = require('../lib/auth');
const cookies = require('../lib/cookies');
const stories = require('../lib/stories');
const { getDb, isConfigured } = require('../lib/db');
const { consumeCaptcha } = require('../lib/captcha');
const inquiries = require('../lib/inquiries');
const triage = require('../lib/triage');

const router = express.Router();

// Every public page needs the footer contact details.
router.use((req, res, next) => {
  res.locals.contact = content.contact;
  res.locals.active = null;
  next();
});

// ---------- Inquiry form ----------
function formLocals(values, errors) {
  return {
    title: 'Get involved',
    active: 'inquire',
    inquiryStorageConfigured: isConfigured(),
    values,
    errors,
  };
}

// Server-side validation. Returns a list of human-readable problems.
function validateInquiry(v) {
  const errors = [];
  if (!v.name) errors.push('Enter your name.');
  if (!v.email || !/^[^\s@?#]+@[^\s@?#]+\.[^\s@?#]+$/.test(v.email)) errors.push('Enter a valid email address.');
  if (!v.message) errors.push('Write a short message.');
  for (const [field, limit, label] of [
    ['interest', 200, 'Interest'], ['orgType', 200, 'Organization type'],
    ['name', 200, 'Name'], ['email', 200, 'Email'], ['phone', 50, 'Phone'],
    ['organization', 200, 'Organization name'], ['message', 5000, 'Message'],
    ['sourcePage', 500, 'Source page'],
  ]) {
    if (v[field].length > limit) errors.push(`${label} must be ${limit} characters or fewer.`);
    if (v[field].includes('\0')) errors.push(`${label} contains an invalid character.`);
  }
  return errors;
}

const INQUIRY_FIELDS = ['interest', 'orgType', 'organization', 'name', 'email', 'phone', 'message', 'sourcePage'];
function inquiryValues(body) {
  const b = body || {};
  const values = Object.fromEntries(INQUIRY_FIELDS.map((field) => {
    const value = typeof b[field] === 'string' ? b[field] : '';
    return [field, ['organization', 'name', 'email', 'phone', 'message'].includes(field) ? value.trim() : value];
  }));
  values.newsletter = b.newsletter === 'yes';
  values.consent = b.consent === 'yes';
  return values;
}

const inquiryLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res) {
    res.set('Cache-Control', 'no-store');
    res.status(429).render('public/get-involved', formLocals(inquiryValues(req.body), [
      `Too many messages were sent from this connection. Wait a minute and try again, or email us at ${content.contact.email}.`,
    ]));
  },
});

// ---------- Pages ----------
router.get('/', (req, res) => {
  res.render('public/about', {
    title: null,
    active: 'home',
    pillars: content.pillars,
    leaders: content.leaders,
  });
});

router.get('/stories', async (req, res, next) => {
  try {
    const db = await getDb();
    res.render('public/stories', {
      title: 'Stories',
      active: 'stories',
      stories: db ? await stories.list(db, true) : [],
    });
  } catch (err) { next(err); }
});

router.get('/stories/:id', async (req, res, next) => {
  try {
    const db = await getDb();
    const story = db ? await stories.find(db, req.params.id, true) : null;
    if (!story) return next();
    res.render('public/story', { title: story.title, active: 'stories', story });
  } catch (err) { next(err); }
});

router.get('/about', (req, res) => res.redirect(301, '/'));

router.get('/about/:pillar', (req, res, next) => {
  const pillar = content.pillars.find((entry) => entry.slug === req.params.pillar);
  if (!pillar) return next();
  res.render('public/pillar-example', {
    title: pillar.example.title,
    active: null,
    pillar,
    photo: pillar.example.image || pillar.image,
  });
});

// ---------- Impact ----------
// One page for results, money and the map (it replaced the separate Impact
// map and Accountability pages). Results come from approved field events
// (lib/impact.js), money from donations and budgets (lib/accountability.js).
// Neither loader throws; each returns empty values if the database is down.

// Map pins: approved events only, rounded to 0.1 degrees (about 10 km) so no
// home can be found from the map.
async function loadMapLocations() {
  try {
    const records = await database.mapLocations();
    if (records === null) return { locations: [], mapStatus: 'unconfigured' };
    const locations = records
      .filter((l) => Number.isFinite(Number(l.lat)) && Math.abs(Number(l.lat)) <= 90 &&
        Number.isFinite(Number(l.lng)) && Math.abs(Number(l.lng)) <= 180)
      .map((l) => ({
        lat: Math.round(Number(l.lat) * 10) / 10,
        lng: Math.round(Number(l.lng) * 10) / 10,
        title: l.title,
        type: l.type,
      }));
    return { locations, mapStatus: null };
  } catch (error) {
    console.error('Could not load approved map locations:', error.message);
    return { locations: [], mapStatus: 'error' };
  }
}

// "How each dollar is used": the latest budget's categories as pie slices.
// Colours are a fixed order checked for colour-blind separation (dataviz
// palette); the legend always names each slice, so colour is never the only cue.
const SLICE_COLOURS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
function budgetSlices(budget) {
  const cats = ((budget && budget.categories) || []).filter((c) => c.budgeted > 0);
  const total = cats.reduce((s, c) => s + c.budgeted, 0);
  if (!total) return [];
  // More categories than colours fold into "Other".
  const shown = cats.length > SLICE_COLOURS.length ? cats.slice(0, SLICE_COLOURS.length - 1) : cats;
  const rest = cats.slice(shown.length);
  if (rest.length) shown.push({ name: 'Other', budgeted: rest.reduce((s, c) => s + c.budgeted, 0) });
  let angle = 0;
  const point = (a) => [100 + 90 * Math.sin(a), 100 - 90 * Math.cos(a)].map((n) => n.toFixed(2)).join(' ');
  return shown.map((c, i) => {
    const share = c.budgeted / total;
    const start = angle;
    angle += share * 2 * Math.PI;
    const path = share >= 0.9999
      ? 'M 100 10 A 90 90 0 1 1 99.99 10 Z'
      : `M 100 100 L ${point(start)} A 90 90 0 ${share > 0.5 ? 1 : 0} 1 ${point(angle)} Z`;
    return { name: c.name, amount: c.budgeted, percent: Math.round(share * 100), colour: SLICE_COLOURS[i], path };
  });
}

router.get('/impact', async (req, res, next) => {
  try {
    const [impactData, finance, map] = await Promise.all([loadImpact(), loadAccountability(), loadMapLocations()]);
    res.render('public/impact', {
      title: 'Our impact',
      active: 'impact',
      impact: impactData,
      finance,
      slices: budgetSlices(finance.budget),
      givingOptions: content.givingOptions,
      reports: content.reports,
      governanceDocs: content.governanceDocs,
      locations: map.locations,
      mapStatus: map.mapStatus,
    });
  } catch (err) {
    next(err); // only a template error can land here
  }
});

// The two pages this replaced. Old links and bookmarks land on the right part.
router.get('/impact-map', (req, res) => res.redirect(301, '/impact#where'));
router.get('/accountability', (req, res) => res.redirect(301, '/impact#donations'));

router.get('/contact', (req, res) => {
  res.render('public/contact', { title: 'Contact', active: 'contact' });
});

// Privacy policy. The date is set here rather than in the template so the
// visible date and the machine-readable <time datetime> can't drift apart.
// Update it whenever the policy text changes.
const PRIVACY_UPDATED = { iso: '2026-12-02', label: '2 December 2026' };

router.get('/privacy', (req, res) => {
  res.render('public/privacy', {
    title: 'Privacy policy',
    active: 'privacy',
    updated: PRIVACY_UPDATED.label,
    updatedIso: PRIVACY_UPDATED.iso,
  });
});

router.get('/get-involved', (req, res) => {
  res.render('public/get-involved', formLocals({}, []));
});

router.post('/get-involved', inquiryLimit, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const b = req.body || {};
  const values = inquiryValues(b);
  const errors = validateInquiry(values);
  if (INQUIRY_FIELDS.some((field) => b[field] !== undefined && typeof b[field] !== 'string')
    || (b.newsletter !== undefined && b.newsletter !== 'yes')
    || (b.consent !== undefined && b.consent !== 'yes')) {
    errors.push('Please check the form fields and try again.');
  }
  if (errors.length) return res.status(400).render('public/get-involved', formLocals(values, errors));

  try {
    const dbp = getDb();
    if (!dbp) throw new Error('Database unavailable');
    const db = await dbp;
    const saved = {}; // saveInquiry puts the new inquiry's id here
    const result = await db.transaction(async (trx) => {
      if (!await consumeCaptcha(trx, b.altcha)) return 'captcha';
      return inquiries.saveInquiry(trx, values, saved);
    });
    if (result === 'captcha') {
      return res.status(400).render('public/get-involved', formLocals(values, [
        'Complete the verification again before sending your inquiry.',
      ]));
    }
    // The visitor is thanked first; the AI sorts a NEW message in the background
    // (not a duplicate), and a failure there never reaches them (lib/triage.js).
    if (result === 'saved' && saved.id) triage.triageInBackground(getDb, saved.id);
    if (values.interest || values.orgType) cookies.savePrefs(req, res, { interest: values.interest, orgType: values.orgType });
    return res.render('public/inquiry-thanks', {
      title: 'Thank you', active: 'inquire', name: values.name, duplicate: result === 'duplicate',
    });
  } catch (err) {
    console.error('Saving an inquiry failed.');
    return res.status(503).render('public/get-involved', formLocals(values, [
      `Sorry, your message couldn't be sent just now. Please try again in a few minutes, or email us at ${content.contact.email}.`,
    ]));
  }
});

// Staff login lives on the public site so staff can reach it from the home page.
// The button starts Google sign-in (lib/auth.js).
router.get('/staff/login', (req, res) => {
  const user = req.session && req.session.user;
  if (user && auth.AREAS.staff.roles.includes(user.role)) return res.redirect('/admin');
  res.render('public/staff-login', {
    title: 'Staff login',
    message: auth.takeLoginMessage(req),
    next: auth.safeNext(req.query.next, 'staff'),
    configured: auth.config().ready,
  });
});

module.exports = router;
