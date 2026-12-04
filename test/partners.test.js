const test = require('node:test');
const assert = require('node:assert/strict');
const partners = require('../lib/partners');
const nav = require('../lib/admin-nav');
const { roleAllows } = require('../lib/admin-access');

test('partner form needs a name and checks the website and email', () => {
  assert.deepEqual(partners.validate({}).errors, ["Enter the partner's name."]);
  const ok = partners.validate({ name: '  Rotary Honiara ', website: 'rotary.org', email: 'Info@Rotary.org', description: 'Water tanks' });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.values.name, 'Rotary Honiara');
  assert.equal(ok.values.website, 'https://rotary.org');
  assert.equal(ok.values.email, 'info@rotary.org');
  assert.equal(partners.validate({ name: 'X', website: 'javascript:alert(1)' }).errors.length, 1);
  assert.equal(partners.validate({ name: 'X', website: 'https://nodot' }).errors.length, 1);
  assert.equal(partners.validate({ name: 'X', email: 'not-an-email' }).errors.length, 1);
  assert.equal(partners.validate({ name: 'X', description: 'a'.repeat(201) }).errors.length, 1);
});

test('admins and editors manage partners; viewers never see them', () => {
  assert.equal(roleAllows('admin', 'partners:manage'), true);
  assert.equal(roleAllows('editor', 'partners:manage'), true);
  assert.equal(roleAllows('viewer', 'partners:manage'), false);
  assert.deepEqual(nav.section({ role: 'admin' }, 'partners').links.map((l) => l.label), ['Beneficiaries', 'Inquiries', 'Donors', 'Partners']);
  assert.deepEqual(nav.section({ role: 'editor' }, 'contacts').links.map((l) => l.label), ['Beneficiaries', 'Inquiries', 'Donors', 'Partners']);
  assert.deepEqual(nav.section({ role: 'viewer' }, 'contacts').links.map((l) => l.label), ['Beneficiaries', 'Inquiries', 'Donors']);
});

test('only admins manage staff, read the audit log and use the Site Editor', () => {
  assert.deepEqual(nav.topItems({ role: 'admin' }, 'home').map((i) => i.label), ['Home', 'People', 'Site Editor', 'Admin']);
  assert.deepEqual(nav.topItems({ role: 'editor' }, 'home').map((i) => i.label), ['Home', 'People', 'Admin']);
  assert.deepEqual(nav.topItems({ role: 'viewer' }, 'home').map((i) => i.label), ['Home', 'People']);
  assert.deepEqual(nav.section({ role: 'editor' }, 'field-approval').links.map((l) => l.label), ['Field approval', 'Field events', 'Business reports']);
  for (const p of ['stories:read', 'stories:write']) {
    assert.equal(roleAllows('admin', p), true);
    assert.equal(roleAllows('editor', p), false);
    assert.equal(roleAllows('viewer', p), false);
  }
  assert.equal(roleAllows('editor', 'field-conflicts:review'), true);
  assert.equal(roleAllows('viewer', 'contacts:write'), false);
  assert.equal(roleAllows('viewer', 'inquiries:move'), true);
  assert.equal(roleAllows('viewer', 'inquiries:write'), false);
});

test('viewers may only post inquiry status moves and contact logs', (t) => {
  const audit = require('../lib/audit');
  t.mock.method(audit, 'log', () => {});
  const { blockViewerWrites } = require('../lib/auth');
  const run = (method, url, role = 'viewer') => {
    let status = 200;
    const res = { status(code) { status = code; return this; }, send() { return this; } };
    blockViewerWrites({ method, originalUrl: url, session: { user: { role } } }, res, () => {});
    return status;
  };
  assert.equal(run('POST', '/admin/inquiries/12/status'), 200);
  assert.equal(run('POST', '/admin/inquiries/12/log?x=1'), 200);
  for (const url of ['/admin/inquiries/12/convert', '/admin/contacts/1', '/admin/partners', '/admin/inquiries/12/status/x', '/admin/inquiries/abc/log']) {
    assert.equal(run('POST', url), 403, url);
  }
  assert.equal(run('GET', '/admin/contacts/1'), 200);
  assert.equal(run('POST', '/admin/contacts/1', 'editor'), 200);
});
