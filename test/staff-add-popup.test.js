'use strict';

// "Add a person" is a popup opened by a button, and long helper text sits
// behind "i" icons. These checks read the view source, so no database is needed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const view = fs.readFileSync(path.join(__dirname, '..', 'views', 'admin', 'staff.ejs'), 'utf8');

test('Add a person opens from a button and the form lives in a dialog', () => {
  assert.match(view, /id="staff-add-open"/);
  const dialog = view.match(/<dialog id="staff-add-dialog"[\s\S]*?<\/dialog>/)[0];
  assert.match(dialog, /action="\/admin\/staff"/);
  assert.match(dialog, /name="email"/);
  assert.match(dialog, /name="role"/);
});

test('the popup reopens with the error after the server rejects the form', () => {
  assert.match(view, /data-reopen=/);
  assert.match(view, /addDialog\.showModal\(\)/);
});

test('every role has an "i" toggle with a plain-language label, and no long role text sits in the label', () => {
  assert.match(view, /<details class="info-tip">[\s\S]*aria-label="What <%= roleInfo\[r\]\[0\] %> can do"/);
  assert.doesNotMatch(view, /Admin: manage beneficiaries/);
});

test('"i" bubbles are wired up by a shared script on every staff page', () => {
  const footer = fs.readFileSync(path.join(__dirname, '..', 'views', 'partials', 'admin-footer.ejs'), 'utf8');
  assert.match(footer, /info-tip\.js/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'js', 'info-tip.js')));
});
