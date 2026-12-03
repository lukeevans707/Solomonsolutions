'use strict';

// Field approval hides "Photo consent" when a report has no photo (and no
// consent was recorded), so "No" doesn't read like a refusal.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const view = fs.readFileSync(path.join(__dirname, '..', 'views', 'admin', 'field-approval.ejs'), 'utf8');

test('the Photo consent row only shows when there is a photo or recorded consent', () => {
  const guard = view.match(/<% if \(([^)]*)\) \{ %>\s*<dt>Photo consent<\/dt>/);
  assert.ok(guard, 'Photo consent should sit inside an if');
  assert.match(guard[1], /r\.photos\.length/);
  assert.match(guard[1], /fieldentryphotoconsent/);
});

test('consent rows that apply without a photo stay visible', () => {
  for (const label of ['Story consent', 'Child shown', 'Guardian consent']) assert.match(view, new RegExp(`<dt>${label}</dt>`));
});
