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
    methods: { call: 'Call' }, token: 't', isAdmin: true, canManageInquiries: true, flash: null,
  });
  for (const st of STATUSES) assert.match(html, new RegExp(`<h2 id="col-${st.value}">${st.label}</h2>`));
  assert.match(html, /Ada Example/);
  assert.match(html, /Volunteer/);
  assert.doesNotMatch(html, /Long message text/);
  assert.doesNotMatch(html, /class="stats/);
});

test('history describes restoring the previous value without a publication claim', async () => {
  const html = await render('site-history', {
    saved: false, error: '', dbReady: true, page: 0, hasMore: false, token: 'token',
    entries: [{ revisionid: 1, textkey: 'home.heading', changedat: '2026-01-01', actoremail: 'editor@example.org', previousvalue: 'Old', textvalue: 'New' }],
  });
  assert.match(html, /Replace current website text with previous text/);
  assert.match(html, /action="\/site-history\/1\/restore"/);
  assert.match(html, /onsubmit="return confirm\('Replace current website text with previous text\?'\)"/);
  assert.doesNotMatch(html, /Restoring publishes the previous text immediately/);
});
