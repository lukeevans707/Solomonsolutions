const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const path = require('node:path');

const render = (locations, mapUnavailable = false) => ejs.renderFile(
  path.join(__dirname, '../partials/impact-map.ejs'),
  {
    title: 'Where we work', assetVersion: 'test', active: 'impact',
    siteTextEditing: false, siteText: () => '', siteTextLink: (link) => link,
    locations, mapUnavailable,
  },
);

test('map groups overlapping projects and escapes project labels', async () => {
  const html = await render([
    { lat: -9.4, lng: 160.1, title: 'Water <project>' },
    { lat: -9.4, lng: 160.1, title: 'Education' },
    { lat: -8, lng: 158, title: 'Farming' },
  ]);
  assert.match(html, /Water &lt;project&gt;, Education/);
  assert.match(html, /data-lat="-8" data-lng="158">Farming<\/li>/);
  assert.equal((html.match(/data-lat="-9\.4" data-lng="160\.1"/g) || []).length, 1);
  assert.match(html, /id="load-impact-map" hidden/);
  assert.doesNotMatch(html, /<script[^>]+(?:leaflet|openstreetmap)/i);
});

test('map distinguishes empty and unavailable data', async () => {
  const empty = await render([]);
  assert.match(empty, /Approved project locations will appear/);
  assert.match(empty, /id="load-impact-map" hidden/);
  assert.match(empty, /id="impact-map"[^>]*hidden/);
  const unavailable = await render([], true);
  assert.match(unavailable, /Project locations are temporarily unavailable/);
  assert.doesNotMatch(unavailable, /id="load-impact-map"/);
});
