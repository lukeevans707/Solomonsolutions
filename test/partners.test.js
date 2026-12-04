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

test('only admins manage partners, under People with Beneficiaries', () => {
  assert.equal(roleAllows('admin', 'partners:manage'), true);
  assert.equal(roleAllows('editor', 'partners:manage'), false);
  assert.equal(roleAllows('viewer', 'partners:manage'), false);
  const adminPeople = nav.section({ role: 'admin' }, 'partners');
  assert.equal(adminPeople.label, 'People');
  assert.deepEqual(adminPeople.links.map((l) => l.label), ['Beneficiaries', 'Inquiries', 'Donors', 'Partners']);
  assert.deepEqual(nav.section({ role: 'editor' }, 'contacts').links.map((l) => l.label), ['Beneficiaries', 'Inquiries', 'Donors']);
  assert.deepEqual(nav.topItems({ role: 'admin' }, 'contacts').map((i) => i.label), ['Home', 'People', 'Site Editor', 'Admin']);
});
