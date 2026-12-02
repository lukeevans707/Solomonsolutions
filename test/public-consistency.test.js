const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const ejs = require('ejs');
const display = require('../lib/display');

test('gift picker uses the displayed finance currency for totals', () => {
  const elements = {};
  function element() {
    return { dataset: {}, hidden: false, textContent: '', disabled: false, classList: { toggle() {} },
      addEventListener(type, fn) { this[type] = fn; } };
  }
  ['give-summary', 'give-amount'].forEach((id) => { elements[id] = element(); });
  const minus = element();
  const plus = element();
  plus.dataset.step = '1';
  const output = element();
  const gift = element();
  gift.dataset = { name: 'Water', amount: '50' };
  gift.querySelector = (selector) => selector === 'output' ? output : minus;
  gift.querySelectorAll = () => [minus, plus];
  elements.give = element();
  elements.give.dataset.currency = 'SBD';
  elements.give.querySelectorAll = (selector) => selector === '.gift' ? [gift] : [];
  const document = { getElementById: (id) => elements[id] };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/give.js'), 'utf8'), { document, Intl });
  plus.click();
  const expected = display.money(50, 'SBD');
  assert.equal(elements['give-amount'].textContent, expected);
});

test('impact hides small family counts and offers an inquiry instead of card collection', async () => {
  const render = (count) => ejs.renderFile(path.join(__dirname, '../views/public/impact.ejs'), {
    title: 'Impact', assetVersion: 'test', siteTextEditing: false, active: 'impact',
    siteText: (key) => key, siteTextLink: (href) => href, display,
    impact: {
      status: 'ok', minGroup: 5, people: null, visits: null, villages: null, islands: null, lastUpdated: null,
      measures: ['education', 'water', 'sanitation'].map((key) => ({
        key, label: key, standard: 'Standard', families: count, percent: count >= 5 ? 50 : null, trend: null,
      })),
      jobs: { reached: count, percent: count >= 5 ? 50 : null },
    },
    finance: { status: 'ok', currency: 'USD', funding: { donationCount: 0, total: null, byYear: [] }, budget: null },
    slices: [], givingOptions: [], reports: [], governanceDocs: [], locations: [], mapStatus: null,
  });
  for (const count of [0, 1, 4]) {
    const html = await render(count);
    assert.doesNotMatch(html, new RegExp(`${count} families (checked|visited) so far`));
    assert.match(html, /Online payment is unavailable/);
    assert.match(html, /href="\/get-involved#inquiry"/);
    assert.doesNotMatch(html, /Card number|Security code|pay-card|pay-cvc/);
  }
  const html = await render(5);
  assert.match(html, /5 families checked so far/);
  assert.match(html, /5 families visited so far/);
});

test('copy fallback reports failure instead of claiming success', () => {
  let click;
  let selected = false;
  const live = { textContent: '' };
  const input = { value: 'Reply', select() { selected = true; } };
  const button = { hidden: true, getAttribute: () => 'reply' };
  const document = {
    querySelectorAll: () => [button],
    addEventListener: (type, fn) => { click = fn; },
    getElementById: (id) => id === 'reply' ? input : live,
    execCommand: () => false,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/copy.js'), 'utf8'), {
    document, navigator: {}, setTimeout() {},
  });
  click({ target: { closest: () => button } });
  assert.equal(selected, true);
  assert.match(live.textContent, /Copy failed/);
});
