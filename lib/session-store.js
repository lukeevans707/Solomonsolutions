// express-session store backed by the PostgreSQL "session" table.
//
// Why sessions live in the database: the app can run on more than one server
// behind the load balancer. If logins were kept in one server's memory, a
// visitor whose next request reached the other server would be signed out.
//
// The table layout (sid, sess JSON, expire) is the one connect-pg-simple uses
// (see db/schema.sql). We use Knex through lib/db.js instead of that package
// because lib/db.js reads the database password from Secrets Manager
// asynchronously, and this store can wait for that on first use.
const session = require('express-session');
const { getDb } = require('./db');

// Expired rows are deleted at most this often, from whichever server notices.
const PRUNE_EVERY_MS = 60 * 60 * 1000;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

class KnexSessionStore extends session.Store {
  constructor() {
    super();
    this.lastPrune = 0;
  }

  expiryFor(sess) {
    const ms = sess && sess.cookie && sess.cookie.expires
      ? new Date(sess.cookie.expires).getTime()
      : Date.now() + DEFAULT_TTL_MS;
    return new Date(ms);
  }

  async db() {
    const dbp = getDb();
    if (!dbp) throw new Error('No database configured for sessions');
    return dbp;
  }

  get(sid, cb) {
    this.db()
      .then(async (db) => {
        const row = await db('session').where({ sid }).andWhere('expire', '>', new Date()).first('sess');
        if (!row) return null;
        const sess = typeof row.sess === 'string' ? JSON.parse(row.sess) : row.sess;
        if (!sess.user) return sess;
        const account = await db('staffaccount').where({ staffid: sess.user.staffId }).first('isactive', 'removedat', 'accessrole');
        return account && account.isactive && !account.removedat && account.accessrole === sess.user.role ? sess : null;
      })
      .then((sess) => cb(null, sess))
      .catch(cb);
  }

  set(sid, sess, cb = () => {}) {
    this.db()
      .then(async (db) => {
        await db('session')
          .insert({ sid, sess: JSON.stringify(sess), expire: this.expiryFor(sess) })
          .onConflict('sid')
          .merge();
        this.maybePrune(db);
      })
      .then(() => cb(null))
      .catch(cb);
  }

  touch(sid, sess, cb = () => {}) {
    this.db()
      .then((db) => db('session').where({ sid }).update({ expire: this.expiryFor(sess) }))
      .then(() => cb(null))
      .catch(cb);
  }

  destroy(sid, cb = () => {}) {
    this.db()
      .then((db) => db('session').where({ sid }).del())
      .then(() => cb(null))
      .catch(cb);
  }

  maybePrune(db) {
    if (Date.now() - this.lastPrune < PRUNE_EVERY_MS) return;
    this.lastPrune = Date.now();
    db('session').where('expire', '<', new Date()).del()
      .catch((err) => console.error('Session prune failed:', err.message));
  }
}

module.exports = { KnexSessionStore };
