// Public website routes: donors, funders, partners and the staff login entry.
const express = require('express');
const content = require('../data/site-content');
const database = require('../lib/database');
const { loadAccountability } = require('../lib/accountability');
const auth = require('../lib/auth');
const cookies = require('../lib/cookies');
const { getDb } = require('../lib/db');
const inquiries = require('../lib/inquiries');

const router = express.Router();

// Every public page needs the footer contact details.
router.use((req, res, next) => {
  res.locals.contact = content.contact;
  res.locals.active = null;
  next();
});

// ---------- Inquiry form ----------
// Simplified from the brief's draft field list: three ways to help, an
// organization-type dropdown, and only the contact details staff need to reply.
const INTERESTS = [
  { value: 'volunteer', label: 'Volunteer', text: 'Give your time, skills or mentoring.' },
  { value: 'donate', label: 'Donate', text: 'Fund school fees, clean water and local jobs.' },
  { value: 'partner', label: 'Partner', text: 'Work with us as a university, business or organization.' },
];
const ORG_TYPES = [
  'Individual (no organization)',
  'University or school',
  'Business',
  'Foundation or grant maker',
  'Nonprofit or NGO',
  'Church or faith group',
  'Government agency',
  'Other',
];
const INDIVIDUAL = ORG_TYPES[0];

const interestIsValid = (v) => INTERESTS.some((x) => x.value === v);

function formLocals(values, errors) {
  return {
    title: 'Get involved',
    active: 'inquire',
    options: { INTERESTS, ORG_TYPES, INDIVIDUAL },
    values,
    errors,
  };
}

// Server-side validation. Returns a list of human-readable problems.
function validateInquiry(v) {
  const errors = [];
  if (!interestIsValid(v.interest)) errors.push('Choose how you would like to help.');
  if (!ORG_TYPES.includes(v.orgType)) errors.push('Choose your type of organization.');
  if (v.orgType && v.orgType !== INDIVIDUAL && !v.organization) errors.push('Enter your organization\'s name.');
  if (!v.name) errors.push('Enter your name.');
  if (!v.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errors.push('Enter a valid email address.');
  if (!v.message) errors.push('Write a short message.');
  if (!v.consent) errors.push('Tick the box to let us contact you.');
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
  // A link like ?interest=donate wins; otherwise use what this visitor chose
  // last time (only if they allowed optional cookies; see lib/cookies.js).
  const saved = cookies.readPrefs(req);
  const interest = interestIsValid(req.query.interest) ? req.query.interest
    : interestIsValid(saved.interest) ? saved.interest : '';
  const orgType = ORG_TYPES.includes(saved.orgType) ? saved.orgType : '';
  res.render('public/get-involved', formLocals({ interest, orgType }, []));
});

router.post('/get-involved', async (req, res) => {
  const b = req.body;
  const values = {
    interest: b.interest || '',
    orgType: b.orgType || '',
    organization: (b.organization || '').trim(),
    name: (b.name || '').trim(),
    email: (b.email || '').trim(),
    phone: (b.phone || '').trim(),
    message: (b.message || '').trim(),
    newsletter: b.newsletter === 'yes',
    consent: b.consent === 'yes',
    sourcePage: b.sourcePage || req.get('referer') || '/get-involved',
  };

  const errors = validateInquiry(values);
  if (errors.length) {
    return res.status(400).render('public/get-involved', formLocals(values, errors));
  }

  // Remember the visitor's choices for next time (no name, email or message).
  cookies.savePrefs(req, res, { interest: values.interest, orgType: values.orgType });

  // Store it for staff (admin portal → Inquiries).
  // TODO(email): send the SES auto-reply and notify staff.
  const dbp = getDb();
  if (dbp) {
    try {
      await inquiries.saveInquiry(await dbp, values);
    } catch (err) {
      // Never pretend it was sent: show the form again, with their message kept.
      console.error('Saving an inquiry failed:', err.message);
      return res.status(503).render('public/get-involved', formLocals(values, [
        `Sorry, your message couldn't be sent just now. Please try again in a few minutes, or email us at ${content.contact.email}.`,
      ]));
    }
  } else {
    console.warn('Inquiry not stored: no database configured (local development).');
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
