// Audit log of sensitive actions (table AuditLog, db/migrations/004_audit_log.sql).
//
// Two ways to write an event, chosen by how much the action depends on it:
//
//   record(trx, req, event)  Inside a transaction. The change and its audit
//                            row commit together or not at all, so a staff
//                            access change can never happen without a record.
//                            Errors propagate and roll the change back.
//
//   log(req, event)          Best effort, for everything else. A database
//                            hiccup must never stop someone signing in, and
//                            must never turn a field sync into a 500 (the
//                            phone would keep retrying a visit that saved).
//
// Every event is also printed as one "[audit]" JSON line, which Beanstalk
// streams to CloudWatch: a second copy outside the database, and the only one
// in local development without a database.
//
// What not to pass in: passwords, tokens, session IDs, or beneficiary details
// (names, notes, GPS). Field events carry the FieldEntry ID only.
const { getDb } = require('./db');

const OUTCOMES = ['success', 'denied', 'failed'];
// Beanstalk nginx is local; its only network ingress is the ALB security group.
// ALB and nginx append their peers to X-Forwarded-For, so ignore earlier entries.
function trustProxy(address, hop) {
  if (hop === 1) return true;
  return hop === 0 && (address === '::1' || /^(?:::ffff:)?127(?:\.\d{1,3}){3}$/.test(address));
}


// Who is acting: the signed-in person, unless the caller names someone else
// (the command line, or a sign-in that hasn't created a session yet).
function actorFrom(req, actor) {
  if (actor) return { staffId: actor.staffId ?? null, email: actor.email || null };
  const user = req && req.session && req.session.user;
  return user ? { staffId: user.staffId ?? null, email: user.email || null } : { staffId: null, email: null };
}

function row(req, { action, outcome = 'success', targetType = null, targetId = null, message = null, actor = null }) {
  if (!action) throw new Error('audit: action is required');
  if (!OUTCOMES.includes(outcome)) throw new Error(`audit: unknown outcome ${outcome}`);
  const who = actorFrom(req, actor);
  return {
    actorstaffid: who.staffId,
    actoremail: who.email,
    auditaction: action,
    auditoutcome: outcome,
    targettype: targetType,
    targetid: targetId === null || targetId === undefined ? null : String(targetId),
    // Capitalised here so messages that start with a role ("viewer lacks…") read as sentences.
    auditmessage: message ? (String(message).charAt(0).toUpperCase() + String(message).slice(1)).slice(0, 500) : null,
    ipaddress: (req && req.ip && req.ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')) || null,
    // Long enough to tell a phone from a laptop; capped so a hostile header
    // can't bloat the table.
    useragent: req && req.get ? (req.get('user-agent') || '').slice(0, 300) || null : null,
  };
}

function print(r) {
  console.log(`[audit] ${JSON.stringify(r)}`);
}

/** Write inside the caller's transaction (or Knex instance). Throws on failure. */
async function record(trx, req, event) {
  const r = row(req, event);
  print(r);
  await trx('auditlog').insert(r);
}

/** Best effort: never throws, never delays the response on purpose. */
async function log(req, event) {
  let r;
  try {
    r = row(req, event);
  } catch (err) {
    console.error(err.message);
    return;
  }
  print(r);
  const dbp = getDb();
  if (!dbp) return;
  try {
    await (await dbp)('auditlog').insert(r);
  } catch (err) {
    console.error('audit: could not store event:', err.message);
  }
}

/** Newest events first, with the actor's name for the admin page. */
async function recent(db, limit = 100) {
  return db('auditlog as l')
    .leftJoin('staff as s', 's.staffid', 'l.actorstaffid')
    .select('l.*', 's.stafffirstname', 's.stafflastname')
    .orderBy('l.auditat', 'desc')
    .orderBy('l.auditlogid', 'desc')
    .limit(limit);
}

/** Browse the append-only log using a stable timestamp and ID cursor. */
async function backlog(db, { search = '', action = '', before = '', after = '', limit = 100 } = {}) {
  const query = db('auditlog as l')
    .leftJoin('staff as s', 's.staffid', 'l.actorstaffid')
    .leftJoin('beneficiary as b', function () {
      this.onIn('l.targettype', ['beneficiary', 'contact'])
        .andOn(db.raw('b.beneficiaryid::text = l.targetid'));
    })
    .select('l.auditlogid', 'l.auditat', 'l.auditaction', 'l.auditoutcome', 'l.auditmessage',
      'l.actoremail', 'l.targettype', 'l.targetid', 'l.ipaddress', 's.stafffirstname', 's.stafflastname',
      'b.beneficiaryfirstname', 'b.beneficiarylastname');
  if (action) query.where('l.auditaction', action);
  if (search) {
    const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    query.where(function () {
      this.whereRaw("regexp_replace(l.auditaction, '[._]', ' ', 'g') ILIKE ?", [pattern])
        .orWhereILike('l.auditmessage', pattern)
        .orWhereILike('l.actoremail', pattern)
        .orWhereILike('l.targettype', pattern)
        .orWhereILike('l.targetid', pattern)
        .orWhereRaw("concat_ws(' ', s.stafffirstname, s.stafflastname) ILIKE ?", [pattern])
        .orWhereRaw("concat_ws(' ', b.beneficiaryfirstname, b.beneficiarylastname) ILIKE ?", [pattern]);
    });
  }
  const cursor = before || after;
  if (cursor) {
    query.whereRaw(`(l.auditat, l.auditlogid) ${before ? '<' : '>'} (SELECT auditat, auditlogid FROM auditlog WHERE auditlogid = ?)`, [cursor]);
  }
  const direction = after ? 'asc' : 'desc';
  const rows = await query.orderBy('l.auditat', direction).orderBy('l.auditlogid', direction).limit(limit + 1);
  const more = rows.length > limit;
  if (more) rows.pop();
  if (after) rows.reverse();
  return {
    events: rows,
    previous: rows.length && (before || (after && more)) ? String(rows[0].auditlogid) : '',
    next: rows.length && (after || more) ? String(rows[rows.length - 1].auditlogid) : '',
  };
}

async function actions(db) {
  const rows = await db('auditlog').distinct('auditaction').orderBy('auditaction');
  return rows.map((row) => row.auditaction);
}

function actionLabel(action) {
  const words = String(action || '').replace(/[._]+/g, ' ');
  return words ? words[0].toUpperCase() + words.slice(1) : 'Unknown action';
}


/**
 * The recent events for one record (for the "Change history" panel on a
 * record's page). Admins only: who did what is itself sensitive.
 */
async function forTarget(db, targetType, targetId, limit = 15) {
  return db('auditlog as l')
    .leftJoin('staff as s', 's.staffid', 'l.actorstaffid')
    .where({ 'l.targettype': targetType, 'l.targetid': String(targetId) })
    .select('l.auditat', 'l.auditaction', 'l.auditoutcome', 'l.auditmessage', 'l.actoremail', 's.stafffirstname', 's.stafflastname')
    .orderBy('l.auditat', 'desc')
    .orderBy('l.auditlogid', 'desc')
    .limit(limit);
}

module.exports = { record, log, recent, forTarget, backlog, actions, actionLabel, trustProxy, OUTCOMES };
