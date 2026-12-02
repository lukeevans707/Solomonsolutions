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
    ipaddress: (req && req.ip) || null,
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

module.exports = { record, log, recent, forTarget, OUTCOMES };
