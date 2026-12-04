const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ejs = require('ejs');

const template = fs.readFileSync('views/public/get-involved.ejs', 'utf8');

function render(errors, values = {}) {
  return ejs.render(template, {
    title: 'Get involved', siteText: () => '', inquiryStorageConfigured: true,
    errors, values, include: () => '', assetVersion: 't', paths: {}, interestOptions: [{ value: 'donate', label: 'Donor or funder' }],
  });
}

test('focuses the first invalid inquiry field and retains entered values', () => {
  for (const [errors, target] of [
    [['Enter your name.', 'Enter a valid email address.'], 'name'],
    [['Enter a valid email address.'], 'email'],
    [['Enter your country or state.'], 'country'],
    [['Write a short message.'], 'message'],
    [['Agree to the privacy policy.'], 'privacyConsent'],
    [['Complete the verification again before sending your inquiry.'], 'verification'],
    [['Sorry, your message could not be sent.'], 'inquiry-errors'],
    [['Name must be 200 characters or fewer.'], 'name'],
  ]) {
    const html = render(errors, { name: 'Sam', email: 'sam@example.org', message: 'Please help' });
    assert.match(html, new RegExp(`<[^>]+id="${target}"[^>]*autofocus`));
    assert.equal((html.match(/\bautofocus\b/g) || []).length, 1);
    assert.match(html, /value="Sam"/);
    assert.match(html, /value="sam@example\.org"/);
    assert.match(html, />Please help<\/textarea>/);
  }
  assert.doesNotMatch(render([]), /\bautofocus\b/);
});

test('the form stays hidden until a type is chosen, but errors or a chosen type keep it open', () => {
  assert.match(render([]), /id="involved-section"[^>]*\bhidden\b/);
  assert.doesNotMatch(render([], { interest: 'donate' }), /id="involved-section"[^>]*\bhidden\b/);
  assert.doesNotMatch(render(['Write a short message.']), /id="involved-section"[^>]*\bhidden\b/);
});

test('preserves privacy agreement after another field fails validation', () => {
  assert.match(render(['Write a short message.'], { privacyConsent: true }), /id="privacyConsent"[^>]*\bchecked\b/);
  assert.doesNotMatch(render(['Agree to the privacy policy.']), /id="privacyConsent"[^>]*\bchecked\b/);
});
