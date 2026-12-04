// Fine-grained staff portal permissions on top of the Google sign-in session.
const audit = require('./audit');
const ROLE_PERMISSIONS = Object.freeze({
  admin: Object.freeze([
    'contacts:read', 'contacts:write',
    // donors:export is admin-only: the file holds donors' personal details.
    'donors:read', 'donors:write', 'donors:correct', 'donors:approve', 'donors:export',
    'inquiries:read', 'inquiries:write',
    'stories:read', 'stories:write',
    'field-conflicts:review', 'field-events:manage',
    // partners:manage is admin-only: People > Partners and the home page Partners list.
    'partners:manage',
  ]),
  editor: Object.freeze([
    'contacts:read', 'contacts:write', 'donors:read', 'donors:write', 'donors:correct', 'inquiries:read', 'inquiries:write',
    'stories:read', 'stories:write',
  ]),
  viewer: Object.freeze([
    'contacts:read', 'donors:read', 'inquiries:read', 'stories:read',
  ]),
});

function roleAllows(role, permission) {
  return Boolean(ROLE_PERMISSIONS[role] && ROLE_PERMISSIONS[role].includes(permission));
}

function deny(req, res, why) {
  // Only signed-in people reach here (requireStaff redirects the rest), so
  // every denial is someone trying something their role doesn't allow.
  audit.log(req, {
    action: 'access.denied', outcome: 'denied',
    message: `${why} (${req.method} ${req.originalUrl.split('?')[0]})`,
  });
  return res.status(403).render('admin/access-denied', {
    title: 'Access denied',
    active: null,
  });
}

function requireStaff(req, res, next) {
  // Google sign-in stores the approved StaffAccount identity at req.session.user.
  const user = req.session && req.session.user;
  if (!user) return res.redirect('/staff/login');
  if (!ROLE_PERMISSIONS[user.role]) return deny(req, res, `Role ${user.role} has no staff portal access`);

  req.staffAccount = user;
  res.locals.staffUser = { name: user.name || user.email, role: user.role };
  res.locals.canManageContacts = roleAllows(user.role, 'contacts:write');
  res.locals.canManageDonors = roleAllows(user.role, 'donors:write');
  res.locals.canCorrectDonors = roleAllows(user.role, 'donors:correct');
  res.locals.canApproveDonors = roleAllows(user.role, 'donors:approve');
  res.locals.canManageInquiries = roleAllows(user.role, 'inquiries:write');
  res.locals.canManageStories = roleAllows(user.role, 'stories:write');
  res.locals.canReviewField = roleAllows(user.role, 'field-conflicts:review');
  return next();
}

function requirePermission(permission) {
  return (req, res, next) => {
    const user = req.staffAccount || (req.session && req.session.user);
    if (!user || !roleAllows(user.role, permission)) return deny(req, res, `${user ? user.role : 'No role'} lacks ${permission}`);
    return next();
  };
}

module.exports = { requirePermission, requireStaff, roleAllows };