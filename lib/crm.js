// Contacts CRM (table Beneficiary) and Donors CRM (Donor + Donation) for the
// staff portal. Records can be added and edited, never deleted (team rule).
//
// Every add and edit is written to the audit log in the same transaction as
// the change (lib/audit.js), with record IDs only: never names, phone numbers
// or addresses, which stay in the record behind staff permissions.
const audit = require('./audit');
const list = require('./list');
const { typeOf } = require('../field/events');

// Field event types are stored as codes (home_checkin); staff see the label.
const eventTypeLabel = (t) => (t === 'visit' ? 'Field visit' : ((typeOf(t) || {}).label || t || null));

const LIST_LIMIT = 200;
const SAMPLE_TAG = ' [sample]'; // see db/seed/sample-data.sql

// ---------- small helpers ----------
// clean() accepts any value and truncates it (for search text); inputText() returns '' for non-strings so
// validators can flag a wrong type separately instead of silently accepting it.
const clean = (v, max) => String(v == null ? '' : v).trim().replace(/\s+/g, ' ').slice(0, max);
const inputText = (v) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
// Blank form fields are stored as NULL, not empty strings.
const orNull = (v) => (v === '' ? null : v);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// 1 to 13 digits, optionally separated or surrounded by spaces, hyphens or parentheses.
const validPhone = (s) => /^[ ()-]*[0-9](?:[ ()-]*[0-9]){0,12}[ ()-]*(?![\s\S])/.test(s);
// Today's date (YYYY-MM-DD) in Solomon Islands time, not the server's, so "in the future" checks match what staff see.
const honiaraToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Guadalcanal' });

// Rejects impossible dates such as 2026-02-31 by checking that the parsed date prints back the same.
function validDate(s) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// "Esther Maeke" or "Maeke" both match: every word must appear in the record.
// Each word is matched against every listed column; words are ANDed together (up to 5).
// LIKE wildcards in the visitor's text are escaped so a % or _ is searched for literally.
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
// Two-way mapping: database row -> form values here; form values -> database row in contactRow().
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

// Returns cleaned values plus a list of error messages; an empty list means it can be saved.
// Birth date is optional, but if given must be a real date, not in the future and not before 1900.
function validateContact(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const v = {
    firstName: inputText(b.firstName),
    lastName: inputText(b.lastName),
    birthdate: typeof b.birthdate === 'string' ? b.birthdate.trim() : '',
    phone: typeof b.phone === 'string' ? b.phone.replace(/^ +| +$/g, '') : '',
    messenger: inputText(b.messenger),
    address: inputText(b.address),
  };
  const errors = [];
  const fields = ['firstName', 'lastName', 'birthdate', 'phone', 'messenger', 'address'];
  if (fields.some((field) => b[field] !== undefined && typeof b[field] !== 'string')) errors.push('Please check the form fields and try again.');
  for (const [field, limit, label] of [
    ['firstName', 80, 'First name'], ['lastName', 80, 'Last name'],
    ['messenger', 120, 'Messenger name'], ['address', 200, 'Village or address'],
  ]) if (v[field].length > limit) errors.push(`${label} must be ${limit} characters or fewer.`);
  if (!v.firstName && !v.lastName) errors.push('Enter a first or last name.');
  if (v.birthdate) {
    if (!validDate(v.birthdate)) errors.push('Enter the birth date as a real date, or leave it blank.');
    else if (v.birthdate > honiaraToday()) errors.push('The birth date can\'t be in the future.');
    else if (v.birthdate < '1900-01-01') errors.push('Check the birth date: it\'s before 1900.');
  }
  if (v.phone && !validPhone(v.phone)) errors.push('Phone numbers can use up to 13 digits, spaces, hyphens and parentheses.');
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

// Sort choices are fixed SQL fragments. Only the key comes from the address bar (checked with list.pick),
// so user input never becomes SQL.
const CONTACT_SORTS = {
  name: 'lower(b.beneficiarylastname) nulls last, lower(b.beneficiaryfirstname), b.beneficiaryid',
  name_desc: 'lower(b.beneficiarylastname) desc nulls last, lower(b.beneficiaryfirstname) desc, b.beneficiaryid',
  recent: 'ev.lastevent desc nulls last, b.beneficiaryid',
  events: 'coalesce(ev.events, 0) desc, b.beneficiaryid',
  newest: 'b.beneficiaryid desc',
};
// The address with the sample-data tag removed, used to group and filter contacts by village.
const SAMPLE_TAG_SQL = "regexp_replace(coalesce(b.beneficiaryaddress, ''), ' \\[sample\\]$', '')";

/** Filters for the contacts list, read from the address bar. '' means "no filter". */
function parseContactFilters(query) {
  return {
    q: list.text(query.q),
    seen: list.pick(query.seen, ['yes', 'no']),
    village: list.text(query.village, 200),
    sort: list.pick(query.sort, Object.keys(CONTACT_SORTS)),
    page: list.pageNumber(query.page),
  };
}

// How many field events each contact took part in, and the latest one.
// Counts only each event's current version (its head entry), so an edited event isn't counted twice.
// Older entries with no event id still count.
const eventsPerContact = (db) => db('fieldentrybeneficiary as fb')
  .join('fieldentry as f', 'f.fieldentryid', 'fb.fieldentryid')
  .leftJoin('field_event as event', 'event.event_id', 'f.event_id')
  .where((q) => q.whereNull('f.event_id').orWhereRaw('?? = ??', ['f.fieldentryid', 'event.head_entry_id']))
  .groupBy('fb.beneficiaryid')
  .select('fb.beneficiaryid')
  .count({ events: '*' })
  .max({ lastevent: 'f.fieldentrydate' })
  .as('ev');

// "Seen" means the person took part in at least one field event.
function contactsFiltered(db, f) {
  const query = db('beneficiary as b').leftJoin(eventsPerContact(db), 'ev.beneficiaryid', 'b.beneficiaryid');
  if (f.seen === 'yes') query.whereRaw('coalesce(ev.events, 0) > 0');
  if (f.seen === 'no') query.whereRaw('coalesce(ev.events, 0) = 0');
  if (f.village) query.whereRaw(`${SAMPLE_TAG_SQL} = ?`, [f.village]);
  applySearch(query, f.q, ['b.beneficiaryfirstname', 'b.beneficiarylastname', 'b.beneficiaryaddress', 'b.beneficiaryphone', 'b.beneficiarymessenger']);
  return query;
}

/** One page of contacts, the numbers for the tiles, and the villages for the filter. */
async function listContacts(db, f) {
  // Everything that doesn't depend on the page number runs at the same time;
  // only the page of rows has to wait for the total (it sets the offset).
  const [totalRow, stats, recentEvents, villages] = await Promise.all([
    contactsFiltered(db, f).count({ n: '*' }).first(),
    db('beneficiary as b')
      .leftJoin(eventsPerContact(db), 'ev.beneficiaryid', 'b.beneficiaryid')
      .select(
        db.raw('count(*)::int as total'),
        db.raw('count(*) filter (where coalesce(ev.events, 0) > 0)::int as seen'),
        db.raw('count(*) filter (where coalesce(ev.events, 0) = 0)::int as unseen'),
      ).first(),
    db('fieldentry as f')
      .leftJoin('field_event as event', 'event.event_id', 'f.event_id')
      .where((q) => q.whereNull('f.event_id').orWhereRaw('?? = ??', ['f.fieldentryid', 'event.head_entry_id']))
      .whereRaw("f.fieldentrydate >= (now() at time zone 'Pacific/Guadalcanal')::date - 30")
      .count({ n: '*' }).first(),
    db('beneficiary as b')
      .whereRaw("coalesce(b.beneficiaryaddress, '') <> ''")
      .select(db.raw(`${SAMPLE_TAG_SQL} as village`))
      .count({ n: '*' })
      .groupByRaw(SAMPLE_TAG_SQL)
      .orderByRaw('count(*) desc, 1')
      .limit(40),
  ]);
  const pg = list.pager(Number(totalRow.n), f.page);
  const rows = await contactsFiltered(db, f)
    .select('b.*', db.raw('coalesce(ev.events, 0)::int as events'), 'ev.lastevent')
    .orderByRaw(CONTACT_SORTS[f.sort || 'name'])
    .limit(pg.size).offset(pg.offset);
  return {
    pager: pg,
    stats: { ...stats, recentEvents: Number(recentEvents.n) },
    villages: villages.map((v) => v.village),
    contacts: rows.map((r) => ({
      ...contactForm(r),
      name: [r.beneficiaryfirstname, r.beneficiarylastname].filter(Boolean).join(' '),
      events: r.events,
      lastEvent: r.lastevent,
    })),
  };
}

/** Whole years since a birth date (a Date or YYYY-MM-DD); null if unknown. */
// Whole years: one less if this year's birthday hasn't happened yet.
function ageFrom(birthdate) {
  if (!birthdate) return null;
  const b = birthdate instanceof Date ? birthdate : new Date(`${birthdate}T00:00:00`);
  if (Number.isNaN(b.getTime())) return null;
  const now = new Date();
  let years = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) years -= 1;
  return years >= 0 ? years : null;
}

// Ids must be 1 to 9 digits; anything else returns null instead of reaching the database.
async function getContact(db, id) {
  if (!/^\d{1,9}$/.test(String(id))) return null;
  const row = await db('beneficiary').where({ beneficiaryid: Number(id) }).first();
  if (!row) return null;
  // The events this person was part of (newest first), with every field so
  // each one can open in a details window on the beneficiary pages.
  const events = await db('fieldentrybeneficiary as fb')
    .join('fieldentry as f', 'f.fieldentryid', 'fb.fieldentryid')
    .leftJoin('field_event as event', 'event.event_id', 'f.event_id')
    .leftJoin('staff as s', 's.staffid', 'f.staffid')
    .where((q) => q.whereNull('f.event_id').orWhereRaw('?? = ??', ['f.fieldentryid', 'event.head_entry_id']))
    .where('fb.beneficiaryid', row.beneficiaryid)
    .select('f.*', 's.stafffirstname', 's.stafflastname', 's.staffemail',
      'f.fieldentryid as id', 'f.fieldentrydate as date', 'f.fieldentrytype as type', 'f.fieldentrylocation as place', 'f.fieldentryreviewstatus as status')
    .orderBy('f.fieldentrydate', 'desc')
    .limit(50);
  return {
    ...contactForm(row),
    name: [row.beneficiaryfirstname, row.beneficiarylastname].filter(Boolean).join(' '),
    age: ageFrom(row.beneficiarybirthdate),
    events,
  };
}

async function createContact(db, req, v) {
  return db.transaction(async (trx) => {
    const [r] = await trx('beneficiary').insert(contactRow(v)).returning('beneficiaryid');
    const id = r.beneficiaryid;
    await audit.record(trx, req, { action: 'contact.added', targetType: 'beneficiary', targetId: id, message: 'Contact added' });
    return id;
  });
}

// The row is locked while it is read and updated, so two staff editing at once can't mix their changes.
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

// Plain-language names for the audit log. The log records which fields changed, never their values.
const FIELD_LABELS = {
  beneficiaryfirstname: 'first name', beneficiarylastname: 'last name', beneficiarybirthdate: 'birth date',
  beneficiaryphone: 'phone', beneficiarymessenger: 'messenger', beneficiaryaddress: 'village or address',
  donoremail: 'email', donorfirstname: 'first name', donorlastname: 'last name', donorphone: 'phone',
  donortype: 'type', donororganization: 'organization', donorrole: 'role', donorcountry: 'country',
  donoremailnewsletteroptin: 'newsletter',
};

function asText(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return v == null ? '' : String(v);
}
// Compares by text so a Date and the same date as a string aren't reported as a change.
function changedFields(before, after) {
  return Object.keys(after).filter((k) => asText(before[k]) !== asText(after[k])).map((k) => FIELD_LABELS[k] || k);
}

// ======================= Donors =======================

// Allowed donor types; the form's list and the server-side check both come from here.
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

// A donor needs a name or an organization. Email is optional, but the newsletter needs one.
function validateDonor(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const v = {
    email: inputText(b.email).toLowerCase(),
    firstName: inputText(b.firstName),
    lastName: inputText(b.lastName),
    phone: typeof b.phone === 'string' ? b.phone.replace(/^ +| +$/g, '') : '',
    type: typeof b.type === 'string' ? b.type.trim() : '',
    organization: inputText(b.organization),
    role: inputText(b.role),
    country: inputText(b.country),
    newsletter: b.newsletter === 'yes',
  };
  const errors = [];
  const fields = ['email', 'firstName', 'lastName', 'phone', 'type', 'organization', 'role', 'country'];
  if (fields.some((field) => b[field] !== undefined && typeof b[field] !== 'string')
    || (b.newsletter !== undefined && b.newsletter !== 'yes')) {
    errors.push('Please check the form fields and try again.');
  }
  for (const [field, limit, label] of [
    ['email', 200, 'Email'], ['firstName', 80, 'First name'], ['lastName', 80, 'Last name'],
    ['organization', 150, 'Organization'], ['role', 100, 'Role'], ['country', 80, 'Country'],
  ]) if (v[field].length > limit) errors.push(`${label} must be ${limit} characters or fewer.`);
  if (!v.firstName && !v.lastName && !v.organization) errors.push('Enter a name or an organization.');
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errors.push('Enter a valid email address, or leave it blank.');
  if (v.newsletter && !v.email) errors.push('The newsletter needs an email address.');
  if (v.type && !DONOR_TYPES.some((t) => t.value === v.type)) errors.push('Choose a donor type from the list.');
  if (v.phone && !validPhone(v.phone)) errors.push('Phone numbers can use up to 13 digits, spaces, hyphens and parentheses.');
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
    .min({ firstgift: 'donationdate' })
    .as('g');
}

// True when the donor has never given or their last gift is older than FOLLOW_UP_DAYS.
function needsFollowUpSql(db) {
  return db.raw('(g.lastgift is null or g.lastgift < current_date - ?::int)', [FOLLOW_UP_DAYS]);
}

// Adds the totals and follow-up flag to the form fields. Donors with no gifts show 0, not null.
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

// Fixed SQL fragments, chosen by key only (see CONTACT_SORTS).
const DONOR_SORTS = {
  given: 'coalesce(g.given, 0) desc, d.donorid',
  last: 'g.lastgift desc nulls last, d.donorid',
  name: "lower(coalesce(nullif(d.donorlastname, ''), nullif(d.donororganization, ''), d.donorfirstname, '')), d.donorid",
  newest: 'd.donorid desc',
};

/** Filters for the donors list, read from the address bar. '' means "no filter". */
function parseDonorFilters(query) {
  return {
    view: 'all',
    q: list.text(query.q),
    type: list.pick(query.type, DONOR_TYPES.map((t) => t.value)),
    country: list.text(query.country, 80),
    newsletter: list.pick(query.newsletter, ['yes', 'no']),
    sort: list.pick(query.sort, Object.keys(DONOR_SORTS)),
    page: list.pageNumber(query.page),
  };
}

// Search matches name, organization, email or country.
function donorsFiltered(db, f) {
  // Removed donors stay in the database (gifts and history) but leave the list.
  const query = db('donor as d').leftJoin(givingSubquery(db), 'g.donorid', 'd.donorid').whereNull('d.donorremovedat');
  if (f.type) query.where('d.donortype', f.type);
  if (f.country) query.whereRaw('lower(d.donorcountry) = lower(?)', [f.country]);
  if (f.newsletter) query.where('d.donoremailnewsletteroptin', f.newsletter === 'yes');
  applySearch(query, f.q, ['d.donorfirstname', 'd.donorlastname', 'd.donororganization', 'd.donoremail', 'd.donorcountry']);
  return query;
}

const donorSelect = (db) => ['d.*', 'g.given', 'g.gifts', 'g.lastgift', db.raw(`${needsFollowUpSql(db).toQuery()} as needsfollowup`)];
// The follow-up list defaults to "longest since a gift"; everything else to biggest givers.
const donorOrder = (f) => DONOR_SORTS[f.sort || 'given'];

/** One page of donors, plus the numbers for the tiles, tabs and country filter. */
async function listDonors(db, f) {
  // Independent queries at the same time; the page of rows waits for the total.
  const [totalRow, counts, money, countries] = await Promise.all([
    donorsFiltered(db, f).count({ n: '*' }).first(),
    db('donor as d').leftJoin(givingSubquery(db), 'g.donorid', 'd.donorid').whereNull('d.donorremovedat')
      .select(db.raw('count(*)::int as "all"'), db.raw(`count(*) filter (where ${needsFollowUpSql(db).toQuery()})::int as "followUp"`),
        db.raw('count(*) filter (where d.donoremailnewsletteroptin)::int as "newsletter"'))
      .first(),
    db('donation')
      .select(db.raw('coalesce(sum(donationamount), 0) as total'),
        db.raw("coalesce(sum(donationamount) filter (where donationdate >= date_trunc('year', current_date)), 0) as thisyear"))
      .first(),
    db('donor')
      .whereNull('donorremovedat')
      .whereRaw("coalesce(donorcountry, '') <> ''")
      .select(db.raw('min(donorcountry) as country'))
      .count({ n: '*' })
      .groupByRaw('lower(donorcountry)')
      .orderByRaw('count(*) desc, 1')
      .limit(40),
  ]);
  const pg = list.pager(Number(totalRow.n), f.page);
  const rows = await donorsFiltered(db, f).select(donorSelect(db)).orderByRaw(donorOrder(f)).limit(pg.size).offset(pg.offset);
  return {
    pager: pg,
    counts,
    stats: { donors: counts.all, total: Number(money.total), thisYear: Number(money.thisyear), followUp: counts.followUp },
    countries: countries.map((c) => c.country),
    donors: rows.map(shapeDonor),
  };
}

/** Every donor matching the filters (no paging), for the admin CSV export. */
// Capped at 20,000 rows so one export can't exhaust the server.
async function exportDonors(db, f) {
  const rows = await donorsFiltered(db, { ...f, page: 1 }).select(donorSelect(db)).orderByRaw(donorOrder(f)).limit(20000);
  return rows.map(shapeDonor);
}

// Also loads the gift history (latest 100) and the figures shown on the donor page.
async function getDonor(db, id) {
  if (!/^\d{1,9}$/.test(String(id))) return null;
  const row = await db('donor as d')
    .leftJoin(givingSubquery(db), 'g.donorid', 'd.donorid')
    .where('d.donorid', Number(id))
    .select('d.*', 'g.given', 'g.gifts', 'g.lastgift', 'g.firstgift', db.raw(`${needsFollowUpSql(db).toQuery()} as needsfollowup`))
    .first();
  if (!row) return null;
  const donations = await db('donation').where({ donorid: row.donorid })
    .select('donationid as id', 'donationdate as date', 'donationamount as amount', 'donationnote as note')
    .orderBy('donationdate', 'desc')
    .limit(100);
  const thisYear = await db('donation').where({ donorid: row.donorid })
    .whereRaw("donationdate >= date_trunc('year', current_date)").sum({ n: 'donationamount' }).first();
  const d = shapeDonor(row);
  return {
    ...d,
    donations,
    firstGift: row.firstgift || null,
    averageGift: d.gifts ? d.given / d.gifts : 0,
    thisYear: Number(thisYear.n || 0),
  };
}

async function createDonor(db, req, v) {
  return db.transaction(async (trx) => {
    const [r] = await trx('donor').insert(donorRow(v)).returning('donorid');
    const id = r.donorid;
    await audit.record(trx, req, { action: 'donor.added', targetType: 'donor', targetId: id, message: 'Donor added' });
    return id;
  });
}

/** Removes a donor from the CRM list (soft: gifts and history are kept). */
// Also switches off the newsletter opt-in. Removing twice is harmless: the second call changes nothing.
async function removeDonor(db, req, id) {
  return db.transaction(async (trx) => {
    const existing = await trx('donor').where({ donorid: id }).forUpdate().first('donorid', 'donorremovedat');
    if (!existing) return false;
    if (!existing.donorremovedat) {
      await trx('donor').where({ donorid: id }).update({ donorremovedat: trx.fn.now(), donoremailnewsletteroptin: false });
      await audit.record(trx, req, { action: 'donor.removed', targetType: 'donor', targetId: id, message: 'Removed from the CRM list' });
    }
    return true;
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

// ======================= Gifts (Donation) =======================
// Corrections require an approved request; gifts are never deleted.

// The amount is typed as text so $ and commas can be stripped; it must be above zero, up to 2 decimals,
// and not over 1,000,000 (a guard against typos).
function validateGift(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const amountText = typeof b.amount === 'string' ? b.amount.trim() : '';
  const v = {
    date: typeof b.date === 'string' ? b.date.trim() : '',
    amount: amountText.replace(/[$,\s]/g, ''),
    note: inputText(b.note),
  };
  const errors = [];
  if (['date', 'amount', 'note'].some((field) => b[field] !== undefined && typeof b[field] !== 'string')) errors.push('Please check the form fields and try again.');
  if (amountText.length > 20) errors.push('Amount must be 20 characters or fewer.');
  if (v.note.length > 300) errors.push('Note must be 300 characters or fewer.');
  if (!validDate(v.date)) errors.push('Enter the date the gift was received.');
  else if (v.date > honiaraToday()) errors.push('The gift date can\'t be in the future.');
  else if (v.date < '1900-01-01') errors.push('Check the gift date: it\'s before 1900.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v.amount) || Number(v.amount) <= 0) errors.push('Enter the amount as a number above zero, like 250 or 99.50.');
  else if (Number(v.amount) > 1000000) errors.push('That amount is over 1,000,000. Check it.');
  return { values: v, errors };
}
// Locks the donor row, inserts the gift and writes its audit event in one transaction.
// The audit message includes the amount but never anything personal.
async function recordGift(db, req, donorId, v) {
  return db.transaction(async (trx) => {
    const donor = await trx('donor').where({ donorid: donorId }).forUpdate().first('donorid');
    if (!donor) return false;
    const [r] = await trx('donation')
      .insert({ donorid: donorId, donationdate: v.date, donationamount: v.amount, donationnote: orNull(v.note) })
      .returning('donationid');
    await audit.record(trx, req, {
      action: 'donation.recorded', targetType: 'donor', targetId: donorId,
      message: `Gift of ${Number(v.amount).toLocaleString('en-US', { style: 'currency', currency: 'USD' })} recorded (donation ${r.donationid})`,
    });
    return true;
  });
}

/** How many donors need a follow-up (the same rule as the Donors tab). */
async function followUpCount(db) {
  const row = await db('donor as d').leftJoin(givingSubquery(db), 'g.donorid', 'd.donorid')
    .select(db.raw(`count(*) filter (where ${needsFollowUpSql(db).toQuery()})::int as n`)).first();
  return row.n;
}

module.exports = { removeDonor,
  followUpCount, LIST_LIMIT, FOLLOW_UP_DAYS, DONOR_TYPES, donorTypeLabel, eventTypeLabel,
  contactForm, validateContact, listContacts, getContact, createContact, updateContact,
  CONTACT_SORTS, DONOR_SORTS, parseContactFilters, parseDonorFilters, exportDonors, honiaraToday, validateGift, recordGift,
  donorForm, validateDonor, listDonors, getDonor, createDonor, updateDonor,
};
