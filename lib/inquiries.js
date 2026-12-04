// Inquiries from the public Get involved form (table Inquiry).
// The website saves them; staff read them in the admin portal and mark each
// one through the pipeline below. Inquiries are never deleted.
const { createHash } = require('crypto');
const audit = require('./audit');
const list = require('./list');
const cfg = require('../data/triage-config');

// The CRM board's columns, in order. 'new' is shown as Uncontacted.
// Contract signed is the hand-off: an admin converts the inquiry to a donor.
const STATUSES = [
  { value: 'new', label: 'Uncontacted' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'call_scheduled', label: 'Call scheduled' },
  { value: 'nurture', label: 'Nurture' },
  { value: 'contract_signed', label: 'Contract signed' },
  { value: 'not_interested', label: 'Not interested' },
];
const CONTACT_METHODS = { call: 'Call', email: 'Email', other: 'Other' };
// Cards per column on the board (newest first).
const BOARD_LIMIT = 200;
// What the message is about. The form no longer asks, so this comes from the
// AI's suggestion until staff confirm it (see lib/triage.js). Older inquiries
// still carry the interest the visitor picked.
const INTEREST_LABELS = { volunteer: 'Volunteer', donate: 'Donate', university: 'University', partner: 'Partner', other: 'Other' };
const TRIAGE_FILTERS = ['check', 'spam'];
// Staff's confirmed type wins, then the AI's suggestion, then the visitor's own choice.
const TYPE_SQL = 'coalesce(inquirytype, inquiryaitype, inquiryinterest)';
// A new inquiry still unanswered after this many BUSINESS days (Mon-Fri) is
// flagged overdue, as the brief asks. Weekends don't count, so a message sent
// on Friday isn't overdue by Monday.
const OVERDUE_DAYS = 5;
const VIEWS = [...STATUSES.map((s) => s.value), 'all'];
const AGES = ['overdue', 'week', 'month'];
const SORTS = ['oldest'];
// Whole days since the form was sent, on SRCA's own calendar (Honiara).
const AGE_SQL = "((now() at time zone 'Pacific/Guadalcanal')::date - inquirydate)";
// Weekdays after the day the form was sent, up to today (Honiara). Public
// holidays aren't excluded: SRCA hasn't given us a holiday calendar.
function businessAgeSql(dateSql) {
  return `(select count(*)::int from generate_series((${dateSql}) + 1, (now() at time zone 'Pacific/Guadalcanal')::date, interval '1 day') as d where extract(isodow from d) < 6)`;
}
const BUSINESS_AGE_SQL = businessAgeSql('inquirydate');

// The form asks for one name; the table keeps first and last separately.
function splitName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first: null, last: null };
  return { first: parts[0], last: parts.slice(1).join(' ') || null };
}

/** Save a validated form submission. `values` comes from routes/public.js. */
// `out` (optional) receives { id } for a newly saved inquiry, so callers that
// need the id (AI triage) can get it while the return value stays 'saved' or 'duplicate'.
async function saveInquiry(db, values, out) {
  const { sourcePage, ...answers } = values;
  const form = JSON.stringify(answers);
  const fingerprint = createHash('sha256').update(form).digest('hex');
  const { first, last } = splitName(values.name);
  const rows = await db('inquiry').insert({
    inquiryemail: values.email,
    inquirymessage: values.message,
    inquirydate: db.raw("(now() at time zone 'Pacific/Guadalcanal')::date"),
    inquiryfirstname: first,
    inquirylastname: last,
    inquiryphone: values.phone,
    inquiryinterest: values.interest,
    inquiryorgtype: values.orgType,
    inquiryorganization: values.organization,
    inquirynewsletteroptin: values.newsletter,
    inquirycontactconsent: values.consent,
    inquiryreceivedat: db.fn.now(),
    inquirysourcepage: sourcePage,
    inquiryform: form,
    inquiryfingerprint: fingerprint,
  }).onConflict('inquiryfingerprint').ignore().returning('inquiryid');
  if (rows.length) {
    if (out) out.id = rows[0].inquiryid;
    return 'saved';
  }
  const existing = await db('inquiry').where({ inquiryfingerprint: fingerprint })
    .whereRaw('inquiryform = ?::jsonb', [form]).first('inquiryid');
  if (existing) return 'duplicate';
  throw new Error('Inquiry fingerprint collision');
}

// The triage block: what the AI suggested, what staff confirmed, and which of
// the two the page should treat as current.
function triageOf(r) {
  const confirmed = r.inquirytriagedat ? {
    type: r.inquirytype, pillar: r.inquirypillar, isSpam: r.inquiryisspam === true,
    at: r.inquirytriagedat, byName: r.triagedbyname || null,
  } : null;
  const ai = {
    status: r.inquiryaistatus || null, error: r.inquiryaierror || null, at: r.inquiryaiat,
    type: r.inquiryaitype, pillar: r.inquiryaipillar, spam: r.inquiryaispam, summary: r.inquiryaisummary,
  };
  const type = (confirmed && confirmed.type) || (ai.status === 'done' && ai.type) || r.inquiryinterest || null;
  const pillar = (confirmed && confirmed.pillar) || (ai.status === 'done' && ai.pillar) || null;
  return {
    ai, confirmed, type, pillar,
    typeLabel: INTEREST_LABELS[type] || null,
    pillarLabel: cfg.labelOf(cfg.PILLARS, pillar),
    typeIsAi: !confirmed && ai.status === 'done' && Boolean(ai.type),
    // "Likely spam" is the AI's call until a person decides.
    spamLikely: confirmed ? confirmed.isSpam : ai.status === 'done' && ai.spam === 'high',
    needsCheck: !confirmed && ai.status === 'done',
  };
}

function shape(r) {
  const triage = triageOf(r);
  return {
    id: r.inquiryid,
    name: [r.inquiryfirstname, r.inquirylastname].filter(Boolean).join(' '),
    email: r.inquiryemail,
    phone: r.inquiryphone,
    message: r.inquirymessage,
    date: r.inquirydate,
    receivedAt: r.inquiryreceivedat,
    interest: r.inquiryinterest,
    interestLabel: triage.typeLabel,
    triage,
    orgType: r.inquiryorgtype,
    organization: r.inquiryorganization,
    newsletter: r.inquirynewsletteroptin === true,
    status: r.inquirystatus || 'new',
    statusLabel: (STATUSES.find((s) => s.value === r.inquirystatus) || STATUSES[0]).label,
    ageDays: r.agedays == null ? null : Number(r.agedays),
    businessAgeDays: r.businessagedays == null ? null : Number(r.businessagedays),
    overdue: (r.inquirystatus || 'new') === 'new' && r.businessagedays != null && Number(r.businessagedays) >= OVERDUE_DAYS,
    donorId: r.inquirydonorid || null,
    convertedAt: r.inquiryconvertedat || null,
  };
}

/** One counter per status plus the total, all zero. */
function emptyCounts() {
  return Object.fromEntries([...STATUSES.map((s) => [s.value, 0]), ['all', 0]]);
}

/** Filters for the inquiries list, read from the address bar. */
function parseFilters(query) {
  return {
    view: list.pick(query.view, VIEWS) || 'new',
    q: list.text(query.q),
    interest: list.pick(query.interest, Object.keys(INTEREST_LABELS)),
    age: list.pick(query.age, AGES),
    triage: list.pick(query.triage, TRIAGE_FILTERS),
    sort: list.pick(query.sort, SORTS),
    page: list.pageNumber(query.page),
  };
}

// Inquiries converted into a donor leave the Inquiries list and board; they
// live on as the donor record (the inquiry row stays, linked by inquirydonorid).
const open = (db) => db('inquiry').whereNull('inquirydonorid');

function filtered(db, f) {
  const query = open(db);
  if (f.view !== 'all') query.where('inquirystatus', f.view);
  if (f.interest) query.whereRaw(`${TYPE_SQL} = ?`, [f.interest]);
  // check = the AI has suggested but nobody has confirmed; spam = a person said
  // spam, or the AI is confident it is and nobody has said otherwise.
  if (f.triage === 'check') query.whereNull('inquirytriagedat').where('inquiryaistatus', 'done');
  if (f.triage === 'spam') query.whereRaw("(inquiryisspam is true or (inquirytriagedat is null and inquiryaispam = 'high'))");
  if (f.age === 'overdue') query.where('inquirystatus', 'new').whereRaw(`${BUSINESS_AGE_SQL} >= ?`, [OVERDUE_DAYS]);
  if (f.age === 'week') query.whereRaw(`${AGE_SQL} <= 7`);
  if (f.age === 'month') query.whereRaw(`${AGE_SQL} <= 30`);
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  words.forEach((w) => {
    const like = `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    query.where((qb) => ['inquiryfirstname', 'inquirylastname', 'inquiryemail', 'inquiryorganization', 'inquirymessage']
      .forEach((col) => qb.orWhereRaw(`lower(coalesce(${col}, '')) like ?`, [like])));
  });
  return query;
}

/** One page of inquiries (newest first unless sort=oldest), plus tab counts and tile numbers. */
async function listInquiries(db, f) {
  // Independent queries at the same time; the page of rows waits for the total.
  const [totalRow, countRows, tiles] = await Promise.all([
    filtered(db, f).count({ n: '*' }).first(),
    open(db).groupBy('inquirystatus').select('inquirystatus').count({ n: '*' }),
    open(db).select(
      db.raw(`count(*) filter (where inquirystatus = 'new' and ${BUSINESS_AGE_SQL} >= ${OVERDUE_DAYS})::int as overdue`),
      db.raw(`max(${AGE_SQL}) filter (where inquirystatus = 'new') as oldest`),
      db.raw(`count(*) filter (where ${AGE_SQL} <= 7)::int as week`),
    ).first(),
  ]);
  const pg = list.pager(Number(totalRow.n), f.page);
  const rows = await filtered(db, f)
    .select('*', db.raw(`${AGE_SQL} as agedays`), db.raw(`${BUSINESS_AGE_SQL} as businessagedays`))
    .orderByRaw(f.sort === 'oldest' ? 'inquirydate asc nulls last, inquiryid asc' : 'inquirydate desc nulls last, inquiryid desc')
    .limit(pg.size).offset(pg.offset);
  const counts = emptyCounts();
  countRows.forEach((c) => { counts[c.inquirystatus] = Number(c.n); counts.all += Number(c.n); });
  return {
    pager: pg,
    counts,
    stats: { new: counts.new, overdue: tiles.overdue, oldest: tiles.oldest == null ? null : Number(tiles.oldest), week: tiles.week },
    inquiries: rows.map(shape),
  };
}

async function getInquiry(db, id) {
  if (!/^\d{1,9}$/.test(String(id))) return null;
  const row = await db('inquiry as i')
    .leftJoin('staff as s', 's.staffid', 'i.inquirytriagedby')
    .select('i.*', db.raw(`${AGE_SQL} as agedays`), db.raw(`${BUSINESS_AGE_SQL} as businessagedays`), db.raw("nullif(trim(concat_ws(' ', s.stafffirstname, s.stafflastname)), '') as triagedbyname"))
    .where({ 'i.inquiryid': Number(id) }).first();
  if (!row) return null;
  const inquiry = shape(row);
  // Possible duplicates: donors already on file with the same email address,
  // so staff update that person instead of adding them twice.
  inquiry.matches = inquiry.email
    ? (await db('donor').whereRaw('lower(donoremail) = lower(?)', [inquiry.email]).whereNull('donorremovedat').select('donorid', 'donorfirstname', 'donorlastname', 'donororganization').limit(5))
      .map((d) => ({ id: d.donorid, name: [d.donorfirstname, d.donorlastname].filter(Boolean).join(' ') || d.donororganization || 'Donor' }))
    : [];
  return inquiry;
}

async function setStatus(db, req, id, status) {
  if (!STATUSES.some((s) => s.value === status)) return false;
  return db.transaction(async (trx) => {
    const row = await trx('inquiry').where({ inquiryid: id }).forUpdate().first();
    if (!row) return false;
    if (row.inquirystatus === status) return true;
    await trx('inquiry').where({ inquiryid: id }).update({ inquirystatus: status });
    await audit.record(trx, req, {
      action: 'inquiry.status_changed', targetType: 'inquiry', targetId: id,
      message: `Inquiry marked ${status} (was ${row.inquirystatus})`,
    });
    return true;
  });
}

/** The CRM board: every column with its newest cards, matching the filters. */
async function board(db, f) {
  const rows = await filtered(db, { ...f, view: 'all' })
    .select('*', db.raw(`${AGE_SQL} as agedays`), db.raw(`${BUSINESS_AGE_SQL} as businessagedays`),
      db.raw('row_number() over (partition by inquirystatus order by inquirydate desc nulls last, inquiryid desc) as rank'))
    .orderByRaw('inquirydate desc nulls last, inquiryid desc');
  const columns = STATUSES.map((s) => ({ ...s, cards: [], total: 0 }));
  rows.forEach((r) => {
    const col = columns.find((c) => c.value === (r.inquirystatus || 'new'));
    if (!col) return;
    col.total += 1;
    if (Number(r.rank) <= BOARD_LIMIT) col.cards.push(shape(r));
  });
  return columns;
}

/** The card window: the inquiry plus its contact log (newest first). */
async function detail(db, id) {
  const inquiry = await getInquiry(db, id);
  if (!inquiry) return null;
  const log = await db('inquirycontactlog').where({ inquiryid: inquiry.id })
    .orderBy([{ column: 'contactat', order: 'desc' }, { column: 'contactlogid', order: 'desc' }]).limit(200)
    .select('contactlogid as id', 'contactmethod as method', 'contactnote as note', 'contactstaffemail as by', 'contactat as at');
  return { inquiry, log: log.map((l) => ({ ...l, methodLabel: CONTACT_METHODS[l.method] })) };
}

function validateContact(body) {
  const b = body || {};
  const method = Object.hasOwn(CONTACT_METHODS, b.method) ? b.method : '';
  const note = String(b.note == null ? '' : b.note).replace(/\r\n/g, '\n').trim();
  const errors = [];
  if (!method) errors.push('Choose call, email or other.');
  if (!note) errors.push('Write what happened.');
  else if (note.length > 2000) errors.push('Keep the note under 2,000 characters.');
  return { values: { method, note }, errors };
}

/** Add one entry to the contact log. Uncontacted inquiries move to Contacted. */
async function addContact(db, req, id, v) {
  return db.transaction(async (trx) => {
    const row = await trx('inquiry').where({ inquiryid: id }).forUpdate().first('inquiryid', 'inquirystatus');
    if (!row) return false;
    const user = req.session && req.session.user;
    await trx('inquirycontactlog').insert({ inquiryid: id, contactmethod: v.method, contactnote: v.note, contactstaffemail: (user && user.email) || null });
    if ((row.inquirystatus || 'new') === 'new') await trx('inquiry').where({ inquiryid: id }).update({ inquirystatus: 'contacted' });
    // The audit log records that contact was made, never what was said.
    await audit.record(trx, req, { action: 'inquiry.contact_logged', targetType: 'inquiry', targetId: id, message: `Logged ${v.method}` });
    return true;
  });
}

/**
 * Admin turns a Contract signed inquiry into a donor record. If a donor with
 * the same email already exists, the inquiry is linked to them instead of
 * making a duplicate. Returns { ok, donorId } or { ok: false, reason }.
 */
async function convertToDonor(db, req, id) {
  return db.transaction(async (trx) => {
    const row = await trx('inquiry').where({ inquiryid: id }).forUpdate().first();
    if (!row) return { ok: false, reason: 'missing' };
    if (row.inquirydonorid) return { ok: true, donorId: row.inquirydonorid, existing: true };
    if (row.inquirystatus !== 'contract_signed') return { ok: false, reason: 'stage' };
    const existing = row.inquiryemail
      ? await trx('donor').whereRaw('lower(donoremail) = lower(?)', [row.inquiryemail]).whereNull('donorremovedat').first('donorid')
      : null;
    let donorId = existing && existing.donorid;
    if (!donorId) {
      const type = row.inquiryorganization ? 'other' : 'individual';
      const [d] = await trx('donor').insert({
        donorfirstname: row.inquiryfirstname, donorlastname: row.inquirylastname, donoremail: row.inquiryemail,
        donorphone: row.inquiryphone, donororganization: row.inquiryorganization, donortype: type,
        donoremailnewsletteroptin: Boolean(row.inquirynewsletteroptin && row.inquiryemail),
      }).returning('donorid');
      donorId = d.donorid;
      await audit.record(trx, req, { action: 'donor.created', targetType: 'donor', targetId: donorId, message: `Created from inquiry ${id}` });
    }
    await trx('inquiry').where({ inquiryid: id }).update({ inquirydonorid: donorId, inquiryconvertedat: trx.fn.now() });
    await audit.record(trx, req, { action: 'inquiry.converted', targetType: 'inquiry', targetId: id, message: `Converted to donor ${donorId}${existing ? ' (existing record)' : ''}` });
    return { ok: true, donorId };
  });
}

/** What the admin home page shows: counts that need action, and the latest few. */
async function homeSummary(db, limit = 5) {
  const [tiles, latest] = await Promise.all([
    db('inquiry').select(
      db.raw("count(*) filter (where inquirystatus = 'new')::int as new"),
      db.raw(`count(*) filter (where inquirystatus = 'new' and ${BUSINESS_AGE_SQL} >= ${OVERDUE_DAYS})::int as overdue`),
      // Key result 1 (Trello product goal): donor inquiries. Spam is left out, and the
      // type is the same one the CRM filters by (staff's choice, then the AI's, then the visitor's).
      db.raw(`count(*) filter (where ${TYPE_SQL} = 'donate' and inquiryisspam is not true)::int as donors`),
      db.raw(`count(*) filter (where ${TYPE_SQL} = 'donate' and inquiryisspam is not true and inquiryreceivedat >= now() - interval '7 days')::int as donorsweek`),
    ).first(),
    open(db).select('*', db.raw(`${AGE_SQL} as agedays`), db.raw(`${BUSINESS_AGE_SQL} as businessagedays`))
      .orderByRaw('inquirydate desc nulls last, inquiryid desc').limit(limit),
  ]);
  return { new: tiles.new, overdue: tiles.overdue, donors: tiles.donors, donorsWeek: tiles.donorsweek, latest: latest.map(shape) };
}

module.exports = { homeSummary, board, detail, validateContact, addContact, convertToDonor, CONTACT_METHODS, STATUSES, emptyCounts, INTEREST_LABELS, OVERDUE_DAYS, businessAgeSql, TRIAGE_FILTERS, parseFilters, saveInquiry, listInquiries, getInquiry, setStatus, splitName };
