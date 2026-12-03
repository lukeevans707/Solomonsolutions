'use strict';

// The field app's sign-in page offers a password form alongside Google, and a
// password account can reset its PIN by typing the password again. View-source
// checks, so no database is needed; the live flow is covered by password-login.test.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('field login page has a labelled password form that posts as the field app', () => {
  const view = read('field', 'views', 'login.ejs');
  assert.match(view, /action="\/auth\/password"/);
  assert.match(view, /name="area" value="field"/);
  assert.match(view, /<label for="pw-user">/);
  assert.match(view, /<label for="pw-pass">/);
});

test('Forgot PIN offers the password route to password accounts and Google to the rest', () => {
  const top = read('field', 'views', 'partials', 'top.ejs');
  assert.match(top, /href="\/field\/pin-reset"/);
  assert.match(top, /auth\/google\?app=field&amp;pin_reset=1/);
  const reset = read('field', 'views', 'pin-reset.ejs');
  assert.match(reset, /name="pin_reset" value="1"/);
});

test('password inputs in the field app are styled like the other fields', () => {
  assert.match(read('field', 'public', 'field.css'), /input\[type=password\]/);
});
