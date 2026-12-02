// Accountability page data: money in (donations) and money out (budget
// categories), read from PostgreSQL.
//
// Only totals leave this module. The page is public, so no donor names,
// emails or individual gifts are ever selected here.
//
// This never throws. If the database isn't configured (local dev without
// DATABASE_URL) or a query fails, it returns the same shape with empty values,
// and the page shows its "Not yet published" placeholders instead of an error.
const { getDb } = require('./db');

// TODO(database): confirm with SRCA which currency Donation and Budget amounts
// are recorded in. USD is assumed because most donors are in the US.
const CURRENCY = process.env.FINANCE_CURRENCY || 'USD';

// pg returns NUMERIC columns as strings (to avoid float rounding). Convert for
// arithmetic, but keep "no value" as null rather than turning it into 0.
const toNumber = (v) => (v === null || v === undefined ? null : Number(v));

function emptyResult(status) {
  return {
    status, // 'ok' | 'not-configured' | 'error'
    currency: CURRENCY,
    funding: { total: null, donationCount: 0, firstDate: null, lastDate: null, byYear: [] },
    budget: null,
  };
}

async function loadFunding(db) {
  const [summary] = await db('donation').select(
    db.raw('count(*)::int as count'),
    db.raw('sum(donationamount) as total'),
    db.raw('min(donationdate) as first'),
    db.raw('max(donationdate) as last'),
  );

  // Last five years with dated donations, newest first.
  const byYear = await db('donation')
    .whereNotNull('donationdate')
    .select(db.raw('extract(year from donationdate)::int as year'), db.raw('sum(donationamount) as total'))
    .groupByRaw('1')
    .orderBy('year', 'desc')
    .limit(5);

  return {
    total: toNumber(summary.total),
    donationCount: summary.count,
    firstDate: summary.first,
    lastDate: summary.last,
    byYear: byYear.map((r) => ({ year: r.year, total: toNumber(r.total) })),
  };
}

async function loadLatestBudget(db) {
  // The most recent fiscal year that has a budget. Budgets without a year sort last.
  const budget = await db('budget')
    .select('budgetid', 'budgetfiscalyear', 'budgettotalamount')
    .orderByRaw('budgetfiscalyear desc nulls last, budgetid desc')
    .first();
  if (!budget) return null;

  const rows = await db('budgetcategory')
    .where({ budgetid: budget.budgetid })
    .select('budgetcategory', 'budgetcategoryamount', 'budgetcategoryspend')
    .orderByRaw('budgetcategoryamount desc nulls last, budgetcategory');

  const categories = rows.map((r) => ({
    name: r.budgetcategory,
    budgeted: toNumber(r.budgetcategoryamount),
    spent: toNumber(r.budgetcategoryspend),
  }));
  const sum = (key) => (categories.some((c) => c[key] !== null)
    ? categories.reduce((s, c) => s + (c[key] || 0), 0)
    : null);

  return {
    fiscalYear: budget.budgetfiscalyear,
    // Prefer the stated total; fall back to the sum of the categories.
    totalAmount: toNumber(budget.budgettotalamount) ?? sum('budgeted'),
    spentTotal: sum('spent'),
    categories,
  };
}

/** Everything the Accountability page needs, or empty values if it can't be loaded. */
async function loadAccountability() {
  const dbp = getDb();
  if (!dbp) return emptyResult('not-configured');
  try {
    const db = await dbp;
    const [funding, budget] = await Promise.all([loadFunding(db), loadLatestBudget(db)]);
    return { status: 'ok', currency: CURRENCY, funding, budget };
  } catch (err) {
    console.error('Accountability: could not load finance data:', err.message);
    return emptyResult('error');
  }
}

module.exports = { loadAccountability };
