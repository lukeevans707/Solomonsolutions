const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crm = require('../lib/crm');
const { roleAllows } = require('../lib/admin-access');

test('editors manage the CRM and field reports; viewers only read and move inquiries', () => {
  for (const permission of ['contacts:write', 'donors:write', 'inquiries:write', 'donors:approve', 'donors:export', 'field-conflicts:review', 'partners:manage']) {
    assert.equal(roleAllows('editor', permission), true, permission);
    assert.equal(roleAllows('admin', permission), true, permission);
    assert.equal(roleAllows('viewer', permission), false, permission);
  }
  for (const permission of ['contacts:read', 'donors:read', 'inquiries:read', 'inquiries:move']) {
    assert.equal(roleAllows('viewer', permission), true, permission);
  }
  for (const permission of ['stories:write', 'stories:read']) {
    assert.equal(roleAllows('editor', permission), false, permission);
    assert.equal(roleAllows('admin', permission), true, permission);
  }
});

test('contact and donor phones enforce digits and formatting without truncating old values', () => {
  for (const validate of [crm.validateContact, crm.validateDonor]) {
    for (const phone of ['', '1234567890123', '(123) 456-7890123']) {
      assert.deepEqual(validate({ firstName: 'A', phone }).errors, []);
    }
    for (const phone of ['12345678901234', '+123', '123.456', '---', '123\n']) {
      const result = validate({ firstName: 'A', phone });
      assert.ok(result.errors.length, phone);
      assert.equal(result.values.phone, phone);
    }
    const old = '+1234567890123456789012345678901234567890';
    assert.equal(validate({ firstName: 'A', phone: old }).values.phone, old);
  }
});

test('birth and gift dates accept 1900 through Honiara today only', () => {
  const today = crm.honiaraToday();
  for (const date of ['1900-01-01', '2000-02-29', today]) {
    assert.deepEqual(crm.validateContact({ firstName: 'A', birthdate: date }).errors, []);
    assert.deepEqual(crm.validateGift({ date, amount: '1' }).errors, []);
  }
  for (const date of ['1899-12-31', '1900-02-29', '2100-01-01', '2000-01-01extra']) {
    assert.ok(crm.validateContact({ firstName: 'A', birthdate: date }).errors.length, date);
    assert.ok(crm.validateGift({ date, amount: '1' }).errors.length, date);
  }
  assert.equal(crm.contactForm({ beneficiarybirthdate: '1899-12-31', beneficiaryphone: '+123' }).phone, '+123');
  assert.equal(crm.contactForm({ beneficiarybirthdate: '1899-12-31' }).birthdate, '1899-12-31');
  assert.equal(crm.donorForm({ donorphone: '+123' }).phone, '+123');
});
test('CRM validators reject non-text and overlong input instead of coercing or truncating it', () => {
  assert.ok(crm.validateContact({ firstName: ['Ada'] }).errors.length);
  assert.equal(crm.validateContact({ firstName: 'A'.repeat(81) }).values.firstName.length, 81);
  assert.ok(crm.validateContact({ firstName: 'A'.repeat(81) }).errors.length);
  assert.ok(crm.validateDonor({ firstName: 'Ada', newsletter: true }).errors.length);
  assert.ok(crm.validateGift({ date: '2025-01-01', amount: 2 }).errors.length);
});

test('field event management is for admins and editors', () => {
  for (const role of ['admin', 'editor']) assert.equal(roleAllows(role, 'field-events:manage'), true);
  for (const role of ['viewer', 'field']) assert.equal(roleAllows(role, 'field-events:manage'), false);
});

test('phone input filters pasted characters and limits digits', () => {
  let onInput;
  const input = { value: '+(123) 456-78901234x', selectionStart: 21, addEventListener: (_, fn) => { onInput = fn; }, setSelectionRange: () => {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/phone-input.js'), 'utf8'), {
    document: { querySelectorAll: () => [input] },
  });
  assert.equal(input.value, '+(123) 456-78901234x');
  onInput();
  assert.equal(input.value, '(123) 456-7890123');
});
