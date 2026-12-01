// Public website routes: donors, funders, partners and the staff login entry.
const express = require('express');
const content = require('../data/site-content');

const router = express.Router();

// Every public page needs the footer contact details.
router.use((req, res, next) => {
  res.locals.contact = content.contact;
  res.locals.active = null;
  next();
});

// ---------- Inquiry form options (field list from the INTEX brief) ----------
const INQUIRY_TYPES = [
  { value: 'donor', label: 'Individual donor' },
  { value: 'funder', label: 'Foundation or institutional funder' },
  { value: 'university', label: 'University' },
  { value: 'business', label: 'Business' },
  { value: 'volunteer', label: 'Volunteer or mentor' },
  { value: 'other', label: 'Other' },
];
const PILLARS = ['Education', 'Basic needs', 'Job creation'];
const SUPPORT_TYPES = ['Funding', 'Student projects', 'Mentoring', 'Expertise', 'In-kind'];
const COUNTRIES = ['United States', 'Solomon Islands', 'Australia', 'New Zealand', 'Canada', 'United Kingdom', 'Other'];
const GIVING_RANGES = ['Under $1,000', '$1,000 – $9,999', '$10,000 – $49,999', '$50,000 or more', 'Prefer not to say'];

// "Get involved" paths: each one ends at the form with the type filled in.
const PATHS = [
  { type: 'donor', title: 'Give as an individual', text: 'Support a family, a classroom or a water tank, and hear back from a named person on our team.' },
  { type: 'funder', title: 'Fund a program', text: 'Foundations and institutional funders can review our accountability records and send a proposal.' },
  { type: 'university', title: 'Bring a student team', text: 'Universities can propose student projects that help SRCA solve real problems.' },
  { type: 'business', title: 'Partner as a business', text: 'Offer expertise, mentoring or in-kind support for our job-creation pilots.' },
];

const toArray = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const typeIsValid = (t) => INQUIRY_TYPES.some((x) => x.value === t);

function formLocals(values, errors) {
  return {
    title: 'Get involved',
    active: 'inquire',
    paths: PATHS,
    options: { INQUIRY_TYPES, PILLARS, SUPPORT_TYPES, COUNTRIES, GIVING_RANGES },
    values,
    errors,
  };
}

// Server-side validation of the inquiry form, following the brief's
// "required" column. Returns a list of human-readable problems.
function validateInquiry(v) {
  const errors = [];
  if (!typeIsValid(v.inquiryType)) errors.push('Choose what kind of inquiry this is.');
  if (!v.name) errors.push('Enter your name.');
  if (!v.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errors.push('Enter a valid email address.');
  if (v.inquiryType && v.inquiryType !== 'donor' && v.inquiryType !== 'volunteer' && !v.organization) {
    errors.push('Enter your organization and role.');
  }
  if (!v.country) errors.push('Choose your country.');
  if (v.pillars.length === 0) errors.push('Choose at least one pillar you are interested in.');
  if (v.supportTypes.length === 0) errors.push('Choose at least one type of support.');
  if ((v.inquiryType === 'donor' || v.inquiryType === 'funder') && !v.givingRange) errors.push('Choose a giving range.');
  if (v.inquiryType === 'university' && !v.university) errors.push('Enter your university and program.');
  if (!v.message) errors.push('Write a short message.');
  if (!v.consent) errors.push('Tick the box to let us contact you.');
  return errors;
}

// ---------- Pages ----------
router.get('/', (req, res) => {
  res.render('public/home', {
    title: null,
    active: 'home',
    stats: content.programStats,
    pillars: content.pillars,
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

router.get('/accountability', (req, res) => {
  res.render('public/accountability', {
    title: 'Accountability',
    active: 'accountability',
    stats: content.programStats,
    funding: content.funding,
    reports: content.reports,
    governanceDocs: content.governanceDocs,
  });
});

router.get('/impact-map', (req, res) => {
  res.render('public/impact-map', {
    title: 'Impact map',
    active: 'impact',
    locations: content.mapLocations,
  });
});

router.get('/get-involved', (req, res) => {
  const type = typeIsValid(req.query.type) ? req.query.type : '';
  res.render('public/get-involved', formLocals({ inquiryType: type, pillars: [], supportTypes: [], country: '' }, []));
});

router.post('/get-involved', (req, res) => {
  const b = req.body;
  const values = {
    inquiryType: b.inquiryType || '',
    name: (b.name || '').trim(),
    email: (b.email || '').trim(),
    phone: (b.phone || '').trim(),
    organization: (b.organization || '').trim(),
    country: b.country || '',
    pillars: toArray(b.pillars).filter((p) => PILLARS.includes(p)),
    supportTypes: toArray(b.supportTypes).filter((s) => SUPPORT_TYPES.includes(s)),
    givingRange: b.givingRange || '',
    university: (b.university || '').trim(),
    message: (b.message || '').trim(),
    newsletter: b.newsletter === 'yes',
    consent: b.consent === 'yes',
    sourcePage: b.sourcePage || req.get('referer') || '/get-involved',
  };

  const errors = validateInquiry(values);
  if (errors.length) {
    return res.status(400).render('public/get-involved', formLocals(values, errors));
  }

  // TODO(database): insert the inquiry and match the contact by email,
  // then send the SES auto-reply and notify the assigned staff member.
  // Nothing is stored yet; this only confirms the form validates.
  res.render('public/inquiry-thanks', { title: 'Thank you', active: 'inquire', name: values.name });
});

// Staff login lives on the public site so staff can reach it from the home page.
router.get('/staff/login', (req, res) => {
  res.render('public/staff-login', { title: 'Staff login' });
});

// TODO(auth): replace with Google OAuth + role lookup. Until the login slice
// exists, the button goes straight to the admin portal.
router.post('/staff/login', (req, res) => {
  res.redirect('/admin/contacts');
});

module.exports = router;
