const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const ejs = require('ejs');
const path = require('node:path');
const { roleAllows } = require('../lib/admin-access');
const router = require('../routes/donor-corrections');
const crm = require('../lib/crm');
const display = require('../lib/display');

test('gift correction permissions separate requests from approval', () => {
  for (const role of ['admin', 'editor']) assert.equal(roleAllows(role, 'donors:correct'), true);
  for (const role of ['viewer', 'field']) assert.equal(roleAllows(role, 'donors:correct'), false);
  assert.equal(roleAllows('admin', 'donors:write'), true);
  assert.equal(roleAllows('editor', 'donors:write'), true);
  for (const role of ['viewer', 'field']) assert.equal(roleAllows(role, 'donors:approve'), false);
  for (const role of ['admin', 'editor']) assert.equal(roleAllows(role, 'donors:approve'), true);
});

test('review routes deny viewers and require a valid request token', async (t) => {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = { user: { role: req.get('x-role'), staffId: 1 } };
    req.staffAccount = req.session.user;
    res.render = () => res.end();
    next();
  });
  app.use('/corrections', router);
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/corrections`;
  for (const role of ['viewer']) {
    assert.equal((await fetch(base, { headers: { 'x-role': role } })).status, 403);
    assert.equal((await fetch(`${base}/1/approve`, { method: 'POST', headers: { 'x-role': role } })).status, 403);
    assert.equal((await fetch(`${base}/1/reject`, { method: 'POST', headers: { 'x-role': role } })).status, 403);
  }
  assert.equal((await fetch(`${base}/new/1/1`, { method: 'POST', headers: { 'x-role': 'viewer' } })).status, 403);
  assert.equal((await fetch(`${base}/new/1/1`, { method: 'POST', headers: { 'x-role': 'editor' } })).status, 403);
  for (const role of ['editor', 'admin']) {
    assert.equal((await fetch(`${base}/1/approve`, { method: 'POST', headers: { 'x-role': role } })).status, 403);
  }
});

test('nobody approves their own gift correction', async () => {
  const correction = { id: 1, status: 'pending', requested_by: 7, donationid: 2, donorid: 3 };
  const trx = (table) => ({ where: () => ({ forUpdate: () => ({ first: async () => (table === 'donation_correction' ? correction : null) }) }) });
  const db = { transaction: (fn) => fn(trx) };
  assert.equal(await router.reviewCorrection(db, { session: { user: { staffId: 7 } } }, 1, 'approved'), 'own');
  assert.equal(await router.reviewCorrection(db, { session: { user: { staffId: 8 } } }, 1, 'approved'), 'stale');
});

test('gift correction validation and donor money retain cents', () => {
  assert.deepEqual(crm.validateGift({ date: '2020-01-01', amount: '12.34', note: '' }).errors, []);
  assert.ok(crm.validateGift({ date: '2020-02-30', amount: '12.345', note: '' }).errors.length >= 2);
  assert.equal(display.money(12.34, 'USD', '$0.00', 2), '$12.34');
  assert.equal(display.money(0, 'USD', '$0.00', 2), '$0.00');
});

test('donor pages show cents and permit editors to request gift corrections', async () => {
  const record = { ...crm.donorForm(null), id: 1, name: 'Donor', given: 12.34, gifts: 1, averageGift: 12.34, firstGift: '2020-01-01', lastGift: '2020-01-01', donations: [{ id: 2, date: '2020-01-01', amount: 12.34 }] };
  const locals = { title: 'Donor', active: 'donors', assetVersion: '1', currentUser: { role: 'editor' }, staffUser: { role: 'editor' }, canCorrectDonors: true, canApproveDonors: false, canManageDonors: true, dbReady: true, display, record, history: null, followUpDays: 180, giftErrors: [], giftValues: {}, today: '2020-01-01' };
  const html = await ejs.renderFile(path.join(__dirname, '../views/admin/donor.ejs'), locals);
  assert.match(html, /\$12\.34/);
  assert.match(html, /1 Jan 2020/);
  assert.match(html, /\/admin\/donor-corrections\/new\/1\/2/);
  assert.doesNotMatch(html, /Review gift corrections/);
  const editor = await ejs.renderFile(path.join(__dirname, '../views/admin/donor-form.ejs'), { ...locals, mode: 'edit', errors: [], donorTypes: crm.DONOR_TYPES });
  assert.equal((editor.match(/\$12\.34/g) || []).length, 2);
});
