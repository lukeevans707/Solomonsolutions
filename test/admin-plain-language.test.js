const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const path = require('path');
const display = require('../lib/display');

const common = { title: 'Admin', active: '', currentUser: { role: 'admin' }, assetVersion: 'test', display };
const render = (name, locals) => ejs.renderFile(path.join(__dirname, '../views/admin', name + '.ejs'), { ...common, ...locals });

test('inquiry board shows one column per stage with name and type only', async () => {
  const { STATUSES } = require('../lib/inquiries');
  const columns = STATUSES.map((st) => ({ ...st, total: 0, cards: [] }));
  columns[0].cards.push({ id: 1, name: 'Ada Example', email: 'ada@example.org', interestLabel: 'Volunteer', message: 'Long message text', donorId: null });
  columns[0].total = 1;
  const html = await render('inquiries', {
    columns, statuses: STATUSES, filters: { q: '', interest: '', age: '' }, interests: { volunteer: 'Volunteer' },
    methods: { call: 'Call' }, token: 't', isAdmin: true, canConvert: true, canManageInquiries: true, flash: null,
  });
  for (const st of STATUSES) assert.match(html, new RegExp(`<h2 id="col-${st.value}">${st.label}</h2>`));
  assert.match(html, /Ada Example/);
  assert.match(html, /Volunteer/);
  assert.doesNotMatch(html, /Long message text/);
  assert.doesNotMatch(html, /class="stats/);
});

test('version history lists versions, previews the chosen one and only restores an older version', async () => {
  const versions = [
    { id: '9', label: 'December 3, 10:10 AM', month: 'December 2026', actor: 'editor@example.org', keys: ['about.projects'] },
    { id: '4', label: 'December 2, 9:02 AM', month: 'December 2026', actor: 'editor@example.org', keys: ['impact.heading'] },
  ];
  const base = { title: 'Version history', versions, error: '', restored: false, token: 'token', pages: [{ path: '/impact', label: 'Impact' }], page: { path: '/impact', label: 'Impact' } };
  const current = await render('site-history', { ...base, chosen: versions[0], isCurrent: true, frameSrc: '/?history=9' });
  assert.match(current, /Current version/);
  assert.match(current, /<button class="btn solid block" type="submit" disabled>Restore this version<\/button>/);
  const older = await render('site-history', { ...base, chosen: versions[1], isCurrent: false, frameSrc: '/impact?history=4' });
  assert.match(older, /action="\/site-history\/4\/restore"/);
  assert.match(older, /src="\/impact\?history=4"/);
  assert.doesNotMatch(older, /type="submit" disabled>Restore/);
});
