'use strict';

// The role picker saves only after a yes/no confirmation, and there is no
// "Turn off" control any more. These checks read the view source so they run
// without a database.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const view = fs.readFileSync(path.join(__dirname, '..', 'views', 'admin', 'staff.ejs'), 'utf8');

test('the role form has no visible Save button (only a no-script fallback)', () => {
  const withoutNoscript = view.replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
  const roleForm = withoutNoscript.match(/<form class="staff-role-form"[\s\S]*?<\/form>/)[0];
  assert.doesNotMatch(roleForm, /<button/);
});

test('a role change goes through the confirmation dialog', () => {
  assert.match(view, /<dialog id="role-confirm-dialog"/);
  assert.match(view, /value="yes"/);
  assert.match(view, /value="no"/);
  assert.match(view, /data-email=/);
});

test('the Turn off control is gone but Turn on and Remove remain', () => {
  assert.doesNotMatch(view, /Turn off/);
  assert.match(view, /Turn on/);
  assert.match(view, /Remove/);
});
