const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const db = require('../lib/db');
const accountability = require('../lib/accountability');
const impact = require('../lib/impact');

test('impact allocation and public route responses', async (t) => {
  const originalCurrency = process.env.FINANCE_CURRENCY;
  process.env.FINANCE_CURRENCY = 'EUR';
  t.after(() => {
    if (originalCurrency === undefined) delete process.env.FINANCE_CURRENCY;
    else process.env.FINANCE_CURRENCY = originalCurrency;
  });
  t.mock.method(db, 'getDb', () => null);
  assert.equal((await accountability.loadAccountability()).currency, 'USD');

  let categories = [];
  t.mock.method(accountability, 'loadAccountability', async () => ({
    currency: 'USD', budget: { categories },
  }));
  t.mock.method(impact, 'loadImpact', async () => ({}));
  const router = require('./public');
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    res.render = (view, locals) => res.json({ view, ...locals });
    next();
  });
  app.use(router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const slices = async () => (await (await fetch(`${origin}/impact`)).json()).slices;
  const setCategories = (amounts) => { categories = amounts.map((budgeted, i) => ({ name: `Category ${i}`, budgeted })); };

  assert.deepEqual(await slices(), []);
  setCategories([1]);
  assert.deepEqual((await slices()).map((s) => s.percent), [100]);
  setCategories([1, 1, 1]);
  assert.deepEqual((await slices()).map((s) => s.percent), [34, 33, 33]);
  setCategories([1, 1, 1, 1, 1, 1, 1]);
  const grouped = await slices();
  assert.equal(grouped.at(-1).name, 'Other');
  assert.deepEqual(grouped.map((s) => s.percent), [15, 14, 14, 14, 14, 29]);
  assert.equal(grouped.reduce((sum, s) => sum + s.percent, 0), 100);
  setCategories([1, 2, 3]);
  assert.deepEqual((await slices()).map((s) => s.percent), [17, 33, 50]);

  const impactPage = await (await fetch(`${origin}/impact`)).json();
  assert.equal(impactPage.mapUnavailable, true);
  assert.deepEqual(impactPage.locations, []);
  const oldMapUrl = await fetch(`${origin}/impact-map`, { redirect: 'manual' });
  assert.equal(oldMapUrl.status, 301);
  assert.equal(oldMapUrl.headers.get('location'), '/impact#where');
  assert.equal((await (await fetch(`${origin}/checkout`)).json()).view, 'public/checkout');
  const robots = await (await fetch(`${origin}/robots.txt`)).text();
  assert.match(robots, /Disallow: \/admin/);
  assert.match(robots, /Disallow: \/staff/);
  assert.match(robots, /Disallow: \/field/);
  assert.match(robots, /Sitemap: https:\/\/solomonrise\.2-03\.is404\.net\/sitemap\.xml/);
  for (const path of ['/sitemap.xml', '/llms.txt']) {
    const text = await (await fetch(`${origin}${path}`)).text();
    assert.ok(text.includes('https://solomonrise.2-03.is404.net/impact'));
    assert.doesNotMatch(text, /\/impact-map/);
    assert.doesNotMatch(text, /\/(?:admin|staff|field)(?:\/|<|\s|$)/);
  }
  assert.equal((await fetch(`${origin}/contact`)).status, 404);
  const post = () => fetch(`${origin}/get-involved`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name: 'Visitor', email: 'visitor@example.com', message: 'Hello', privacyConsent: 'yes' }),
  });
  const unavailable = await post();
  assert.equal(unavailable.status, 503);
  assert.doesNotMatch((await unavailable.json()).errors.join(' '), /email us/i);
  for (let i = 0; i < 19; i++) await post();
  const limited = await post();
  assert.equal(limited.status, 429);
  assert.doesNotMatch((await limited.json()).errors.join(' '), /email us/i);
});
