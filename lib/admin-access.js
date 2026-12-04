// Fine-grained staff portal permissions on top of the Google sign-in session.
const audit = require('./audit');
// Who can do what:
//   admin   everything, and the only role that manages staff, reads the audit
//           log and uses the Site Editor (website, stories, version history,
//           photos, businesses): stories:* is admin-only. Only admins can
//           permanently delete a person from People (people:delete).
//   editor  everything in between: beneficiaries, donors, inquiries, partners,
//           field approval and business reports.
//   viewer  reads beneficiaries, donors and inquiries, and works the inquiry
//           board: moves people between stages and adds contacts
//           (inquiries:move). No partners, no edits to beneficiaries or donors.
const EDITOR = [
  'contacts:read', 'contacts:write',
  'donors:read', 'donors:write', 'donors:correct', 'donors:approve', 'donors:export',
  'inquiries:read', 'inquiries:write', 'inquiries:move',
  'field-conflicts:review', 'field-events:manage',
  'partners:manage',
];
const ROLE_PERMISSIONS = Object.freeze({
  admin: Object.freeze([...EDITOR, 'stories:read', 'stories:write', 'people:delete']),
  editor: Object.freeze([...EDITOR]),
  viewer: Object.freeze(['contacts:read', 'donors:read', 'inquiries:read', 'inquiries:move']),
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
  res.locals.canManageInquiries = roleAllows(user.role, 'inquiries:move'); // move cards and add contacts
  res.locals.canManageStories = roleAllows(user.role, 'stories:write');
  res.locals.canReviewField = roleAllows(user.role, 'field-conflicts:review');
  res.locals.canDeletePeople = roleAllows(user.role, 'people:delete');
  if (res.locals.canDeletePeople) res.locals.personDeleteToken = require('./people-delete').token(req);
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