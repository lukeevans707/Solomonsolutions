const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const ejs = require('ejs');
const display = require('../lib/display');
const { defaults } = require('../lib/site-text');
const { pillars } = require('../data/site-content');

test('about pillars render editable text and figures from field reports', async () => {
  const html = await ejs.renderFile(path.join(__dirname, '../views/public/about.ejs'), {
    title: 'About', assetVersion: 'test', active: 'about', siteTextEditing: false,
    siteText: (key) => key.startsWith('about.pillar.') ? `Edited ${key}` : defaults[key] || key,
    siteTextLink: (href) => href, siteImage: (_key, fallback) => fallback, display, pillars, leaders: [],
    metrics: { education: 1234, 'basic-needs': 56, 'job-creation': 146374 }, money: (n) => `SBD ${display.number(n)}`,
  });
  for (const pillar of pillars) {
    const keys = [
      `about.pillar.${pillar.slug}.name`,
      `about.pillar.${pillar.slug}.metric`,
      `about.pillar.${pillar.slug}.summary`,
      ...pillar.points.map((_, index) => `about.pillar.${pillar.slug}.point${index + 1}`),
    ];
    for (const key of keys) assert.ok(html.includes(`data-site-text="${key}">Edited ${key}`), `missing rendered marker or text: ${key}`);
  }
  // Each pillar's figure comes from field reports (lib/pillar-metrics.js).
  for (const figure of ['1,234', '56', 'SBD 146,374']) assert.ok(html.includes(`${figure} <span`), `missing pillar figure ${figure}`);
  assert.ok(html.includes('data-site-text="about.pillar.education.name">Edited about.pillar.education.name</h3>'));
  assert.ok(html.includes('data-site-text="about.pillar.education.point1">Edited about.pillar.education.point1</li>'));
  assert.ok(html.includes('<a class="btn ghost" href="#projects">Explore our projects</a>'));
});

test('gift cart updates quantities, exact totals and checkout state', () => {
  const elements = {};
  function element() {
    return { dataset: {}, hidden: false, textContent: '', disabled: false, classList: { toggle() {} },
      addEventListener(type, fn) { this[type] = fn; } };
  }
  ['give-summary', 'give-amount', 'give-checkout'].forEach((id) => { elements[id] = element(); });
  function gift(name, amount) {
    const minus = element();
    const plus = element();
    minus.dataset.step = '-1';
    plus.dataset.step = '1';
    const output = element();
    const card = element();
    card.dataset = { name, amount };
    card.querySelector = (selector) => selector === 'output' ? output : minus;
    card.querySelectorAll = () => [minus, plus];
    return { card, minus, plus, output };
  }
  const water = gift('Water', '50.10');
  const soap = gift('Soap', '0.20');
  elements.give = element();
  elements.give.dataset.currency = 'SBD';
  elements.give.querySelectorAll = (selector) => selector === '.gift' ? [water.card, soap.card] : [];
  const document = { getElementById: (id) => elements[id] };
  let destination;
  const window = { location: { assign: (url) => { destination = url; } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/give.js'), 'utf8'), { document, window, Intl });
  assert.equal(elements['give-checkout'].disabled, true);
  elements['give-checkout'].click();
  assert.equal(destination, undefined);
  water.plus.click();
  water.plus.click();
  soap.plus.click();
  assert.equal(water.output.textContent, 2);
  assert.equal(elements['give-summary'].textContent, '2 × Water, 1 × Soap');
  const expected = display.money(100.40, 'SBD', undefined, 2);
  assert.equal(elements['give-amount'].textContent, expected);
  assert.equal(elements['give-checkout'].textContent, `Checkout — ${expected}`);
  assert.equal(elements['give-checkout'].disabled, false);
  elements['give-checkout'].click();
  assert.equal(destination, '/checkout');
  water.minus.click();
  water.minus.click();
  soap.minus.click();
  assert.equal(elements['give-checkout'].disabled, true);
  assert.equal(elements['give-summary'].textContent, 'No gifts selected.');
  assert.equal(water.minus.disabled, true);
});

test('impact hides small family counts and offers an inquiry instead of card collection', async () => {
  const render = (count) => ejs.renderFile(path.join(__dirname, '../views/public/impact.ejs'), {
    title: 'Impact', assetVersion: 'test', siteTextEditing: false, active: 'impact',
    siteText: (key) => key, siteTextLink: (href) => href, display,
    impact: {
      status: 'ok', minGroup: 5, people: null, visits: null, villages: null, islands: null, lastUpdated: null,
      measures: ['education', 'water', 'basic-needs'].map((key) => ({
        key, label: key, standard: 'Standard', families: count, percent: count >= 5 ? 50 : null, trend: null,
      })),
      jobs: { reached: count, percent: count >= 5 ? 50 : null },
    },
    finance: { status: 'ok', currency: 'USD', funding: { donationCount: 0, total: null, byYear: [] }, budget: null },
    slices: [], givingOptions: [], reports: [], governanceDocs: [], locations: [], mapUnavailable: true,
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

test('checkout states donations are unavailable and directs inquiries', async () => {
  const html = await ejs.renderFile(path.join(__dirname, '../views/public/checkout.ejs'), {
    title: 'Checkout', assetVersion: 'test', siteTextEditing: false, active: 'impact',
    siteText: (key) => key, siteTextLink: (href) => href,
  });
  assert.match(html, /Online donations are not currently available/);
  assert.match(html, /href="\/get-involved#inquiry"/);
  assert.doesNotMatch(html, /Card number|Security code|pay-card|pay-cvc/);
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
