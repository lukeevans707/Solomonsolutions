// Staff and field agent sign-in with Google (OpenID Connect).
//
// How it works:
//   1. /auth/google sends the browser to Google with a random "state" and
//      "nonce" saved in the session.
//   2. Google sends the browser back to /auth/google/callback with a code. We
//      check the state (so another site can't start a sign-in for you), swap
//      the code for Google's signed ID token, and verify the token's signature,
//      audience, expiry and nonce with Google's own library.
//   3. Google only proves who the person is. Whether they may use SRCA's
//      tools is decided here, by the StaffAccount table (an allow-list):
//        * matched by Google's permanent account ID (GoogleSub) once linked;
//        * on a first sign-in, matched by email, and the GoogleSub is saved so
//          a later email change at Google can't hand the access to someone else;
//        * inactive accounts are refused (access is retired, never deleted).
//   4. The session ID is regenerated (prevents session fixation) and stores
//      only the staff ID, name, email and role.
//
// Audit: every sign-in, refused sign-in, sign-out and permission denial for
// a signed-in person is written to the audit log (lib/audit.js). Anonymous
// visitors being sent to the login page are not: that happens on every
// visit and would bury the events that matter.
//
// MFA: the second factor is Google's 2-Step Verification (phone prompt, code,
// passkey or security key); SRCA never handles passwords or codes. We ask
// Google to tell us whether a second factor was used (the "amr" claim), record
// the answer, and can refuse staff who didn't use one. See lib/mfa.js for the
// STAFF_MFA setting and its lockout warning.
//
// Bootstrapping the first admin: StaffAccount starts empty. Emails listed in
// ADMIN_EMAILS (env var or the AWS app secret) are let in as admins and get a
// Staff + StaffAccount row created on their first sign-in. Keep the list
// short and remove names once real admins exist.
const crypto = require('crypto');
const express = require('express');
const { OAuth2Client } = require('google-auth-library');
const { getDb } = require('./db');
const { PLACEHOLDER } = require('./secrets');
const audit = require('./audit');
const { lockAccessChanges } = require('./staff-access');
const mfa = require('./mfa');
const rateLimit = require('express-rate-limit');
const passwordLogin = require('./password-login');
const accounts = require('./password-accounts');
const emailConfirm = require('./email-confirm');

const SCOPES = ['openid', 'email', 'profile'];

// Which roles may use which area. 'admin' can use everything.
const AREAS = {
  staff: { roles: ['admin', 'editor', 'viewer'], login: '/staff/login', home: '/admin', maxAgeMs: 12 * 60 * 60 * 1000 },
  // Field agents get 30 days so they can keep working offline in the provinces.
  field: { roles: ['admin', 'field'], login: '/field/login', home: '/field/home', maxAgeMs: 30 * 24 * 60 * 60 * 1000 },
};

// "Keep me signed in" on the staff sign-in page. Without it a staff session
// ends 12 hours after the last page view, because the portal holds donor
// personal data and may be used on shared computers. With it the session
// lasts as long as a field agent's. Turning someone's access off or changing
// their role still signs them out at once (lib/staff-access.js), so a long
// session can't outlive their access.
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;

// Messages shown on the login pages. Kept here so routes pass a short code.
const MESSAGES = {
  cancelled: 'Sign-in was cancelled. Try again when you are ready.',
  'no-access': 'This Google account doesn\'t have SRCA access. Ask an SRCA admin to add your email.',
  inactive: 'Your SRCA access has been turned off. Ask an SRCA admin if this is a mistake.',
  mismatch: 'This email is already linked to a different Google account. Sign in with that account, or ask an SRCA admin.',
  'wrong-area': 'Your account can\'t use this part of SRCA\'s tools.',
  unverified: 'Google hasn\'t verified this email address yet, so it can\'t be used to sign in.',
  expired: 'That sign-in link expired. Please try again.',
  'not-configured': 'Google sign-in isn\'t set up on this server yet.',
  'no-database': 'Sign-in is temporarily unavailable. Please try again soon.',
  'mfa-required': 'SRCA staff must use 2-Step Verification. Turn it on for your Google account (myaccount.google.com/security), then sign in again.',
  'bad-credentials': 'That username or password didn\'t work, or the account is temporarily locked. Check them and try again, or wait 15 minutes.',
  'password-off': 'Password sign-in is turned off. Use Google sign-in.',
  pending: 'Your account is waiting for an SRCA admin to approve it. You can sign in once it has been approved.',
  failed: 'Something went wrong while signing in. Please try again.',
};

const usable = (v) => Boolean(v) && v !== PLACEHOLDER;

function config() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const callbackUrl = process.env.GOOGLE_CALLBACK_URL
    || (process.env.FORCE_HTTPS === 'true'
      ? `https://${process.env.CANONICAL_HOST || 'solomonrise.2-03.is404.net'}/auth/google/callback`
      : `http://localhost:${process.env.PORT || 3000}/auth/google/callback`);
  return { clientId, clientSecret, callbackUrl, ready: usable(clientId) && usable(clientSecret) };
}

function adminEmails() {
  return (process.env.ADMIN_EMAILS || '')
    .split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}

// Only allow redirects back into our own staff or field pages.
function safeNext(next, area) {
  if (typeof next === 'string' && /^\/(admin|field)(\/|$|\?)/.test(next) && !next.startsWith('//')) return next;
  return AREAS[area].home;
}

function splitName(payload) {
  return {
    first: payload.given_name || (payload.name || '').split(' ')[0] || null,
    last: payload.family_name || (payload.name || '').split(' ').slice(1).join(' ') || null,
  };
}

/**
 * Decide whether this Google identity may sign in. Returns
 * { ok: true, user } or { ok: false, code } (a MESSAGES key).
 */
async function resolveStaff(payload, req = null) {
  const email = String(payload.email || '').toLowerCase();
  const sub = String(payload.sub);
  const bootstrap = adminEmails().includes(email);
  const name = payload.name || email;

  const dbp = getDb();
  if (!dbp) {
    // Local development without a database: only ADMIN_EMAILS can sign in,
    // and nothing is stored.
    return bootstrap
      ? { ok: true, user: { staffId: null, name, email, role: 'admin' } }
      : { ok: false, code: 'no-access' };
  }
  const db = await dbp;

  return db.transaction(async (trx) => {
    await lockAccessChanges(trx);
    let account = await trx('staffaccount').where({ googlesub: sub }).first();

    if (!account) {
      account = await trx('staffaccount').whereRaw('lower(loginemail) = ?', [email]).first();
      if (account && account.removedat) return { ok: false, code: 'no-access' };
      if (account && account.googlesub && account.googlesub !== sub) return { ok: false, code: 'mismatch' };
      if (account) {
        await trx('staffaccount').where({ staffid: account.staffid }).update({ googlesub: sub });
      }
    }

    if (!account && bootstrap) {
      if (await trx('staff_access_revocation').where({ email }).first()) return { ok: false, code: 'no-access' };
      const { first, last } = splitName(payload);
      const [staff] = await trx('staff')
        .insert({ staffemail: email, stafffirstname: first, stafflastname: last, staffrole: 'Admin' })
        .returning('staffid');
      const staffId = staff.staffid ?? staff;
      await trx('staffaccount').insert({ staffid: staffId, loginemail: email, googlesub: sub, accessrole: 'admin' });
      account = await trx('staffaccount').where({ staffid: staffId }).first();
      await audit.record(trx, req, {
        action: 'staff.bootstrap_admin',
        targetType: 'staffaccount',
        targetId: staffId,
        message: `Created the first admin account for ${email} (from ADMIN_EMAILS)`,
        actor: { staffId, email },
      });
    }

    if (!account) return { ok: false, code: 'no-access' };
    if (!account.isactive || account.removedat) return { ok: false, code: 'inactive' };

    await trx('staffaccount').where({ staffid: account.staffid }).update({ lastloginat: trx.fn.now() });
    const staff = await trx('staff').where({ staffid: account.staffid })
      .first('stafffirstname', 'stafflastname');
    const staffName = [staff && staff.stafffirstname, staff && staff.stafflastname].filter(Boolean).join(' ');
    return {
      ok: true,
      user: { staffId: account.staffid, name: staffName || name, email: account.loginemail, role: account.accessrole },
    };
  });
}

// Remember an error for the next login page view. Kept in the session, not
// the URL, so no email address ends up in links or server logs.
// Codes where Google said who the person is but SRCA refused them; the rest
// are technical failures or the person backing out.
const DENIED = ['no-access', 'inactive', 'mismatch', 'wrong-area', 'unverified', 'mfa-required'];
// Failures that can only happen after a real round trip to Google, so they
// are worth a record even without an email.
const AFTER_GOOGLE = ['failed', 'no-database'];

function fail(req, res, area, code, email) {
  // Only log when Google identified the person, or the failure needed a real
  // Google round trip. Anyone can request the callback URL with junk ("expired",
  // "cancelled"), and the audit table is append-only, so logging those would
  // let a bot bury real events in rows that can never be cleaned up.
  if (email || AFTER_GOOGLE.includes(code)) audit.log(req, {
    action: 'auth.sign_in',
    outcome: DENIED.includes(code) ? 'denied' : 'failed',
    message: `Sign-in to the ${area} area refused: ${code}`,
    actor: { staffId: null, email: email ? String(email).toLowerCase() : null },
  });
  req.session.authError = { code, email: email || null };
  res.redirect(AREAS[area].login);
}

/** Pops the pending login error (if any) for a login page. */
function takeLoginMessage(req) {
  const err = req.session && req.session.authError;
  if (!err) return null;
  delete req.session.authError;
  return { code: err.code, text: MESSAGES[err.code] || MESSAGES.failed, email: err.email };
}

function router() {
  const r = express.Router();

  // Step 1: send the browser to Google.
  r.get('/auth/google', (req, res) => {
    const area = req.query.app === 'field' ? 'field' : 'staff';
    const cfg = config();
    if (!cfg.ready) return fail(req, res, area, 'not-configured');
    // Bind signed-in resets to that account; logged-out users must reauthenticate.
    const pinReset = req.query.pin_reset === '1' && area === 'field';
    const resetUser = pinReset && req.session.user && AREAS.field.roles.includes(req.session.user.role)
      ? req.session.user : null;
    if (req.query.pin_reset === '1' && !pinReset) return res.redirect('/field/login');

    const state = crypto.randomBytes(24).toString('base64url');
    const nonce = crypto.randomBytes(24).toString('base64url');
    // Only the staff form offers the choice; field agents always get 30 days.
    const remember = area === 'staff' && req.query.remember === '1';
    req.session.oauth = {
      state, nonce, area, remember, next: pinReset ? '/field/home?pin_reset=1' : safeNext(req.query.next, area),
      at: Date.now(), pinReset: pinReset ? (resetUser ? { staffId: resetUser.staffId, email: resetUser.email } : {}) : null,
    };

    const client = new OAuth2Client(cfg.clientId, cfg.clientSecret, cfg.callbackUrl);
    res.redirect(client.generateAuthUrl({
      scope: SCOPES,
      state,
      nonce,
      access_type: 'online', // we never call Google APIs later, so no refresh token
      prompt: pinReset ? 'login' : 'select_account',
      ...(pinReset ? { max_age: 0 } : {}),
      include_granted_scopes: false,
      // Ask Google to say whether 2-Step Verification was used (lib/mfa.js).
      ...mfa.authUrlParams(),
    }));
  });

  // Step 2: Google sends the browser back here.
  r.get('/auth/google/callback', async (req, res) => {
    const pending = req.session.oauth;
    delete req.session.oauth;
    let area = pending && pending.area === 'field' ? 'field' : 'staff';

    if (req.query.error) return fail(req, res, area, 'cancelled');
    // No pending sign-in, a wrong state, or older than 10 minutes: start over.
    if (!pending || !req.query.state || req.query.state !== pending.state
      || Date.now() - pending.at > 10 * 60 * 1000 || !req.query.code) {
      return fail(req, res, area, 'expired');
    }

    const cfg = config();
    if (!cfg.ready) return fail(req, res, area, 'not-configured');

    let payload;
    try {
      const client = new OAuth2Client(cfg.clientId, cfg.clientSecret, cfg.callbackUrl);
      const { tokens } = await client.getToken(String(req.query.code));
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: cfg.clientId });
      payload = ticket.getPayload();
      if (!payload || payload.nonce !== pending.nonce) throw new Error('nonce mismatch');
    } catch (err) {
      console.error('Google sign-in failed:', err.message);
      return fail(req, res, area, 'failed');
    }
    if (!payload.email || payload.email_verified !== true) return fail(req, res, area, 'unverified');
    if (pending.pinReset && (!Number.isFinite(payload.auth_time) || payload.auth_time * 1000 < pending.at - 60000
      || payload.auth_time * 1000 > Date.now() + 60000)) return fail(req, res, area, 'failed');

    let result;
    try {
      result = await resolveStaff(payload, req);
    } catch (err) {
      console.error('Staff lookup failed:', err.message);
      return fail(req, res, area, 'no-database');
    }
    if (!result.ok) return fail(req, res, area, result.code, payload.email);
    if (pending.pinReset && pending.pinReset.staffId
      && (result.user.staffId !== pending.pinReset.staffId || result.user.email !== pending.pinReset.email)) {
      return res.redirect('/field/home?pin_reset_failed=1');
    }
    if (area === 'staff' && result.user.role === 'field') {
      area = 'field';
      if (!/^\/field(?:\/|\?|$)/.test(pending.next)) pending.next = AREAS.field.home;
    }
    if (!AREAS[area].roles.includes(result.user.role)) return fail(req, res, area, 'wrong-area', payload.email);

    // MFA check. Done after the allow-list so a refused stranger never learns
    // anything about SRCA's MFA rule, and by role (not area) so an admin can't
    // skip it by signing in through the field app.
    const mfaStatus = mfa.statusFrom(payload);
    if (!mfa.allows(result.user.role, mfaStatus)) {
      return fail(req, res, area, 'mfa-required', payload.email);
    }

    // New session ID now that the person is signed in.
    req.session.regenerate((err) => {
      if (err) return fail(req, res, area, 'failed');
      // mfa is kept so the account panel can show it (views/partials/admin-header.ejs).
      req.session.user = { ...result.user, area, mfa: mfaStatus };
      if (pending.pinReset) req.session.pinResetAuthorized = Date.now();
      // The session is "rolling" (server.js), and express-session re-applies
      // this length on every request, so the choice sticks for the whole session.
      const kept = Boolean(pending.remember);
      req.session.cookie.maxAge = kept ? REMEMBER_MS : AREAS[area].maxAgeMs;
      audit.log(req, {
        action: 'auth.sign_in', targetType: 'staffaccount', targetId: result.user.staffId,
        message: `Signed in to the ${area} area as ${result.user.role}${kept ? ' (kept signed in for 30 days)' : ''}; 2-step: ${mfa.label(mfaStatus)}`,
      });
      let next = pending.next;
      if (area === 'field') {
        const destination = new URL(next, 'http://localhost');
        if (/^\/field(?:\/|$)/.test(destination.pathname)) {
          destination.searchParams.set('field_auth', '1');
          next = destination.pathname + destination.search + destination.hash;
        }
      }
      req.session.save(() => res.redirect(next));
    });
  });

  // Password sign-in (lib/password-login.js) for the staff site and the field
  // app. Rate limited per IP on top of the per-account lockout.
  const passwordArea = (req) => (req.body && req.body.area === 'field' ? 'field' : 'staff');
  r.post('/auth/password', rateLimit({
    windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
    handler: (req, res) => { req.session.authError = { code: 'bad-credentials', email: null }; res.redirect(AREAS[passwordArea(req)].login); },
  }), async (req, res) => {
    let area = passwordArea(req);
    const pinReset = area === 'field' && req.body && req.body.pin_reset === '1';
    // A failed PIN reset goes back to its own page (the field login page would
    // bounce a signed-in agent to Home and lose the message).
    const loginPage = pinReset ? '/field/pin-reset' : AREAS[area].login;
    const refuse = (code) => { req.session.authError = { code, email: null }; res.redirect(loginPage); };
    if (!passwordLogin.sameOrigin(req)) return refuse('expired');

    // "Forgot PIN" for a password account: typing the password again proves it
    // is the owner (the Google flow does this with a fresh Google sign-in).
    const resetUser = pinReset && req.session.user && AREAS.field.roles.includes(req.session.user.role) ? req.session.user : null;

    let result;
    try {
      result = await passwordLogin.passwordSignIn(req.body && req.body.username, req.body && req.body.password, req);
    } catch (err) {
      console.error('Password sign-in failed:', err.message);
      return refuse('failed');
    }
    if (!result.ok) return refuse(result.code);
    if (pinReset && resetUser && (result.user.staffId !== resetUser.staffId || result.user.email !== resetUser.email)) {
      return res.redirect('/field/home?pin_reset_failed=1');
    }

    let next = safeNext(req.body && req.body.next, area);
    // A field agent who uses the staff form is sent to the field app, like Google sign-in.
    if (area === 'staff' && result.user.role === 'field') {
      area = 'field';
      next = AREAS.field.home;
    }
    if (pinReset) next = '/field/home?pin_reset=1';
    if (!AREAS[area].roles.includes(result.user.role)) return refuse('wrong-area');

    // Field agents always get the 30-day session; staff choose with the checkbox.
    const remember = area === 'staff' && Boolean(req.body && req.body.remember === '1');
    req.session.regenerate((err) => {
      if (err) return refuse('failed');
      req.session.user = { ...result.user, area, mfa: 'password' };
      if (pinReset) req.session.pinResetAuthorized = Date.now();
      req.session.cookie.maxAge = remember ? REMEMBER_MS : AREAS[area].maxAgeMs;
      audit.log(req, {
        action: 'auth.sign_in', targetType: 'staffaccount', targetId: result.user.staffId,
        message: `Signed in to the ${area} area as ${result.user.role} with a password${remember ? ' (kept signed in for 30 days)' : ''}; 2-step: ${mfa.label('password')}`,
      });
      if (area === 'field') {
        // Tells the field app to ask for its PIN (field/public/pin.js).
        const destination = new URL(next, 'http://localhost');
        if (/^\/field(?:\/|$)/.test(destination.pathname)) {
          destination.searchParams.set('field_auth', '1');
          next = destination.pathname + destination.search + destination.hash;
        }
      }
      req.session.save(() => res.redirect(next));
    });
  });

  // ---- Create an account with a username and password ----
  // The account has no access until an admin approves it (lib/password-accounts.js).
  const signupForm = (extra = {}) => ({ title: 'Create an account', errors: [], values: {}, done: false, ...extra });
  r.get('/staff/register', (req, res) => {
    if (!accounts.signupEnabled() || !passwordLogin.enabled()) return res.status(404).render('public/not-found', { title: 'Page not found', active: null });
    res.render('public/staff-register', signupForm());
  });
  r.post('/staff/register', rateLimit({
    windowMs: 60 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false,
    handler: (req, res) => res.status(429).render('public/staff-register', signupForm({ errors: ['Too many sign-up attempts from this connection. Please try again in an hour.'] })),
  }), async (req, res) => {
    if (!accounts.signupEnabled() || !passwordLogin.enabled()) return res.status(404).render('public/not-found', { title: 'Page not found', active: null });
    const { values, errors, secret } = accounts.validateSignup(req.body);
    if (!passwordLogin.sameOrigin(req)) return res.status(400).render('public/staff-register', signupForm({ values, errors: ['Something went wrong. Please try again.'] }));
    if (errors.length) return res.status(400).render('public/staff-register', signupForm({ values, errors }));
    try {
      const dbp = getDb();
      if (!dbp) throw new Error('no database');
      await accounts.register(await dbp, req, values, secret);
    } catch (err) {
      console.error('Sign-up failed:', err.message);
      return res.status(503).render('public/staff-register', signupForm({ values, errors: ['Sign-up is temporarily unavailable. Please try again soon.'] }));
    }
    // Same page whether the account was created or the email was already in use.
    res.render('public/staff-register', signupForm({ done: true, emailSetUp: emailConfirm.enabled() }));
  });

  // ---- Confirm the email address from the sign-up email ----
  // GET shows a button (mail scanners that open links can't confirm by accident);
  // POST uses the token once.
  const confirmPage = (res, status, extra) => res.status(status).render('public/staff-confirm', { title: 'Confirm your email', token: '', state: 'form', ...extra });
  r.get('/staff/confirm', (req, res) => confirmPage(res, 200, { token: typeof req.query.token === 'string' ? req.query.token.slice(0, 120) : '' }));
  r.post('/staff/confirm', rateLimit({
    windowMs: 60 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
    handler: (req, res) => confirmPage(res, 429, { state: 'failed' }),
  }), async (req, res) => {
    try {
      const dbp = getDb();
      if (!dbp) return confirmPage(res, 503, { state: 'unavailable' });
      const ok = await emailConfirm.confirm(await dbp, req.body && req.body.token, req);
      return confirmPage(res, ok ? 200 : 400, { state: ok ? 'done' : 'failed' });
    } catch (err) {
      console.error('Email confirmation failed:', err.message);
      return confirmPage(res, 500, { state: 'unavailable' });
    }
  });

  // ---- Change your own password (outside /admin so viewers can use it too) ----
  const needPasswordUser = (req, res) => {
    const user = req.session && req.session.user;
    if (!user || !user.staffId) { res.redirect(AREAS.staff.login); return null; }
    res.locals.currentUser = user;
    return user;
  };
  r.get('/account/password', (req, res) => {
    if (!needPasswordUser(req, res)) return;
    res.render('admin/password', { title: 'Change password', active: '', errors: [], done: false, dbReady: true, flash: null });
  });
  r.post('/account/password', async (req, res) => {
    const user = needPasswordUser(req, res);
    if (!user) return;
    const show = (status, extra) => res.status(status).render('admin/password', { title: 'Change password', active: '', errors: [], done: false, dbReady: true, flash: null, ...extra });
    if (!passwordLogin.sameOrigin(req)) return show(400, { errors: ['Something went wrong. Please try again.'] });
    try {
      const dbp = getDb();
      if (!dbp) return show(503, { errors: ['No database is connected, so the password can\'t be changed.'] });
      const b = req.body || {};
      const problems = await accounts.changePassword(await dbp, req, user.staffId, b.current, b.password, b.confirm);
      if (problems.length) return show(400, { errors: problems });
    } catch (err) {
      console.error('Password change failed:', err.message);
      return show(500, { errors: ['Could not change the password. Please try again.'] });
    }
    show(200, { done: true });
  });

  r.post('/field/api/pin-reset', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const grant = req.session.pinResetAuthorized;
    const allowed = req.get('origin') === `${req.protocol}://${req.get('host')}`
      && req.session.user && AREAS.field.roles.includes(req.session.user.role)
      && Number.isFinite(grant) && Date.now() - grant >= 0 && Date.now() - grant <= 5 * 60 * 1000;
    if (!allowed) return res.status(403).json({ error: 'Reauthentication required' });
    delete req.session.pinResetAuthorized;
    req.session.save((err) => err ? res.status(503).json({ error: 'Please try again' }) : res.json({ ok: true }));
  });

  // Sign out (POST only, so a link on another site can't sign people out).
  r.post('/auth/logout', (req, res) => {
    const area = req.session.user && req.session.user.area === 'field' ? 'field' : 'staff';
    // Logged before the session goes, while we still know who it was.
    if (req.session.user) audit.log(req, { action: 'auth.sign_out', message: `Signed out of the ${area} area` });
    req.session.destroy(() => {
      res.clearCookie('srca.sid');
      res.redirect(area === 'field' ? AREAS.field.login : '/');
    });
  });

  return r;
}

/**
 * Route guard. Not signed in: pages redirect to the login page (remembering
 * where to come back to); API calls and form posts get a 401 JSON instead, so
 * the field app's offline queue keeps the entry instead of mistaking a login
 * page for a successful upload. Signed in with the wrong role: 403.
 */
function requireArea(area) {
  const { roles, login } = AREAS[area];
  return (req, res, next) => {
    const user = req.session && req.session.user;
    // API calls (the field app's sync) get JSON; browser pages and form posts get a redirect.
    const wantsJson = req.originalUrl.includes('/api/') || !req.accepts('html');
    if (!user) {
      if (wantsJson) return res.status(401).json({ error: 'Not signed in' });
      // The login page passes "next" on to /auth/google, so people land back
      // on the page they asked for.
      return res.redirect(`${login}?next=${encodeURIComponent(req.originalUrl)}`);
    }
    if (!roles.includes(user.role)) {
      audit.log(req, {
        action: 'access.denied', outcome: 'denied',
        message: `${user.role} can't use the ${area} area (${req.method} ${req.originalUrl.split('?')[0]})`,
      });
      if (wantsJson) return res.status(403).json({ error: 'Not allowed' });
      req.session.authError = { code: 'wrong-area', email: user.email };
      return res.redirect(login);
    }
    res.locals.currentUser = user;
    next();
  };
}

/** Viewers can look but not change anything: block their form posts. */
function blockViewerWrites(req, res, next) {
  const user = req.session && req.session.user;
  if (user && user.role === 'viewer' && !['GET', 'HEAD'].includes(req.method)) {
    audit.log(req, {
      action: 'access.denied', outcome: 'denied',
      message: `Viewer tried to make a change (${req.method} ${req.originalUrl.split('?')[0]})`,
    });
    return res.status(403).send('Viewers can\'t make changes. Ask an SRCA admin for editor access.');
  }
  next();
}

module.exports = { router, requireArea, blockViewerWrites, takeLoginMessage, config, AREAS, safeNext, resolveStaff };
