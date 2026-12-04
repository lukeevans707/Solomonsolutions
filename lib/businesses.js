// SRCA-owned businesses (job creation pillar).
//
//   Site Editor > Businesses   profiles: title, description, image, shown/hidden
//   Field app > Businesses     labor days: hours, employees, wage, revenue, expenses
//   Admin > Business reports   approve or reject each labor day
//   About page                 condensed profile blocks with figures from approved days
//
// Money is in Solomon Islands dollars (SBD), the currency field staff are paid in.
// Nothing is hard-deleted: rejected days keep status 'rejected', and a retired
// business is hidden (BusinessActive = false).
const { getDb } = require('./db');

const CURRENCY = 'SBD';

const EXPENSE_TYPES = [
  { value: 'supplies', label: 'Supplies and stock' },
  { value: 'rent', label: 'Rent' },
  { value: 'transport', label: 'Transport' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'utilities', label: 'Power and water' },
  { value: 'other', label: 'Other' },
];
const EXPENSE_VALUES = EXPENSE_TYPES.map((t) => t.value);
const expenseLabel = (value) => (EXPENSE_TYPES.find((t) => t.value === value) || { label: value }).label;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const num = (v) => (v == null || v === '' ? 0 : Number(v));
const pad = (n) => String(n).padStart(2, '0');

/** "SBD 1,234" (whole dollars) or with cents when digits = 2. */
function money(value, digits = 0) {
  const n = num(value);
  return `${CURRENCY} ${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function monthLabel(key) {
  const m = MONTH_RE.exec(key || '');
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}

/** The current month and the 11 before it, newest first: [{ key: '2026-12', label: 'December 2026' }]. */
function recentMonths(today = new Date()) {
  const out = [];
  for (let i = 0; i < 12; i += 1) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    out.push({ key, label: monthLabel(key) });
  }
  return out;
}

/** Whether a month key is one of the 12 the field app offers. */
function isRecentMonth(key, today = new Date()) {
  return recentMonths(today).some((m) => m.key === key);
}

function monthRange(key) {
  const m = MONTH_RE.exec(key);
  const y = Number(m[1]); const mo = Number(m[2]);
  const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${pad(mo + 1)}-01`;
  return { from: `${key}-01`, to: next };
}

// ---------- Profiles (Site Editor > Businesses) ----------

function validateProfile(body = {}) {
  const values = {
    name: String(body.name || '').trim().replace(/\s+/g, ' '),
    description: String(body.description || '').trim(),
    active: body.active === 'on' || body.active === 'true' || body.active === true,
  };
  const errors = [];
  if (!values.name) errors.push('Enter a title.');
  else if (values.name.length > 120) errors.push('Keep the title under 120 characters.');
  if (values.description.length > 600) errors.push('Keep the description under 600 characters.');
  return { values, errors };
}

const profileColumns = (db) => [
  'b.businessid as id', 'b.businessname as name', 'b.businessdescription as description',
  'b.businessimagekey as imageKey', 'b.businessphotoid as photoId', 'b.businessactive as active', 'b.businesssortorder as sortOrder',
  'b.businessupdatedat as updatedAt',
  db.raw("(select count(*)::int from businesslaborday l where l.businessid = b.businessid and l.reviewstatus = 'pending') as pending"),
];

async function listProfiles(db, { activeOnly = false } = {}) {
  const q = db('business as b').select(profileColumns(db)).orderBy([{ column: 'b.businesssortorder' }, { column: 'b.businessname' }]);
  if (activeOnly) q.where('b.businessactive', true);
  return q;
}

async function getProfile(db, id, { activeOnly = false } = {}) {
  const q = db('business as b').select(profileColumns(db)).where('b.businessid', id);
  if (activeOnly) q.where('b.businessactive', true);
  return (await q.first()) || null;
}

/** `photoId` undefined keeps the current photo; a library photo id or null replaces it (and retires any older uploaded image). */
async function saveProfile(db, id, values, photoId) {
  const row = {
    businessname: values.name,
    businessdescription: values.description,
    businessactive: values.active,
    businessupdatedat: db.fn.now(),
  };
  if (photoId !== undefined) { row.businessphotoid = photoId; row.businessimagekey = null; }
  if (id) {
    const current = await db('business').where({ businessid: id }).first('businessactive');
    // Shown or hidden from the edit page: it goes to the end of that list.
    if (current && current.businessactive !== values.active) row.businesssortorder = await nextSortOrder(db);
    await db('business').where({ businessid: id }).update(row);
    return id;
  }
  row.businesssortorder = await nextSortOrder(db);
  const [created] = await db('business').insert(row).returning('businessid');
  return created.businessid;
}

async function nextSortOrder(db) {
  const row = await db('business').max({ top: 'businesssortorder' }).first();
  return (Number(row && row.top) || 0) + 1;
}

/**
 * Sets the order and visibility from Site Editor > Businesses: `shown` and
 * `hidden` are lists of business ids, top to bottom. Every business must be in
 * exactly one list, so a stale page (someone added a business meanwhile) is
 * refused instead of hiding or reordering what it didn't know about.
 * Returns true when saved.
 */
async function saveOrder(db, shown, hidden) {
  const all = [...shown, ...hidden];
  if (new Set(all).size !== all.length) return false;
  const existing = (await db('business').forUpdate().select('businessid')).map((r) => r.businessid);
  if (existing.length !== all.length || !existing.every((id) => all.includes(id))) return false;
  for (const [index, id] of all.entries()) {
    await db('business').where({ businessid: id })
      .update({ businesssortorder: index + 1, businessactive: index < shown.length, businessupdatedat: db.fn.now() });
  }
  return true;
}

/**
 * Active businesses for the About page, with figures from approved labor days:
 * employees on the latest approved day and hours over the last 30 days.
 * Never throws: with no database (or an error) it returns [].
 */
async function publicProfiles() {
  const dbp = getDb();
  if (!dbp) return [];
  try {
    const db = await dbp;
    const rows = await db('business as b')
      .where('b.businessactive', true)
      .orderBy([{ column: 'b.businesssortorder' }, { column: 'b.businessname' }])
      .select(
        'b.businessid as id', 'b.businessname as name', 'b.businessdescription as description', 'b.businessimagekey as imageKey', 'b.businessphotoid as photoId',
        db.raw(`(select l.employees from businesslaborday l where l.businessid = b.businessid and l.reviewstatus = 'approved'
                 order by l.workdate desc, l.labordayid desc limit 1) as employees`),
        db.raw(`(select coalesce(sum(l.hoursworked), 0) from businesslaborday l where l.businessid = b.businessid
                 and l.reviewstatus = 'approved' and l.workdate > current_date - 30) as hours30`),
        db.raw(`(select coalesce(sum(l.revenue), 0) from businesslaborday l where l.businessid = b.businessid
                 and l.reviewstatus = 'approved') as revenue`),
      );
    // A library photo shows only while it has consent; otherwise the block has no image.
    const { isUsable } = require('./photos');
    for (const r of rows) if (r.photoId && !await isUsable(db, r.photoId)) r.photoId = null;
    return rows.map((r) => ({ ...r, employees: r.employees == null ? null : Number(r.employees), hours30: Math.round(num(r.hours30)), revenue: num(r.revenue) }));
  } catch (err) {
    console.error('Businesses: could not load profiles:', err.message);
    return [];
  }
}

// ---------- Labor days (field app) ----------

/**
 * Reads the labor day form. Expenses come as parallel arrays
 * expenseType[] / expenseAmount[]; blank rows are skipped.
 */
function validateLaborDay(body = {}, today = new Date()) {
  const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
  const types = list(body.expenseType);
  const amounts = list(body.expenseAmount);
  const expenses = [];
  const errors = [];
  for (let i = 0; i < Math.max(types.length, amounts.length); i += 1) {
    const type = String(types[i] || '').trim();
    const raw = String(amounts[i] || '').trim();
    if (!type && !raw) continue;
    const amount = Number(raw);
    if (!EXPENSE_VALUES.includes(type)) errors.push(`Choose a type for expense ${i + 1}.`);
    else if (!raw || !Number.isFinite(amount) || amount <= 0 || amount > 1e8) errors.push(`Enter an amount above 0 for expense ${i + 1}.`);
    expenses.push({ type, amount: raw });
  }
  if (expenses.length > 20) errors.push('Enter at most 20 expenses for one day.');

  const values = {
    clientId: UUID_RE.test(String(body.clientId || '')) ? String(body.clientId).toLowerCase() : null,
    workDate: String(body.workDate || '').trim(),
    hours: String(body.hours ?? '').trim(),
    employees: String(body.employees ?? '').trim(),
    wage: String(body.wage ?? '').trim(),
    revenue: String(body.revenue ?? '').trim(),
    expenses,
  };
  const todayKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  if (!DATE_RE.test(values.workDate) || Number.isNaN(Date.parse(values.workDate))) errors.push('Enter the date worked.');
  else if (values.workDate > todayKey) errors.push('The date worked can\'t be in the future.');
  const check = (raw, label, max, int) => {
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n) || n < 0 || n > max || (int && !Number.isInteger(n))) errors.push(label);
  };
  check(values.hours, 'Enter the total hours worked (0 to 5,000).', 5000, false);
  check(values.employees, 'Enter the number of employees (a whole number, 0 to 500).', 500, true);
  check(values.wage, 'Enter the hourly wage.', 100000, false);
  check(values.revenue || '0', 'Enter the revenue received (0 if none).', 1e9, false);
  if (!values.clientId) errors.push('Something went wrong with this form. Reload the page and try again.');
  return { values, errors };
}

/** Saves a labor day and its expenses as 'pending'. A repeated clientId (double tap) saves once. */
async function addLaborDay(db, businessId, values, staffId) {
  return db.transaction(async (trx) => {
    const existing = await trx('businesslaborday').where({ clientid: values.clientId }).first('labordayid');
    if (existing) return { id: existing.labordayid, duplicate: true };
    const [row] = await trx('businesslaborday').insert({
      businessid: businessId,
      staffid: staffId || null,
      workdate: values.workDate,
      hoursworked: Number(values.hours),
      employees: Number(values.employees),
      hourlywage: Number(values.wage),
      revenue: Number(values.revenue || 0),
      clientid: values.clientId,
    }).returning('labordayid');
    if (values.expenses.length) {
      await trx('businessexpense').insert(values.expenses.map((e) => ({ labordayid: row.labordayid, expensetype: e.type, amount: Number(e.amount) })));
    }
    return { id: row.labordayid, duplicate: false };
  });
}

const dayColumns = (db) => [
  'l.labordayid as id', 'l.businessid as businessId', db.raw("to_char(l.workdate, 'YYYY-MM-DD') as \"workDate\""),
  'l.hoursworked as hours', 'l.employees', 'l.hourlywage as wage', 'l.revenue', 'l.reviewstatus as status',
  'l.receivedat as receivedAt',
  db.raw('(select coalesce(sum(e.amount), 0) from businessexpense e where e.labordayid = l.labordayid) as expenses'),
];

/** The running record on a business page, newest first. */
async function laborDays(db, businessId, limit = 60) {
  return db('businesslaborday as l').where('l.businessid', businessId)
    .orderBy([{ column: 'l.workdate', order: 'desc' }, { column: 'l.labordayid', order: 'desc' }])
    .limit(limit).select(dayColumns(db));
}

/**
 * A simple income statement for one month: revenue, itemized expenses by
 * type, wages (hours × hourly wage), net. Rejected days are left out; pending
 * days are included and counted so the page can say so.
 */
async function monthStatement(db, businessId, key) {
  const { from, to } = monthRange(key);
  const days = db('businesslaborday as l').where('l.businessid', businessId)
    .whereNot('l.reviewstatus', 'rejected').where('l.workdate', '>=', from).where('l.workdate', '<', to);
  const [totals, byType] = await Promise.all([
    days.clone().first(
      db.raw('count(*)::int as days'),
      db.raw("count(*) filter (where l.reviewstatus = 'pending')::int as pending"),
      db.raw('coalesce(sum(l.revenue), 0) as revenue'),
      db.raw('coalesce(sum(l.hoursworked * l.hourlywage), 0) as wages'),
      db.raw('coalesce(sum(l.hoursworked), 0) as hours'),
    ),
    days.clone().join('businessexpense as e', 'e.labordayid', 'l.labordayid')
      .groupBy('e.expensetype').select('e.expensetype as type', db.raw('sum(e.amount) as amount')),
  ]);
  const expenses = EXPENSE_TYPES
    .map((t) => ({ type: t.value, label: t.label, amount: num((byType.find((r) => r.type === t.value) || {}).amount) }))
    .filter((e) => e.amount > 0);
  const wages = num(totals.wages);
  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0) + wages;
  const revenue = num(totals.revenue);
  return {
    key, label: monthLabel(key),
    days: totals.days, pending: totals.pending, hours: num(totals.hours),
    revenue, expenses, wages, totalExpenses, net: revenue - totalExpenses,
  };
}

// ---------- Review (Admin > Business reports) ----------

/** Labor days waiting for review, with business, submitter and expenses. */
async function pendingReports(db) {
  const rows = await db('businesslaborday as l')
    .join('business as b', 'b.businessid', 'l.businessid')
    .leftJoin('staff as s', 's.staffid', 'l.staffid')
    .where('l.reviewstatus', 'pending')
    .orderBy('l.receivedat', 'desc').limit(200)
    .select([...dayColumns(db), 'b.businessname as businessName', 's.stafffirstname', 's.stafflastname', 's.staffemail']);
  if (!rows.length) return rows;
  const items = await db('businessexpense').whereIn('labordayid', rows.map((r) => r.id))
    .orderBy('expenseid').select('labordayid', 'expensetype', 'amount', 'note');
  rows.forEach((r) => {
    r.items = items.filter((i) => i.labordayid === r.id).map((i) => ({ label: expenseLabel(i.expensetype), amount: num(i.amount), note: i.note }));
    r.wages = num(r.hours) * num(r.wage);
  });
  return rows;
}

/** Approve or reject a pending day. Returns false if it was already reviewed. */
async function decide(trx, id, status, staffId) {
  const day = await trx('businesslaborday').where({ labordayid: id }).forUpdate().first('labordayid', 'reviewstatus');
  if (!day || day.reviewstatus !== 'pending') return false;
  await trx('businesslaborday').where({ labordayid: id }).update({ reviewstatus: status, reviewedby: staffId || null, reviewedat: trx.fn.now() });
  return true;
}

module.exports = {
  saveOrder,
  CURRENCY, EXPENSE_TYPES, expenseLabel, money, monthLabel, recentMonths, isRecentMonth, UUID_RE,
  validateProfile, listProfiles, getProfile, saveProfile, publicProfiles,
  validateLaborDay, addLaborDay, laborDays, monthStatement,
  pendingReports, decide,
};
