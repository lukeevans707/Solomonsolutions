// Audit log page (/admin/audit): admins see the newest sensitive actions,
// newest first. Read-only on purpose: the table refuses changes anyway (see
// db/migrations/004_audit_log.sql), and there is nothing here to edit.
const express = require('express');
const { getDb } = require('../lib/db');
const audit = require('../lib/audit');

const router = express.Router();
const SHOWN = 100;

// Who can read who did what is itself sensitive: admins only.
router.use((req, res, next) => {
  const user = req.session && req.session.user;
  if (user && user.role === 'admin') return next();
  audit.log(req, {
    action: 'access.denied', outcome: 'denied',
    message: `${user ? user.role : 'No role'} tried to read the audit log`,
  });
  return res.status(403).render('admin/audit', {
    title: 'Audit log', active: 'audit', forbidden: true, events: [], dbReady: true, loadError: false, shown: SHOWN,
  });
});

router.get('/', async (req, res) => {
  const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const search = text(req.query.search, 100);
  const action = text(req.query.action, 100);
  const validCursor = (value) => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
  const beforeValue = text(req.query.before, 19);
  const afterValue = text(req.query.after, 19);
  const before = validCursor(beforeValue) ? beforeValue : '';
  const after = !before && validCursor(afterValue) ? afterValue : '';
  const dbp = getDb();
  let events = [], eventTypes = [], previous = '', next = '';
  let loadError = false;
  if (dbp) {
    try {
      const db = await dbp;
      const result = await audit.backlog(db, { search, action, before, after, limit: SHOWN });
      ({ events, previous, next } = result);
      eventTypes = await audit.actions(db);
    } catch (err) {
      console.error('Audit log: could not load events:', err.message);
      loadError = true;
    }
  }
  res.status(loadError ? 500 : 200).render('admin/audit', {
    title: 'Audit log', active: 'audit', forbidden: false, events, dbReady: Boolean(dbp), loadError,
    search, action, eventTypes, previous, next, actionLabel: audit.actionLabel,
  });
});

module.exports = router;
