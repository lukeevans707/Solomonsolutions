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
const audit = require('../lib/audit');

// One short family check: four things that feed the pillar figures on the
// home page (lib/pillar-metrics.js). Keep codes in step with ChecklistItem
// (db/migrations/034_family_check.sql).
const CHECKLISTS = [
  {
    key: 'family',
    name: 'Family',
    title: 'Family check',
    items: [
      { code: 'school_attending', prompt: 'School-age children are going to school' },
      { code: 'basic_water', prompt: 'The family has clean, working water' },
      { code: 'basic_home', prompt: 'The home is safe and in good repair' },
      { code: 'basic_food', prompt: 'The family has enough food' },
    ],
  },
];
// The older, longer WASH and schooling checklists. Their answers stay on
// record, and phones that still have an old visit queued can send them, but
// they are no longer asked.
const RETIRED_CODES = [
  'wash_water_flows', 'wash_water_clear', 'wash_tank_covered', 'wash_soap', 'wash_handwash_water',
  'wash_toilet_usable', 'wash_toilet_private', 'wash_drainage', 'wash_repair_contact',
  'school_enrolled', 'school_fees_paid', 'school_supplies', 'school_safe_travel', 'school_teacher_ok', 'school_no_barriers',
];
const RETIRED_CHECKS = ['wash', 'school'];

// What kind of event this was. The agent only picks the type; the pillar
// (for reports) and which checklist to show follow from it, so agents never
// have to know SRCA's pillar names.
const EVENT_TYPES = [
  { value: 'home_checkin', label: 'Home check-in', pillar: 'Basic needs', checklist: 'family' },
  { value: 'water', label: 'Water', pillar: 'Basic needs', checklist: 'family' },
  { value: 'sanitation', label: 'Sanitation', pillar: 'Basic needs', checklist: 'family' },
  { value: 'school', label: 'School visit', pillar: 'Education', checklist: 'family' },
  { value: 'home_repair', label: 'Home repair', pillar: 'Basic needs', checklist: 'family' },
  { value: 'food_support', label: 'Food support', pillar: 'Basic needs', checklist: 'family' },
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

// Limits per event, and the shapes an id and a date must have.
const MAX_PHOTOS = 5;
const MAX_CONTACTS = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// A random id for one saved entry. The same id is sent on every retry, so the server can recognise a repeat.
const newClientId = () => crypto.randomUUID();

// Small input cleaners. str(): trimmed text, cut to max, '' for anything that isn't a string.
// bool(): accepts the values a checkbox or JSON might send. toArray(): one value, many values or nothing -> an array.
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

  // Old queued visits name checklists instead of an event type (see the note above).
  const legacyChecks = toArray(input.checks).filter((k) => CHECKLISTS.some((c) => c.key === k) || RETIRED_CHECKS.includes(k));
  const legacy = (!input.eventType && legacyChecks.length > 0) || input.eventType === 'visit';
  const type = typeOf(str(input.eventType, 40));
  const checks = legacy ? legacyChecks : (type && type.checklist ? [type.checklist] : []);

  // Keep only answers to known checklist questions, and only the allowed values; anything else is an error.
  const answersIn = input.answers && typeof input.answers === 'object' ? input.answers : {};
  const answers = {};
  [...CHECKLISTS.flatMap((c) => c.items.map((item) => item.code)), ...RETIRED_CODES].forEach((code) => {
    const a = answersIn[code];
    if (ANSWERS.some((x) => x.value === a)) answers[code] = a;
  });
  if (Object.entries(answersIn).some(([code, answer]) => answer != null && answer !== '' && answers[code] !== answer)) {
    errors.push('A checklist answer is invalid. Sync and try again.');
  }

  // Existing people are sent by id; duplicates and non-numeric ids are dropped (non-numeric ones also raise an error below).
  const contactIds = [...new Set(toArray(input.contactIds).map(String).filter((id) => /^\d{1,9}$/.test(id)))];

  // The cleaned copy that is safe to save. Lengths are capped here because the phone's own limits can't be trusted.
  const values = {
    clientId: str(input.clientId, 36).toLowerCase(),
    eventId: typeof input.eventId === 'string' ? input.eventId.toLowerCase() : '',
    baseRevision: input.baseRevision,
    eventType: legacy ? 'visit' : (type ? type.value : ''),
    date: typeof input.date === 'string' ? input.date.trim() : '',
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
    consentDate: typeof input.consentDate === 'string' ? input.consentDate.trim() : '',
    includesChild: input.includesChild == null ? null : (input.includesChild === 'yes' || bool(input.includesChild)),
    recordedAt: str(input.recordedAt, 40),
  };

  if (typeof input.clientId !== 'string' || !UUID_RE.test(input.clientId)) errors.push('This event is missing its ID. Reload the page and try again.');
  if ((input.eventId !== undefined || input.baseRevision !== undefined) &&
      (!UUID_RE.test(values.eventId) || !Number.isSafeInteger(input.baseRevision) || input.baseRevision < 1 || input.baseRevision > 2147483647)) {
    errors.push('The event version is invalid. Sync and try again.');
  }
  if (legacy && !checks.length) errors.push('Choose a checklist for this visit.');
  if (toArray(input.newContacts).some((person) =>
    typeof person === 'string' ? !person.trim() : !person || typeof person.first !== 'string' || !person.first.trim())) {
    errors.push('Enter a first name for each new person.');
  }
  if (toArray(input.contactIds).some((id) => !/^\d{1,9}$/.test(String(id)) || Number(id) < 1)) {
    errors.push('A selected person has an invalid ID.');
  }
  if (!values.eventType) errors.push('Choose what kind of event this was.');
  if (input.site !== undefined && typeof input.site !== 'string') errors.push('Village or place must be text.');

  // The date must be a real calendar date (2026-02-31 fails the round trip) and not later than today in Solomon Islands time.
  if (!DATE_RE.test(values.date) || Number.isNaN(Date.parse(values.date)) || new Date(values.date).toISOString().slice(0, 10) !== values.date) {
    errors.push('Enter the date of the event.');
  } else {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Guadalcanal', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    if (values.date > today) errors.push('The event date can\'t be in the future.');
    if (values.date < '1900-01-01') errors.push('Check the event date.');
  }

  if (values.contactIds.length + values.newContacts.length > MAX_CONTACTS) {
    errors.push(`Add at most ${MAX_CONTACTS} people to one event.`);
  }

  // Visits queued on a phone before the family check existed (no "form: 2",
  // no family answers, or the old WASH/schooling answers) are still accepted
  // as they were saved, so nothing an agent recorded is lost.
  const familyForm = !RETIRED_CODES.some((code) => answers[code]) &&
    (Number(input.form) >= 2 || CHECKLISTS.some((c) => c.items.some((item) => answers[item.code])));
  const unanswered = CHECKLISTS.filter((c) => familyForm && checks.includes(c.key))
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

  // Photo rules: at most MAX_PHOTOS; when photos are attached we need to know whether a child is shown,
  // who consented and when, and a parent or guardian's consent if a child is shown.
  const hasPhotoDetails = input.consentDate !== undefined || input.includesChild !== undefined;
  if (input.photoCount !== undefined && (!Number.isInteger(input.photoCount) || input.photoCount < 0 || input.photoCount > MAX_PHOTOS)) {
    errors.push(`Add at most ${MAX_PHOTOS} photos to one event.`);
  }
  if (hasPhotoDetails && input.includesChild != null && ![true, false, 'true', 'false', 'yes', 'no', '', 'on', '1'].includes(input.includesChild)) {
    errors.push('Choose whether a child is shown.');
  }
  if (values.consentDate && (!DATE_RE.test(values.consentDate) || Number.isNaN(Date.parse(values.consentDate)) ||
      new Date(values.consentDate).toISOString().slice(0, 10) !== values.consentDate ||
      values.consentDate < '1900-01-01' || values.consentDate > new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Guadalcanal', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()))) {
    errors.push('Enter a valid date for photo consent.');
  }
  if (hasPhotoDetails && input.photoCount > 0) {
    if (input.includesChild == null || input.includesChild === '') errors.push('Choose whether a child is shown.');
    if (!values.photoConsent || !values.consentBy || !values.consentDate) errors.push('Record photo consent, who gave it and its date.');
    if (values.includesChild && !values.guardianConsent) errors.push('Record a parent or guardian’s consent for a child.');
  }

  if (values.recordedAt && Number.isNaN(Date.parse(values.recordedAt))) values.recordedAt = '';

  return { values, errors };
}

/** Save one immutable snapshot and update its group atomically. */
// Every save adds a new fieldentry row and never changes an old one. The event's `field_event` group row
// points at the current version (head); older versions stay as history.
// Result: { fieldEntryId, eventId, duplicate, conflict, duplicateReview }.
async function saveEvent(db, v, { staffId = null, req = null } = {}) {
  return db.transaction(async (trx) => {
    // Serialize retries even when both transactions start before the group exists.
    await trx.raw('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [v.clientId]);
    const existing = await trx('fieldentry').where('fieldentryclientid', v.clientId)
      .first('fieldentryid', 'event_id', 'submitted_conflict');
    // Same clientId seen before: this is a retry of a save that already happened (for example the phone never got the reply).
    // Return what was stored instead of creating anything new.
    if (existing) {
      const group = await trx('field_event').where('event_id', existing.event_id).first('duplicate_review', 'deleted_at');
      if (group?.deleted_at) {
        const err = new Error('Event not found');
        err.status = 404;
        throw err;
      }
      return { fieldEntryId: existing.fieldentryid, eventId: existing.event_id, duplicate: true, conflict: existing.submitted_conflict, duplicateReview: !!group?.duplicate_review };
    }

    const eventId = v.eventId || v.clientId;
    // Possible duplicates: a brand-new event by one staff member that matches another staff member's event
    // on the same date and type, with the same place (ignoring case) or a shared person. These are flagged for
    // staff review, never merged automatically. A second lock on date+type makes two staff saving at the same
    // time see each other; the matches are re-read once their rows are locked.
    let candidates = [];
    if (!v.eventId && staffId && (v.site || v.contactIds.length)) {
      await trx.raw("SELECT pg_advisory_xact_lock(hashtextextended(? || '|' || ?, 1))", [v.date, v.eventType]);
      const matchesEvent = (query) => {
        if (v.site) query.whereRaw('lower(trim(e.fieldentrylocation)) = lower(trim(?))', [v.site]);
        if (v.contactIds.length) {
          const participant = trx('fieldentrybeneficiary as eb').select(trx.raw('1'))
            .whereColumn('eb.fieldentryid', 'e.fieldentryid')
            .whereIn('eb.beneficiaryid', v.contactIds.map(Number));
          if (v.site) query.orWhereExists(participant);
          else query.whereExists(participant);
        }
      };
      candidates = await trx('field_event as g').join('fieldentry as e', 'e.fieldentryid', 'g.head_entry_id')
        .join('fieldentry as original', 'original.event_id', 'g.event_id').whereNull('original.base_revision')
        .whereNull('g.deleted_at').where({ 'e.fieldentrydate': v.date, 'e.fieldentrytype': v.eventType }).where(matchesEvent)
        .whereNot('original.staffid', staffId).whereNotNull('original.staffid').whereNull('g.duplicate_of')
        .orderBy('g.event_id').forUpdate('g').select('g.event_id', 'g.head_entry_id');
      // Flag every matching pair for duplicate review. The pair is stored in sorted order so it is only recorded one way,
      // and the other event's head is moved to 'duplicate_review' if it was approved or pending.
      if (candidates.length) {
        candidates = await trx('field_event as g').join('fieldentry as e', 'e.fieldentryid', 'g.head_entry_id')
          .whereIn('g.event_id', candidates.map((candidate) => candidate.event_id))
          .whereNull('g.deleted_at').where({ 'e.fieldentrydate': v.date, 'e.fieldentrytype': v.eventType }).where(matchesEvent)
          .whereNull('g.duplicate_of').select('g.event_id', 'g.head_entry_id');
      }
    }
    // A new event creates its group row first. If a retry already created it, the insert is ignored.
    if (!v.eventId) {
      await trx('field_event').insert({ event_id: eventId, revision: 1 }).onConflict('event_id').ignore();
    }
    // Lock the group so two saves to the same event line up one after the other.
    const group = await trx('field_event').where('event_id', eventId).forUpdate().first();
    if (!group || (!v.eventId && group.head_entry_id) || group.deleted_at) {
      const err = new Error('Event not found');
      err.status = 404;
      throw err;
    }
    // An edit names the revision it was based on; find that version so the new one can point back to it.
    let baseEntryId = null;
    if (v.eventId) {
      const base = await trx('field_event_revision').where({ event_id: eventId, revision: v.baseRevision }).first('fieldentryid');
      if (!base) {
        const err = new Error('Event version not found');
        err.status = 400;
        throw err;
      }
      baseEntryId = base.fieldentryid;
    }
    // An edit is a conflict if the event is already conflicted, or someone saved a newer revision
    // after the one this edit was based on.
    const conflict = !!v.eventId && (group.conflicted || group.revision !== v.baseRevision);
    // The new snapshot. Review status: 'conflict', 'duplicate' or 'duplicate_review' when those apply, otherwise 'pending'.
    const [inserted] = await trx('fieldentry').insert({
      fieldentryclientid: v.clientId,
      event_id: eventId,
      base_revision: v.eventId ? v.baseRevision : null,
      base_entry_id: baseEntryId,
      submitted_conflict: conflict,
      projectid: null,
      staffid: staffId,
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
      fieldentryconsentdate: v.consentDate || null,
      fieldentryincludeschild: v.includesChild,
      fieldentryreviewstatus: conflict ? 'conflict' : group.duplicate_of ? 'duplicate' : (group.duplicate_review || candidates.length) ? 'duplicate_review' : 'pending',
      fieldentryrecordedat: v.recordedAt || null,
    }).returning('fieldentryid');
    const fieldEntryId = inserted.fieldentryid;
    // Checklist answers, one row per question.
    const rows = Object.entries(v.answers).map(([code, answer]) => ({
      fieldentryid: fieldEntryId, checklistitemcode: code, checklistanswer: answer,
    }));
    if (rows.length) await trx('fieldentrychecklistanswer').insert(rows);
    // Link the people on this version. Selected people must still exist; people typed on the phone are created here
    // with the event's place as their address.
    const people = v.contactIds.length
      ? (await trx('beneficiary').whereIn('beneficiaryid', v.contactIds.map(Number)).select('beneficiaryid')).map((r) => r.beneficiaryid)
      : [];
    if (people.length !== v.contactIds.length) {
      const err = new Error('A selected person no longer exists');
      err.status = 400;
      throw err;
    }
    for (const p of v.newContacts) {
      const [row] = await trx('beneficiary')
        .insert({ beneficiaryfirstname: p.first, beneficiarylastname: p.last || null, beneficiaryaddress: v.site || null })
        .returning('beneficiaryid');
      people.push(row.beneficiaryid);
    }
    if (people.length) {
      await trx('fieldentrybeneficiary').insert([...new Set(people)].map((id) => ({ fieldentryid: fieldEntryId, beneficiaryid: id })));
    }
    // An edited version keeps the photos of the version it was based on.
    if (baseEntryId) {
      await trx.raw('INSERT INTO photo (fieldentryid, fieldentryphotospath) SELECT ?, fieldentryphotospath FROM photo WHERE fieldentryid = ? ON CONFLICT DO NOTHING', [fieldEntryId, baseEntryId]);
    }
    // Conflict: keep both versions. The new snapshot is stored but does not become the head;
    // the current head is marked 'conflict' so staff can compare the two and choose.
    if (conflict) {
      await trx('fieldentry').where('fieldentryid', group.head_entry_id).update({ fieldentryreviewstatus: 'conflict' });
      await trx('field_event').where('event_id', eventId).update({ conflicted: true });
    } else {
      if (group.head_entry_id) await trx('fieldentry').where('fieldentryid', group.head_entry_id).update({ fieldentryreviewstatus: 'superseded' });
      const revision = v.eventId ? group.revision + 1 : 1;
      await trx('field_event').where('event_id', eventId).update({ head_entry_id: fieldEntryId, revision });
      await trx('field_event_revision').insert({ event_id: eventId, revision, fieldentryid: fieldEntryId });
    }
    if (candidates.length) {
      await trx('field_event').where('event_id', eventId).update({ duplicate_review: true });
      for (const candidate of candidates) {
        const [event_a, event_b] = [eventId, candidate.event_id].sort();
        await trx('field_event_duplicate').insert({ event_a, event_b });
        await trx('field_event').where('event_id', candidate.event_id).update({ duplicate_review: true });
        await trx('fieldentry').where({ fieldentryid: candidate.head_entry_id }).whereIn('fieldentryreviewstatus', ['approved', 'pending']).update({ fieldentryreviewstatus: 'duplicate_review' });
        await audit.record(trx, req, { action: 'field.duplicate.detected', targetType: 'fieldentry', targetId: fieldEntryId, message: `Possible duplicate of field entry ${candidate.head_entry_id}` });
      }
    }
    await audit.record(trx, req, {
      action: conflict ? 'field.event_conflict' : (group.duplicate_review || candidates.length) ? 'field.event_review' : group.duplicate_of ? 'field.event_duplicate' : 'field.event_submitted',
      targetType: 'fieldentry', targetId: fieldEntryId,
      message: conflict ? 'Field event conflict stored' : (group.duplicate_review || candidates.length) ? 'Field event awaiting duplicate review' : group.duplicate_of ? 'Field event marked duplicate' : 'Field event automatically approved',
    });
    return { fieldEntryId, eventId, duplicate: false, conflict, duplicateReview: !!(group.duplicate_review || candidates.length) };
  });
}

/** Names and IDs for offline search. */
// Everyone, for the phone's offline name search.
async function listContacts(db) {
  const rows = await db('beneficiary')
    .select('beneficiaryid', 'beneficiaryfirstname', 'beneficiarylastname')
    .orderBy(['beneficiarylastname', 'beneficiaryfirstname']);
  return rows.map((r) => ({
    id: r.beneficiaryid,
    name: [r.beneficiaryfirstname, r.beneficiarylastname].filter(Boolean).join(' ') || 'Unnamed',
  }));
}
/** Download only event summaries needed to choose a shared event. */
// REPEATABLE READ so the event list and the list of conflicted ids come from the same moment.
async function listEvents(db) {
  return db.transaction(async (trx) => {
    await trx.raw('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const rows = await trx('field_event as g')
      .join('fieldentry as e', 'e.fieldentryid', 'g.head_entry_id')
      .where({ 'g.conflicted': false }).whereIn('e.fieldentryreviewstatus', ['approved', 'pending'])
      .select('g.event_id', 'g.revision', 'e.fieldentrytype', trx.raw("to_char(e.fieldentrydate, 'YYYY-MM-DD') as event_date"));
    const conflictedEventIds = await trx('field_event').where('conflicted', true).pluck('event_id');
    return {
      events: rows.map((row) => ({
        eventId: row.event_id,
        revision: row.revision,
        summary: { eventType: row.fieldentrytype, date: row.event_date || '' },
      })),
      conflictedEventIds,
    };
  });
}

/** Download one approved current head, never a stale or conflicted snapshot. */
// Conflicted events can't be opened for editing (409) until staff resolve them.
async function getEvent(db, eventId, { includeRejected = false } = {}) {
  return db.transaction(async (trx) => {
    await trx.raw('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const group = await trx('field_event').where('event_id', eventId).first();
    if (!group || group.deleted_at) return null;
    if (group.conflicted) {
      const err = new Error('Event is conflicted');
      err.status = 409;
      throw err;
    }
    // Pending reports (waiting for an admin) can still be opened and edited by field agents.
    const entryQuery = trx('fieldentry').where({
      fieldentryid: group.head_entry_id,
    });
    if (!includeRejected) entryQuery.whereIn('fieldentryreviewstatus', ['approved', 'pending']);
    const entry = await entryQuery.select('fieldentry.*', trx.raw("to_char(fieldentrydate, 'YYYY-MM-DD') as event_date")).first();
    if (!entry) return null;
    const answers = await trx('fieldentrychecklistanswer').where('fieldentryid', entry.fieldentryid);
    const people = await trx('fieldentrybeneficiary as eb')
      .join('beneficiary as b', 'b.beneficiaryid', 'eb.beneficiaryid')
      .where('eb.fieldentryid', entry.fieldentryid)
      .select('b.beneficiaryid', 'b.beneficiaryfirstname', 'b.beneficiarylastname')
      .orderBy('b.beneficiaryid');
    const data = {
      eventType: entry.fieldentrytype,
      date: entry.event_date || '',
      site: entry.fieldentrylocation || '',
      contactIds: people.map((person) => String(person.beneficiaryid)),
      contactNames: people.map((person) => [person.beneficiaryfirstname, person.beneficiarylastname].filter(Boolean).join(' ') || 'Unnamed'),
      answers: Object.fromEntries(answers.map((answer) => [answer.checklistitemcode, answer.checklistanswer])),
      note: entry.fieldentrynotes || '',
      lat: entry.fieldentrylatitude == null ? '' : String(entry.fieldentrylatitude),
      lng: entry.fieldentrylongitude == null ? '' : String(entry.fieldentrylongitude),
      photoConsent: entry.fieldentryphotoconsent,
      storyConsent: entry.fieldentrystoryconsent,
      guardianConsent: entry.fieldentryguardianconsent,
      consentBy: entry.fieldentryphotoconsentsignature || '',
      consentDate: entry.fieldentryconsentdate || '',
      includesChild: entry.fieldentryincludeschild == null ? '' : entry.fieldentryincludeschild ? 'yes' : 'no',
      recordedAt: entry.fieldentryrecordedat ? new Date(entry.fieldentryrecordedat).toISOString() : '',
    };
    if (data.eventType === 'visit') {
      data.checks = CHECKLISTS.filter((checklist) => checklist.items.some((item) => data.answers[item.code])).map((checklist) => checklist.key);
    }
    return { eventId: group.event_id, revision: group.revision, data };
  });
}


/** Delayed photos may target any saved version. */
async function findEntryByClientId(db, clientId) {
  if (!UUID_RE.test(clientId)) return null;
  return db('fieldentry').where('fieldentryclientid', clientId.toLowerCase()).first('fieldentryid');
}

/** Return only requested client IDs whose event still needs review. */
async function unresolvedClientIds(db, clientIds) {
  const rows = await db('fieldentry as e').join('field_event as g', 'g.event_id', 'e.event_id')
    .whereIn('e.fieldentryclientid', clientIds)
    .where((query) => query.where('g.conflicted', true).orWhere('g.duplicate_review', true))
    .select('e.fieldentryclientid');
  return rows.map((row) => row.fieldentryclientid);
}

/**
 * Works out the image type from the file's first bytes. The phone says what
 * it is sending, but a header is easy to fake; the bytes are not.
 */
function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return { ext: 'png', type: 'image/png' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', type: 'image/webp' };
  return null;
}

/** Returns true if this photo is new, false if a retry re-sent one already stored. */
// A photo belongs to its version and every later version based on it (the recursive query follows base_entry_id).
// The event group is locked first so this lines up with saveEvent. A repeated upload of the same key changes nothing.
async function savePhotoRecord(db, fieldEntryId, key) {
  return db.transaction(async (trx) => {
    const entry = await trx('fieldentry').where('fieldentryid', fieldEntryId).first('event_id');
    if (entry.event_id) await trx('field_event').where('event_id', entry.event_id).forUpdate().first();
    const inserted = await trx('photo')
      .insert({ fieldentryid: fieldEntryId, fieldentryphotospath: key })
      .onConflict(['fieldentryid', 'fieldentryphotospath']).ignore().returning('fieldentryid');
    await trx.raw(`
      WITH RECURSIVE descendants AS (
        SELECT fieldentryid FROM fieldentry WHERE fieldentryid = ?
        UNION ALL
        SELECT e.fieldentryid FROM fieldentry e JOIN descendants d ON e.base_entry_id = d.fieldentryid
      )
      INSERT INTO photo (fieldentryid, fieldentryphotospath)
      SELECT fieldentryid, ? FROM descendants ON CONFLICT DO NOTHING
    `, [fieldEntryId, key]);
    return inserted.length > 0;
  });
}

module.exports = {
  CHECKLISTS,
  RETIRED_CODES,
  EVENT_TYPES,
  ANSWERS,
  MAX_PHOTOS,
  UUID_RE,
  typeOf,
  newClientId,
  validateEvent,
  saveEvent,
  listContacts,
  findEntryByClientId,
  listEvents,
  getEvent,
  unresolvedClientIds,
  sniffImage,
  savePhotoRecord,
};
