// Field events: everything a field agent records on one form (a home check-in,
// a water or sanitation visit, a school visit, a repair, food support...).
// Visits and events used to be two forms; they are now one "event".
//
// Used by both ways an event reaches the server:
//   1. the offline queue on the phone (JSON to /field/api/events), and
//   2. a plain form post when the phone has no JavaScript (/field/events).
// Both go through the same validateEvent() and saveEvent(), so the rules
// can't drift apart.
const crypto = require('crypto');

// Keep codes in step with db/migrations/003_field_visits.sql (ChecklistItem).
const CHECKLISTS = [
  {
    key: 'wash',
    name: 'WASH',
    title: 'Water, sanitation and hygiene checklist',
    items: [
      { code: 'wash_water_flows', prompt: 'Water comes out of the tap or tank' },
      { code: 'wash_water_clear', prompt: 'Water looks clear and has no smell' },
      { code: 'wash_tank_covered', prompt: 'Tank is covered; gutters and first-flush are clean' },
      { code: 'wash_soap', prompt: 'Soap is at the handwashing station' },
      { code: 'wash_handwash_water', prompt: 'Handwashing station has water' },
      { code: 'wash_toilet_usable', prompt: 'Toilet or latrine is usable' },
      { code: 'wash_toilet_private', prompt: 'Toilet is clean and private (door that closes)' },
      { code: 'wash_drainage', prompt: 'No standing water around the station' },
      { code: 'wash_repair_contact', prompt: 'Family knows who to call for repairs' },
    ],
  },
  {
    key: 'school',
    name: 'Schooling',
    title: 'Schooling checklist',
    items: [
      { code: 'school_enrolled', prompt: 'Student is enrolled this term' },
      { code: 'school_fees_paid', prompt: 'School fees for this term are paid' },
      { code: 'school_attending', prompt: 'Student attended most days in the last two weeks' },
      { code: 'school_supplies', prompt: 'Student has a uniform, books and supplies' },
      { code: 'school_safe_travel', prompt: 'Student can get to school safely' },
      { code: 'school_teacher_ok', prompt: 'Teacher or school reports no concerns' },
      { code: 'school_no_barriers', prompt: 'Family reports no new barriers (money, transport, health)' },
    ],
  },
];

// What kind of event this was. The agent only picks the type; the pillar
// (for reports) and which checklist to show follow from it, so agents never
// have to know SRCA's pillar names.
const EVENT_TYPES = [
  { value: 'home_checkin', label: 'Home check-in', pillar: 'Basic needs', checklist: null },
  { value: 'water', label: 'Water', pillar: 'Basic needs', checklist: 'wash' },
  { value: 'sanitation', label: 'Sanitation', pillar: 'Basic needs', checklist: 'wash' },
  { value: 'school', label: 'School visit', pillar: 'Education', checklist: 'school' },
  { value: 'home_repair', label: 'Home repair', pillar: 'Basic needs', checklist: null },
  { value: 'food_support', label: 'Food support', pillar: 'Basic needs', checklist: null },
  { value: 'business', label: 'Business or job', pillar: 'Job creation', checklist: null },
  { value: 'story', label: 'Story', pillar: null, checklist: null },
  { value: 'other', label: 'Other', pillar: null, checklist: null },
];
const typeOf = (value) => EVENT_TYPES.find((t) => t.value === value) || null;

// "na" is shown as "Not checked": the agent couldn't see it on this visit.
const ANSWERS = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'na', label: 'Not checked' },
];

const MAX_PHOTOS = 5;
const MAX_CONTACTS = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const newClientId = () => crypto.randomUUID();

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bool = (v) => v === true || v === 'true' || v === 'on' || v === '1';
const toArray = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);

// New people typed on the phone: [{ first, last }] (or "First Last" strings
// from the no-JavaScript form).
function cleanNewContacts(raw) {
  return toArray(raw).map((p) => {
    if (typeof p === 'string') {
      const [first, ...rest] = p.trim().split(/\s+/);
      return { first: str(first || '', 80), last: str(rest.join(' '), 80) };
    }
    return { first: str(p && p.first, 80), last: str(p && p.last, 80) };
  }).filter((p) => p.first);
}

/**
 * Checks an event and returns { values, errors }. `values` is a clean copy
 * that is safe to save (or to put back in the form when there are errors).
 * Never trust the phone: everything the browser checked is checked again here.
 *
 * Phones that were updated mid-week may still have old "visit" entries in
 * their queue (they chose checklists instead of a type); those are accepted
 * as type "visit" so nothing an agent saved is lost.
 */
function validateEvent(raw) {
  const input = raw || {};
  const errors = [];

  const legacyChecks = toArray(input.checks).filter((k) => CHECKLISTS.some((c) => c.key === k));
  const legacy = !input.eventType && legacyChecks.length > 0;
  const type = typeOf(str(input.eventType, 40));
  const checks = legacy ? legacyChecks : (type && type.checklist ? [type.checklist] : []);

  const answersIn = input.answers && typeof input.answers === 'object' ? input.answers : {};
  const answers = {};
  CHECKLISTS.filter((c) => checks.includes(c.key)).forEach((c) => {
    c.items.forEach((item) => {
      const a = answersIn[item.code];
      if (ANSWERS.some((x) => x.value === a)) answers[item.code] = a;
    });
  });

  const contactIds = [...new Set(toArray(input.contactIds).map(String).filter((id) => /^\d{1,9}$/.test(id)))];

  const values = {
    clientId: str(input.clientId, 36).toLowerCase(),
    eventType: legacy ? 'visit' : (type ? type.value : ''),
    date: str(input.date, 10),
    site: str(input.site, 200),
    contactIds,
    newContacts: cleanNewContacts(input.newContacts),
    checks,
    answers,
    note: str(input.note, 2000),
    lat: str(String(input.lat ?? ''), 20),
    lng: str(String(input.lng ?? ''), 20),
    photoConsent: bool(input.photoConsent),
    storyConsent: bool(input.storyConsent),
    guardianConsent: bool(input.guardianConsent),
    consentBy: str(input.consentBy, 300),
    recordedAt: str(input.recordedAt, 40),
  };

  if (!UUID_RE.test(values.clientId)) errors.push('This event is missing its ID. Reload the page and try again.');
  if (!values.eventType) errors.push('Choose what kind of event this was.');

  if (!DATE_RE.test(values.date) || Number.isNaN(Date.parse(values.date))) {
    errors.push('Enter the date of the event.');
  } else {
    // Allow one day ahead: Solomon Islands time is UTC+11, ahead of the server.
    const tomorrow = new Date(Date.now() + 36 * 3600 * 1000).toISOString().slice(0, 10);
    if (values.date > tomorrow) errors.push('The event date can\'t be in the future.');
    if (values.date < '2015-01-01') errors.push('Check the event date.');
  }

  if (values.contactIds.length + values.newContacts.length > MAX_CONTACTS) {
    errors.push(`Add at most ${MAX_CONTACTS} people to one event.`);
  }

  const unanswered = CHECKLISTS.filter((c) => checks.includes(c.key))
    .flatMap((c) => c.items)
    .filter((item) => !answers[item.code]);
  if (unanswered.length) {
    errors.push(`Answer every checklist question (${unanswered.length} left). Use "Not checked" if you couldn't see it.`);
  }

  if (values.lat || values.lng) {
    const lat = Number(values.lat);
    const lng = Number(values.lng);
    if (!(values.lat && values.lng && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) {
      errors.push('The location didn\'t come through. Tap "Use my location" again, or leave it out.');
    }
  }

  // AGENTS.md: every story and photo records who gave consent.
  if ((values.photoConsent || values.storyConsent || values.guardianConsent) && !values.consentBy) {
    errors.push('Write the names of the people who gave consent.');
  }

  if (values.recordedAt && Number.isNaN(Date.parse(values.recordedAt))) values.recordedAt = '';

  return { values, errors };
}

/**
 * Saves a validated event as a pending field entry, with its checklist
 * answers and the people it was with, in one transaction. New people typed
 * on the phone become Beneficiary rows. If an entry with this client ID
 * already exists (the phone retried after the first upload worked but the
 * reply was lost), nothing new is written and the existing ID comes back,
 * so a retry can never create the same new person twice either.
 */
async function saveEvent(db, v, { staffId = null } = {}) {
  return db.transaction(async (trx) => {
    const inserted = await trx('fieldentry')
      .insert({
        fieldentryclientid: v.clientId,
        projectid: null,
        staffid: staffId, // the signed-in agent who sent it (null for a local no-database admin)
        fieldentrydate: v.date,
        fieldentrylocation: v.site || null,
        fieldentrytype: v.eventType,
        fieldentrynotes: v.note || null,
        fieldentrylatitude: v.lat ? Number(v.lat) : null,
        fieldentrylongitude: v.lng ? Number(v.lng) : null,
        fieldentryphotoconsent: v.photoConsent,
        fieldentrystoryconsent: v.storyConsent,
        fieldentryguardianconsent: v.guardianConsent,
        fieldentryphotoconsentsignature: v.consentBy || null,
        fieldentryreviewstatus: 'pending', // staff approve it in the admin portal
        fieldentryrecordedat: v.recordedAt || null,
      })
      .onConflict('fieldentryclientid')
      .ignore() // ON CONFLICT DO NOTHING: the dedupe happens here, in one atomic step
      .returning('fieldentryid');

    if (inserted.length === 0) {
      const existing = await trx('fieldentry').where('fieldentryclientid', v.clientId).first('fieldentryid');
      return { fieldEntryId: existing.fieldentryid, duplicate: true };
    }
    const fieldEntryId = inserted[0].fieldentryid;

    const rows = Object.entries(v.answers).map(([code, answer]) => ({
      fieldentryid: fieldEntryId, checklistitemcode: code, checklistanswer: answer,
    }));
    if (rows.length) await trx('fieldentrychecklistanswer').insert(rows);

    // People: existing contacts that really exist, plus any new ones.
    const people = v.contactIds.length
      ? (await trx('beneficiary').whereIn('beneficiaryid', v.contactIds.map(Number)).select('beneficiaryid')).map((r) => r.beneficiaryid)
      : [];
    for (const p of v.newContacts) {
      const [row] = await trx('beneficiary')
        .insert({ beneficiaryfirstname: p.first, beneficiarylastname: p.last || null, beneficiaryaddress: v.site || null })
        .returning('beneficiaryid');
      people.push(row.beneficiaryid ?? row);
    }
    if (people.length) {
      await trx('fieldentrybeneficiary')
        .insert([...new Set(people)].map((id) => ({ fieldentryid: fieldEntryId, beneficiaryid: id })))
        .onConflict(['fieldentryid', 'beneficiaryid']).ignore();
    }
    return { fieldEntryId, duplicate: false, newPeople: v.newContacts.length };
  });
}

/**
 * People for the phone to search offline. Only what the search needs: ID,
 * name and village (the address with any sample-data tag removed). Never
 * birthdates or phone numbers.
 */
async function listContacts(db) {
  const rows = await db('beneficiary')
    .select('beneficiaryid', 'beneficiaryfirstname', 'beneficiarylastname', 'beneficiaryaddress')
    .orderBy(['beneficiarylastname', 'beneficiaryfirstname']);
  return rows.map((r) => ({
    id: r.beneficiaryid,
    name: [r.beneficiaryfirstname, r.beneficiarylastname].filter(Boolean).join(' ') || 'Unnamed',
    place: (r.beneficiaryaddress || '').replace(/\s*\[sample\]\s*$/, ''),
  }));
}

/** Finds a pending entry by the phone's client ID (photos can only be added while pending). */
async function findPendingByClientId(db, clientId) {
  if (!UUID_RE.test(clientId)) return null;
  return db('fieldentry')
    .where({ fieldentryclientid: clientId.toLowerCase(), fieldentryreviewstatus: 'pending' })
    .first('fieldentryid');
}

/**
 * Works out the image type from the file's first bytes. The phone says what
 * it is sending, but a header is easy to fake; the bytes are not.
 */
function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', type: 'image/webp' };
  return null;
}

/** Returns true if this photo is new, false if a retry re-sent one already stored. */
async function savePhotoRecord(db, fieldEntryId, key) {
  const inserted = await db('photo')
    .insert({ fieldentryid: fieldEntryId, fieldentryphotospath: key })
    .onConflict(['fieldentryid', 'fieldentryphotospath'])
    .ignore()
    .returning('fieldentryid');
  return inserted.length > 0;
}

module.exports = {
  CHECKLISTS,
  EVENT_TYPES,
  ANSWERS,
  MAX_PHOTOS,
  UUID_RE,
  typeOf,
  newClientId,
  validateEvent,
  saveEvent,
  listContacts,
  findPendingByClientId,
  sniffImage,
  savePhotoRecord,
};
