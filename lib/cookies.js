// Consent is stored in srca_consent. srca.sid supports staff and field sign-in.
// The obsolete srca_prefs cookie is cleared when optional cookies are rejected.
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


// Where to send people back after they choose. Same-site paths only.
function safeReturn(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !/[\\\x00-\x1f\x7f]/.test(value) ? value : '/';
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
    if (req.get('X-Requested-With') === 'XMLHttpRequest') return res.sendStatus(204);
    res.redirect(back === '/cookies' || req.body.from === 'settings' ? `/cookies?saved=1&return=${encodeURIComponent(back)}` : back);
  });

  return r;
}

module.exports = { router, locals, consentOf, CONSENT, PREFS, VERSION };
