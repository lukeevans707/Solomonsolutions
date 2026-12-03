// Null-safe helpers for templates.
// Much of SRCA's data doesn't exist yet (no ERD, no database). Every value a
// page shows goes through these helpers, so a missing value shows a clear
// placeholder instead of "null", "undefined" or a made-up number.

const MISSING = 'Not yet reported';

/** True when a value has nothing worth showing. */
function isMissing(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  if (typeof value === 'number' && Number.isNaN(value)) return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

/** Show a value, or a fallback when it's missing. */
function text(value, fallback = MISSING) {
  return isMissing(value) ? fallback : String(value);
}

/** Format a number with thousands separators; missing → fallback. */
function number(value, fallback = '—') {
  if (isMissing(value)) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('en-US') : fallback;
}

/** Format money in a given currency; missing → fallback. Whole dollars unless `digits` is 2 (use that for individual gifts, where the cents matter). */
function money(value, currency = 'USD', fallback = 'Not yet published', digits = 0) {
  if (isMissing(value)) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return n.toLocaleString('en-US', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Format a date as "1 Dec 2026"; missing or invalid → fallback. */
function date(value, fallback = 'No date') {
  if (isMissing(value)) return fallback;
  const m = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const d = value instanceof Date ? value : m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(value);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Date and time as "2 Dec 2026, 14:05 GMT+11", in Solomon Islands time by
 * default, because that is where SRCA staff read it. Missing → fallback.
 */
function dateTime(value, fallback = 'No date', timeZone = 'Pacific/Guadalcanal') {
  if (isMissing(value)) return fallback;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone, timeZoneName: 'short',
  });
}

/** A list that is never null, so templates can always call .length / .map. */
function list(value) {
  return Array.isArray(value) ? value : [];
}

/** Two-letter initials for avatars; missing → '?'. */
function initials(name) {
  if (isMissing(name)) return '?';
  return String(name).trim().split(/\s+/).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
}

// Staff site top bar and sidebars (lib/admin-nav.js), reached as display.nav in views.
const nav = require('./admin-nav');

module.exports = { MISSING, isMissing, text, number, money, date, dateTime, list, initials, nav };
