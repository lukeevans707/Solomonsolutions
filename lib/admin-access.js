// Fine-grained staff portal permissions on top of the Google sign-in session.
const ROLE_PERMISSIONS = Object.freeze({
  admin: Object.freeze([
    'contacts:read', 'contacts:write',
    'donors:read', 'donors:write',
    'stories:read', 'stories:write',
  ]),
  editor: Object.freeze([
    'contacts:read', 'donors:read',
    'stories:read', 'stories:write',
  ]),
  viewer: Object.freeze([
    'contacts:read', 'donors:read', 'stories:read',
  ]),
});

function roleAllows(role, permission) {
  return Boolean(ROLE_PERMISSIONS[role] && ROLE_PERMISSIONS[role].includes(permission));
}

function deny(res) {
  return res.status(403).render('admin/access-denied', {
    title: 'Access denied',
    active: null,
  });
}

function requireStaff(req, res, next) {
  // Google sign-in stores the approved StaffAccount identity at req.session.user.
  const user = req.session && req.session.user;
  if (!user) return res.redirect('/staff/login');
  if (!ROLE_PERMISSIONS[user.role]) return deny(res);

  req.staffAccount = user;
  res.locals.staffUser = { name: user.name || user.email, role: user.role };
  res.locals.canManageContacts = roleAllows(user.role, 'contacts:write');
  res.locals.canManageDonors = roleAllows(user.role, 'donors:write');
  res.locals.canManageStories = roleAllows(user.role, 'stories:write');
  return next();
}

function requirePermission(permission) {
  return (req, res, next) => {
    const user = req.staffAccount || (req.session && req.session.user);
    if (!user || !roleAllows(user.role, permission)) return deny(res);
    return next();
  };
}

module.exports = { requirePermission, requireStaff, roleAllows };