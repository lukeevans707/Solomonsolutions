// Staff site navigation: the top bar, plus the left sidebar for the two
// grouped sections (Site Editor and Admin). Used by views/partials/admin-header.ejs
// and admin-footer.ejs, so both agree on whether a page has a sidebar.
//
// Each page sets `active` to one of the sidebar keys below; the section that
// contains that key is highlighted in the top bar and its sidebar is shown.

const SECTIONS = [
  {
    key: 'people',
    label: 'People',
    roles: ['admin', 'editor', 'viewer'],
    links: [
      { key: 'contacts', href: '/admin/contacts', label: 'Beneficiaries', roles: ['admin', 'editor', 'viewer'] },
      { key: 'inquiries', href: '/admin/inquiries', label: 'Inquiries', roles: ['admin', 'editor', 'viewer'] },
      { key: 'donors', href: '/admin/donors', label: 'Donors', roles: ['admin', 'editor', 'viewer'] },
      { key: 'partners', href: '/admin/partners', label: 'Partners', roles: ['admin'] },
    ],
  },
  {
    key: 'sitedev',
    label: 'Site Editor',
    roles: ['admin', 'editor'],
    links: [
      { key: 'website', href: '/admin/site', label: 'Website', roles: ['admin'] },
      { key: 'editor', href: '/admin/editor', label: 'Stories', roles: ['admin', 'editor'] },
      { key: 'history', href: '/site-history', label: 'Version history', roles: ['admin'] },
      { key: 'photos', href: '/admin/photos', label: 'Photos', roles: ['admin', 'editor'] },
      { key: 'businesses', href: '/admin/businesses', label: 'Businesses', roles: ['admin', 'editor'] },
    ],
  },
  {
    key: 'admin',
    label: 'Admin',
    roles: ['admin'],
    links: [
      { key: 'field-approval', href: '/admin/field-approval', label: 'Field approval', roles: ['admin'] },
      { key: 'field-events', href: '/admin/field-events', label: 'Field events', roles: ['admin'] },
      { key: 'business-reports', href: '/admin/business-reports', label: 'Business reports', roles: ['admin'] },
      { key: 'staff', href: '/admin/staff', label: 'Staff access', roles: ['admin'] },
      { key: 'audit', href: '/admin/audit', label: 'Audit log', roles: ['admin'] },
    ],
  },
];

// Sub-pages that belong to a sidebar link (e.g. a single conflict review).
const ALIASES = { 'field-conflicts': 'field-approval', 'donor-corrections': 'donors' };

/** Top bar items for this user, with the current one marked. */
function topItems(user, active) {
  const role = user && user.role;
  // Home is its own tab, first on the left, for every role (what needs attention).
  const items = [{ key: 'home', href: '/admin', label: 'Home' }];
  // A viewer can read stories but has no Site Editor section.
  if (role === 'viewer') items.push({ key: 'editor', href: '/admin/editor', label: 'Stories' });
  const current = section(user, active);
  SECTIONS.forEach((s) => {
    const links = linksFor(s, role);
    if (s.roles.includes(role) && links.length) items.push({ key: s.key, href: links[0].href, label: s.label, on: current && current.key === s.key });
  });
  return items.map((item) => ({ ...item, on: item.on || item.key === active }));
}

function linksFor(s, role) {
  return s.links.filter((link) => link.roles.includes(role));
}

/** The section (with this user's links) whose sidebar this page shows, or null. */
function section(user, active) {
  const role = user && user.role;
  const key = ALIASES[active] || active;
  const found = SECTIONS.find((s) => s.roles.includes(role) && linksFor(s, role).some((link) => link.key === key));
  return found ? { key: found.key, label: found.label, active: key, links: linksFor(found, role) } : null;
}

module.exports = { topItems, section, SECTIONS };
