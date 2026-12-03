// Staff admin portal: Contacts CRM, Donors, Inquiries and Stories.
//
// Rule from the team: CRM records can be added and edited, never deleted.
// There is deliberately no delete route here.
const express = require('express');
const crypto = require('crypto');
const { getDb } = require('../lib/db');
const { averageReportsReceivedPerDay } = require('../lib/field-reports');
const { requirePermission, requireStaff, roleAllows } = require('../lib/admin-access');
const crm = require('../lib/crm');
const inquiries = require('../lib/inquiries');
const extras = require('../lib/crm-extras');
const adminHome = require('../lib/admin-home');
const triage = require('../lib/triage');
const replies = require('../lib/replies');
const storyAssist = require('../lib/story-assist');
const srcaFacts = require('../data/srca-facts');
const ai = require('../lib/ai');
const triageCfg = require('../data/triage-config');
const audit = require('../lib/audit');
const list = require('../lib/list');
const { toCsv } = require('../lib/csv');
const stories = require('../lib/stories');
const photos = require('../lib/photos');

const router = express.Router();

router.use((req, res, next) => {
  res.locals.saved = req.query.saved; // "0" after a form post that couldn't be stored
  res.locals.dbReady = Boolean(getDb());
  next();
});
// Every /admin page needs a signed-in staff member (lib/admin-access.js). Each
// route below then names the permission it needs, e.g. requirePermission(
// 'donors:write'), so the role rules live in one table, not in each route.
router.use(requireStaff);

// Home: what needs attention, and where to go (lib/admin-home.js).
router.get('/', async (req, res, next) => {
  try {
    const role = req.session.user.role;
    const data = await withDb((db) => adminHome.load(db, role), { inquiries: null, followUp: null, reportAverage: null, conflicts: null, signups: null, admin: role === 'admin' });
    res.render('admin/home', { title: 'Home', active: 'home', data, attention: adminHome.attention(data), flash: takeFlash(req) });
  } catch (err) { next(err); }
});

// Admins manage staff access; the mounted route checks that role.
router.use('/staff', require('./staff-access'));
// Admins read the audit log; the mounted route checks that role.
router.use('/audit', require('./audit'));
router.use('/field-conflicts', require('./field-conflicts'));
router.use('/field-events', require('./field-events'));
router.use('/field-approval', require('./field-approval'));

// Site Dev > Website: the public site in edit mode, framed inside the staff
// page so the top bar and sidebar stay in place. Admins only (routes/site-text.js
// only accepts saves from admins).
router.get('/site', (req, res) => {
  if (req.session.user.role !== 'admin') return res.status(403).render('admin/access-denied', { title: 'Access denied', active: null });
  const page = typeof req.query.page === 'string' && /^\/[a-z0-9/-]*$/i.test(req.query.page) ? req.query.page : '/';
  return res.render('admin/site', { title: 'Website', active: 'website', src: `${page}?edit=1` });
});
router.use('/donor-corrections', require('./donor-corrections'));
// Admins manage the weekly newsletter; the mounted route checks that role.
router.use('/newsletter', require('./newsletter'));

// Runs a database read for a page. Without a database (local development)
// the page still renders, empty, with a note.
async function withDb(fn, fallback) {
  const dbp = getDb();
  if (!dbp) return fallback;
  return fn(await dbp);
}

const isAdmin = (req) => Boolean(req.session && req.session.user && req.session.user.role === 'admin');

// A record's change history, from the audit log. Admins only: who did what is
// itself sensitive (see routes/audit.js).
async function historyFor(req, db, targetType, id) {
  return isAdmin(req) ? audit.forTarget(db, targetType, id) : null;
}

// Short confirmation after a save, carried across the redirect.
function flash(req, text) { req.session.flash = text; }
function takeFlash(req) {
  const text = req.session && req.session.flash;
  if (text) delete req.session.flash;
  return text || null;
}

// ---------- Contacts CRM (Beneficiary) ----------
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

router.get('/contacts', requirePermission('contacts:read'), async (req, res, next) => {
  try {
    const filters = crm.parseContactFilters(req.query);
    const [data, reportAverage] = await Promise.all([
      withDb((db) => crm.listContacts(db, filters), {
        contacts: [], villages: [], pager: list.pager(0, 1), stats: { total: 0, seen: 0, unseen: 0, recentEvents: 0 },
      }),
      loadReportAverage(),
    ]);
    res.render('admin/contacts', {
      reportAverage,
      title: 'Beneficiaries', active: 'contacts', ...data, filters, qs: list.makeQs(filters), flash: takeFlash(req),
    });
  } catch (err) { next(err); }
});

function contactFormLocals(mode, record, errors) {
  return {
    title: mode === 'add' ? 'Add beneficiary' : 'Edit beneficiary',
    active: 'contacts', mode, record, errors, eventTypeLabel: crm.eventTypeLabel,
  };
}

router.get('/contacts/new', requirePermission('contacts:write'), (req, res) => {
  res.render('admin/contact-form', contactFormLocals('add', crm.contactForm(null), []));
});

router.get('/contacts/:id', requirePermission('contacts:read'), async (req, res, next) => {
  try {
    const record = await withDb((db) => crm.getContact(db, req.params.id), null);
    const history = record ? await withDb((db) => historyFor(req, db, 'beneficiary', record.id), null) : null;
    res.status(record ? 200 : 404).render('admin/contact', {
      title: record ? record.name || 'Beneficiary' : 'Beneficiary', active: 'contacts', record, history, eventTypeLabel: crm.eventTypeLabel, flash: takeFlash(req),
    });
  } catch (err) { next(err); }
});

router.get('/contacts/:id/edit', requirePermission('contacts:write'), async (req, res, next) => {
  try {
    const record = await withDb((db) => crm.getContact(db, req.params.id), null);
    res.status(record ? 200 : 404).render('admin/contact-form', contactFormLocals('edit', record, []));
  } catch (err) { next(err); }
});

// One handler for add (POST /contacts) and edit (POST /contacts/:id). Validate on
// the server, and on errors show the form again with what the person typed.
// After saving, redirect (303) so refreshing the page doesn't post it twice.
router.post(['/contacts', '/contacts/:id'], requirePermission('contacts:write'), async (req, res, next) => {
  const editing = Boolean(req.params.id);
  const { values, errors } = crm.validateContact(req.body);
  const dbp = getDb();
  if (!dbp) errors.push('No database is connected, so this beneficiary can\'t be saved.');
  if (errors.length) {
    const record = { ...values, id: editing ? req.params.id : null, events: [] };
    return res.status(400).render('admin/contact-form', contactFormLocals(editing ? 'edit' : 'add', record, errors));
  }
  try {
    const db = await dbp;
    let id = req.params.id;
    if (editing) {
      if (!/^\d{1,9}$/.test(req.params.id) || !(await crm.updateContact(db, req, Number(req.params.id), values))) {
        return res.status(404).render('admin/contact-form', contactFormLocals('edit', null, []));
      }
    } else {
      id = await crm.createContact(db, req, values);
    }
    res.redirect(303, `/admin/contacts/${id}`);
  } catch (err) { next(err); }
});

// ---------- Donors (follow-up CRM) ----------
router.get('/donors', requirePermission('donors:read'), async (req, res, next) => {
  try {
    const filters = crm.parseDonorFilters(req.query);
    const data = await withDb((db) => crm.listDonors(db, filters), {
      donors: [], countries: [], pager: list.pager(0, 1),
      counts: { all: 0, followUp: 0, newsletter: 0 }, stats: { donors: 0, total: 0, thisYear: 0, followUp: 0 },
    });
    res.render('admin/donors', {
      title: 'Donors', active: 'donors', filters, qs: list.makeQs(filters), donorTypes: crm.DONOR_TYPES,
      followUpDays: crm.FOLLOW_UP_DAYS, canExport: isAdmin(req), ...data, flash: takeFlash(req),
    });
  } catch (err) { next(err); }
});

// CSV of the donors matching the current filters. Admins only (the file holds
// donors' personal details), and it is written to the audit log first: if that
// can't be recorded, nothing is exported.
router.get('/donors/export.csv', requirePermission('donors:export'), async (req, res, next) => {
  try {
    const dbp = getDb();
    if (!dbp) return res.redirect(303, '/admin/donors');
    const db = await dbp;
    const filters = crm.parseDonorFilters(req.query);
    const rows = await crm.exportDonors(db, filters);
    const used = ['type', 'country', 'newsletter'].filter((k) => filters[k] && !(k === 'view' && filters.view === 'all'));
    await audit.record(db, req, {
      action: 'donor.exported', targetType: 'donor', targetId: null,
      message: `Exported ${rows.length} donors to CSV${filters.q ? ' (searched)' : ''}${used.length ? ` (filters: ${used.join(', ')})` : ''}`,
    });
    const money = (n) => Number(n || 0).toFixed(2);
    const csv = toCsv(rows, [
      { header: 'Name', value: (d) => d.name },
      { header: 'Organization', value: (d) => d.organization },
      { header: 'Role', value: (d) => d.role },
      { header: 'Type', value: (d) => d.typeLabel },
      { header: 'Email', value: (d) => d.email },
      { header: 'Phone', value: (d) => d.phone },
      { header: 'Country', value: (d) => d.country },
      { header: 'Newsletter', value: (d) => (d.newsletter ? 'Yes' : 'No') },
      { header: 'Total given (USD)', value: (d) => money(d.given) },
      { header: 'Gifts', value: (d) => d.gifts },
      { header: 'Last gift', value: (d) => d.lastGift },
      { header: 'Needs follow-up', value: (d) => (d.needsFollowUp ? 'Yes' : 'No') },
    ]);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="srca-donors-${crm.honiaraToday()}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.send(csv);
  } catch (err) { next(err); }
});

function donorFormLocals(mode, record, errors) {
  return {
    title: mode === 'add' ? 'Add donor' : 'Edit donor',
    active: 'donors', mode, record, errors, donorTypes: crm.DONOR_TYPES, followUpDays: crm.FOLLOW_UP_DAYS,
  };
}

// "Add as donor" on an inquiry opens this form already filled in from it.
router.get('/donors/new', requirePermission('donors:write'), async (req, res, next) => {
  try {
    const record = crm.donorForm(null);
    const from = String(req.query.fromInquiry || '');
    if (/^\d{1,9}$/.test(from) && roleAllows(req.staffAccount.role, 'inquiries:read')) {
      const inq = await withDb((db) => inquiries.getInquiry(db, from), null);
      if (inq) {
        const { first, last } = inquiries.splitName(inq.name);
        Object.assign(record, {
          firstName: first || '', lastName: last || '', email: inq.email || '', phone: inq.phone || '',
          organization: inq.organization || '', newsletter: Boolean(inq.newsletter && inq.email),
        });
      }
    }
    res.render('admin/donor-form', donorFormLocals('add', record, []));
  } catch (err) { next(err); }
});

async function renderDonor(req, res, status, extra = {}) {
  const record = await withDb((db) => crm.getDonor(db, req.params.id), null);
  const history = record ? await withDb((db) => historyFor(req, db, 'donor', record.id), null) : null;
  const extrasData = record ? await withDb((db) => extras.list(db, 'donors', record.id), { notes: [], contacts: [] }) : { notes: [], contacts: [] };
  res.status(record ? status : 404).render('admin/donor', {
    title: record ? record.name || record.organization || 'Donor' : 'Donor', active: 'donors', record, history,
    extras: extrasData, extraErrors: [], extraValues: {},
    followUpDays: crm.FOLLOW_UP_DAYS, today: crm.honiaraToday(), flash: takeFlash(req),
    giftErrors: [], giftValues: { date: crm.honiaraToday(), amount: '', note: '' }, ...extra,
  });
}

router.get('/donors/:id', requirePermission('donors:read'), async (req, res, next) => {
  try { await renderDonor(req, res, 200); } catch (err) { next(err); }
});

// Record a gift. Gifts are added, never edited or deleted (see lib/crm.js).
router.post('/donors/:id/gifts', requirePermission('donors:write'), async (req, res, next) => {
  try {
    const { values, errors } = crm.validateGift(req.body);
    const dbp = getDb();
    if (!dbp) errors.push('No database is connected, so this gift can\'t be saved.');
    if (!/^\d{1,9}$/.test(req.params.id)) return renderDonor(req, res, 404);
    if (errors.length) return renderDonor(req, res, 400, { giftErrors: errors, giftValues: values });
    if (!(await crm.recordGift(await dbp, req, Number(req.params.id), values))) return renderDonor(req, res, 404);
    flash(req, `Gift of ${Number(values.amount).toLocaleString('en-US', { style: 'currency', currency: 'USD' })} recorded.`);
    res.redirect(303, `/admin/donors/${req.params.id}`);
  } catch (err) { next(err); }
});

// Notes and extra contacts on a donor or an inquiry. Add-only (lib/crm-extras.js).
// On a validation error the page is shown again with the entered values.
function extrasRoutes(subject, permission, renderPage) {
  const add = (kind, validate, save, done) => async (req, res, next) => {
    try {
      if (!/^\d{1,9}$/.test(req.params.id)) return renderPage(req, res, 404);
      const { values, errors } = validate(req.body);
      const dbp = getDb();
      if (!dbp) errors.push('No database is connected, so this can\'t be saved.');
      if (errors.length) return renderPage(req, res, 400, { extraErrors: errors, extraValues: { kind, ...values } });
      if (!(await save(await dbp, req, subject, Number(req.params.id), values))) return renderPage(req, res, 404);
      flash(req, done);
      res.redirect(303, `/admin/${subject}/${req.params.id}`);
    } catch (err) { next(err); }
  };
  router.post(`/${subject}/:id/notes`, requirePermission(permission), add('note', extras.validateNote, extras.addNote, 'Note saved.'));
  router.post(`/${subject}/:id/contacts`, requirePermission(permission), add('contact', extras.validateExtraContact, extras.addContact, 'Contact added.'));
}
extrasRoutes('donors', 'donors:write', (req, res, status, extra) => renderDonor(req, res, status, extra));

router.get('/donors/:id/edit', requirePermission('donors:write'), async (req, res, next) => {
  try {
    const record = await withDb((db) => crm.getDonor(db, req.params.id), null);
    res.status(record ? 200 : 404).render('admin/donor-form', donorFormLocals('edit', record, []));
  } catch (err) { next(err); }
});

// Remove a donor from the CRM list. Soft: the row and gifts stay (lib/crm.js).
router.post('/donors/:id/remove', requirePermission('donors:write'), async (req, res, next) => {
  try {
    const dbp = getDb();
    if (!dbp || !/^\d{1,9}$/.test(req.params.id)) return res.redirect(303, '/admin/donors');
    const ok = await crm.removeDonor(await dbp, req, Number(req.params.id));
    flash(req, ok ? 'Donor removed.' : 'That donor no longer exists.');
    res.redirect(303, '/admin/donors');
  } catch (err) { next(err); }
});

// Add or edit a donor; same pattern as contacts above.
router.post(['/donors', '/donors/:id'], requirePermission('donors:write'), async (req, res, next) => {
  const editing = Boolean(req.params.id);
  const { values, errors } = crm.validateDonor(req.body);
  const dbp = getDb();
  if (!dbp) errors.push('No database is connected, so this donor can\'t be saved.');
  if (errors.length) {
    let record = { ...values, id: editing ? req.params.id : null };
    // Keep the giving history on screen while they fix the form.
    if (editing && dbp) {
      const saved = await crm.getDonor(await dbp, req.params.id).catch(() => null);
      if (saved) record = { ...saved, ...values, id: saved.id };
    }
    return res.status(400).render('admin/donor-form', donorFormLocals(editing ? 'edit' : 'add', record, errors));
  }
  try {
    const db = await dbp;
    let id = req.params.id;
    if (editing) {
      if (!/^\d{1,9}$/.test(req.params.id) || !(await crm.updateDonor(db, req, Number(req.params.id), values))) {
        return res.status(404).render('admin/donor-form', donorFormLocals('edit', null, []));
      }
    } else {
      id = await crm.createDonor(db, req, values);
    }
    res.redirect(303, `/admin/donors/${id}`);
  } catch (err) { next(err); }
});

// ---------- Inquiries (from the Get involved form) ----------
// The CRM board: one column per stage, cards show name and type. A card opens
// a window (public/js/crm-board.js) that loads /inquiries/:id/card.
router.get('/inquiries', requirePermission('inquiries:read'), async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    const filters = inquiries.parseFilters(req.query);
    const columns = await withDb((db) => inquiries.board(db, filters), inquiries.STATUSES.map((st) => ({ ...st, cards: [], total: 0 })));
    if (!req.session.inquiryStatusToken) req.session.inquiryStatusToken = crypto.randomBytes(32).toString('hex');
    res.render('admin/inquiries', {
      title: 'Inquiries', active: 'inquiries', filters, interests: inquiries.INTEREST_LABELS, columns,
      methods: inquiries.CONTACT_METHODS, statuses: inquiries.STATUSES, token: req.session.inquiryStatusToken,
      isAdmin: isAdmin(req), flash: takeFlash(req),
    });
  } catch (err) { next(err); }
});

// Data for the card window: the inquiry and its contact log.
router.get('/inquiries/:id/card', requirePermission('inquiries:read'), async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    const dbp = getDb();
    if (!dbp) return res.status(503).json({ error: 'The database is unavailable.' });
    const data = await inquiries.detail(await dbp, req.params.id);
    if (!data) return res.status(404).json({ error: 'This inquiry no longer exists.' });
    const i = data.inquiry;
    return res.json({
      id: i.id, name: i.name, email: i.email, phone: i.phone, organization: i.organization, message: i.message,
      type: i.interestLabel, date: i.date, status: i.status, statusLabel: i.statusLabel, newsletter: i.newsletter,
      donorId: i.donorId, log: data.log,
    });
  } catch (err) { next(err); }
});

// Log a call or email. JSON from the card window; the session token is the CSRF check.
router.post('/inquiries/:id/log', requirePermission('inquiries:write'), async (req, res, next) => {
  try {
    if (!req.session.inquiryStatusToken || req.body.token !== req.session.inquiryStatusToken) return res.status(403).json({ error: 'Your session has expired. Reload the page.' });
    if (!/^\d{1,9}$/.test(req.params.id)) return res.status(404).json({ error: 'Inquiry not found.' });
    const { values, errors } = inquiries.validateContact(req.body);
    if (errors.length) return res.status(400).json({ error: errors[0] });
    const dbp = getDb();
    if (!dbp) return res.status(503).json({ error: 'The database is unavailable.' });
    if (!(await inquiries.addContact(await dbp, req, Number(req.params.id), values))) return res.status(404).json({ error: 'This inquiry no longer exists.' });
    return res.json({ ok: true });
  } catch (err) { next(err); }
});

// Admins convert a Contract signed inquiry into a donor record.
router.post('/inquiries/:id/convert', requirePermission('donors:write'), async (req, res, next) => {
  try {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Only an admin can convert an inquiry to a donor.' });
    if (!req.session.inquiryStatusToken || req.body.token !== req.session.inquiryStatusToken) return res.status(403).json({ error: 'Your session has expired. Reload the page.' });
    if (!/^\d{1,9}$/.test(req.params.id)) return res.status(404).json({ error: 'Inquiry not found.' });
    const dbp = getDb();
    if (!dbp) return res.status(503).json({ error: 'The database is unavailable.' });
    const r = await inquiries.convertToDonor(await dbp, req, Number(req.params.id));
    if (!r.ok) return res.status(r.reason === 'missing' ? 404 : 409).json({ error: r.reason === 'missing' ? 'This inquiry no longer exists.' : 'Move the inquiry to Contract signed first.' });
    return res.json({ ok: true, donorId: r.donorId });
  } catch (err) { next(err); }
});

async function renderInquiry(req, res, status, extra = {}) {
  {
    const inquiry = await withDb((db) => inquiries.getInquiry(db, req.params.id), null);
    const history = inquiry ? await withDb((db) => historyFor(req, db, 'inquiry', inquiry.id), null) : null;
    const replyData = inquiry ? await withDb((db) => replies.getReplies(db, inquiry.id, inquiry), { draft: null, approved: [] }) : { draft: null, approved: [] };
    const availability = inquiry ? await ai.availability() : { ok: false, reason: 'disabled' };
    if (inquiry && !req.session.inquiryStatusToken) req.session.inquiryStatusToken = crypto.randomBytes(32).toString('hex');
    const extrasData = inquiry ? await withDb((db) => extras.list(db, 'inquiries', inquiry.id), { notes: [], contacts: [] }) : { notes: [], contacts: [] };
    res.status(inquiry ? status : 404).render('admin/inquiry', {
      extras: extrasData, extraErrors: [], extraValues: {}, replyFormErrors: [], replyFormValues: null, ...extra,
      title: 'Inquiry', active: 'inquiries', inquiry, history, replyData, contactEmail: srcaFacts.CONTACT_EMAIL, statuses: inquiries.STATUSES,
      overdueDays: inquiries.OVERDUE_DAYS, triageCfg, aiEnabled: availability.ok, aiReason: availability.reason, statusToken: req.session.inquiryStatusToken, explain: triage.explain, replyExplain: replies.explain, flash: takeFlash(req),
    });
  }
}
router.get('/inquiries/:id', requirePermission('inquiries:read'), async (req, res, next) => {
  try { await renderInquiry(req, res, 200); } catch (err) { next(err); }
});
extrasRoutes('inquiries', 'inquiries:write', (req, res, status, extra) => renderInquiry(req, res, status, extra));

// Ask the AI to sort this inquiry again (after a failure, or if staff want a
// fresh look). It only ever suggests: nothing changes until staff confirm.
router.post('/inquiries/:id/triage', requirePermission('inquiries:write'), async (req, res, next) => {
  try {
    const dbp = getDb();
    const id = req.params.id;
    if (!dbp || !/^\d{1,9}$/.test(id)) return res.redirect(303, '/admin/inquiries');
    const availability = await ai.availability();
    if (!availability.ok) {
      flash(req, availability.reason === 'disabled' ? 'AI is unavailable. Choose the details by hand.' : triage.explain(availability.reason));
      return res.redirect(303, `/admin/inquiries/${id}`);
    }
    const result = await triage.runTriage(await dbp, Number(id), { force: true });
    flash(req, result.ok ? 'The AI has made a new suggestion. Check it before you confirm.' : triage.explain(result.reason));
    res.redirect(303, `/admin/inquiries/${id}`);
  } catch (err) { next(err); }
});

// Staff confirm or change the AI's suggestion (this is the human approval).
router.post('/inquiries/:id/triage/confirm', requirePermission('inquiries:write'), async (req, res, next) => {
  try {
    const dbp = getDb();
    const id = req.params.id;
    if (!dbp || !/^\d{1,9}$/.test(id)) return res.redirect(303, '/admin/inquiries');
    const { values, errors } = triage.validateConfirm(req.body);
    if (errors.length) {
      flash(req, errors[0]);
      return res.redirect(303, `/admin/inquiries/${id}`);
    }
    if (!(await triage.confirmTriage(await dbp, req, Number(id), values))) return res.redirect(303, '/admin/inquiries');
    flash(req, values.isSpam ? 'Marked as spam and closed.' : 'Message details saved.');
    res.redirect(303, values.isSpam ? '/admin/inquiries' : `/admin/inquiries/${id}`);
  } catch (err) { next(err); }
});

// ---- Reply drafts (nothing is sent; see lib/replies.js) ----
// Each step is a plain form post, so it all works without JavaScript.
function replyRoute(handler) {
  return async (req, res, next) => {
    try {
      const dbp = getDb();
      const id = req.params.id;
      if (!dbp || !/^\d{1,9}$/.test(id)) return res.redirect(303, '/admin/inquiries');
      const message = await handler(await dbp, Number(id), req);
      if (message && message.validation) {
        return renderInquiry(req, res, 400, {
          replyFormErrors: message.validation.errors,
          replyFormValues: message.validation.values,
        });
      }
      if (message) flash(req, message);
      res.redirect(303, `/admin/inquiries/${id}#reply-h`);
    } catch (err) { next(err); }
  };
}

router.post('/inquiries/:id/reply/draft', requirePermission('inquiries:write'), replyRoute(async (db, id, req) => {
  if (req.body.mode === 'blank') return (await replies.startBlank(db, req, id)) ? 'Started a reply. Write it, then approve it.' : 'That inquiry no longer exists.';
  const availability = await ai.availability();
  if (!availability.ok) return replies.explain(availability.reason);
  const r = await replies.draftWithAi(db, req, id);
  if (!r.ok) return replies.explain(r.reason);
  return r.needsStaff.length ? 'The AI drafted a reply. Check it carefully: it flagged questions it could not answer.' : 'The AI drafted a reply. Read it and edit it before you approve.';
}));

router.post('/inquiries/:id/reply/save', requirePermission('inquiries:write'), replyRoute(async (db, id, req) => {
  const validation = replies.validateText(req.body);
  if (validation.errors.length) return { validation };
  return (await replies.saveDraft(db, req, id, validation.values)) ? 'Draft saved.' : 'There is no draft to save.';
}));

router.post('/inquiries/:id/reply/approve', requirePermission('inquiries:write'), replyRoute(async (db, id, req) => {
  const validation = replies.validateText(req.body);
  if (validation.errors.length) return { validation };
  const { values } = validation;
  // Keep the person's edits even if approval is refused, so nothing they typed is lost.
  await replies.saveDraft(db, req, id, values);
  const r = await replies.approveDraft(db, req, id, values);
  return r.ok ? 'Reply approved. It has not been sent: copy it into your email.' : r.error;
}));

// Change an inquiry's pipeline status. Works as a normal form post or, with
// JavaScript, as a JSON request from the inquiry page (public/js/inquiry-status.js).
// The session token is the CSRF check.
router.post('/inquiries/:id/status', requirePermission('inquiries:write'), async (req, res, next) => {
  const wantsJson = req.get('Accept') === 'application/json';
  const fail = (code, message) => {
    if (wantsJson) return res.status(code).json({ error: message });
    return res.status(code).send(message);
  };
  try {
    const id = req.params.id;
    const status = typeof req.body.status === 'string' ? req.body.status : '';
    if (!req.session.inquiryStatusToken || req.body.token !== req.session.inquiryStatusToken) return fail(403, 'Your session has expired. Reload this page and try again.');
    if (!/^\d{1,9}$/.test(id) || !inquiries.STATUSES.some((s) => s.value === status)) return fail(400, 'Invalid inquiry or status.');
    const dbp = getDb();
    if (!dbp) return fail(503, 'The database is unavailable. Try again.');
    if (!(await inquiries.setStatus(await dbp, req, Number(id), status))) return fail(404, 'This inquiry no longer exists.');
    if (wantsJson) return res.json({ status });
    res.redirect(303, status === 'not_interested' ? '/admin/inquiries' : `/admin/inquiries/${id}`);
  } catch (err) {
    if (wantsJson) return fail(500, 'Status could not be saved. Try again.');
    next(err);
  }
});

// ---------- Stories ----------
router.get(/^\/blog(\/.*)?$/, requirePermission('stories:read'), (req, res) => res.redirect(301, '/admin/editor' + (req.params[0] || '')));

router.get('/editor', requirePermission('stories:read'), async (req, res, next) => {
  try {
    const db = await getDb();
    const posts = db ? await stories.list(db) : [];
    const aiDrafts = db ? await storyAssist.listDrafts(db) : [];
    const aiStatus = await ai.availability();
    res.render('admin/editor', { title: 'Stories', active: 'editor', posts, aiDrafts, unavailable: !db, aiStatus });
  } catch (err) { next(err); }
});

// ---- AI story assistant (lib/story-assist.js). These routes sit before the
// generic /editor/:id routes below so "assist" is never read as a story id.
router.get('/editor/assist', requirePermission('stories:write'), async (req, res, next) => {
  try {
    const aiStatus = await ai.availability();
    res.status(aiStatus.ok ? 200 : 503).render('admin/story-assist', { title: 'Draft a story with AI', active: 'editor', values: { notes: '', pillar: '' }, errors: aiStatus.ok ? [] : [storyAssist.explain(aiStatus.reason)], possibleNames: [], pillars: stories.PILLARS, aiEnabled: aiStatus.ok, explain: storyAssist.explain, limits: { min: storyAssist.MIN_NOTES, max: storyAssist.MAX_NOTES } });
  } catch (err) { next(err); }
});

router.post('/editor/assist', requirePermission('stories:write'), async (req, res, next) => {
  try {
    const { values, errors, possibleNames } = storyAssist.checkNotes(req.body);
    const aiStatus = await ai.availability();
    const render = (status) => res.status(status).render('admin/story-assist', { title: 'Draft a story with AI', active: 'editor', values, errors, possibleNames, pillars: stories.PILLARS, aiEnabled: aiStatus.ok, explain: storyAssist.explain, limits: { min: storyAssist.MIN_NOTES, max: storyAssist.MAX_NOTES } });
    if (!aiStatus.ok) { errors.push(storyAssist.explain(aiStatus.reason)); return render(503); }
    if (errors.length) return render(400);
    const db = await getDb();
    if (!db) { errors.push('Stories are unavailable because the database is not configured.'); return render(503); }
    const r = await storyAssist.generate(db, req, values);
    if (!r.ok) { errors.push(storyAssist.explain(r.reason)); return render(503); }
    res.redirect(303, `/admin/editor/assist/${r.id}`);
  } catch (err) { next(err); }
});

router.get('/editor/assist/:id', requirePermission('stories:write'), async (req, res, next) => {
  try {
    const db = await getDb();
    const draft = db ? await storyAssist.getDraft(db, req.params.id) : null;
    if (!draft) return res.status(404).render('admin/not-found', { title: 'Page not found', active: 'editor' });
    res.render('admin/story-draft', { title: 'AI story draft', active: 'editor', draft, warnings: storyAssist.warningsFor(draft) });
  } catch (err) { next(err); }
});

router.post('/editor/assist/:id/discard', requirePermission('stories:write'), async (req, res, next) => {
  try {
    const db = await getDb();
    if (db && /^\d{1,9}$/.test(req.params.id)) await storyAssist.discard(db, req, Number(req.params.id));
    res.redirect(303, '/admin/editor');
  } catch (err) { next(err); }
});

router.get('/editor/new', requirePermission('stories:write'), async (req, res, next) => {
  try {
    let post = {};
    let aiDraft = null;
    if (req.query.draft) {
      const db = await getDb();
      const d = db ? await storyAssist.getDraft(db, req.query.draft) : null;
      if (d && d.status === 'draft') {
        aiDraft = { ...d, warnings: storyAssist.warningsFor(d) };
        post = { title: d.title, pillar: d.pillar, summary: d.summary, body: d.body };
      }
    }
    res.render('admin/editor-story', { title: 'New story', active: 'editor', post, pillars: stories.PILLARS, errors: [], aiDraft });
  } catch (err) { next(err); }
});

router.get('/editor/:id/edit', requirePermission('stories:write'), async (req, res, next) => {
  try {
    const db = await getDb();
    if (!db) return res.status(503).render('admin/editor-story', { title: 'Edit story', active: 'editor', post: {}, pillars: stories.PILLARS, errors: ['Stories are unavailable because the database is not configured.'] });
    const post = await stories.find(db, req.params.id);
    if (!post) return res.status(404).render('admin/not-found', { title: 'Page not found', active: 'editor' });
    res.render('admin/editor-story', { title: 'Edit story', active: 'editor', post, pillars: stories.PILLARS, errors: [] });
  } catch (err) { next(err); }
});
// Unpublish a live story, or delete a draft. Needs a ticked confirmation, and the
// change and its audit record are saved in one transaction.
router.post('/editor/:id/:action(unpublish|delete)', requirePermission('stories:write'), async (req, res, next) => {
  try {
    const db = await getDb();
    if (!db) return res.status(503).render('admin/not-found', { title: 'Stories unavailable', active: 'editor' });
    const post = await stories.find(db, req.params.id);
    if (!post) return res.status(404).render('admin/not-found', { title: 'Page not found', active: 'editor' });
    const deleting = req.params.action === 'delete';
    const render = (status, error) => res.status(status).render('admin/editor-story', {
      title: 'Edit story', active: 'editor', post, pillars: stories.PILLARS, errors: [error],
    });
    if (req.body.confirm !== 'yes') return render(400, 'Confirm this action before continuing.');
    if (post.status !== (deleting ? 'draft' : 'published')) return render(409, deleting ? 'Only a draft can be deleted.' : 'Only a published story can be unpublished.');
    const changed = await db.transaction(async (trx) => {
      const result = await (deleting ? stories.deleteDraft(trx, post.id) : stories.unpublish(trx, post.id));
      if (result) await audit.record(trx, req, { action: deleting ? 'story.delete_draft' : 'story.unpublish', targetType: 'story', targetId: post.id });
      return result;
    });
    if (!changed) return render(409, 'This story changed. Reload the page and try again.');
    return res.redirect(303, '/admin/editor');
  } catch (err) { next(err); }
});


// Save a story. One form, several buttons (req.body.action):
//   draft    save without consent details (they're kept from the saved story)
//   publish  check everything except consent, then show the confirmation page
//   confirm  the confirmation page: consent must now be complete; then publish
//   edit     go back from the confirmation page to the editor
// A story that started as an AI draft also needs the editor to tick that they
// checked every fact (lib/story-assist.js), because a person approves all AI text.
router.post(['/editor', '/editor/:id'], requirePermission('stories:write'), async (req, res, next) => {
  const body = req.body || {};
  const post = stories.values(body);
  post.id = req.params.id;
  if (body.removePhoto === 'yes') post.photoId = '';
  post.aiChecked = body.aiChecked;
  const draft = body.action === 'draft';
  const confirming = body.action === 'confirm';
  const editing = body.action === 'edit';
  const consentKeys = ['consentName', 'consentDate', 'child', 'guardianName', 'guardianDate', 'consentConfirmed'];
  const errors = [];
  const formFields = ['title', 'pillar', 'summary', 'body', 'consentName', 'consentDate', 'child', 'guardianName', 'guardianDate', 'consentConfirmed', 'photoId', 'draftId', 'aiChecked', 'removePhoto', 'action'];
  if (formFields.some((key) => body[key] !== undefined && typeof body[key] !== 'string')) errors.push('Check the story fields and try again.');
  if (body.action !== undefined && !['draft', 'publish', 'confirm', 'edit'].includes(body.action)) errors.push('Choose a valid story action.');
  if (body.draftId !== undefined && !/^\d{1,9}$/.test(body.draftId)) errors.push('This AI draft is invalid. Start again from "Draft with AI".');
  if (['removePhoto', 'aiChecked', 'consentConfirmed'].some((key) => body[key] !== undefined && !['', 'yes'].includes(body[key]))) errors.push('Check the story confirmation fields and try again.');
  const draftId = typeof body.draftId === 'string' && /^\d{1,9}$/.test(body.draftId) ? Number(body.draftId) : null;
  let aiDraft = null;
  const renderEditor = (status) => res.status(status).render('admin/editor-story', {
    title: post.id ? 'Edit story' : 'New story', active: 'editor', post, pillars: stories.PILLARS, errors, aiDraft,
  });
  const renderConfirmation = (status) => res.status(status).render('admin/editor-story-publish', {
    title: 'Confirm publication', active: 'editor', post, errors, aiDraft, today: stories.today(),
  });
  const render = (status) => confirming ? renderConfirmation(status) : renderEditor(status);
  try {
    const db = await getDb();
    if (!db) {
      errors.push('Stories are unavailable because the database is not configured. Your story has not been published.');
      return render(503);
    }
    if (draftId) {
      const d = await storyAssist.getDraft(db, draftId);
      if (!d || d.status !== 'draft') errors.push('This AI draft has already been used or discarded. Start again from "Draft with AI".');
      else aiDraft = { ...d, warnings: storyAssist.warningsFor(d) };
      if (draft) errors.push('Publish this AI draft from the review screen.');
      else if (!editing && body.aiChecked !== 'yes') errors.push('Confirm that you checked every fact in this story against your notes.');
    }
    if (post.id) {
      const existing = await stories.find(db, post.id);
      if (!existing) return res.status(404).render('admin/not-found', { title: 'Page not found', active: 'editor' });
      post.status = existing.status;
      if (draft) consentKeys.forEach((key) => { post[key] = existing[key] || ''; });
      if (existing.status === 'withdrawn' || (draft && existing.status !== 'draft')) {
        errors.push('This story cannot be saved as a draft. Reload the page and try again.');
        return render(409);
      }
    } else if (draft) {
      consentKeys.forEach((key) => { post[key] = ''; });
    }
    if (editing) return renderEditor(200);
    const validationPost = confirming ? post : { ...post, consentName: ' ', consentDate: '', child: '', guardianName: '', guardianDate: '', consentConfirmed: '' };
    if (!draft && !confirming) Object.assign(validationPost, { consentName: 'Pending', consentDate: stories.today(), child: 'no', consentConfirmed: 'yes' });
    errors.push(...stories.validate(validationPost, draft));
    if (errors.length) return render(400);
    if (post.photoId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(post.photoId)) {
      errors.push('Choose an approved photo with permission to publish, or remove the photo.');
      return render(400);
    }
    if (!draft && post.photoId && !(await photos.isUsable(db, post.photoId))) {
      errors.push('Choose an approved photo with permission to publish, or remove the photo.');
      return render(400);
    }
    if (!draft && !confirming) return renderConfirmation(200);
    const id = await db.transaction(async (trx) => {
      const saved = draft ? await stories.save(trx, post, true) : await stories.publish(trx, post);
      if (!saved) return null;
      await audit.record(trx, req, { action: draft ? 'story.save_draft' : 'story.publish', targetType: 'story', targetId: saved });
      if (draftId && !(await storyAssist.markPublished(trx, req, draftId, saved, post))) throw new Error('AI draft was no longer available');
      return saved;
    });
    if (!id) { errors.push('This story changed. Reload the page and try again.'); return render(409); }
    res.redirect('/admin/editor');
  } catch (err) {
    console.error('Could not save story:', err.message);
    errors.push('The story could not be saved. Your entries are still below; please try again.');
    return render(503);
  }
});

// Unknown /admin/... addresses. Without this they fall through to the public
// 404 page, which has no admin menu, so the tabs (including the admin-only
// ones) seemed to vanish. Only signed-in staff reach this router, so nothing
// about the portal is revealed to anonymous visitors.
router.use((req, res) => {
  res.status(404).render('admin/not-found', { title: 'Page not found', active: null });
});

module.exports = router;
