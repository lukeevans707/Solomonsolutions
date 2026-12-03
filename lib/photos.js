// Consent rules and helpers for photos (routes/photos.js uses these).
//
// The key rule: a photo may appear on the public site only while it has an
// approved description (alt text, for screen readers), the name of whoever
// consented and when, and, if a child is shown, a guardian's consent.
const crypto = require('crypto');
const { UUID_RE } = require('../field/events');
const images = require('./site-images');
const storage = require('./storage');
// Storage keys we generate ourselves. Anything else is refused, so a tampered
// database value can't make us serve an arbitrary file.
const SAFE_KEY = /^(?:library\/[0-9a-f-]{36}|field-entries\/[1-9][0-9]*\/[0-9a-f-]{36})\.(?:jpg|png|webp)$/i;
const safeKey = (key) => typeof key === 'string' && SAFE_KEY.test(key);
// Honiara's date, so "today" matches the staff member's calendar.
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Guadalcanal', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dateValue = (value) => value instanceof Date
  ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  : (value || '').slice(0, 10);

/** True only while this specific photo has current, recorded permission for public use. */
async function isUsable(db, id) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) return false;
  const photo = await db('photo_library').where({ id, status: 'approved' }).first();
  if (!photo || !(safeKey(photo.object_key) || (photo.object_etag && images.isImageKey(photo.object_key))) || !photo.alt_text.trim() || !photo.consent_name || !photo.consent_date || photo.includes_child === null || (photo.includes_child && (!photo.guardian_name || !photo.guardian_consent_date))) return false;
  if (!photo.field_entry_id) return true;
  const field = await db('fieldentry as f')
    .join('field_event as e', 'e.event_id', 'f.event_id')
    .join('photo as p', 'p.fieldentryid', 'f.fieldentryid')
    .where({ 'f.fieldentryid': photo.field_entry_id, 'e.head_entry_id': photo.field_entry_id, 'e.conflicted': false, 'f.fieldentryreviewstatus': 'approved', 'f.fieldentryphotoconsent': true, 'p.fieldentryphotospath': photo.object_key })
    .first('f.fieldentryguardianconsent');
  return Boolean(field && (!photo.includes_child || field.fieldentryguardianconsent));
}

// Photos carried over from the older website-image store (migration 021) have
// an etag and are read through lib/site-images.js; the rest through lib/storage.js.
async function getFile(photo) {
  if (photo.object_etag) {
    const object = await images.get(photo.object_key, photo.object_etag);
    return Buffer.from(await object.Body.transformToByteArray());
  }
  return storage.getFile(photo.object_key);
}

// Adds photos from approved field visits to the library (as unapproved), so
// staff can review them. Safe to run repeatedly: existing rows are skipped and
// the unique index ignores a second insert.
async function importCandidates(db) {
  const candidates = await db('photo as p')
    .join('fieldentry as f', 'f.fieldentryid', 'p.fieldentryid')
    .join('field_event as e', 'e.event_id', 'f.event_id')
    .where('e.conflicted', false).whereColumn('e.head_entry_id', 'f.fieldentryid')
    .where('f.fieldentryreviewstatus', 'approved')
    .select('p.fieldentryid', 'p.fieldentryphotospath');
  for (const item of candidates) {
    const existing = await db('photo_library').where({ object_key: item.fieldentryphotospath }).first('id', 'field_entry_id');
    if (existing) {
      // Archived rows remain as tombstones, so field imports cannot recreate them.
      if (!existing.field_entry_id) await db('photo_library').where({ id: existing.id, field_entry_id: null }).update({ field_entry_id: item.fieldentryid });
      continue;
    }
    await db('photo_library').insert({ id: crypto.randomUUID(), field_entry_id: item.fieldentryid, object_key: item.fieldentryphotospath })
      .onConflict(['field_entry_id', 'object_key']).ignore();
  }
}

// Validates the consent review form. Returns { errors, values } like the other
// form helpers in lib/.
function reviewValues(body) {
  const text = (v) => typeof v === 'string' ? v.trim() : '';
  const alt_text = text(body.alt_text), consent_name = text(body.consent_name), consent_date = text(body.consent_date), guardian_name = text(body.guardian_name), guardian_consent_date = text(body.guardian_consent_date);
  const child = text(body.includes_child);
  const validDate = (value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value && value >= '1900-01-01' && value <= today();
  };
  const errors = [];
  if (!alt_text || alt_text.length > 250) errors.push('Enter a photo description of up to 250 characters.');
  if (!consent_name || consent_name.length > 200) errors.push('Enter the name of the person who gave consent.');
  if (!validDate(consent_date)) errors.push('Enter a valid consent date from 1900-01-01 through today.');
  if (!['yes', 'no'].includes(child)) errors.push('Say whether a child appears in this photo.');
  if (child === 'yes' && (!guardian_name || guardian_name.length > 200)) errors.push('Enter the consenting guardian’s name.');
  if ((child === 'yes' || guardian_consent_date) && !validDate(guardian_consent_date)) errors.push('Enter a valid guardian consent date from 1900-01-01 through today.');
  if (body.confirm !== 'yes') errors.push('Confirm that consent covers public use of this photo.');
  return { errors, values: { alt_text, consent_name, consent_date, includes_child: child === 'yes', guardian_name: child === 'yes' ? guardian_name : null, guardian_consent_date: child === 'yes' ? guardian_consent_date : null } };
}

module.exports = { isUsable, importCandidates, reviewValues, safeKey, getFile, today, dateValue };
