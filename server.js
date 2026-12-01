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
