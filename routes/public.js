// Public website routes: donors, funders, partners and the staff login entry.
const express = require('express');
const content = require('../data/site-content');
const database = require('../lib/database');
const { loadAccountability } = require('../lib/accountability');
const auth = require('../lib/auth');
const { getDb, isConfigured } = require('../lib/db');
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
const INTERESTS = [
  { value: 'volunteer', label: 'Volunteer', text: 'Give your time, skills or mentoring.' },
  { value: 'donate', label: 'Donate', text: 'Fund school fees, clean water and local jobs.' },
  { value: 'partner', label: 'Partner', text: 'Work with us as a university, business or organization.' },
];
function formLocals(values, errors) {
  return {
    title: 'Get involved',
    active: 'inquire',
    options: { INTERESTS },
    inquiryStorageConfigured: isConfigured(),
    values,
    errors,
  };
}

// Server-side validation. Returns a list of human-readable problems.
function validateInquiry(v) {
  const errors = [];
  if (!v.name) errors.push('Enter your name.');
  if (!v.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errors.push('Enter a valid email address.');
  if (!v.message) errors.push('Write a short message.');
  return errors;
}

// ---------- Pages ----------
router.get('/', (req, res) => {
  res.render('public/home', {
    title: null,
    active: 'home',
    stories: content.stories,
  });
});

router.get('/about', (req, res) => {
  res.render('public/about', {
    title: 'About',
    active: 'about',
    pillars: content.pillars,
    leaders: content.leaders,
  });
});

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

// Donations and budget come from PostgreSQL (lib/accountability.js). Reports
// and governance documents aren't in the database yet, so they still come
// from data/site-content.js.
router.get('/accountability', async (req, res, next) => {
  try {
    const finance = await loadAccountability();
    res.render('public/accountability', {
      title: 'Accountability',
      active: 'accountability',
      finance,
      reports: content.reports,
      governanceDocs: content.governanceDocs,
    });
  } catch (err) {
    next(err); // only a template error can land here; loadAccountability never throws
  }
});

router.get('/impact-map', async (req, res) => {
  try {
    const records = await database.mapLocations();
    const locations = (records || [])
      .filter((l) => Number.isFinite(Number(l.lat)) && Math.abs(Number(l.lat)) <= 90 &&
        Number.isFinite(Number(l.lng)) && Math.abs(Number(l.lng)) <= 180)
      .map((l) => ({
        lat: Math.round(Number(l.lat) * 10) / 10,
        lng: Math.round(Number(l.lng) * 10) / 10,
        title: l.title,
        type: l.type,
      }));
    res.render('public/impact-map', { title: 'Impact map', active: 'impact', locations, mapStatus: records === null ? 'unconfigured' : null });
  } catch (error) {
    console.error('Could not load approved map locations:', error.message);
    res.status(503).render('public/impact-map', { title: 'Impact map', active: 'impact', locations: [], mapStatus: 'error' });
  }
});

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

router.post('/get-involved', async (req, res) => {
  const b = req.body;
  const values = {
    name: (b.name || '').trim(),
    email: (b.email || '').trim(),
    message: (b.message || '').trim(),
  };

  const errors = validateInquiry(values);
  if (errors.length) {
    return res.status(400).render('public/get-involved', formLocals(values, errors));
  }

  // Store it for staff (admin portal → Inquiries).
  // TODO(email): send the SES auto-reply and notify staff.
  const dbp = getDb();
  if (dbp) {
    try {
      const inquiryId = await inquiries.saveInquiry(await dbp, values);
      // The visitor is thanked first; the AI sorts the message in the background
      // and a failure there never reaches them (lib/triage.js).
      triage.triageInBackground(getDb, inquiryId);
    } catch (err) {
      // Never pretend it was sent: show the form again, with their message kept.
      console.error('Saving an inquiry failed:', err.message);
      return res.status(503).render('public/get-involved', formLocals(values, [
        `Sorry, your message couldn't be sent just now. Please try again in a few minutes, or email us at ${content.contact.email}.`,
      ]));
    }
  } else {
    console.warn('Inquiry not stored: no database configured (local development).');
    return res.status(503).render('public/get-involved', formLocals(values, [
      `Sorry, your message couldn't be sent just now. Please try again in a few minutes, or email us at ${content.contact.email}.`,
    ]));
  }
  res.render('public/inquiry-thanks', { title: 'Thank you', active: 'inquire', name: values.name });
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
