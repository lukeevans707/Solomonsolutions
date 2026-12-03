const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const fs = require('node:fs');
const path = require('path');
const dayjs = require('dayjs');
const display = require('../lib/display');
const { dateInputValue } = require('../client/date-input-value');

const common = { title: 'Beneficiary', active: 'contacts', currentUser: { role: 'admin' }, assetVersion: 'test', display };
const render = (locals) => ejs.renderFile(path.join(__dirname, '../views/admin/contact-form.ejs'), { ...common, ...locals });

test('beneficiary date serializes as an ISO calendar date without timezone shifts', () => {
  assert.equal(dateInputValue(dayjs('2000-02-29')), '2000-02-29');
  assert.equal(dateInputValue(null), '');
  assert.equal(dateInputValue(dayjs('not-a-date')), null);
});

test('beneficiary form keeps native date input as no-JS fallback and loads the MUI enhancement', async () => {
  const html = await render({ mode: 'add', record: { firstName: '', lastName: '', birthdate: '2000-02-29', phone: '', address: '', messenger: '' }, errors: [], dbReady: true });
  assert.match(html, /<div class="field" data-beneficiary-date-field>/);
  assert.match(html, /<label for="birthdate" data-native-date-label>Birth date<\/label>/);
  assert.match(html, /<input id="birthdate" name="birthdate" type="date" min="1900-01-01" max="\d{4}-\d{2}-\d{2}" value="2000-02-29" data-native-date>/);
  assert.match(html, /data-mui-date-picker hidden/);
  assert.match(html, /\/static\/js\/beneficiary-date-picker\.bundle\.js\?v=test/);
  const firstPartyBytes = Buffer.byteLength(html) + [
    'public/js/beneficiary-date-picker.bundle.js',
    'public/js/phone-input.js',
    'public/js/drawer.js',
    'public/css/site.css',
    'public/img/brand/srca-icon.svg',
    'public/img/brand/favicon-32.png',
  ].reduce((sum, file) => sum + fs.statSync(path.join(__dirname, '..', file)).size, 0);
  assert.ok(firstPartyBytes < 1_000_000, `first-party page assets totaled ${firstPartyBytes} bytes`);
});
