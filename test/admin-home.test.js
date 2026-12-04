const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ejs = require('ejs');
const knex = require('knex');
const adminHome = require('../lib/admin-home');
const display = require('../lib/display');

test('needs-attention rows are ordered by urgency and skip anything with nothing to do', () => {
  assert.deepEqual(adminHome.attention({ inquiries: { new: 0, overdue: 0 }, toConvert: 0, conflicts: 0, signups: 0 }), []);
  const rows = adminHome.attention({ inquiries: { new: 5, overdue: 2 }, toConvert: 1, conflicts: 3, signups: 1 });
  assert.deepEqual(rows.map((r) => [r.count, r.href]), [
    [2, '/admin/inquiries?view=new&age=overdue'],
    [3, '/admin/inquiries?view=new'], // new that are not yet overdue
    [1, '/admin/staff'],
    [3, '/admin/field-approval'],
    [1, '/admin/inquiries'],
  ]);
  assert.match(rows[0].text, /inquiries have waited/);
  assert.match(adminHome.attention({ inquiries: { new: 1, overdue: 1 } })[0].text, /^inquiry has waited/);
  // The donor page no longer links to gift corrections, so the home page does.
  assert.deepEqual(adminHome.attention({ corrections: 2 }), [{ count: 2, text: 'gift corrections to review', href: '/admin/donor-corrections' }]);
  // A failed lookup (null) just hides that row.
  assert.deepEqual(adminHome.attention({ inquiries: null, toConvert: null, conflicts: null, signups: null }), []);
});

const render = (locals) => ejs.renderFile(join(__dirname, '../views/admin/home.ejs'), { title: 'Home', active: 'home', assetVersion: 't', display, flash: null, dbReady: true, ...locals });
const data = (extra = {}) => ({
  inquiries: { new: 2, overdue: 1, donors: 4, donorsWeek: 1, latest: [{ id: 7, name: 'Jamie <b>Wong', organization: '', interestLabel: 'Partner', statusLabel: 'New', overdue: false, receivedAt: new Date('2026-12-01T00:00:00Z'), date: null }] },
  toConvert: 3, reportAverage: 0.3, conflicts: null, signups: null, admin: false, ...extra,
});

test('the home page greets the person, shows the numbers, and escapes names', async () => {
  const d = data();
  const html = await render({ currentUser: { role: 'viewer', name: 'Hana Test' }, data: d, attention: adminHome.attention(d) });
  assert.match(html, /Welcome, Hana/);
  assert.match(html, /href="\/admin\/inquiries\?open=7"/);
  assert.doesNotMatch(html, /<b>Wong/);
  assert.match(html, /1&nbsp;<?\/?[^>]*>?.*new inquiry to answer|new inquiry to answer/);
  assert.doesNotMatch(html, /Staff access|Audit log|Field approval/, 'viewer sees no admin shortcuts');
  assert.doesNotMatch(html, /Site Editor/);
});

test('shows both key results; failed lookups show a dash; empty state is friendly', async () => {
  const admin = await render({ currentUser: { role: 'admin', name: 'Ada' }, data: data({ admin: true, conflicts: 2, signups: 1 }), attention: adminHome.attention(data({ conflicts: 2, signups: 1 })) });
  assert.match(admin, /Donor inquiries/);
  assert.match(admin, /Field reports per day/);
  assert.doesNotMatch(admin, /Go to/, 'the top tabs are the way to other pages');
  const none = await render({ currentUser: { role: 'editor', name: '' }, data: { inquiries: null, toConvert: null, reportAverage: null, conflicts: null, signups: null, admin: false }, attention: [] });
  assert.match(none, /Welcome</);
  assert.match(none, /You're all caught up/);
  assert.match(none, /No inquiries yet/);
  assert.match(none, /<b>—<\/b>/);
});

const url = process.env.TEST_DATABASE_URL;
test('home numbers come from the database and admin-only counts are skipped for others', { skip: !url }, async () => {
  const schema = `home_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    await db('inquiry').insert([
      { inquiryemail: 'a@x.test', inquiryfirstname: 'Old', inquirystatus: 'new', inquirydate: db.raw("current_date - 30") },
      { inquiryemail: 'b@x.test', inquiryfirstname: 'Fresh', inquirystatus: 'new', inquirydate: db.raw('current_date') },
      { inquiryemail: 'c@x.test', inquiryfirstname: 'Done', inquirystatus: 'not_interested', inquirydate: db.raw("current_date - 40") },
    ]);
    const [s] = await db('staff').insert({ staffemail: 'p@x.test', staffrole: 'Viewer' }).returning('staffid');
    await db('staffaccount').insert({ staffid: s.staffid, loginemail: 'p@x.test', accessrole: 'viewer', isactive: false, pendingapproval: true });
    await db('donor').insert({ donorfirstname: 'Never gave' });

    const asAdmin = await adminHome.load(db, 'admin');
    assert.equal(asAdmin.inquiries.new, 2);
    assert.equal(asAdmin.inquiries.overdue, 1);
    assert.equal(asAdmin.inquiries.latest.length, 3);
    assert.equal(asAdmin.toConvert, 0);
    assert.equal(asAdmin.signups, 1);
    assert.equal(asAdmin.conflicts, 0);
    const asViewer = await adminHome.load(db, 'viewer');
    assert.equal(asViewer.signups, null);
    assert.equal(asViewer.conflicts, null);
    assert.equal(asViewer.inquiries.new, 2);
  } finally {
    await db.destroy();
    await admin.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.destroy();
  }
});
