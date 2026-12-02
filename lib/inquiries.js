// Inquiries from the public Get involved form (table Inquiry).
// The website saves them; staff read them in the admin portal and mark each
// one replied or closed. Inquiries are never deleted.
const audit = require('./audit');

const STATUSES = [
  { value: 'new', label: 'New' },
  { value: 'replied', label: 'Replied' },
  { value: 'closed', label: 'Closed' },
];
const INTEREST_LABELS = { volunteer: 'Volunteer', donate: 'Donate', partner: 'Partner' };
const LIST_LIMIT = 200;

// The form asks for one name; the table keeps first and last separately.
function splitName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first: null, last: null };
  return { first: parts[0], last: parts.slice(1).join(' ') || null };
}

/** Save a validated form submission. `values` comes from routes/public.js. */
async function saveInquiry(db, values) {
  const { first, last } = splitName(values.name);
  const [r] = await db('inquiry').insert({
    inquiryemail: values.email.slice(0, 200),
    inquirymessage: values.message.slice(0, 5000),
    inquirydate: db.raw("(now() at time zone 'Pacific/Guadalcanal')::date"), // SRCA's own calendar day
    inquiryfirstname: first && first.slice(0, 80),
    inquirylastname: last && last.slice(0, 120),
    inquiryphone: values.phone ? values.phone.slice(0, 40) : null,
    inquiryinterest: values.interest,
    inquiryorgtype: values.orgType,
    inquiryorganization: values.organization ? values.organization.slice(0, 150) : null,
    inquirynewsletteroptin: values.newsletter === true,
    inquirycontactconsent: values.consent === true,
    inquirystatus: 'new',
  }).returning('inquiryid');
  return r.inquiryid;
}

function shape(r) {
  return {
    id: r.inquiryid,
    name: [r.inquiryfirstname, r.inquirylastname].filter(Boolean).join(' '),
    email: r.inquiryemail,
    phone: r.inquiryphone,
    message: r.inquirymessage,
    date: r.inquirydate,
    receivedAt: r.inquiryreceivedat,
    interest: r.inquiryinterest,
    interestLabel: INTEREST_LABELS[r.inquiryinterest] || null,
    orgType: r.inquiryorgtype,
    organization: r.inquiryorganization,
    newsletter: r.inquirynewsletteroptin === true,
    status: r.inquirystatus || 'new',
    statusLabel: (STATUSES.find((s) => s.value === r.inquirystatus) || STATUSES[0]).label,
  };
}

/** view = 'new' (default), 'replied', 'closed' or 'all'. Newest first. */
async function listInquiries(db, { view, q }) {
  const query = db('inquiry')
    .orderByRaw('inquirydate desc nulls last, inquiryid desc')
    .limit(LIST_LIMIT + 1);
  if (view !== 'all') query.where('inquirystatus', view);
  const words = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  words.forEach((w) => {
    const like = `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    query.where((qb) => ['inquiryfirstname', 'inquirylastname', 'inquiryemail', 'inquiryorganization', 'inquirymessage']
      .forEach((col) => qb.orWhereRaw(`lower(coalesce(${col}, '')) like ?`, [like])));
  });
  const [rows, countRows] = await Promise.all([
    query,
    db('inquiry').groupBy('inquirystatus').select('inquirystatus').count({ n: '*' }),
  ]);
  const counts = { new: 0, replied: 0, closed: 0, all: 0 };
  countRows.forEach((c) => { counts[c.inquirystatus] = Number(c.n); counts.all += Number(c.n); });
  return { more: rows.length > LIST_LIMIT, inquiries: rows.slice(0, LIST_LIMIT).map(shape), counts };
}

async function getInquiry(db, id) {
  if (!/^\d{1,9}$/.test(String(id))) return null;
  const row = await db('inquiry').where({ inquiryid: Number(id) }).first();
  return row ? shape(row) : null;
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

module.exports = { STATUSES, INTEREST_LABELS, saveInquiry, listInquiries, getInquiry, setStatus, splitName };
