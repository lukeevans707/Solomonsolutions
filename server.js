// Entry point for the SRCA web app.
// One Express app serves three separate areas (see the architecture diagram):
//   /        public website for donors and partners   (routes/public.js)
//   /admin   staff admin portal                        (routes/admin.js)
//   /field   field agent app, kept as its own module   (field/router.js)
// The field app has its own views, styles and static files so it can be split
// into a separate deployment later without touching the website.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');

const display = require('./lib/display');
const publicRoutes = require('./routes/public');
const adminRoutes = require('./routes/admin');
const fieldApp = require('./field/router');
const auth = require('./lib/auth');
const cookies = require('./lib/cookies');
const siteText = require('./lib/site-text');
const siteTextRoutes = require('./routes/site-text');
const photoRoutes = require('./routes/photos');
const { loadAppSecrets } = require('./lib/secrets');
const { KnexSessionStore } = require('./lib/session-store');
const { isConfigured: dbConfigured } = require('./lib/db');

const app = express();
const PORT = process.env.PORT || 3000;

// Only local nginx and the ALB behind its security group are trusted.
// Development has no proxy, so forwarded headers must not affect req.ip.
app.set('trust proxy', process.env.NODE_ENV === 'production' ? require('./lib/audit').trustProxy : false);

// Load balancer health check. Kept separate from '/' so it stays fast and
// won't fail just because a page or the database has a problem.
app.get('/healthz', (req, res) => res.type('text').send('ok'));

// FORCE_HTTPS is set to 'true' by the CloudFormation stack once the ACM
// certificate is attached. Until then the site runs on plain HTTP at the
// Beanstalk URL, so redirecting would break it.
//
// The certificate only covers our custom domain, so every request is sent to
// that one name over HTTPS. Without this, the old Beanstalk address
// (srca-0203.ap-southeast-2.elasticbeanstalk.com) would redirect to HTTPS on
// its own name and show a certificate warning. CANONICAL_HOST overrides the
// domain, e.g. when SRCA moves to its own.
// /healthz is registered above, so the load balancer's health checks (which
// use the server's IP as the host) are never redirected.
const CANONICAL_HOST = (process.env.CANONICAL_HOST || 'solomonrise.2-03.is404.net').toLowerCase();

if (process.env.FORCE_HTTPS === 'true') {
  app.use((req, res, next) => {
    if ((req.hostname || '').toLowerCase() !== CANONICAL_HOST) {
      return res.redirect(301, `https://${CANONICAL_HOST}${req.originalUrl}`);
    }
    if (!req.secure) {
      return res.redirect(301, `https://${CANONICAL_HOST}${req.originalUrl}`);
    }
    // Tell browsers to use HTTPS for the next 180 days without asking.
    res.set('Strict-Transport-Security', 'max-age=15552000');
    next();
  });
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Parse HTML form posts (inquiry form, admin forms, field event form).
app.use(express.urlencoded({ extended: false }));

// Read cookies (req.cookies) for the cookie-consent choice; see lib/cookies.js.
app.use(cookieParser());
app.use(cookies.locals);

// Null-safe display helpers are available in every template.
app.locals.display = display;
// Fingerprint for CSS/JS links, so a new deploy never shows with an old cached stylesheet.
app.locals.assetVersion = require('./lib/asset-version').computeAssetVersion();
// Serve the installed, self-hosted widget without copying vendor code into public/.
app.get('/static/altcha.js', (req, res) => {
  res.sendFile(path.join(path.dirname(require.resolve('altcha')), 'altcha.min.js'));
});


// Static files for the website and admin portal.
// Deploys roll out one server at a time, so for a few minutes an old server
// and a new one both answer requests. A new page can ask for
// site.css?v=<new> and get the OLD file from the old server; cached for 7
// days, that left phones and laptops with new pages and old styles. So a
// file is only cached long when its ?v= matches this server's own files;
// anything else is served but never cached, and the next request fixes it.
const staticLong = express.static(path.join(__dirname, 'public'), { maxAge: '7d' });
const staticNoStore = express.static(path.join(__dirname, 'public'), {
  cacheControl: false, etag: false, lastModified: false,
  setHeaders: (res) => res.set('Cache-Control', 'no-store'),
});
app.use('/static', (req, res, next) => {
  const v = req.query.v;
  return (v === undefined || v === app.locals.assetVersion ? staticLong : staticNoStore)(req, res, next);
});

// Everything below needs the session, which needs SESSION_SECRET, which on AWS
// comes from Secrets Manager. So the rest is set up once the secrets load.
async function start() {
  try {
    await loadAppSecrets();
  } catch (err) {
    // Keep serving the public site; sign-in will say it isn't configured.
    console.error('Could not load app secrets:', err.message);
  }

  let secret = process.env.SESSION_SECRET;
  if (!secret) {
    // Fine for local development. On AWS the stack generates SESSION_SECRET;
    // without it every restart would sign everyone out.
    secret = crypto.randomBytes(32).toString('hex');
    console.warn('SESSION_SECRET is not set: using a temporary one (sign-ins reset on restart).');
  }

  app.use(session({
    name: 'srca.sid',
    secret,
    // Postgres when there is a database, so every app server shares logins.
    // Locally without a database, express-session's memory store is fine.
    store: dbConfigured() ? new KnexSessionStore() : undefined,
    resave: false,
    saveUninitialized: false, // no cookie for visitors who never sign in
    rolling: true, // each visit extends the session, so active agents stay signed in
    cookie: {
      httpOnly: true, // page scripts can't read it
      secure: 'auto', // HTTPS-only cookie whenever the request came over HTTPS
      sameSite: 'lax', // sent when Google redirects back, not on cross-site posts
      maxAge: auth.AREAS.staff.maxAgeMs,
    },
  }));

  // Signed-in user (or null) for every template.
  app.use((req, res, next) => {
    res.locals.currentUser = (req.session && req.session.user) || null;
    next();
  });

  app.use(auth.router());
  app.use('/field', fieldApp);
  app.use(photoRoutes.media);
  app.use(require('./routes/businesses').media);
  app.use('/admin/photos', auth.requireArea('staff'), auth.blockViewerWrites, photoRoutes.admin);
  // Admin portal: admin, editor and viewer roles only; viewers can't post changes.
  app.use('/admin', auth.requireArea('staff'), auth.blockViewerWrites, adminRoutes);
  app.use(siteTextRoutes);
  app.use(siteText.locals);
  app.use(cookies.router());
  app.use('/captcha', require('./routes/captcha'));
  app.use('/', publicRoutes);

  // Anything not matched above.
  app.use((req, res) => {
    res.status(404).render('public/not-found', { title: 'Page not found', active: null });
  });

  app.listen(PORT, () => {
    console.log(`SRCA app running at http://localhost:${PORT}`);
  });

  // Weekly newsletter and overdue inquiry follow-ups (lib/outreach.js). Off until
  // SES_FROM_EMAIL is set; safe on several servers at once.
  require('./lib/outreach').startScheduler(require('./lib/db').getDb);
}

start();
