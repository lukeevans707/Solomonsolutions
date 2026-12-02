// Staff access page (/admin/staff): admins add people, change roles and turn
// sign-in on or off. Mounted inside the admin router, so the person is
// already signed in with a staff role; this file adds "admins only".
//
// The rules (never delete, keep at least one admin, sign people out when
// their access changes) live in lib/staff-access.js, shared with the CLI.
const express = require('express');
const { getDb } = require('../lib/db');
const access = require('../lib/staff-access');
const audit = require('../lib/audit');

const router = express.Router();

// Admins only. Editors and viewers get a plain 403 page.
router.use((req, res, next) => {
  const user = req.session && req.session.user;
  if (user && user.role === 'admin') return next();
  audit.log(req, {
    action: 'access.denied', outcome: 'denied',
    message: `${user ? user.role : 'No role'} tried to use Staff access (${req.method} ${req.originalUrl.split('?')[0]})`,
  });
  return res.status(403).render('admin/staff', {
    title: 'Staff access', active: 'staff', forbidden: true, accounts: [], notice: null, roles: access.ROLES, roleLabels: access.ROLE_LABELS, values: {}, dbReady: true,
  });
});

// One-time message after a change (kept in the session, not the URL).
function notice(req, type, text) {
  req.session.staffNotice = { type, text };
}

// A change the rules refused (your own access, the last admin): worth a
// record, since trying to raise your own access is exactly what an audit
// log is for. Other errors are server problems and go to the error log.
function auditRefusal(req, err) {
  if (!(err instanceof access.AccessError)) return;
  audit.log(req, {
    action: 'staff.change_refused', outcome: 'denied',
    targetType: 'staffaccount', targetId: req.params.id || null,
    message: `${err.message} (${req.method} ${req.originalUrl.split('?')[0]})`,
  });
}

function toId(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function db() {
  const dbp = getDb();
  return dbp ? dbp : null;
}

router.get('/', async (req, res) => {
  const msg = req.session.staffNotice || null;
  delete req.session.staffNotice;
  const values = req.session.staffForm || {};
  delete req.session.staffForm;

  const conn = await db();
  let accounts = [];
  if (conn) {
    try {
      accounts = await access.listAccounts(conn);
    } catch (err) {
      console.error('Staff access: could not load accounts:', err.message);
      return res.status(500).render('admin/staff', {
        title: 'Staff access', active: 'staff', forbidden: false, accounts: [], roles: access.ROLES, roleLabels: access.ROLE_LABELS,
        notice: { type: 'error', text: 'Could not load staff accounts. Please try again.' }, values, dbReady: true,
      });
    }
  }
  res.render('admin/staff', {
    title: 'Staff access', active: 'staff', forbidden: false, accounts, notice: msg, roles: access.ROLES, roleLabels: access.ROLE_LABELS, values, dbReady: Boolean(conn),
  });
});

// Add a person (or update an existing email's role and turn access on).
router.post('/', async (req, res) => {
  const conn = await db();
  if (!conn) { notice(req, 'error', 'No database is connected, so access can\'t be changed here.'); return res.redirect('/admin/staff'); }
  const form = {
    email: (req.body.email || '').trim(),
    firstName: (req.body.firstName || '').trim(),
    lastName: (req.body.lastName || '').trim(),
    role: req.body.role || '',
  };
  try {
    if (form.email.toLowerCase() === String(req.session.user.email || '').toLowerCase()) {
      throw new access.AccessError('You can\'t change your own access. Ask another admin.');
    }
    const r = await access.grantAccess(conn, form, req);
    notice(req, 'ok', r.created
      ? `Added ${form.email.toLowerCase()} as ${form.role}. They can sign in with Google now.`
      : `${form.email.toLowerCase()} already had an account. Their role is now ${form.role}, and access is on.`);
  } catch (err) {
    auditRefusal(req, err);
    if (!(err instanceof access.AccessError)) console.error('Staff access: add failed:', err.message);
    notice(req, 'error', err instanceof access.AccessError ? err.message : 'Could not save. Please try again.');
    req.session.staffForm = form; // keep what they typed
  }
  res.redirect('/admin/staff');
});

// Shared guard for changes to an existing row: valid ID, and not yourself.
function targetId(req) {
  const id = toId(req.params.id);
  if (!id) throw new access.AccessError('That account no longer exists.');
  if (req.session.user.staffId !== null && id === req.session.user.staffId) {
    throw new access.AccessError('You can\'t change your own access. Ask another admin.');
  }
  return id;
}

router.post('/:id/role', async (req, res) => {
  const conn = await db();
  try {
    if (!conn) throw new access.AccessError('No database is connected.');
    await access.setRole(conn, targetId(req), req.body.role, req);
    notice(req, 'ok', 'Role updated. If they were signed in, they need to sign in again.');
  } catch (err) {
    auditRefusal(req, err);
    if (!(err instanceof access.AccessError)) console.error('Staff access: role change failed:', err.message);
    notice(req, 'error', err instanceof access.AccessError ? err.message : 'Could not save. Please try again.');
  }
  res.redirect('/admin/staff');
});

router.post('/:id/access', async (req, res) => {
  const conn = await db();
  const turnOn = req.body.active === 'on';
  try {
    if (!conn) throw new access.AccessError('No database is connected.');
    await access.setActive(conn, targetId(req), turnOn, req);
    notice(req, 'ok', turnOn ? 'Access turned on.' : 'Access turned off. They have been signed out.');
  } catch (err) {
    auditRefusal(req, err);
    if (!(err instanceof access.AccessError)) console.error('Staff access: on/off failed:', err.message);
    notice(req, 'error', err instanceof access.AccessError ? err.message : 'Could not save. Please try again.');
  }
  res.redirect('/admin/staff');
});

module.exports = router;
