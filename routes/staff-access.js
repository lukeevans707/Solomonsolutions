// Staff access page (/admin/staff): admins add people, change roles and turn
// sign-in on or off. Mounted inside the admin router, so the person is
// already signed in with a staff role; this file adds "admins only".
//
// The rules (keep staff history and at least one admin, sign people out when
// their access changes) live in lib/staff-access.js, shared with the CLI.
const express = require('express');
const { getDb } = require('../lib/db');
const access = require('../lib/staff-access');
const audit = require('../lib/audit');
const accounts = require('../lib/password-accounts');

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

// A positive whole number, or null. Used for ids and page numbers from the address bar.
function toId(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function db() {
  const dbp = getDb();
  return dbp ? dbp : null;
}
// Where to return after a change: the same search and page the admin was looking at.
function listUrl(query) {
  const params = new URLSearchParams();
  if (typeof query.q === 'string' && query.q.trim()) params.set('q', query.q.trim());
  if (toId(query.page)) params.set('page', String(toId(query.page)));
  const suffix = params.toString();
  return '/admin/staff' + (suffix ? '?' + suffix : '');
}

// The list is filtered by search text and role, and paged. A failed load still renders the page, with an error notice.
router.get('/', async (req, res) => {
  const msg = req.session.staffNotice || null;
  delete req.session.staffNotice;
  const values = req.session.staffForm || {};
  const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const filter = access.FILTERS.includes(req.query.role) ? req.query.role : '';
  let page = toId(req.query.page) || 1;
  let pages = 1;
  let total = 0;
  delete req.session.staffForm;

  let conn;
  let accounts = [];
  try {
    conn = await db();
    if (conn) ({ accounts, page, pages, total } = await access.listAccounts(conn, { search, page, filter }));
  } catch (err) {
    console.error('Staff access: could not load accounts:', err.message);
    return res.status(500).render('admin/staff', {
      title: 'Staff access', active: 'staff', forbidden: false, accounts: [], roles: access.ROLES, roleLabels: access.ROLE_LABELS,
      notice: { type: 'error', text: 'Could not load staff accounts. Please try again.' }, values, dbReady: false, search, filter, page, pages, total,
    });
  }
  res.render('admin/staff', {
    title: 'Staff access', active: 'staff', forbidden: false, accounts, notice: msg, roles: access.ROLES, roleLabels: access.ROLE_LABELS, values, dbReady: Boolean(conn), search, filter, page, pages, total,
  });
});

// Add a person; existing accounts are managed in the list.
// If adding fails, the typed values are kept in the session so the form is filled in again after the redirect.
router.post('/', async (req, res) => {
  const form = {
    email: (req.body.email || '').trim(),
    firstName: (req.body.firstName || '').trim(),
    lastName: (req.body.lastName || '').trim(),
    role: req.body.role || '',
  };
  try {
    const conn = await db();
    if (!conn) throw new access.AccessError('No database is connected.');
    await access.grantAccess(conn, form, req);
  } catch (err) {
    auditRefusal(req, err);
    if (!(err instanceof access.AccessError)) console.error('Staff access: add failed:', err.message);
    notice(req, 'error', err instanceof access.AccessError ? err.message : 'Could not save. Please try again.');
    req.session.staffForm = form; // keep what they typed
  }
  res.redirect('/admin/staff');
});

// Shared guard for changes to an existing row: valid ID, and not yourself.
// Admins can't change their own access (so nobody can raise their own role or lock themselves out).
// The last-admin rule is enforced in lib/staff-access.js.
function targetId(req) {
  const id = toId(req.params.id);
  if (!id) throw new access.AccessError('That account no longer exists.');
  if (req.session.user.staffId !== null && id === req.session.user.staffId) {
    throw new access.AccessError('You can\'t change your own access. Ask another admin.');
  }
  return id;
}

// The role dropdown saves through fetch (X-Requested-With) and gets JSON back;
// a plain form post falls back to a redirect with a notice.
router.post('/:id/role', async (req, res) => {
  const wantsJson = req.get('X-Requested-With') === 'XMLHttpRequest';
  try {
    const conn = await db();
    if (!conn) throw new access.AccessError('No database is connected.');
    await access.setRole(conn, targetId(req), req.body.role, req);
    if (wantsJson) return res.json({ ok: true });
  } catch (err) {
    auditRefusal(req, err);
    if (!(err instanceof access.AccessError)) console.error('Staff access: role change failed:', err.message);
    const message = err instanceof access.AccessError ? err.message : 'Could not save. Please try again.';
    if (wantsJson) return res.status(err instanceof access.AccessError ? 400 : 500).json({ error: message });
    notice(req, 'error', message);
  }
  res.redirect(listUrl(req.query));
});

// Approve a sign-up that is waiting (lib/password-accounts.js) and give it a role.
router.post('/:id/approve', async (req, res) => {
  try {
    const conn = await db();
    if (!conn) throw new access.AccessError('No database is connected.');
    await accounts.approve(conn, targetId(req), String(req.body.role || ''), req);
    notice(req, 'ok', 'Account approved. They can sign in now.');
  } catch (err) {
    auditRefusal(req, err);
    if (!(err instanceof access.AccessError)) console.error('Staff access: approve failed:', err.message);
    notice(req, 'error', err instanceof access.AccessError ? err.message : 'Could not approve. Please try again.');
  }
  res.redirect(listUrl(req.query));
});

// Turning access off needs the confirm box ticked; turning it back on doesn't.
router.post('/:id/access', async (req, res) => {
  const turnOn = req.body.active === 'on';
  try {
    const conn = await db();
    if (!conn) throw new access.AccessError('No database is connected.');
    const id = targetId(req);
    if (req.body.active !== 'on' && req.body.active !== 'off') throw new access.AccessError('Choose whether to turn access on or off.');
    if (!turnOn && req.body.confirm !== 'yes') throw new access.AccessError('Confirm that you want to turn off access.');
    await access.setActive(conn, id, turnOn, req);
    if (turnOn) notice(req, 'ok', 'Access restored.');
  } catch (err) {
    auditRefusal(req, err);
    if (!(err instanceof access.AccessError)) console.error('Staff access: on/off failed:', err.message);
    notice(req, 'error', err instanceof access.AccessError ? err.message : 'Could not save. Please try again.');
  }
  res.redirect(listUrl(req.query));
});

// Removing an account also needs a confirmation; the history rules live in lib/staff-access.js.
router.post('/:id/remove', async (req, res) => {
  try {
    const conn = await db();
    if (!conn) throw new access.AccessError('No database is connected.');
    const id = targetId(req);
    if (req.body.confirm !== 'yes') throw new access.AccessError('Confirm that you want to remove this account.');
    await access.removeAccount(conn, id, req);
  } catch (err) {
    auditRefusal(req, err);
    if (!(err instanceof access.AccessError)) console.error('Staff access: remove failed:', err.message);
    notice(req, 'error', err instanceof access.AccessError ? err.message : 'Could not remove. Please try again.');
  }
  res.redirect(listUrl(req.query));
});

module.exports = router;
