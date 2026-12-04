// The figure shown on each pillar of the home page, read straight from
// approved field reports:
//   Education     families whose school-age children are going to school
//   Basic needs   families with clean water, a safe home and enough food
//   Job creation  revenue SRCA's businesses have earned to date (approved
//                 labor days; each business also shows its own total)
// A family counts by its latest approved family check that answered every
// question in the measure ("Not checked" answers are skipped). Only totals
// leave this module. Never throws: with no database it returns nulls.
const { getDb } = require('./db');

const MEASURES = {
  education: ['school_attending'],
  'basic-needs': ['basic_water', 'basic_home', 'basic_food'],
};

/** rows: [{ unit, entry, date, code, answer }] → families whose latest complete check was all "yes". */
function countFamilies(rows, codes) {
  const byUnit = new Map();
  rows.filter((r) => codes.includes(r.code)).forEach((r) => {
    if (!byUnit.has(r.unit)) byUnit.set(r.unit, new Map());
    const visits = byUnit.get(r.unit);
    if (!visits.has(r.entry)) visits.set(r.entry, { date: String(r.date), entry: r.entry, answers: {} });
    visits.get(r.entry).answers[r.code] = r.answer;
  });
  let count = 0;
  byUnit.forEach((visits) => {
    const complete = [...visits.values()]
      .filter((v) => codes.every((c) => v.answers[c] === 'yes' || v.answers[c] === 'no'))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.entry - b.entry));
    const latest = complete[complete.length - 1];
    if (latest && codes.every((c) => latest.answers[c] === 'yes')) count += 1;
  });
  return count;
}

async function loadPillarMetrics() {
  const empty = { education: null, 'basic-needs': null, 'job-creation': null };
  const dbp = getDb();
  if (!dbp) return empty;
  try {
    const db = await dbp;
    const codes = [...new Set(Object.values(MEASURES).flat())];
    const [rows, revenue] = await Promise.all([
      db({ a: 'fieldentrychecklistanswer' })
        .join({ f: 'fieldentry' }, 'f.fieldentryid', 'a.fieldentryid')
        .leftJoin({ fb: 'fieldentrybeneficiary' }, 'fb.fieldentryid', 'f.fieldentryid')
        .where('f.fieldentryreviewstatus', 'approved')
        .whereIn('a.checklistitemcode', codes)
        .whereIn('a.checklistanswer', ['yes', 'no'])
        .select({
          unit: db.raw("coalesce('b' || fb.beneficiaryid, 'e' || f.fieldentryid)"),
          entry: 'f.fieldentryid',
          date: db.raw("to_char(f.fieldentrydate, 'YYYY-MM-DD')"),
          code: 'a.checklistitemcode',
          answer: 'a.checklistanswer',
        }),
      db({ l: 'businesslaborday' })
        .join({ b: 'business' }, 'b.businessid', 'l.businessid')
        .where({ 'l.reviewstatus': 'approved', 'b.businessactive': true })
        .sum({ total: 'l.revenue' }).first(),
    ]);
    return {
      education: countFamilies(rows, MEASURES.education),
      'basic-needs': countFamilies(rows, MEASURES['basic-needs']),
      'job-creation': Number((revenue && revenue.total) || 0),
    };
  } catch (err) {
    console.error('Pillar metrics: could not load field results:', err.message);
    return empty;
  }
}

module.exports = { loadPillarMetrics, countFamilies, MEASURES };
