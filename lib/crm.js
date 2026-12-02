// Contacts CRM (table Beneficiary) and Donors CRM (Donor + Donation) for the
// staff portal. Records can be added and edited, never deleted (team rule).
//
// Every add and edit is written to the audit log in the same transaction as
// the change (lib/audit.js), with record IDs only: never names, phone numbers
// or addresses, which stay in the record behind staff permissions.
const audit = require('./audit');
const { typeOf } = require('../field/events');

// Field event types are stored as codes (home_checkin); staff see the label.
const eventTypeLabel = (t) => (t === 'visit' ? 'Field visit' : ((typeOf(t) || {}).label || t || null));

const LIST_LIMIT = 200;
const SAMPLE_TAG = ' [sample]'; // see db/seed/sample-data.sql

// ---------- small helpers ----------
const clean = (v, max) => String(v == null ? '' : v).trim().replace(/\s+/g, ' ').slice(0, max);
const orNull = (v) => (v === '' ? null : v);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(s) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// "Esther Maeke" or "Maeke" both match: every word must appear in the record.
function applySearch(query, q, columns) {
  const words = clean(q, 100).toLowerCase().split(' ').filter(Boolean).slice(0, 5);
  words.forEach((w) => {
    const like = `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    query.where((qb) => columns.forEach((col) => qb.orWhereRaw(`lower(coalesce(${col}, '')) like ?`, [like])));
  });
  return query;
}

// Sample rows carry a tag at the end of the address so they can be removed
// later. Staff never see it, and an edit keeps it.
const stripTag = (s) => (s && s.endsWith(SAMPLE_TAG) ? s.slice(0, -SAMPLE_TAG.length) : s);

// ======================= Contacts (Beneficiary) =======================

/** The form's fields, from a database row (or blank for a new contact). */
function contactForm(row) {
  const r = row || {};
  const d = r.beneficiarybirthdate;
  return {
    id: r.beneficiaryid || null,
    firstName: r.beneficiaryfirstname || '',
    lastName: r.beneficiarylastname || '',
    birthdate: d instanceof Date ? d.toISOString().slice(0, 10) : (d || ''),
    phone: r.beneficiaryphone || '',
    messenger: r.beneficiarymessenger || '',
    address: stripTag(r.beneficiaryaddress || ''),
  };
}

function validateContact(body) {
  const v = {
    firstName: clean(body.firstName, 80),
    lastName: clean(body.lastName, 80),
    birthdate: clean(body.birthdate, 10),
    phone: clean(body.phone, 40),
    messenger: clean(body.messenger, 120),
    address: clean(body.address, 200),
  };
  const errors = [];
  if (!v.firstName && !v.lastName) errors.push('Enter a first or last name.');
  if (v.birthdate) {
    if (!validDate(v.birthdate)) errors.push('Enter the birth date as a real date, or leave it blank.');
    else if (v.birthdate > new Date().toISOString().slice(0, 10)) errors.push('The birth date can\'t be in the future.');
    else if (v.birthdate < '1900-01-01') errors.push('Check the birth date: it\'s before 1900.');
  }
  if (v.phone && !/^[+()\d\s.-]{5,40}$/.test(v.phone)) errors.push('Phone numbers can only have digits, spaces, +, - and brackets.');
  return { values: v, errors };
}

function contactRow(v) {
  return {
    beneficiaryfirstname: orNull(v.firstName),
    beneficiarylastname: orNull(v.lastName),
    beneficiarybirthdate: orNull(v.birthdate),
    beneficiaryphone: orNull(v.phone),
    beneficiarymessenger: orNull(v.messenger),
    beneficiaryaddress: orNull(v.address),
  };
}

/** Contacts for the list page, with how many field events each is part of. */
async function listContacts(db, q) {
  const events = db('fieldentrybeneficiary as fb')
    .join('fieldentry as f', 'f.fieldentryid', 'fb.fieldentryid')
    .groupBy('fb.beneficiaryid')
    .select('fb.beneficiaryid')
    .count({ events: '*' })
    .max({ lastevent: 'f.fieldentrydate' })
    .as('ev');
  const query = db('beneficiary as b')
    .leftJoin(events, 'ev.beneficiaryid', 'b.beneficiaryid')
    .select('b.*', db.raw('coalesce(ev.events, 0)::int as events'), 'ev.lastevent')
    .orderByRaw('lower(b.beneficiarylastname) nulls last, lower(b.beneficiaryfirstname), b.beneficiaryid')
    .limit(LIST_LIMIT + 1);
  applySearch(query, q, ['b.beneficiaryfirstname', 'b.beneficiarylastname', 'b.beneficiaryaddress', 'b.beneficiaryphone', 'b.beneficiarymessenger']);
  const [rows, totalRow] = await Promise.all([query, db('beneficiary').count({ n: '*' }).first()]);
  const total = totalRow.n;
  return {
    more: rows.length > LIST_LIMIT,
    total: Number(total),
    contacts: rows.slice(0, LIST_LIMIT).map((r) => ({
      ...contactForm(r),
      name: [r.beneficiaryfirstname, r.beneficiarylastname].filter(Boolean).join(' '),
      events: r.events,
      lastEvent: r.lastevent,
    })),
  };
}

async function getContact(db, id) {
  if (!/^\d{1,9}$/.test(String(id))) return null;
  const row = await db('beneficiary').where({ beneficiaryid: Number(id) }).first();
  if (!row) return null;
  // The events this person was part of (newest first), for the edit page.
  const events = await db('fieldentrybeneficiary as fb')
    .join('fieldentry as f', 'f.fieldentryid', 'fb.fieldentryid')
    .where('fb.beneficiaryid', row.beneficiaryid)
    .select('f.fieldentryid as id', 'f.fieldentrydate as date', 'f.fieldentrytype as type', 'f.fieldentrylocation as place', 'f.fieldentryreviewstatus as status')
    .orderBy('f.fieldentrydate', 'desc')
    .limit(50);
  return { ...contactForm(row), events };
}

async function createContact(db, req, v) {
  return db.transaction(async (trx) => {
    const [r] = await trx('beneficiary').insert(contactRow(v)).returning('beneficiaryid');
    const id = r.beneficiaryid;
    await audit.record(trx, req, { action: 'contact.added', targetType: 'beneficiary', targetId: id, message: 'Contact added' });
    return id;
  });
}

async function updateContact(db, req, id, v) {
  return db.transaction(async (trx) => {
    const existing = await trx('beneficiary').where({ beneficiaryid: id }).forUpdate().first();
    if (!existing) return false;
    const row = contactRow(v);
    // Keep the sample tag so `npm run sample:remove` still finds this row.
    if ((existing.beneficiaryaddress || '').endsWith(SAMPLE_TAG)) row.beneficiaryaddress = (row.beneficiaryaddress || '') + SAMPLE_TAG;
    await trx('beneficiary').where({ beneficiaryid: id }).update(row);
    await audit.record(trx, req, {
      action: 'contact.edited', targetType: 'beneficiary', targetId: id,
      // Which fields changed, never their values.
      message: `Contact edited (${changedFields(existing, row).join(', ') || 'no changes'})`,
    });
    return true;
  });
}

const FIELD_LABELS = {
  beneficiaryfirstname: 'first name', beneficiarylastname: 'last name', beneficiarybirthdate: 'birth date',
  beneficiaryphone: 'phone', beneficiarymessenger: 'messenger', beneficiaryaddress: 'village or address',
  donoremail: 'email', donorfirstname: 'first name', donorlastname: 'last name', donorphone: 'phone',
  donortype: 'type', donororganization: 'organisation', donorrole: 'role', donorcountry: 'country',
  donoremailnewsletteroptin: 'newsletter',
};

function asText(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return v == null ? '' : String(v);
}
function changedFields(before, after) {
  return Object.keys(after).filter((k) => asText(before[k]) !== asText(after[k])).map((k) => FIELD_LABELS[k] || k);
}

// ======================= Donors =======================

const DONOR_TYPES = [
  { value: 'individual', label: 'Individual' },
  { value: 'business', label: 'Business' },
  { value: 'funder', label: 'Foundation or funder' },
  { value: 'church', label: 'Church or faith group' },
  { value: 'other', label: 'Other' },
];
const donorTypeLabel = (v) => (DONOR_TYPES.find((t) => t.value === v) || {}).label || v || null;

// A donor needs follow-up when they haven't given in this many days (or never
// have). SRCA can change this one number.
const FOLLOW_UP_DAYS = 180;

function donorForm(row) {
  const r = row || {};
  return {
    id: r.donorid || null,
    email: r.donoremail || '',
    firstName: r.donorfirstname || '',
    lastName: r.donorlastname || '',
    phone: r.donorphone || '',
    type: r.donortype || '',
    organization: r.donororganization || '',
    role: r.donorrole || '',
    country: r.donorcountry || '',
    newsletter: r.donoremailnewsletteroptin === true,
  };
}

function validateDonor(body) {
  const v = {
    email: clean(body.email, 200).toLowerCase(),
    firstName: clean(body.firstName, 80),
    lastName: clean(body.lastName, 80),
    phone: clean(body.phone, 40),
    type: clean(body.type, 20),
    organization: clean(body.organization, 150),
    role: clean(body.role, 100),
    country: clean(body.country, 80),
    newsletter: body.newsletter === 'yes' || body.newsletter === true,
  };
  const errors = [];
  if (!v.firstName && !v.lastName && !v.organization) errors.push('Enter a name or an organisation.');
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errors.push('Enter a valid email address, or leave it blank.');
  if (v.newsletter && !v.email) errors.push('The newsletter needs an email address.');
  if (v.type && !DONOR_TYPES.some((t) => t.value === v.type)) errors.push('Choose a donor type from the list.');
  if (v.phone && !/^[+()\d\s.-]{5,40}$/.test(v.phone)) errors.push('Phone numbers can only have digits, spaces, +, - and brackets.');
  return { values: v, errors };
}

function donorRow(v) {
  return {
    donoremail: orNull(v.email),
    donorfirstname: orNull(v.firstName),
    donorlastname: orNull(v.lastName),
    donorphone: orNull(v.phone),
    donortype: orNull(v.type),
    donororganization: orNull(v.organization),
    donorrole: orNull(v.role),
    donorcountry: orNull(v.country),
    donoremailnewsletteroptin: v.newsletter,
  };
}

// Totals come from the Donation rows themselves, so they're always right.
function givingSubquery(db) {
  return db('donation')
    .groupBy('donorid')
    .select('donorid')
    .sum({ given: 'donationamount' })
    .count({ gifts: '*' })
    .max({ lastgift: 'donationdate' })
    .as('g');
}

function needsFollowUpSql(db) {
  return db.raw('(g.lastgift is null or g.lastgift < current_date - ?::int)', [FOLLOW_UP_DAYS]);
}

function shapeDonor(r) {
  return {
    ...donorForm(r),
    name: [r.donorfirstname, r.donorlastname].filter(Boolean).join(' '),
    typeLabel: donorTypeLabel(r.donortype),
    given: r.given === null || r.given === undefined ? 0 : Number(r.given),
    gifts: Number(r.gifts || 0),
    lastGift: r.lastgift || null,
    needsFollowUp: r.needsfollowup === true,
  };
}

/** Donors for the list page. view = 'all' or 'follow-up'. */
async function listDonors(db, { view, q }) {
  const base = () => db('donor as d').leftJoin(givingSubquery(db), 'g.donorid', 'd.donorid');
  const query = base()
    .select('d.*', 'g.given', 'g.gifts', 'g.lastgift', db.raw(`${needsFollowUpSql(db).toQuery()} as needsfollowup`))
    // Follow-up list: the longest without a gift first. All: biggest givers first.
    .orderByRaw(view === 'follow-up' ? 'g.lastgift asc nulls first, d.donorid' : 'coalesce(g.given, 0) desc, d.donorid')
    .limit(LIST_LIMIT + 1);
  if (view === 'follow-up') query.whereRaw(needsFollowUpSql(db).toQuery());
  applySearch(query, q, ['d.donorfirstname', 'd.donorlastname', 'd.donororganization', 'd.donoremail', 'd.donorcountry']);
  const [rows, counts] = await Promise.all([
    query,
    base()
      .select(db.raw('count(*)::int as "all"'), db.raw(`count(*) filter (where ${needsFollowUpSql(db).toQuery()})::int as "followUp"`))
      .first(),
  ]);
  return { more: rows.length > LIST_LIMIT, donors: rows.slice(0, LIST_LIMIT).map(shapeDonor), counts };
}

async function getDonor(db, id) {
  if (!/^\d{1,9}$/.test(String(id))) return null;
  const row = await db('donor as d')
    .leftJoin(givingSubquery(db), 'g.donorid', 'd.donorid')
    .where('d.donorid', Number(id))
    .select('d.*', 'g.given', 'g.gifts', 'g.lastgift', db.raw(`${needsFollowUpSql(db).toQuery()} as needsfollowup`))
    .first();
  if (!row) return null;
  const donations = await db('donation').where({ donorid: row.donorid })
    .select('donationid as id', 'donationdate as date', 'donationamount as amount')
    .orderBy('donationdate', 'desc')
    .limit(100);
  return { ...shapeDonor(row), donations };
}

async function createDonor(db, req, v) {
  return db.transaction(async (trx) => {
    const [r] = await trx('donor').insert(donorRow(v)).returning('donorid');
    const id = r.donorid;
    await audit.record(trx, req, { action: 'donor.added', targetType: 'donor', targetId: id, message: 'Donor added' });
    return id;
  });
}

async function updateDonor(db, req, id, v) {
  return db.transaction(async (trx) => {
    const existing = await trx('donor').where({ donorid: id }).forUpdate().first();
    if (!existing) return false;
    const row = donorRow(v);
    await trx('donor').where({ donorid: id }).update(row);
    await audit.record(trx, req, {
      action: 'donor.edited', targetType: 'donor', targetId: id,
      message: `Donor edited (${changedFields(existing, row).join(', ') || 'no changes'})`,
    });
    return true;
  });
}

module.exports = {
  LIST_LIMIT, FOLLOW_UP_DAYS, DONOR_TYPES, donorTypeLabel, eventTypeLabel,
  contactForm, validateContact, listContacts, getContact, createContact, updateContact,
  donorForm, validateDonor, listDonors, getDonor, createDonor, updateDonor,
};
