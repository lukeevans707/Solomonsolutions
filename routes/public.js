// Public website routes: donors, funders, partners and the staff login entry.
const express = require('express');
const rateLimit = require('express-rate-limit');
const content = require('../data/site-content');
const { loadAccountability } = require('../lib/accountability');
const { loadImpact } = require('../lib/impact');
const businesses = require('../lib/businesses');
const partners = require('../lib/partners');
const pillarMetrics = require('../lib/pillar-metrics');
const auth = require('../lib/auth');
const stories = require('../lib/stories');
const { getDb, isConfigured } = require('../lib/db');
const { consumeCaptcha } = require('../lib/captcha');
const inquiries = require('../lib/inquiries');
const triage = require('../lib/triage');
const notify = require('../lib/notify');
const outreach = require('../lib/outreach');
const { loadMap } = require('../lib/impact-map');

const router = express.Router();

// Shared public navigation state.
router.use((req, res, next) => {
  res.locals.active = null;
  next();
});

// ---------- Inquiry form ----------
// The type of visitor, as the brief lists them. The first four are saved in the
// existing interest column (donate = donor or funder, partner = business).
// Volunteers pick Other; older inquiries may still carry 'volunteer'.
const INTEREST_OPTIONS = [
  { value: 'donate', label: 'Donor or funder' },
  { value: 'university', label: 'University' },
  { value: 'partner', label: 'Business' },
  { value: 'other', label: 'Other' },
];
function formLocals(values, errors) {
  return {
    title: 'Get involved',
    active: 'inquire',
    inquiryStorageConfigured: isConfigured(),
    interestOptions: INTEREST_OPTIONS,
    paths: INVOLVED_PATHS,
    values,
    errors,
  };
}

// Server-side validation. Returns a list of human-readable problems.
function validateInquiry(v) {
  const errors = [];
  if (!v.name) errors.push('Enter your name.');
  if (!v.email || !/^[^\s@?#]+@[^\s@?#]+\.[^\s@?#]+$/.test(v.email)) errors.push('Enter a valid email address.');
  if (!v.country) errors.push('Enter your country or state.');
  if (!v.message) errors.push('Write a short message.');
  if (v.interest && !INTEREST_OPTIONS.some((o) => o.value === v.interest)) errors.push('Choose who you are from the list.');
  if (!v.privacyConsent) errors.push('Agree to the privacy policy.');
  for (const [field, limit, label] of [
    ['interest', 200, 'Interest'], ['orgType', 200, 'Organization type'],
    ['name', 200, 'Name'], ['email', 200, 'Email'], ['phone', 50, 'Phone'],
    ['organization', 200, 'Organization name'], ['role', 200, 'Role'], ['country', 200, 'Country or state'],
    ['givingRange', 200, 'Giving range'], ['university', 200, 'University'], ['program', 200, 'Program'], ['message', 5000, 'Message'],
    ['sourcePage', 500, 'Source page'],
  ]) {
    if (v[field].length > limit) errors.push(`${label} must be ${limit} characters or fewer.`);
    if (v[field].includes('\0')) errors.push(`${label} contains an invalid character.`);
  }
  return errors;
}

// The inquiry form's text fields. Anything else posted is ignored. Free-text
// fields are trimmed; the dropdown values are kept exactly as sent and checked
// by length.
const INQUIRY_FIELDS = ['interest', 'orgType', 'organization', 'role', 'name', 'email', 'phone', 'country', 'givingRange', 'university', 'program', 'message', 'sourcePage'];
function inquiryValues(body) {
  const b = body || {};
  const values = Object.fromEntries(INQUIRY_FIELDS.map((field) => {
    const value = typeof b[field] === 'string' ? b[field] : '';
    return [field, ['organization', 'role', 'name', 'email', 'phone', 'country', 'university', 'program', 'message'].includes(field) ? value.trim() : value];
  }));
  values.newsletter = b.newsletter === 'yes';
  values.consent = b.consent === 'yes';
  values.privacyConsent = b.privacyConsent === 'yes';
  return values;
}

// At most 20 posts a minute from one IP, on top of the ALTCHA spam check.
// Over the limit, the form is shown again with the visitor's words kept, not a
// bare error page, so a real person on a shared connection doesn't lose them.
const inquiryLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res) {
    res.set('Cache-Control', 'no-store');
    res.status(429).render('public/get-involved', formLocals(inquiryValues(req.body), [
      'Too many messages were sent from this connection. Wait a minute and try again.',
    ]));
  },
});

// ---------- Pages ----------
router.get('/', async (req, res) => {
  res.render('public/about', {
    businesses: await businesses.publicProfiles(),
    partners: await partners.publicList(),
    metrics: await pillarMetrics.loadPillarMetrics(),
    money: businesses.money,
    title: null,
    active: 'home',
    pillars: content.pillars,
    leaders: content.leaders,
  });
});

// Public stories: only published and not withdrawn (stories.list publicOnly).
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

// Unknown, unpublished or withdrawn stories fall through to the 404 page.
router.get('/stories/:id', async (req, res, next) => {
  try {
    const db = await getDb();
    const story = db ? await stories.find(db, req.params.id, true) : null;
    if (!story) return next();
    // Two other published stories for the "More stories" row (list order is the Site Editor order).
    const more = (await stories.list(db, true)).filter((s) => s.storyid !== story.storyid).slice(0, 2);
    res.render('public/story', { title: story.title, active: 'stories', story, more });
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
// Results come from approved field events, and money from donations and budgets.
// Both loaders return empty values if the database is down.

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
  //   Whole-number percentages that always add up to exactly 100 (the largest
  //   remainder method), so the legend never says 99% or 101%.
  const shares = shown.map((c) => c.budgeted / total * 100);
  const cents = shares.map(Math.floor);
  const order = shares.map((share, i) => ({ i, remainder: share - cents[i] }))
    .sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  for (let i = 0, left = 100 - cents.reduce((sum, n) => sum + n, 0); i < left; i++) {
    cents[order[i].i]++;
  }
  let angle = 0;
  //   Each slice is an SVG path: a point on a circle of radius 90 around (100,100).
  const point = (a) => [100 + 90 * Math.sin(a), 100 - 90 * Math.cos(a)].map((n) => n.toFixed(2)).join(' ');
  return shown.map((c, i) => {
    const share = c.budgeted / total;
    const start = angle;
    angle += share * 2 * Math.PI;
    const path = share >= 0.9999
      ? 'M 100 10 A 90 90 0 1 1 99.99 10 Z'
      : `M 100 100 L ${point(start)} A 90 90 0 ${share > 0.5 ? 1 : 0} 1 ${point(angle)} Z`;
    return { name: c.name, amount: c.budgeted, percent: cents[i], colour: SLICE_COLOURS[i], path };
  });
}

// Both loads run in parallel; each returns empty values if the database is down.
router.get('/impact', async (req, res, next) => {
  try {
    const [impactData, finance, map] = await Promise.all([loadImpact(), loadAccountability(), loadMap()]);
    res.render('public/impact', {
      title: 'Our impact',
      active: 'impact',
      impact: impactData,
      finance,
      slices: budgetSlices(finance.budget),
      locations: map.locations,
      mapUnavailable: map.mapUnavailable,
      givingOptions: content.givingOptions,
      reports: content.reports,
      governanceDocs: content.governanceDocs,
    });
  } catch (err) {
    next(err); // only a template error can land here
  }
});

router.get('/impact-map', (req, res) => res.redirect(301, '/impact#where'));
router.get('/checkout', (req, res) => res.render('public/checkout', { title: 'Checkout', active: 'impact' }));
router.get('/accountability', (req, res) => res.redirect(301, '/impact#donations'));

const PUBLIC_ORIGIN = `https://${(process.env.CANONICAL_HOST || 'solomonrise.2-03.is404.net').toLowerCase()}`;
const PUBLIC_PATHS = ['/', '/stories', '/impact', '/get-involved', '/privacy', '/cookies'];

// Search engines: index the public pages only, never staff, field or sign-in URLs.
router.get('/robots.txt', (req, res) => res.type('text/plain').send(
  `User-agent: *\nDisallow: /admin\nDisallow: /staff\nDisallow: /field\nDisallow: /auth\nDisallow: /checkout\nSitemap: ${PUBLIC_ORIGIN}/sitemap.xml\n`
));
router.get('/llms.txt', (req, res) => res.type('text/plain').send(
  `# Solomon Rise & Care Association\n\n${PUBLIC_PATHS.map((path) => `- ${PUBLIC_ORIGIN}${path}`).join('\n')}\n`
));
router.get('/sitemap.xml', (req, res) => res.type('application/xml').send(
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${PUBLIC_PATHS.map((path) => `<url><loc>${PUBLIC_ORIGIN}${path}</loc></url>`).join('')}</urlset>`
));


// Privacy policy. The date is set here rather than in the template so the
// visible date and the machine-readable <time datetime> can't drift apart.
// Update it whenever the policy text changes.
const PRIVACY_UPDATED = { iso: '2026-12-03', label: '3 December 2026' };

router.get('/privacy', (req, res) => {
  res.render('public/privacy', {
    title: 'Privacy policy',
    active: 'privacy',
    updated: PRIVACY_UPDATED.label,
    updatedIso: PRIVACY_UPDATED.iso,
  });
});

// The three audiences the brief names. Each card opens a popup that ends in
// the same form with the type already chosen. `interest` is what is
// saved with the inquiry; staff can still change the type in the CRM.
const INVOLVED_PATHS = {
  donors: {
    interest: 'donate', tone: 'sun', label: 'Donors and funders', title: 'Give or fund a project',
    lead: 'Your gift pays for classrooms, basic needs and small businesses in the Solomon Islands, and you can see where it goes.',
    points: [
      'Fund one of our three pillars: education, basic needs or job creation.',
      'Give once, give monthly, or back a specific business or project as a funder.',
      'See results from approved field reports, with the date each figure was last updated.',
    ],
    more: { href: '/impact#donations', text: 'See where gifts go' },
  },
  universities: {
    interest: 'university', tone: 'blue', label: 'Universities', title: 'Give students a real project',
    lead: 'Bring a class or program into our work. Students solve real problems for island communities and businesses.',
    points: [
      'Student teams take on projects such as websites, data, research or business plans.',
      'Tell us your program and what your students can offer; we reply with project ideas that fit.',
      'Faculty and students hear how their work is used on the ground.',
    ],
    more: null,
  },
  businesses: {
    interest: 'partner', tone: 'green', label: 'Businesses', title: 'Partner with us',
    lead: 'Share expertise, mentor owners of the small businesses we support, or offer goods and services in kind.',
    points: [
      'Mentor a local business owner or advise on a specific problem.',
      'Offer expertise, equipment or supplies in kind.',
      'Become a sponsor or supplier for our job-creation work.',
    ],
    more: { href: '/#job-creation', text: 'See the businesses we support' },
  },
};

router.get('/get-involved', (req, res) => {
  // ?type= comes from the audience pages and picks the type in the form.
  const values = {};
  if (INTEREST_OPTIONS.some((o) => o.value === req.query.type)) {
    values.interest = req.query.type;
    values.sourcePage = `/get-involved?type=${req.query.type}`;
  }
  res.render('public/get-involved', { ...formLocals(values, []), paths: INVOLVED_PATHS });
});

// Inquiry form submit. Order matters:
//   1. validate on the server (browser checks are only a convenience);
//   2. inside ONE transaction, check the ALTCHA proof and save, so a message is
//      never saved without a valid check (lib/captcha.js);
//   3. thank the visitor, then run AI triage and the staff email in the
//      background, so neither can slow down or break the visitor's request.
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
      const { privacyConsent, ...answers } = values;
      return inquiries.saveInquiry(trx, answers, saved);
    });
    if (result === 'captcha') {
      return res.status(400).render('public/get-involved', formLocals(values, [
        'Complete the verification again before sending your inquiry.',
      ]));
    }
    // The visitor is thanked first; the AI sorts a NEW message in the background
    // (not a duplicate), and a failure there never reaches them (lib/triage.js).
    if (result === 'saved' && saved.id) triage.triageInBackground(getDb, saved.id);
    // Staff are emailed about a new message (never a duplicate); see lib/notify.js.
    if (result === 'saved' && saved.id) notify.notifyInBackground(getDb, saved.id);
    // The visitor gets a confirmation at the address they gave (lib/outreach.js).
    if (result === 'saved' && saved.id) outreach.confirmInBackground(getDb, saved.id);
    return res.render('public/inquiry-thanks', {
      title: 'Thank you', active: 'inquire', name: values.name, duplicate: result === 'duplicate',
      emailOn: Boolean(process.env.SES_FROM_EMAIL),
    });
  } catch (err) {
    console.error('Saving an inquiry failed.');
    return res.status(503).render('public/get-involved', formLocals(values, [
      "Sorry, your message couldn't be sent just now. Please try again in a few minutes.",
    ]));
  }
});

// Newsletter unsubscribe. The link in each issue carries the address and a
// token only our server can make (lib/outreach.js), so nobody can unsubscribe
// someone else. GET only shows a button: mail scanners that open links must
// not unsubscribe people by accident.
function unsubscribeParams(src) {
  const e = typeof src.e === 'string' ? src.e.trim().slice(0, 254) : '';
  const t = typeof src.t === 'string' ? src.t.trim().slice(0, 64) : '';
  return { e, t, valid: outreach.validUnsubscribe(e, t) };
}

router.get('/newsletter/unsubscribe', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { e, t, valid } = unsubscribeParams(req.query);
  res.status(valid ? 200 : 400).render('public/unsubscribe', {
    title: 'Unsubscribe', active: null, email: e, token: t, valid, done: false, failed: false,
  });
});

const unsubscribeLimit = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });

router.post('/newsletter/unsubscribe', unsubscribeLimit, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { e, t, valid } = unsubscribeParams(req.body || {});
  const locals = { title: 'Unsubscribe', active: null, email: e, token: t, valid, done: false, failed: false };
  if (!valid) return res.status(400).render('public/unsubscribe', locals);
  try {
    const dbp = getDb();
    if (!dbp) throw new Error('Database unavailable');
    await outreach.unsubscribe(await dbp, e);
    return res.render('public/unsubscribe', { ...locals, done: true });
  } catch (err) {
    console.error('Newsletter unsubscribe failed:', err.message);
    return res.status(503).render('public/unsubscribe', { ...locals, failed: true });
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
    passwordEnabled: require('../lib/password-login').enabled(),
    signupEnabled: require('../lib/password-login').enabled() && require('../lib/password-accounts').signupEnabled(),
  });
});

module.exports = router;
