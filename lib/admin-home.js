// Numbers for the admin home page (/admin): what needs attention today.
// Every figure is something a person can act on and links to the list that
// holds it, so the page is a to-do list, not a report. Admin-only items
// (field approval for admins and editors, sign-ups for admins) are only
// looked up for those roles.
const inquiries = require('./inquiries');
const { averageReportsReceivedPerDay } = require('./field-reports');

// A failed lookup shows "—" for that tile and the rest of the page still loads.
async function safely(label, fn, fallback = null) {
  try { return await fn(); } catch (err) { console.error(`Admin home: could not load ${label}:`, err.message); return fallback; }
}

async function load(db, role) {
  const admin = role === 'admin';
  const reviewer = admin || role === 'editor'; // field approval
  const [inq, toConvert, reportAverage, conflicts, signups, corrections] = await Promise.all([
    safely('inquiries', () => inquiries.homeSummary(db), null),
    // Contract signed inquiries waiting for an admin to convert them to donors.
    safely('signed inquiries', async () => Number((await db('inquiry').where({ inquirystatus: 'contract_signed' }).whereNull('inquirydonorid').count({ n: '*' }).first()).n), null),
    safely('field reports', () => averageReportsReceivedPerDay(db), null),
    reviewer ? safely('field conflicts', async () => {
      // Reports waiting for approval, plus sync problems (Admin > Field approval).
      const [events, dupes, pending] = await Promise.all([
        db('field_event').where({ conflicted: true }).count({ n: '*' }).first(),
        db('field_event_duplicate').whereNull('decision').count({ n: '*' }).first(),
        db('fieldentry as f').join('field_event as e', 'e.head_entry_id', 'f.fieldentryid')
          .where({ 'f.fieldentryreviewstatus': 'pending', 'e.conflicted': false }).count({ n: '*' }).first(),
      ]);
      return Number(events.n) + Number(dupes.n) + Number(pending.n);
    }, null) : null,
    admin ? safely('sign-ups', async () => Number((await db('staffaccount').where({ pendingapproval: true }).whereNull('removedat').count({ n: '*' }).first()).n), null) : null,
    // Gift corrections waiting for an editor or admin (People > Donors > corrections).
    reviewer ? safely('gift corrections', async () => Number((await db('donation_correction').where({ status: 'pending' }).count({ n: '*' }).first()).n), null) : null,
  ]);
  return { inquiries: inq, toConvert, reportAverage, conflicts, signups, corrections, admin };
}

/** The "Needs attention" rows, in order of urgency. Rows with nothing to do are left out. */
function attention(data) {
  const rows = [];
  const add = (count, one, many, href) => { if (count) rows.push({ count, text: count === 1 ? one : many, href }); };
  if (data.inquiries) {
    add(data.inquiries.overdue, 'inquiry has waited too long for a reply', 'inquiries have waited too long for a reply', '/admin/inquiries?view=new&age=overdue');
    add(data.inquiries.new - data.inquiries.overdue, 'new inquiry to answer', 'new inquiries to answer', '/admin/inquiries?view=new');
  }
  add(data.signups, 'staff sign-up waiting for approval', 'staff sign-ups waiting for approval', '/admin/staff');
  add(data.conflicts, 'field record needs review', 'field records need review', '/admin/field-approval');
  add(data.toConvert, 'signed inquiry to convert to a donor', 'signed inquiries to convert to donors', '/admin/inquiries');
  add(data.corrections, 'gift correction to review', 'gift corrections to review', '/admin/donor-corrections');
  return rows;
}

module.exports = { load, attention };
