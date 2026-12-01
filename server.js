// Entry point for the SRCA web app.
// One Express app serves three separate areas (see the architecture diagram):
//   /        public website for donors and partners   (routes/public.js)
//   /admin   staff admin portal                        (routes/admin.js)
//   /field   field agent app, kept as its own module   (field/router.js)
// The field app has its own views, styles and static files so it can be split
// into a separate deployment later without touching the website.
const path = require('path');
const express = require('express');

const display = require('./lib/display');
const publicRoutes = require('./routes/public');
const adminRoutes = require('./routes/admin');
const fieldApp = require('./field/router');
const { contact } = require('./data/site-content');

const app = express();
const PORT = process.env.PORT || 3000;

// On AWS the app sits behind the load balancer, which ends HTTPS and passes
// the original protocol in X-Forwarded-Proto. Trusting one proxy hop lets
// req.secure and req.protocol reflect what the visitor actually used.
app.set('trust proxy', 1);

// Load balancer health check. Kept separate from '/' so it stays fast and
// won't fail just because a page or the database has a problem.
app.get('/healthz', (req, res) => res.type('text').send('ok'));

// FORCE_HTTPS is set to 'true' by the CloudFormation stack once the ACM
// certificate is attached. Until then the site runs on plain HTTP at the
// Beanstalk URL, so redirecting would break it.
if (process.env.FORCE_HTTPS === 'true') {
  app.use((req, res, next) => {
    if (req.secure) {
      // Tell browsers to use HTTPS for the next 180 days without asking.
      res.set('Strict-Transport-Security', 'max-age=15552000');
      return next();
    }
    res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
  });
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Parse HTML form posts (inquiry form, admin forms, field event form).
app.use(express.urlencoded({ extended: false }));

// Null-safe display helpers are available in every template.
app.locals.display = display;

// Static files for the website and admin portal.
app.use('/static', express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));

app.use('/field', fieldApp);
app.use('/admin', adminRoutes);
app.use('/', publicRoutes);

// Anything not matched above.
app.use((req, res) => {
  res.status(404).render('public/not-found', { title: 'Page not found', active: null, contact });
});

app.listen(PORT, () => {
  console.log(`SRCA app running at http://localhost:${PORT}`);
});
