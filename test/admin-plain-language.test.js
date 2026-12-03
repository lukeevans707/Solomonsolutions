const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const path = require('path');
const display = require('../lib/display');

const common = { title: 'Admin', active: '', currentUser: { role: 'admin' }, assetVersion: 'test', display };
const render = (name, locals) => ejs.renderFile(path.join(__dirname, '../views/admin', name + '.ejs'), { ...common, ...locals });

test('inquiry filter remains usable for earlier suggestions when AI is off', async () => {
  const locals = {
    stats: { new: 0, overdue: 0, oldest: null, week: 0 },
    counts: { new: 0, contacted: 0, in_conversation: 0, partner_donor: 0, closed: 0, all: 0 },
    statuses: require('../lib/inquiries').STATUSES,
    filters: { view: 'new', q: '', interest: '', triage: 'spam', age: '', sort: '' },
    interests: {}, overdueDays: 7, inquiries: [], dbReady: true,
    pager: { total: 0, pages: 1 }, qs: () => '',
  };
  for (const available of [false, true]) {
    const html = await render('inquiries', { ...locals, aiTriageAvailable: available });
    const select = html.match(/<select id="f-triage"[^>]*>[\s\S]*?<\/select>/)[0];
    assert.doesNotMatch(select, /disabled/);
    assert.match(select, /value="spam" selected/);
    assert.equal(html.includes('AI is unavailable.'), !available);
    assert.equal(select.includes('aria-describedby="triage-unavailable"'), !available);
  }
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
