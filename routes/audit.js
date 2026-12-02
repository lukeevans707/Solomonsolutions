// Audit log page (/admin/audit): admins see the newest sensitive actions,
// newest first. Read-only on purpose: the table refuses changes anyway (see
// db/migrations/004_audit_log.sql), and there is nothing here to edit.
const express = require('express');
const { getDb } = require('../lib/db');
const audit = require('../lib/audit');

const router = express.Router();
const SHOWN = 100; // a page's worth on a phone; older rows stay in the table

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
  const dbp = getDb();
  let events = [];
  let loadError = false;
  if (dbp) {
    try {
      events = await audit.recent(await dbp, SHOWN);
    } catch (err) {
      console.error('Audit log: could not load events:', err.message);
      loadError = true;
    }
  }
  res.status(loadError ? 500 : 200).render('admin/audit', {
    title: 'Audit log', active: 'audit', forbidden: false, events, dbReady: Boolean(dbp), loadError, shown: SHOWN,
  });
});

module.exports = router;
