// Cookie consent for the public site, and the one optional cookie it controls.
//
// Cookies this site uses:
//   srca_consent  essential  Remembers the visitor's cookie choice (so we
//                            don't ask on every page). Set only when they choose.
//   srca.sid      essential  Staff/field sign-in (lib/auth.js). Only set when
//                            someone signs in; never for public visitors.
//   srca_prefs    optional   Remembers the visitor's last "Get involved" choice
//                            (volunteer/donate/partner and organization type)
//                            to pre-fill the form next time. Only with "all".
//
// The choice is stored in a cookie, not a database, so nothing about the
// visitor is kept on our servers. The banner and settings page work without
// JavaScript (plain form posts), which matters on low-end phones.
const express = require('express');

const CONSENT = 'srca_consent';
const PREFS = 'srca_prefs';
const VERSION = 'v1'; // bump if the list of cookies changes, so people are asked again
const MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000; // about 6 months

function cookieOptions(req) {
  return {
    httpOnly: true, // only the server reads these
    sameSite: 'lax',
    secure: req.secure, // HTTPS-only on the live site
    maxAge: MAX_AGE_MS,
    path: '/',
  };
}

/** 'all', 'essential', or null if the visitor hasn't chosen (or chose under an older version). */
function consentOf(req) {
  const raw = req.cookies && req.cookies[CONSENT];
  if (typeof raw !== 'string') return null;
  const [version, choice] = raw.split(':');
  if (version !== VERSION || !['all', 'essential'].includes(choice)) return null;
  return choice;
}

const allowsOptional = (req) => consentOf(req) === 'all';

/** Saved Get involved choices, or {} if there are none or the visitor hasn't allowed them. */
function readPrefs(req) {
  if (!allowsOptional(req)) return {};
  try {
    const p = JSON.parse(req.cookies[PREFS] || '{}');
    return { interest: typeof p.interest === 'string' ? p.interest : '', orgType: typeof p.orgType === 'string' ? p.orgType : '' };
  } catch {
    return {};
  }
}

/** Remember Get involved choices, only if the visitor allowed optional cookies. */
function savePrefs(req, res, prefs) {
  if (!allowsOptional(req)) return;
  res.cookie(PREFS, JSON.stringify({ interest: prefs.interest || '', orgType: prefs.orgType || '' }), cookieOptions(req));
}

// Where to send people back after they choose. Same-site paths only.
function safeReturn(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

/** Makes the visitor's choice available to every public template. */
function locals(req, res, next) {
  const choice = consentOf(req);
  res.locals.cookieConsent = choice;
  res.locals.showCookieBanner = choice === null && req.path !== '/cookies';
  res.locals.currentPath = req.originalUrl;
  next();
}

function router() {
  const r = express.Router();

  r.get('/cookies', (req, res) => {
    res.render('public/cookies', {
      title: 'Cookie settings',
      active: null,
      returnTo: safeReturn(req.query.return),
      saved: req.query.saved === '1',
    });
  });

  r.post('/cookies', (req, res) => {
    const choice = req.body.choice === 'all' ? 'all' : 'essential';
    res.cookie(CONSENT, `${VERSION}:${choice}`, cookieOptions(req));
    // Saying no to optional cookies removes any we set earlier.
    if (choice === 'essential') res.clearCookie(PREFS, { path: '/' });
    const back = safeReturn(req.body.returnTo);
    res.redirect(back === '/cookies' || req.body.from === 'settings' ? '/cookies?saved=1' : back);
  });

  return r;
}

module.exports = { router, locals, consentOf, readPrefs, savePrefs, CONSENT, PREFS, VERSION };
