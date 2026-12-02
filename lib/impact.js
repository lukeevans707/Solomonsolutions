// Impact page data: what changed for the families SRCA works with, read from
// approved field events (field app checklists) in PostgreSQL.
//
// Public page, so only totals leave this module: never names, notes, exact
// places or single records. Only events staff have approved are counted.
// A figure based on fewer than MIN_GROUP families is not shown, because a
// small group could identify a family.
//
// Like lib/accountability.js, this never throws: if the database is missing or
// a query fails it returns the same shape with empty values.
const { getDb } = require('./db');

const MIN_GROUP = 5;

// Each result is the share of families where every listed checklist item was
// "yes" on a visit. "Not checked" answers don't count either way.
const MEASURES = [
  {
    key: 'education',
    label: 'Students enrolled in school',
    codes: ['school_enrolled'],
    standard: 'A field officer visits the family and checks with the student and the school that the student is enrolled this term.',
  },
  {
    key: 'water',
    label: 'Families with clean water',
    codes: ['wash_water_flows', 'wash_water_clear'],
    standard: 'Water comes out of the family\'s tap or tank, and it looks clear and has no smell.',
  },
  {
    key: 'sanitation',
    label: 'Families with safe sanitation',
    codes: ['wash_toilet_usable', 'wash_soap'],
    standard: 'The family\'s toilet or latrine is usable, and there is soap at the handwashing station.',
  },
];

const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);

/**
 * Turns checklist answer rows into one result per measure.
 * rows: [{ unit, entry, date, code, answer }] where unit is a family (or the
 * event itself if no family was linked), answer is 'yes' or 'no'.
 */
function summarise(rows, measure) {
  // visits[unit][entry] = { date, answers: { code: answer } }
  const visits = new Map();
  rows.filter((r) => measure.codes.includes(r.code)).forEach((r) => {
    if (!visits.has(r.unit)) visits.set(r.unit, new Map());
    const byEntry = visits.get(r.unit);
    if (!byEntry.has(r.entry)) byEntry.set(r.entry, { date: r.date, entry: r.entry, answers: {} });
    byEntry.get(r.entry).answers[r.code] = r.answer;
  });

  let families = 0; let latestYes = 0;
  let repeat = 0; let firstYes = 0; let repeatLatestYes = 0;
  visits.forEach((byEntry) => {
    // Only visits where every item in the measure was checked.
    const complete = [...byEntry.values()]
      .filter((v) => measure.codes.every((c) => v.answers[c] === 'yes' || v.answers[c] === 'no'))
      .sort((a, b) => (String(a.date) < String(b.date) ? -1 : String(a.date) > String(b.date) ? 1 : a.entry - b.entry));
    if (!complete.length) return;
    const ok = (v) => measure.codes.every((c) => v.answers[c] === 'yes');
    const first = complete[0];
    const latest = complete[complete.length - 1];
    families += 1;
    if (ok(latest)) latestYes += 1;
    if (complete.length > 1) {
      repeat += 1;
      if (ok(first)) firstYes += 1;
      if (ok(latest)) repeatLatestYes += 1;
    }
  });

  const shown = families >= MIN_GROUP;
  const trendShown = repeat >= MIN_GROUP;
  return {
    key: measure.key,
    label: measure.label,
    standard: measure.standard,
    families,
    percent: shown ? pct(latestYes, families) : null,
    trend: trendShown ? { families: repeat, first: pct(firstYes, repeat), latest: pct(repeatLatestYes, repeat) } : null,
  };
}

function emptyResult(status) {
  return {
    status, // 'ok' | 'not-configured' | 'error'
    minGroup: MIN_GROUP,
    people: null,
    visits: null,
    villages: null,
    islands: null,
    lastUpdated: null,
    measures: MEASURES.map((m) => ({ key: m.key, label: m.label, standard: m.standard, families: 0, percent: null, trend: null })),
    jobs: { families: 0, reached: 0, percent: null },
  };
}

const approved = (db) => db('fieldentry').where('fieldentryreviewstatus', 'approved');

async function loadImpact() {
  const dbp = getDb();
  if (!dbp) return emptyResult('not-configured');
  try {
    const db = await dbp;
    const codes = MEASURES.flatMap((m) => m.codes);
    const [people, reach, answers, families, jobFamilies] = await Promise.all([
      // Everyone SRCA serves (the contacts list).
      db('beneficiary').count({ n: '*' }).first(),
      // Places come from "Village, Island" in the event's location.
      approved(db).select(
        db.raw('count(*)::int as visits'),
        db.raw("count(distinct nullif(lower(trim(split_part(fieldentrylocation, ',', 1))), ''))::int as villages"),
        db.raw("count(distinct nullif(lower(trim(split_part(fieldentrylocation, ',', 2))), ''))::int as islands"),
        db.raw('max(fieldentrydate) as last'),
      ).first(),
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
      // Families SRCA has visited (linked to an approved event)...
      db({ fb: 'fieldentrybeneficiary' })
        .join({ f: 'fieldentry' }, 'f.fieldentryid', 'fb.fieldentryid')
        .where('f.fieldentryreviewstatus', 'approved')
        .countDistinct({ n: 'fb.beneficiaryid' }).first(),
      // ...and those with work through a job-creation project or business event.
      db({ fb: 'fieldentrybeneficiary' })
        .join({ f: 'fieldentry' }, 'f.fieldentryid', 'fb.fieldentryid')
        .leftJoin({ p: 'project' }, 'p.projectid', 'f.projectid')
        .where('f.fieldentryreviewstatus', 'approved')
        .where((q) => q.where('f.fieldentrytype', 'business').orWhere('p.fieldentryproject', 'Job creation'))
        .countDistinct({ n: 'fb.beneficiaryid' }).first(),
    ]);

    const reached = Number(families.n);
    const withJobs = Number(jobFamilies.n);
    return {
      status: 'ok',
      minGroup: MIN_GROUP,
      people: Number(people.n),
      visits: reach.visits,
      villages: reach.villages,
      islands: reach.islands,
      lastUpdated: reach.last,
      measures: MEASURES.map((m) => summarise(answers, m)),
      jobs: { families: withJobs, reached, percent: reached >= MIN_GROUP ? pct(withJobs, reached) : null },
    };
  } catch (err) {
    console.error('Impact: could not load field results:', err.message);
    return emptyResult('error');
  }
}

module.exports = { loadImpact, summarise, MEASURES, MIN_GROUP };
